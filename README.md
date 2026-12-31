<p align="center">
  <img src="extension/icons/icon128.png" alt="InstaTranslate logo" width="96" />
</p>

# InstaTranslate

Lightweight, open-source Chromium extension (Manifest V3) for Chrome and Edge that automatically translates Instagram Direct chat messages (1-on-1 and group chats) in place.

## Features
- **Auto-translate on load & live**: Translates existing chat history when you open or refresh `/direct/t/...` and translates incoming messages as they arrive.
- **In-place translation with side icon toggle**: Replaces received message text in place and puts a compact translate toggle icon neatly beside each bubble — on the **right** of received messages and the **left** of your sent messages (click to toggle Original ↔ Translated, or translate something you sent on demand). Native Instagram hover buttons (`☺ ↩ ⋮`) sit cleanly outside the translate icon.
- **Top bar controls**: Translate settings button and Discord Webhook cog button right in the Instagram Direct chat header.
- **Draggable chat divider**: Hover the vertical line between the preview messages sidebar and the active chat to drag and expand the chat pane (stops cleanly past the preview avatars so you can still switch chats; resets on refresh).
- **Direct chats only**: Only activates on `instagram.com/direct/*` — ignores feed, reels, stories, and profiles.
- **Flexible translation providers with automatic fallback**:
  - **Chrome Built-in Translator (Local)** — uses Chrome's on-device `Translator` + `LanguageDetector` APIs when already downloaded.
  - **DeepL** — supports both DeepL Free (`:fx`) and Pro API keys, with automatic fallback to Google Translate → Chrome Local.
  - **Google Translate** — works out of the box with no API key, with fallback to Chrome Local.
- **Discord Webhooks**: Optionally forward live incoming messages to a Discord webhook, showing the **Original** message first and the **Translation** underneath.

## Install (Unpacked)
1. Clone or download this repository.
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `extension/` folder.
5. Open Instagram Direct (`https://www.instagram.com/direct/inbox/`) — use the chat top bar icons or the **InstaTranslate** toolbar popup to configure your target language, provider, and optional Discord webhook.

## Development & Tests
```bash
node --test tests/test_core.mjs
```

## License
MIT — see [LICENSE](LICENSE).
