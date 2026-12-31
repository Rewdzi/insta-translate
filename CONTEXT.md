# InstaTranslate Workspace Contract

## Purpose
Build and maintain a minimal, zero-dependency, open-source Chromium MV3 extension (`extension/`) that auto-translates Instagram Direct (`/direct/*`) chat messages on load and as new messages arrive.

## Architecture
- **Scope**: Only runs on `https://www.instagram.com/direct/*` (1-on-1 and group chats). Ignores feed, stories, reels, and profiles.
- **UI**: Replaces message text in-place with the translation and attaches a compact `Original` / `Translated` toggle pill per message.
- **Translation Providers & Fallback**:
  1. **Chrome Built-in Translator** (`globalThis.Translator` + `globalThis.LanguageDetector`, on-device downloaded models)
  2. **DeepL API** (Free `api-free.deepl.com` or Pro `api.deepl.com`, user-supplied key)
  3. **Google Translate** (`translate.googleapis.com/translate_a/single`, no key required)
  - Supports user-selected primary provider with automatic fallback chain.
- **Webhooks**: Optional Discord webhook forwarding for newly arriving messages, sending the original message first and the translation underneath.

## Check
- `node --test tests/test_core.mjs` passes.
- `python -I _tools/links.py` passes with zero broken links.
- `extension/manifest.json` is valid MV3 JSON and all referenced files exist.
