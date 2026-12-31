# Privacy Policy — InstaTranslate

Last updated: January 1, 2027

InstaTranslate is an open-source browser extension that runs locally in your browser. The developer does **not** operate any backend server, analytics service, or database, and does **not** collect, store, sell, or share your personal data.

## What Data the Extension Processes
- **Instagram Direct messages & media**: Read locally on `https://www.instagram.com/direct/*` solely to translate chat messages in place and, if you explicitly enable Discord Webhooks, forward messages and chat media to the Discord webhook URL you provide.
- **Settings & deduplication ledger**: Your preferences (target language, translator choice, optional DeepL API key, optional Discord webhook URL) are stored locally in your browser via `chrome.storage.local`. A compact list of one-way hashed message fingerprints (not readable message text) is stored in `chrome.storage.local` and `chrome.storage.sync` to prevent duplicate webhook posts across refreshes and synced devices.

## Third-Party Services (Only When Used)
Depending on your settings, message text or chat media may be sent directly from your browser to:
- **Chrome Built-in Translator** (runs 100% locally on your device — no network call).
- **Google Translate** (`translate.googleapis.com`) — used when Google or Auto fallback is selected.
- **DeepL API** (`api-free.deepl.com` / `api.deepl.com`) — used only if you select DeepL and supply your own DeepL API key.
- **Discord Webhooks** (`discord.com/api/webhooks/*`) — used only if you enable webhooks and enter your own Discord webhook URL.

## Permissions Used
- `storage`: Saves settings and hashed webhook deduplication fingerprints.
- `instagram.com`, `cdninstagram.com`, `fbcdn.net`, `giphy.com`, `tenor.com`: Translates Instagram Direct messages and downloads chat photos/GIFs when image webhook forwarding is enabled.
- `translate.googleapis.com`, `api-free.deepl.com`, `api.deepl.com`, `discord.com`: Sends translation requests and optional Discord webhook posts directly from your browser.

## Contact
Source code and issue tracker: https://github.com/Rewdzi/insta-translate
