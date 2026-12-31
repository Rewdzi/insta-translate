# Extension Source Contract

## Inputs
- [../CONTEXT.md](../CONTEXT.md)

## Files
- `manifest.json`: Chrome MV3 manifest.
- `core.js`: Pure helpers (chat text filtering, slang/elongation normalization, Discord webhook URL validation & payload builder).
- `background.js`: MV3 service worker handling DeepL/Google Translate fetches, provider fallback, and Discord webhook POSTs.
- `ui.js`: Session-only draggable split-pane resizer and BetterBLOX-style top-bar Translate & Discord Webhook popovers.
- `content.js` & `content.css`: Instagram `/direct/*` DOM observer, on-device Chrome Translator integration, in-place message replacement, and BetterBLOX translate icon toggle.
- `popup.html`, `popup.css`, `popup.js`: Settings UI (enable toggle, target language, provider & DeepL API key, Discord webhook config & test button).
- `icons/`: Extension PNG icons (`16`, `48`, `128`).

## Check
- Load `extension/` unpacked in `chrome://extensions` with zero manifest or console errors.
- `node --test tests/test_core.mjs` passes.
