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
    webhookChatId: ""
  };

  const URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
  const MENTION_RE = /@[\p{L}\p{N}_.]+/gu;
  const WORD_RE = /[\p{L}\p{M}'’]+/gu;
  const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const TIME_ONLY_RE = /^\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?$/i;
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

  function isWorthTranslating(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || trimmed.length > 2000) return false;
    if (TIME_ONLY_RE.test(trimmed)) return false;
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

  function buildDiscordWebhookPayload({ chatTitle, sender, original, translated, fromLang, toLang, provider }) {
    const header = [chatTitle, sender].filter(Boolean).join(" • ") || "Instagram Direct";
    const langTag = fromLang && toLang ? `${fromLang.toUpperCase()} → ${toLang.toUpperCase()}` : (toLang || "").toUpperCase();
    const footerText = [langTag, provider].filter(Boolean).join(" • ") || "InstaTranslate";

    return {
      allowed_mentions: { parse: [] },
      embeds: [
        {
          author: { name: header.slice(0, 256) },
          color: 0xe1306c,
          fields: [
            {
              name: "Original",
              value: escapeDiscordMarkdown(original).slice(0, 1024) || "—"
            },
            {
              name: "Translation",
              value: escapeDiscordMarkdown(translated).slice(0, 1024) || "—"
            }
          ],
          footer: { text: footerText.slice(0, 2048) },
          timestamp: new Date().toISOString()
        }
      ]
    };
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

  globalThis.InstaTranslateCore = {
    SUPPORTED_LANGUAGES,
    DEFAULT_SETTINGS,
    primaryLang,
    squeezeElongation,
    extractWords,
    isWorthTranslating,
    isEffectivelySame,
    normalizeDiscordWebhookUrl,
    escapeDiscordMarkdown,
    buildDiscordWebhookPayload,
    getChatIdFromUrl,
    isInstagramDirectUrl
  };
})();
