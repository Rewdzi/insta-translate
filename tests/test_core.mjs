import test from "node:test";
import assert from "node:assert/strict";
import "../extension/core.js";

const Core = globalThis.InstaTranslateCore;

test("isWorthTranslating filters slang, urls, mentions, emoji, timestamps", () => {
  assert.equal(Core.isWorthTranslating("ok"), false);
  assert.equal(Core.isWorthTranslating("lol lmao haha"), false);
  assert.equal(Core.isWorthTranslating("https://instagram.com/p/123"), false);
  assert.equal(Core.isWorthTranslating("@username"), false);
  assert.equal(Core.isWorthTranslating("😂😂😂"), false);
  assert.equal(Core.isWorthTranslating("3:42 PM"), false);
  assert.equal(Core.isWorthTranslating("14:05"), false);
  assert.equal(Core.isWorthTranslating("Hola, ¿cómo estás?"), true);
  assert.equal(Core.isWorthTranslating("holaaaa amigo"), true);
});

test("squeezeElongation collapses repeated letters while keeping URLs", () => {
  assert.equal(Core.squeezeElongation("holaaaa"), "hola");
  assert.equal(Core.squeezeElongation("https://example.com/aaaa"), "https://example.com/aaaa");
});

test("normalizeDiscordWebhookUrl validates Discord URLs and thread_id", () => {
  const valid = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456";
  assert.equal(Core.normalizeDiscordWebhookUrl(valid), valid);
  assert.equal(
    Core.normalizeDiscordWebhookUrl(`${valid}?thread_id=987654321098765432`),
    `${valid}?thread_id=987654321098765432`
  );
  assert.equal(Core.normalizeDiscordWebhookUrl("https://evil.com/api/webhooks/123/abc"), null);
  assert.equal(Core.normalizeDiscordWebhookUrl("http://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456"), null);
});

test("buildDiscordWebhookPayload formats @username vs You with optional translation", () => {
  const received = Core.buildDiscordWebhookPayload({
    chatTitle: "@carlos_ig",
    sender: "@carlos_ig",
    own: false,
    original: "Hola amigo",
    translated: "Hello friend",
    fromLang: "es",
    toLang: "en",
    provider: "DeepL"
  });
  assert.equal(received.embeds.length, 1);
  assert.equal(received.embeds[0].author.name, "@carlos_ig");
  assert.equal(received.embeds[0].color, 0xe1306c);
  assert.equal(received.embeds[0].fields[0].name, "Original");
  assert.equal(received.embeds[0].fields[0].value, "Hola amigo");
  assert.equal(received.embeds[0].fields[1].name, "Translation");
  assert.equal(received.embeds[0].fields[1].value, "Hello friend");

  const ownEnglish = Core.buildDiscordWebhookPayload({
    chatTitle: "@carlos_ig",
    sender: "You",
    own: true,
    original: "Have a good night",
    translated: null
  });
  assert.equal(ownEnglish.embeds[0].author.name, "You");
  assert.equal(ownEnglish.embeds[0].color, 0x5865f2);
  assert.equal(ownEnglish.embeds[0].description, "Have a good night");
  assert.equal(ownEnglish.embeds[0].fields, undefined);
  assert.equal(ownEnglish.embeds[0].footer.text, "To @carlos_ig");
});

test("extractInstagramHandleFromHref extracts @username and skips reserved paths", () => {
  assert.equal(Core.extractInstagramHandleFromHref("/jazmin_mel/"), "@jazmin_mel");
  assert.equal(Core.extractInstagramHandleFromHref("https://www.instagram.com/user.123/"), "@user.123");
  assert.equal(Core.extractInstagramHandleFromHref("/direct/t/12345/"), null);
  assert.equal(Core.extractInstagramHandleFromHref("/explore/"), null);
  assert.equal(Core.extractInstagramHandleFromHref("/reels/"), null);
});

test("Instagram Direct URL helpers", () => {
  assert.equal(Core.isInstagramDirectUrl("https://www.instagram.com/direct/t/178412345/"), true);
  assert.equal(Core.isInstagramDirectUrl("https://www.instagram.com/explore/"), false);
  assert.equal(Core.getChatIdFromUrl("https://www.instagram.com/direct/t/178412345/"), "178412345");
});

test("selectCatchUpMessages seeds first-time chat without spamming, then catches up missed messages in order", () => {
  const items = [
    { hash: "h1", text: "old 1" },
    { hash: "h2", text: "old 2" },
    { hash: "h3", text: "missed 1" },
    { hash: "h4", text: "missed 2" }
  ];

  // First time webhook sees chat -> seeds without sending
  const first = Core.selectCatchUpMessages(items.slice(0, 2), [], { initialized: false });
  assert.equal(first.toSend.length, 0);
  assert.deepEqual(first.seedHashes, ["h1", "h2"]);

  // Reopen 3 days later -> sends only messages after h2 in chronological order
  const later = Core.selectCatchUpMessages(items, ["h1", "h2"], { initialized: true });
  assert.deepEqual(later.toSend.map((x) => x.hash), ["h3", "h4"]);

  // If old watermark scrolled completely off screen -> sends loaded missed messages capped by maxItems
  const scrolled = Core.selectCatchUpMessages(
    [{ hash: "h9" }, { hash: "h10" }, { hash: "h11" }],
    ["h1", "h2"],
    { initialized: true, maxItems: 2 }
  );
  assert.deepEqual(scrolled.toSend.map((x) => x.hash), ["h10", "h11"]);
});

test("makeWebhookFingerprint distinguishes repeated identical words via preceding message", () => {
  const mon = Core.makeWebhookFingerprint({ chatId: "123", own: false, text: "Hola", prevText: "nos vemos" });
  const thu = Core.makeWebhookFingerprint({ chatId: "123", own: false, text: "Hola", prevText: "ya llegue" });
  const same = Core.makeWebhookFingerprint({ chatId: "123", own: false, text: "Hola", prevText: "nos vemos" });
  assert.equal(mon, same);
  assert.notEqual(mon, thu);
});

test("pruneWebhookLedger stays strictly under chrome.storage.sync 8KB item limit", () => {
  const big = { v: 1, chats: {} };
  for (let c = 0; c < 30; c += 1) {
    big.chats[`chat_${c}`] = {
      init: 1,
      at: 1000 + c,
      hashes: Array.from({ length: 150 }, (_, i) => `h${c}_${i}`)
    };
  }
  const pruned = Core.pruneWebhookLedger(big, 6400);
  assert.ok(JSON.stringify(pruned).length <= 6400);
});

test("stableMediaKey strips rotating CDN query params and ignores blob URLs", () => {
  const url1 = "https://scontent.cdninstagram.com/v/t51.2885-15/12345_n.jpg?stp=dst-jpg&oh=aaa&oe=111";
  const url2 = "https://scontent.cdninstagram.com/v/t51.2885-15/12345_n.jpg?stp=dst-jpg&oh=bbb&oe=222";
  assert.equal(Core.stableMediaKey(url1), Core.stableMediaKey(url2));
  assert.equal(Core.stableMediaKey("blob:https://www.instagram.com/abcd-1234"), null);
});

test("buildDiscordWebhookPayload embeds image file attachment cleanly without dummy text", () => {
  const payload = Core.buildDiscordWebhookPayload({
    chatTitle: "@jazmin_mel",
    sender: "You",
    own: true,
    original: "",
    translated: null,
    attachmentName: "image.jpg"
  });
  assert.equal(payload.embeds[0].author.name, "You");
  assert.equal(payload.embeds[0].image.url, "attachment://image.jpg");
  assert.equal(payload.embeds[0].description, undefined);
  assert.equal(payload.embeds[0].fields, undefined);
});

test("chunkWebhookItems batches up to 10 text embeds while keeping images in chronological order", () => {
  const items = [
    { hash: "1", sender: "@a", own: false, original: "msg 1" },
    { hash: "2", sender: "You", own: true, original: "msg 2" },
    { hash: "3", sender: "@a", own: false, original: "", imageUrl: "https://cdn.example/a.jpg" },
    { hash: "4", sender: "You", own: true, original: "msg 4" },
    { hash: "5", sender: "@a", own: false, original: "msg 5" }
  ];
  const chunks = Core.chunkWebhookItems(items, 10, 5200);
  assert.equal(chunks.length, 3);
  assert.deepEqual(chunks[0].map((x) => x.hash), ["1", "2"]);
  assert.deepEqual(chunks[1].map((x) => x.hash), ["3"]);
  assert.deepEqual(chunks[2].map((x) => x.hash), ["4", "5"]);

  // 12 text messages split cleanly into [10, 2]
  const twelve = Array.from({ length: 12 }, (_, i) => ({ hash: `m${i}`, sender: "You", own: true, original: `hi ${i}` }));
  const split = Core.chunkWebhookItems(twelve, 10, 5200);
  assert.equal(split.length, 2);
  assert.equal(split[0].length, 10);
  assert.equal(split[1].length, 2);
});

test("giphyGifUrlFromMedia extracts animated GIF URL from GIPHY mp4/webp URLs", () => {
  assert.equal(
    Core.giphyGifUrlFromMedia("https://media2.giphy.com/media/v1.Y2lkPTc5/3o7TKSjRrfIPjeiVyM/giphy.mp4"),
    "https://i.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif"
  );
  assert.equal(
    Core.giphyGifUrlFromMedia("https://media4.giphy.com/media/l0MYt5jPR6QX5pnqM/200w.webp?cid=123"),
    "https://i.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif"
  );
  assert.equal(Core.giphyGifUrlFromMedia("https://scontent.cdninstagram.com/v/photo.jpg"), null);
});

test("isInstagramUiLabel filters Instagram banners like Editing message and Replying to", () => {
  assert.equal(Core.isInstagramUiLabel("Editing message"), true);
  assert.equal(Core.isInstagramUiLabel("Edited"), true);
  assert.equal(Core.isInstagramUiLabel("Replying to @user"), true);
  assert.equal(Core.isInstagramUiLabel("Seen 2m ago"), true);
  assert.equal(Core.isInstagramUiLabel("Hola amigo"), false);
});

test("buildDiscordEmbed formats edited Before/After fields with original + edit timestamps", () => {
  const origTs = Date.UTC(2027, 0, 1, 10, 32, 0);
  const editTs = Date.UTC(2027, 0, 1, 10, 35, 0);

  const editedOwn = Core.buildDiscordEmbed({
    chatTitle: "@spacegirl7_7_7",
    sender: "You",
    own: true,
    beforeOriginal: "See you at 5",
    original: "See you at 6",
    edited: true,
    originalAt: origTs,
    editedAt: editTs
  });
  assert.equal(editedOwn.author.name, "You");
  assert.equal(editedOwn.fields[0].name, "Before");
  assert.equal(editedOwn.fields[0].value, "See you at 5");
  assert.equal(editedOwn.fields[1].name, "After");
  assert.equal(editedOwn.fields[1].value, "See you at 6");
  assert.match(editedOwn.footer.text, /Edited \(orig\./);
  assert.equal(editedOwn.timestamp, new Date(editTs).toISOString());

  const editedTranslated = Core.buildDiscordEmbed({
    chatTitle: "@spacegirl7_7_7",
    sender: "@spacegirl7_7_7",
    own: false,
    beforeOriginal: "Nos vemos a las 5",
    beforeTranslated: "See you at 5",
    original: "Nos vemos a las 6",
    translated: "See you at 6",
    fromLang: "es",
    toLang: "en",
    provider: "Google Translate",
    edited: true,
    originalAt: origTs,
    editedAt: editTs
  });
  assert.equal(editedTranslated.fields.length, 3);
  assert.equal(editedTranslated.fields[0].name, "Before");
  assert.match(editedTranslated.fields[0].value, /Nos vemos a las 5/);
  assert.match(editedTranslated.fields[0].value, /\*See you at 5\*/);
  assert.equal(editedTranslated.fields[1].name, "After (Original)");
  assert.equal(editedTranslated.fields[2].name, "After (Translation)");
  assert.match(editedTranslated.footer.text, /Edited \(orig\./);
});

test("buildDiscordWebhookUrl handles wait=true and PATCH /messages/<id> with thread_id", () => {
  const base = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456?thread_id=987654321098765432";
  assert.equal(
    Core.buildDiscordWebhookUrl(base, { wait: true }),
    "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456?thread_id=987654321098765432&wait=true"
  );
  assert.equal(
    Core.buildDiscordWebhookUrl(base, { messageId: "555555555555555555" }),
    "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456/messages/555555555555555555?thread_id=987654321098765432"
  );
});
