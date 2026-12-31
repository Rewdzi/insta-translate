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

test("buildDiscordWebhookPayload puts Original first and Translation underneath", () => {
  const payload = Core.buildDiscordWebhookPayload({
    chatTitle: "Carlos",
    sender: "",
    original: "Hola amigo",
    translated: "Hello friend",
    fromLang: "es",
    toLang: "en",
    provider: "DeepL"
  });
  assert.equal(payload.embeds.length, 1);
  assert.equal(payload.embeds[0].fields[0].name, "Original");
  assert.equal(payload.embeds[0].fields[0].value, "Hola amigo");
  assert.equal(payload.embeds[0].fields[1].name, "Translation");
  assert.equal(payload.embeds[0].fields[1].value, "Hello friend");
});

test("Instagram Direct URL helpers", () => {
  assert.equal(Core.isInstagramDirectUrl("https://www.instagram.com/direct/t/178412345/"), true);
  assert.equal(Core.isInstagramDirectUrl("https://www.instagram.com/explore/"), false);
  assert.equal(Core.getChatIdFromUrl("https://www.instagram.com/direct/t/178412345/"), "178412345");
});
