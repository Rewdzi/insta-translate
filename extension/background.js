importScripts("core.js");

const Core = globalThis.InstaTranslateCore;
const translationCache = new Map();
const MAX_CACHE = 500;

function cacheGet(key) {
  return translationCache.get(key) ?? null;
}

function cacheSet(key, val) {
  translationCache.delete(key);
  translationCache.set(key, val);
  if (translationCache.size > MAX_CACHE) {
    translationCache.delete(translationCache.keys().next().value);
  }
}

function mapDeepLTarget(lang) {
  const lower = String(lang || "en").toLowerCase();
  if (lower === "en") return "EN-US";
  if (lower === "pt") return "PT-BR";
  if (lower === "zh-hant" || lower === "zh-tw") return "ZH-HANT";
  if (lower === "zh" || lower === "zh-cn") return "ZH-HANS";
  return lower.split("-")[0].toUpperCase();
}

async function translateWithDeepL(text, targetLang, apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) {
    return { ok: false, reason: "no-key", error: "DeepL API key is missing" };
  }
  const isFree = key.endsWith(":fx");
  const endpoint = isFree
    ? "https://api-free.deepl.com/v2/translate"
    : "https://api.deepl.com/v2/translate";

  const body = new URLSearchParams();
  body.append("text", text);
  body.append("target_lang", mapDeepLTarget(targetLang));

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `DeepL-Auth-Key ${key}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: body.toString(),
    signal: AbortSignal.timeout(12000)
  });

  if (!res.ok) {
    return { ok: false, reason: `deepl-http-${res.status}`, error: `DeepL HTTP ${res.status}` };
  }

  const data = await res.json();
  const item = data?.translations?.[0];
  if (!item || typeof item.text !== "string") {
    return { ok: false, reason: "deepl-empty" };
  }

  const detected = (item.detected_source_language || "").toLowerCase();
  if (detected && Core.primaryLang(detected) === Core.primaryLang(targetLang)) {
    return { ok: false, reason: "same", from: detected };
  }
  if (Core.isEffectivelySame(text, item.text)) {
    return { ok: false, reason: "same", from: detected };
  }

  return {
    ok: true,
    text: item.text.trim(),
    from: detected || null,
    provider: "DeepL"
  };
}

async function translateWithGoogle(text, targetLang) {
  const url =
    `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto` +
    `&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;

  const res = await fetch(url, {
    method: "GET",
    signal: AbortSignal.timeout(10000)
  });

  if (!res.ok) {
    return { ok: false, reason: `google-http-${res.status}`, error: `Google HTTP ${res.status}` };
  }

  const data = await res.json();
  const segments = Array.isArray(data?.[0]) ? data[0] : [];
  const translated = segments.map((seg) => (Array.isArray(seg) ? seg[0] : "")).join("").trim();
  const detected = typeof data?.[2] === "string" ? data[2].toLowerCase() : null;

  if (!translated) {
    return { ok: false, reason: "google-empty" };
  }
  if (detected && Core.primaryLang(detected) === Core.primaryLang(targetLang)) {
    return { ok: false, reason: "same", from: detected };
  }
  if (Core.isEffectivelySame(text, translated)) {
    return { ok: false, reason: "same", from: detected };
  }

  return {
    ok: true,
    text: translated,
    from: detected,
    provider: "Google Translate"
  };
}

async function handleTranslate({ text, targetLang, provider, deeplApiKey }) {
  const cacheKey = `${provider}|${targetLang}|${text}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  let result = { ok: false, reason: "failed" };

  if (provider === "deepl") {
    try {
      result = await translateWithDeepL(text, targetLang, deeplApiKey);
    } catch (err) {
      result = { ok: false, reason: "deepl-network", error: String(err?.message || err) };
    }
    if (!result.ok && result.reason !== "same") {
      try {
        result = await translateWithGoogle(text, targetLang);
      } catch (err) {
        result = { ok: false, reason: "google-network", error: String(err?.message || err) };
      }
    }
  } else {
    try {
      result = await translateWithGoogle(text, targetLang);
    } catch (err) {
      result = { ok: false, reason: "google-network", error: String(err?.message || err) };
    }
  }

  if (result.ok || result.reason === "same") {
    cacheSet(cacheKey, result);
  }
  return result;
}

const webhookQueue = [];
let webhookDraining = false;
const MAX_UPLOAD_BYTES = 9.5 * 1024 * 1024;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extFromMime(mime) {
  const m = String(mime || "").toLowerCase().split(";")[0].trim();
  if (m === "image/png") return "png";
  if (m === "image/gif") return "gif";
  if (m === "image/webp") return "webp";
  if (m === "image/avif") return "avif";
  if (m === "video/mp4") return "mp4";
  if (m === "video/webm") return "webm";
  return "jpg";
}

function decodeDataUrlToBlob(dataUrl) {
  const m = /^data:((?:image|video)\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ""));
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const binary = atob(m[2].replace(/\s+/g, ""));
  if (binary.length === 0 || binary.length > MAX_UPLOAD_BYTES) return null;
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const isImage = mime.startsWith("image/");
  return {
    blob: new Blob([bytes], { type: mime }),
    filename: `${isImage ? "image" : "gif"}.${extFromMime(mime)}`,
    isImage
  };
}

async function fetchMediaUrl(url) {
  try {
    const res = await fetch(url, {
      method: "GET",
      credentials: "omit",
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const isImage = ct.startsWith("image/");
    const isVideo = ct.startsWith("video/");
    if (!isImage && !isVideo) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0 || blob.size > MAX_UPLOAD_BYTES) return null;
    const mime = (blob.type || ct).toLowerCase();
    const finalIsImage = mime.startsWith("image/");
    return {
      blob,
      filename: `${finalIsImage ? "image" : "gif"}.${extFromMime(mime)}`,
      isImage: finalIsImage
    };
  } catch {
    return null;
  }
}

async function resolveImageAttachment({ imageUrl, imageDataUrl }) {
  if (imageDataUrl) {
    return decodeDataUrlToBlob(imageDataUrl);
  }
  if (!imageUrl || !/^https:\/\//i.test(imageUrl)) return null;
  // For GIPHY MP4/WebP loops, try the direct animated .gif first so it animates inside the embed card
  const giphyGif = Core.giphyGifUrlFromMedia(imageUrl);
  if (giphyGif) {
    const gifFile = await fetchMediaUrl(giphyGif);
    if (gifFile) return gifFile;
  }
  return fetchMediaUrl(imageUrl);
}

async function postDiscordWebhook(webhookUrl, payload, fileAttachment = null, { method = "POST", messageId = null } = {}) {
  const normalized = Core.normalizeDiscordWebhookUrl(webhookUrl);
  if (!normalized) {
    return { ok: false, error: "Invalid Discord webhook URL" };
  }

  const targetUrl =
    method === "PATCH" && messageId
      ? Core.buildDiscordWebhookUrl(normalized, { messageId })
      : Core.buildDiscordWebhookUrl(normalized, { wait: true });

  let fetchOpts;
  if (fileAttachment?.blob && method === "POST") {
    const form = new FormData();
    form.append("payload_json", JSON.stringify(payload));
    form.append("files[0]", fileAttachment.blob, fileAttachment.filename || "image.jpg");
    fetchOpts = {
      method: "POST",
      body: form,
      credentials: "omit",
      signal: AbortSignal.timeout(20000)
    };
  } else {
    fetchOpts = {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      credentials: "omit",
      signal: AbortSignal.timeout(10000)
    };
  }

  const res = await fetch(targetUrl, fetchOpts);

  if (res.status === 429) {
    let retryAfterMs = 1500;
    try {
      const body = await res.json();
      if (typeof body?.retry_after === "number") {
        retryAfterMs = Math.ceil(body.retry_after * 1000);
      }
    } catch {}
    return { ok: false, rateLimited: true, retryAfterMs, status: 429 };
  }

  if (!res.ok) {
    return { ok: false, status: res.status, error: `Discord returned HTTP ${res.status}` };
  }

  let messageIdOut = messageId || null;
  try {
    const json = await res.json();
    if (typeof json?.id === "string") messageIdOut = json.id;
  } catch {}

  return { ok: true, status: res.status, messageId: messageIdOut };
}

async function drainWebhookQueue() {
  if (webhookDraining) return;
  webhookDraining = true;
  try {
    while (webhookQueue.length > 0) {
      const job = webhookQueue.shift();
      let result = { ok: false, error: "Failed" };
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          result = await postDiscordWebhook(job.webhookUrl, job.payload, job.fileAttachment || null, {
            method: job.method || "POST",
            messageId: job.messageId || null
          });
        } catch (err) {
          result = { ok: false, error: String(err?.message || err) };
        }
        if (result.rateLimited) {
          await sleep(Math.min(10000, Math.max(500, result.retryAfterMs || 1500)));
          continue;
        }
        break;
      }
      job.resolve(result);
      if (webhookQueue.length > 0) {
        await sleep(250);
      }
    }
  } finally {
    webhookDraining = false;
  }
}

function enqueueDiscordWebhook(webhookUrl, payload, fileAttachment = null, opts = {}) {
  return new Promise((resolve) => {
    webhookQueue.push({
      webhookUrl,
      payload,
      fileAttachment,
      method: opts.method || "POST",
      messageId: opts.messageId || null,
      resolve
    });
    drainWebhookQueue();
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "IT_TRANSLATE") {
    handleTranslate(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, reason: "error", error: String(err?.message || err) }));
    return true;
  }

  if (message.type === "IT_WEBHOOK_SEND") {
    const { webhookUrl, data, items } = message.payload || {};
    (async () => {
      // Fast batched path (up to 10 embeds per POST, preserving exact chronological order with images)
      if (Array.isArray(items) && items.length > 0) {
        const chunks = Core.chunkWebhookItems(items);
        const sentHashes = [];
        const skippedHashes = [];
        const sentRefs = [];
        let lastError = null;

        for (const chunk of chunks) {
          if (chunk.length === 1 && (chunk[0].imageUrl || chunk[0].imageDataUrl)) {
            const d = chunk[0];
            const fileAttachment = await resolveImageAttachment({
              imageUrl: d.imageUrl,
              imageDataUrl: d.imageDataUrl
            });
            if (!fileAttachment && !d.original) {
              if (d.hash) skippedHashes.push(d.hash);
              continue;
            }
            const body = Core.buildDiscordWebhookPayload({
              ...d,
              attachmentName: fileAttachment?.isImage ? fileAttachment.filename : null
            });
            const res = await enqueueDiscordWebhook(webhookUrl, body, fileAttachment);
            if (res?.ok) {
              if (d.hash) {
                sentHashes.push(d.hash);
                if (res.messageId) {
                  sentRefs.push({ hash: d.hash, messageId: res.messageId, embedIndex: 0, embeds: body.embeds });
                }
              }
            } else {
              lastError = res?.error || "Webhook failed";
              break;
            }
          } else {
            const body = Core.buildDiscordWebhookPayload(chunk);
            const res = await enqueueDiscordWebhook(webhookUrl, body, null);
            if (res?.ok) {
              chunk.forEach((d, idx) => {
                if (d.hash) {
                  sentHashes.push(d.hash);
                  if (res.messageId) {
                    sentRefs.push({ hash: d.hash, messageId: res.messageId, embedIndex: idx, embeds: body.embeds });
                  }
                }
              });
            } else {
              lastError = res?.error || "Webhook failed";
              break;
            }
          }
        }

        return {
          ok: sentHashes.length > 0 || !lastError,
          sentHashes,
          skippedHashes,
          sentRefs,
          error: lastError
        };
      }

      // Single-item path
      const d = data || {};
      let fileAttachment = null;
      if (d.imageUrl || d.imageDataUrl) {
        fileAttachment = await resolveImageAttachment({
          imageUrl: d.imageUrl,
          imageDataUrl: d.imageDataUrl
        });
        if (!fileAttachment && !d.original) {
          return { ok: false, error: "Image fetch failed" };
        }
      }
      const body = Core.buildDiscordWebhookPayload({
        ...d,
        attachmentName: fileAttachment?.isImage ? fileAttachment.filename : null
      });
      return enqueueDiscordWebhook(webhookUrl, body, fileAttachment);
    })()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === "IT_WEBHOOK_EDIT") {
    const { webhookUrl, data, ref } = message.payload || {};
    (async () => {
      const editedEmbed = Core.buildDiscordEmbed({ ...(data || {}), edited: true });
      if (ref?.messageId && Array.isArray(ref.embeds)) {
        const nextEmbeds = ref.embeds.slice();
        const idx = typeof ref.embedIndex === "number" && ref.embedIndex >= 0 && ref.embedIndex < nextEmbeds.length
          ? ref.embedIndex
          : 0;
        nextEmbeds[idx] = editedEmbed;
        const patchBody = { allowed_mentions: { parse: [] }, embeds: nextEmbeds };
        const patchRes = await enqueueDiscordWebhook(webhookUrl, patchBody, null, {
          method: "PATCH",
          messageId: ref.messageId
        });
        if (patchRes?.ok) {
          return { ok: true, messageId: ref.messageId, embedIndex: idx, embeds: nextEmbeds, patched: true };
        }
      }
      // Fallback: post Before/After as a new Discord message if original messageId isn't available
      const postBody = { allowed_mentions: { parse: [] }, embeds: [editedEmbed] };
      const postRes = await enqueueDiscordWebhook(webhookUrl, postBody, null, { method: "POST" });
      return {
        ok: Boolean(postRes?.ok),
        messageId: postRes?.messageId || null,
        embedIndex: 0,
        embeds: postBody.embeds,
        patched: false,
        error: postRes?.error || null
      };
    })()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (message.type === "IT_WEBHOOK_TEST") {
    const { webhookUrl } = message.payload || {};
    const body = Core.buildDiscordWebhookPayload({
      chatTitle: "@example_user",
      sender: "@example_user",
      own: false,
      original: "Hola, ¿cómo estás?",
      translated: "Hi, how are you?",
      fromLang: "es",
      toLang: "en",
      provider: "Test"
    });
    postDiscordWebhook(webhookUrl, body)
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  return false;
});
