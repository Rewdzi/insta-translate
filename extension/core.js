(() => {
  "use strict";

  const SUPPORTED_LANGUAGES = [
    ["en", "English"],
    ["es", "Spanish"],
    ["fr", "French"],
    ["de", "German"],
    ["pt", "Portuguese"],
    ["it", "Italian"],
    ["ja", "Japanese"],
    ["ko", "Korean"],
    ["zh", "Chinese (Simplified)"],
    ["ru", "Russian"],
    ["ar", "Arabic"],
    ["hi", "Hindi"],
    ["tl", "Tagalog"],
    ["id", "Indonesian"],
    ["tr", "Turkish"],
    ["pl", "Polish"],
    ["nl", "Dutch"]
  ];

  const DEFAULT_SETTINGS = {
    enabled: true,
    targetLang: "en",
    // "auto" = Chrome Local (only if already downloaded) -> Google
    // "deepl" = DeepL -> Google -> Local
    // "google" = Google -> Local
    // "local" = Local -> Google
    provider: "auto",
    deeplApiKey: "",
    webhookEnabled: false,
    webhookUrl: "",
    // "all" or "current" (restricted to webhookChatId)
    webhookScope: "all",
    webhookChatId: "",
    webhookCatchUp: true,
    webhookImages: true,
    // "primary" (0s) or "backup" (15s delay + chrome.storage.sync dedupe check)
    webhookRole: "primary"
  };

  const URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
  const MENTION_RE = /@[\p{L}\p{N}_.]+/gu;
  const WORD_RE = /[\p{L}\p{M}'’]+/gu;
  const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const TIME_ONLY_RE = /^\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?$/i;
  const IG_UI_LABEL_RE = /^(?:editing message|edited|replying to(?:\s+.*)?|you replied to(?:\s+.*)?|replied to(?:\s+.*)?|seen(?:\s+.*)?|sent(?:\s+\d+\s*[smhdw]\s+ago|\s+just\s+now)?|delivered|typing\.{0,3}|active\s+.*|you unsent a message|unsent a message)$/i;
  const UNIVERSAL_SLANG = new Set(
    "ok okay kk lol lmao lmfao rofl xd xdd haha hahaha hehe gg ez wp gl hf ty thx tysm np omg oh ah eh uh mm hm hmm".split(" ")
  );

  const DISCORD_HOSTS = new Set([
    "discord.com",
    "ptb.discord.com",
    "canary.discord.com",
    "discordapp.com",
    "ptb.discordapp.com",
    "canary.discordapp.com"
  ]);
  const DISCORD_PATH_RE = /^\/api(?:\/v\d{1,2})?\/webhooks\/(\d{15,25})\/([A-Za-z0-9_-]{20,120})\/?$/;
  const THREAD_ID_RE = /^\d{15,25}$/;

  function primaryLang(code) {
    return String(code || "").trim().toLowerCase().split("-")[0] || "";
  }

  function squeezeElongation(text) {
    if (!/([\p{L}])\1{2,}/u.test(text)) return text;
    return text.replace(
      /\b(?:https?:\/\/|www\.)\S+|\b([\p{L}])\1{2,}\b|([\p{L}])\2{2,}/giu,
      (match, wholeWord, repeatedChar) => (wholeWord ? match : repeatedChar ?? match)
    );
  }

  function extractWords(text) {
    const cleaned = String(text || "").replace(URL_RE, " ").replace(MENTION_RE, " ");
    const matches = cleaned.match(WORD_RE) || [];
    return matches
      .map((w) => w.replace(/^['’]+|['’]+$/gu, ""))
      .filter((w) => [...w].length >= 2 || CJK_RE.test(w));
  }

  function isInstagramUiLabel(text) {
    const trimmed = String(text || "").trim();
    return !trimmed || IG_UI_LABEL_RE.test(trimmed);
  }

  function isWorthTranslating(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || trimmed.length > 2000) return false;
    if (TIME_ONLY_RE.test(trimmed) || IG_UI_LABEL_RE.test(trimmed)) return false;
    const words = extractWords(squeezeElongation(trimmed));
    if (words.length === 0) return false;
    if (words.every((w) => UNIVERSAL_SLANG.has(w.toLowerCase()))) return false;
    return true;
  }

  function isEffectivelySame(original, translated) {
    const norm = (s) =>
      String(s || "")
        .normalize("NFC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, "");
    const a = norm(original);
    const b = norm(translated);
    return a.length > 0 && a === b;
  }

  function normalizeDiscordWebhookUrl(raw) {
    if (typeof raw !== "string") return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 300) return null;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (
      parsed.protocol !== "https:" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== "" ||
      !DISCORD_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return null;
    }
    const match = DISCORD_PATH_RE.exec(parsed.pathname);
    if (!match) return null;
    const base = `https://${parsed.hostname.toLowerCase()}/api/webhooks/${match[1]}/${match[2]}`;
    const threadId = parsed.searchParams.get("thread_id");
    return threadId && THREAD_ID_RE.test(threadId) ? `${base}?thread_id=${threadId}` : base;
  }

  function escapeDiscordMarkdown(text) {
    return String(text || "")
      .replace(/[\\*_~`|[\]()<]/g, (ch) => `\\${ch}`)
      .replace(/^(\s*)([>#-])/gm, "$1\\$2")
      .replace(/(https?):(?=\/\/)/gi, "$1\\:");
  }

  const RESERVED_IG_PATHS = new Set([
    "direct", "explore", "reels", "reel", "stories", "p", "tv",
    "accounts", "about", "legal", "api", "graphql", "challenge",
    "session", "emails", "developer", "press", "privacy", "terms"
  ]);

  function extractInstagramHandleFromHref(href) {
    if (typeof href !== "string" || !href.trim()) return null;
    let pathname = href.trim();
    try {
      if (/^https?:\/\//i.test(pathname)) {
        const u = new URL(pathname);
        if (!u.hostname.endsWith("instagram.com")) return null;
        pathname = u.pathname;
      }
    } catch {
      return null;
    }
    const m = /^\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/.exec(pathname);
    if (!m) return null;
    const handle = m[1];
    if (RESERVED_IG_PATHS.has(handle.toLowerCase())) return null;
    return `@${handle}`;
  }

  function stableMediaKey(src) {
    if (typeof src !== "string" || !src.trim()) return null;
    const trimmed = src.trim();
    if (!/^https?:\/\//i.test(trimmed)) return null;
    try {
      const u = new URL(trimmed);
      return u.pathname || null;
    } catch {
      return null;
    }
  }

  function giphyGifUrlFromMedia(src) {
    if (typeof src !== "string") return null;
    const m = /^https:\/\/[^/]*giphy\.com\/media\/(?:[^/]+\/)*([A-Za-z0-9_-]{8,32})\/[^/?#]+\.(?:mp4|webp)(?:[?#].*)?$/i.exec(src.trim());
    return m ? `https://i.giphy.com/media/${m[1]}/giphy.gif` : null;
  }

  function buildDiscordWebhookUrl(normalizedUrl, { wait = false, messageId = null } = {}) {
    const u = new URL(normalizedUrl);
    if (messageId && /^\d{15,25}$/.test(String(messageId))) {
      u.pathname = `${u.pathname.replace(/\/$/, "")}/messages/${messageId}`;
    } else if (wait) {
      u.searchParams.set("wait", "true");
    }
    return u.toString();
  }

  function formatShortTime(ts) {
    if (typeof ts !== "number" || !Number.isFinite(ts)) return "";
    try {
      return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(ts));
    } catch {
      return "";
    }
  }

  function buildDiscordEmbed({
    chatTitle,
    sender,
    own,
    original,
    translated,
    beforeOriginal,
    beforeTranslated,
    edited,
    originalAt,
    editedAt,
    fromLang,
    toLang,
    provider,
    attachmentName
  }) {
    const authorName = own
      ? "You"
      : (sender || chatTitle || "Instagram Direct");

    const hasOriginal = Boolean(original && String(original).trim());
    const hasTranslation = Boolean(translated && String(translated).trim());
    const hasBefore = Boolean(edited && beforeOriginal && String(beforeOriginal).trim());
    const langTag = hasTranslation && fromLang && toLang
      ? `${fromLang.toUpperCase()} → ${toLang.toUpperCase()}`
      : hasTranslation && toLang
        ? toLang.toUpperCase()
        : "";

    let chatContext = "";
    if (own && chatTitle && chatTitle !== "Instagram Direct") {
      chatContext = `To ${chatTitle}`;
    } else if (!own && chatTitle && sender && chatTitle !== sender && chatTitle !== "Instagram Direct") {
      chatContext = chatTitle;
    }

    let editedTag = "";
    if (edited) {
      const origTime = formatShortTime(originalAt);
      editedTag = origTime ? `Edited (orig. ${origTime})` : "Edited";
    }

    const footerText =
      [chatContext, langTag, hasTranslation ? provider : "", editedTag].filter(Boolean).join(" • ") ||
      "InstaTranslate";

    const ts = edited && typeof editedAt === "number"
      ? editedAt
      : (typeof originalAt === "number" ? originalAt : Date.now());

    const embed = {
      author: { name: authorName.slice(0, 256) },
      color: own ? 0x5865f2 : 0xe1306c,
      footer: { text: footerText.slice(0, 2048) },
      timestamp: new Date(ts).toISOString()
    };

    if (hasBefore) {
      const beforeParts = [escapeDiscordMarkdown(beforeOriginal)];
      if (beforeTranslated && String(beforeTranslated).trim()) {
        beforeParts.push(`*${escapeDiscordMarkdown(beforeTranslated)}*`);
      }
      const fields = [
        {
          name: "Before",
          value: beforeParts.join("\n").slice(0, 1024) || "—"
        }
      ];
      if (hasTranslation) {
        fields.push(
          {
            name: "After (Original)",
            value: escapeDiscordMarkdown(original).slice(0, 1024) || "—"
          },
          {
            name: "After (Translation)",
            value: escapeDiscordMarkdown(translated).slice(0, 1024) || "—"
          }
        );
      } else {
        fields.push({
          name: "After",
          value: escapeDiscordMarkdown(original).slice(0, 1024) || "—"
        });
      }
      embed.fields = fields;
    } else if (hasTranslation) {
      embed.fields = [
        {
          name: "Original",
          value: escapeDiscordMarkdown(original).slice(0, 1024) || "—"
        },
        {
          name: "Translation",
          value: escapeDiscordMarkdown(translated).slice(0, 1024) || "—"
        }
      ];
    } else if (hasOriginal) {
      embed.description = escapeDiscordMarkdown(original).slice(0, 4096);
    }

    if (attachmentName) {
      embed.image = { url: `attachment://${attachmentName}` };
    }

    return embed;
  }

  function estimateEmbedChars(embed) {
    let n = (embed.author?.name?.length || 0) + (embed.description?.length || 0) + (embed.footer?.text?.length || 0);
    if (Array.isArray(embed.fields)) {
      for (const f of embed.fields) {
        n += (f.name?.length || 0) + (f.value?.length || 0);
      }
    }
    return n;
  }

  function buildDiscordWebhookPayload(itemOrList) {
    const list = Array.isArray(itemOrList) ? itemOrList : [itemOrList];
    return {
      allowed_mentions: { parse: [] },
      embeds: list.map((item) => buildDiscordEmbed(item || {}))
    };
  }

  // Group chronological webhook items into fast Discord POST chunks:
  // - Consecutive text items batch up to 10 embeds (and <= 5200 chars total, safely under Discord's 6000-char limit)
  // - Image items stay in their own single-item chunk so their file attachment stays in exact chronological order
  function chunkWebhookItems(items, maxEmbeds = 10, maxChars = 5200) {
    const chunks = [];
    let current = [];
    let currentChars = 0;

    const flush = () => {
      if (current.length > 0) {
        chunks.push(current);
        current = [];
        currentChars = 0;
      }
    };

    for (const item of items || []) {
      if (item.imageUrl || item.imageDataUrl) {
        flush();
        chunks.push([item]);
        continue;
      }
      const chars = estimateEmbedChars(buildDiscordEmbed(item));
      if (current.length >= maxEmbeds || (current.length > 0 && currentChars + chars > maxChars)) {
        flush();
      }
      current.push(item);
      currentChars += chars;
    }
    flush();
    return chunks;
  }

  function getChatIdFromUrl(urlString) {
    try {
      const u = new URL(urlString);
      if (!u.hostname.endsWith("instagram.com")) return null;
      const m = /^\/direct\/t\/([^/?#]+)/.exec(u.pathname);
      return m ? m[1] : null;
    } catch {
      return null;
    }
  }

  function isInstagramDirectUrl(urlString) {
    try {
      const u = new URL(urlString);
      return u.hostname.endsWith("instagram.com") && u.pathname.startsWith("/direct");
    } catch {
      return false;
    }
  }

  function fnv1aHash(input) {
    let h = 2166136261;
    const str = String(input || "");
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  }

  function makeWebhookFingerprint({ chatId, own, text, prevText }) {
    const norm = (s) => String(s || "").normalize("NFC").replace(/\s+/g, " ").trim();
    const prev = norm(prevText).slice(0, 48);
    return fnv1aHash(`${chatId || ""}|${own ? "1" : "0"}|${norm(text)}|${prev}`);
  }

  // Watermark catch-up selector:
  // - First time webhook sees a chat (initialized === false): seeds visible messages without blasting old history.
  // - Subsequent visits (initialized === true): sends only messages strictly AFTER the newest already-seen message
  //   (or up to maxItems if the old watermark scrolled off the top after days away).
  function selectCatchUpMessages(items, knownHashes, { initialized = false, maxItems = 40 } = {}) {
    if (!Array.isArray(items) || items.length === 0) {
      return { toSend: [], seedHashes: [] };
    }
    if (!initialized) {
      return { toSend: [], seedHashes: items.map((it) => it.hash) };
    }
    const known = knownHashes instanceof Set ? knownHashes : new Set(knownHashes || []);
    let lastSeenIdx = -1;
    for (let i = 0; i < items.length; i += 1) {
      if (known.has(items[i].hash)) lastSeenIdx = i;
    }
    const missed = lastSeenIdx !== -1 ? items.slice(lastSeenIdx + 1) : items;
    const filtered = missed.filter((it) => !known.has(it.hash));
    return {
      toSend: filtered.slice(-maxItems),
      seedHashes: []
    };
  }

  function pruneWebhookLedger(ledger, maxBytes = 6400) {
    const clean = { v: 1, chats: {} };
    const srcChats = ledger && typeof ledger === "object" && ledger.chats && typeof ledger.chats === "object"
      ? ledger.chats
      : {};
    const entries = Object.entries(srcChats)
      .filter(([id, c]) => typeof id === "string" && id.length > 0 && c && typeof c === "object")
      .sort((a, b) => (Number(b[1].at) || 0) - (Number(a[1].at) || 0))
      .slice(0, 20);

    for (const [id, c] of entries) {
      const hashes = Array.isArray(c.hashes)
        ? [...new Set(c.hashes.filter((h) => typeof h === "string" && h.length <= 16))].slice(-120)
        : [];
      clean.chats[id] = { init: 1, at: Number(c.at) || Date.now(), hashes };
    }

    // Trim oldest hashes/chats if over chrome.storage.sync 8KB single-item safety margin
    while (JSON.stringify(clean).length > maxBytes) {
      const keys = Object.keys(clean.chats);
      if (keys.length === 0) break;
      let trimmed = false;
      for (const k of keys) {
        if (clean.chats[k].hashes.length > 20) {
          clean.chats[k].hashes = clean.chats[k].hashes.slice(-Math.floor(clean.chats[k].hashes.length / 2));
          trimmed = true;
        }
      }
      if (!trimmed) {
        delete clean.chats[keys[keys.length - 1]];
      }
    }
    return clean;
  }

  globalThis.InstaTranslateCore = {
    SUPPORTED_LANGUAGES,
    DEFAULT_SETTINGS,
    primaryLang,
    squeezeElongation,
    extractWords,
    isInstagramUiLabel,
    isWorthTranslating,
    isEffectivelySame,
    normalizeDiscordWebhookUrl,
    buildDiscordWebhookUrl,
    escapeDiscordMarkdown,
    extractInstagramHandleFromHref,
    stableMediaKey,
    giphyGifUrlFromMedia,
    buildDiscordEmbed,
    buildDiscordWebhookPayload,
    chunkWebhookItems,
    fnv1aHash,
    makeWebhookFingerprint,
    selectCatchUpMessages,
    pruneWebhookLedger,
    getChatIdFromUrl,
    isInstagramDirectUrl
  };
})();
