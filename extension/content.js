(() => {
  "use strict";

  const Core = globalThis.InstaTranslateCore;
  const UI = globalThis.InstaTranslateUI;
  if (!Core) return;

  const SVG_NS = "http://www.w3.org/2000/svg";
  const LEDGER_KEY = "it_wh_ledger_v1";
  const BACKUP_DELAY_MS = 15000;

  let settings = { ...Core.DEFAULT_SETTINGS };
  let currentUrl = location.href;
  let currentChatId = Core.getChatIdFromUrl(location.href);
  let detectedPeerLang = null;

  let processedNodes = new WeakMap();
  let rowMessageMeta = new WeakMap();
  let stateByButton = new WeakMap();
  const discordRefsByHash = new Map();
  const inFlightWebhookHashes = new Set();
  const localTranslators = new Map();
  let localDetectorPromise = null;
  let localDetectorCheckedAt = 0;
  let webhookSyncBusy = false;
  let webhookSyncPending = false;
  const visitedChatsThisSession = new Set();
  let ledgerWriteChain = Promise.resolve();

  const stats = {
    chatFound: false,
    candidatesFound: 0,
    translatedCount: 0,
    lastProvider: "",
    lastError: "",
    webhookSentCount: 0,
    webhookStatus: ""
  };

  function withTimeout(promise, ms = 4000) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))
    ]);
  }

  // --- Chrome Built-in On-Device Translator (Local, only when already downloaded) ---
  async function getLocalDetector() {
    if (typeof globalThis.LanguageDetector?.availability !== "function") return null;
    if (!localDetectorPromise) {
      // Avoid re-checking unavailable/not-downloaded local detector on every single message
      if (Date.now() - localDetectorCheckedAt < 60000) return null;
      localDetectorCheckedAt = Date.now();
      localDetectorPromise = (async () => {
        try {
          const avail = await withTimeout(globalThis.LanguageDetector.availability(), 1500);
          if (avail !== "available") {
            localDetectorPromise = null;
            return null;
          }
          return await withTimeout(globalThis.LanguageDetector.create(), 3500);
        } catch {
          localDetectorPromise = null;
          return null;
        }
      })();
    }
    return localDetectorPromise;
  }

  async function translateWithLocal(text, targetLang) {
    if (typeof globalThis.Translator?.availability !== "function") {
      return { ok: false, reason: "local-unavailable" };
    }
    try {
      const detector = await getLocalDetector();
      if (!detector) return { ok: false, reason: "local-not-downloaded" };

      const results = await withTimeout(detector.detect(Core.squeezeElongation(text)), 3000);
      const top = results?.[0];
      if (!top || !top.detectedLanguage || top.detectedLanguage === "und") {
        return { ok: false, reason: "undetected" };
      }

      const src = Core.primaryLang(top.detectedLanguage);
      if (src === Core.primaryLang(targetLang)) {
        if ((top.confidence ?? 0) >= 0.78) {
          return { ok: false, reason: "same", from: src };
        }
        return { ok: false, reason: "low-confidence" };
      }

      const pairKey = `${src}->${targetLang}`;
      let translatorPromise = localTranslators.get(pairKey);
      if (!translatorPromise) {
        translatorPromise = (async () => {
          const avail = await withTimeout(
            globalThis.Translator.availability({ sourceLanguage: src, targetLanguage: targetLang }),
            2000
          );
          if (avail !== "available") return null;
          return await withTimeout(
            globalThis.Translator.create({ sourceLanguage: src, targetLanguage: targetLang }),
            4000
          );
        })().catch(() => {
          localTranslators.delete(pairKey);
          return null;
        });
        localTranslators.set(pairKey, translatorPromise);
      }

      const translator = await translatorPromise;
      if (!translator) {
        localTranslators.delete(pairKey);
        return { ok: false, reason: "local-not-downloaded" };
      }

      const translated = String(await withTimeout(translator.translate(text), 4000)).trim();
      if (!translated || Core.isEffectivelySame(text, translated)) {
        return { ok: false, reason: "same", from: src };
      }
      return { ok: true, text: translated, from: src, provider: "Chrome Local" };
    } catch {
      return { ok: false, reason: "local-error" };
    }
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, reason: "runtime-error", error: chrome.runtime.lastError.message });
            return;
          }
          resolve(res || { ok: false, reason: "empty" });
        });
      } catch (err) {
        resolve({ ok: false, reason: "runtime-error", error: String(err?.message || err) });
      }
    });
  }

  async function translateMessage(text, overrideTargetLang = null) {
    const targetLang = overrideTargetLang || settings.targetLang || "en";
    const provider = settings.provider || "auto";

    if (provider === "auto" || provider === "local") {
      const localRes = await translateWithLocal(text, targetLang);
      if (localRes.ok || localRes.reason === "same") return localRes;
      return sendRuntimeMessage({
        type: "IT_TRANSLATE",
        payload: { text, targetLang, provider: "google", deeplApiKey: "" }
      });
    }

    if (provider === "deepl") {
      const bgRes = await sendRuntimeMessage({
        type: "IT_TRANSLATE",
        payload: {
          text,
          targetLang,
          provider: "deepl",
          deeplApiKey: settings.deeplApiKey || ""
        }
      });
      if (bgRes.ok || bgRes.reason === "same") return bgRes;
      return translateWithLocal(text, targetLang);
    }

    const googleRes = await sendRuntimeMessage({
      type: "IT_TRANSLATE",
      payload: { text, targetLang, provider: "google", deeplApiKey: "" }
    });
    if (googleRes.ok || googleRes.reason === "same") return googleRes;
    return translateWithLocal(text, targetLang);
  }

  // --- BetterBLOX Translate Key SVG Icon ---
  function createTranslateIconSvg() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "18");
    svg.setAttribute("height", "18");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    const paths = [
      {
        cls: "it-translate-key__bubble",
        d: "M4 2h7a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H7.2L4.6 13.7v-2.2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"
      },
      {
        cls: "it-translate-key__glyph",
        d: "M7.5 3.5v1M5 4.9h5M5.7 6.4c.8 1.8 2.2 2.9 3.9 3.4M9.3 6.4c-.8 1.8-2.2 2.9-3.9 3.4"
      },
      {
        cls: "it-translate-key__bubble",
        d: "M13 12.2h6.6V10l2.4 2.4v7.1a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2v-5.3a2 2 0 0 1 2-2z"
      },
      {
        cls: "it-translate-key__glyph",
        d: "M14.2 19.6l2.3-5.6 2.3 5.6M15 17.7h3"
      },
      {
        cls: "",
        d: "M15.6 3.2a5 5 0 0 1 4.9 4.4M17 1.9l-1.4 1.3 1.4 1.3M3.4 15a5 5 0 0 0 4.9 5.2M6.9 18.9l1.4 1.3-1.4 1.3"
      }
    ];

    for (const p of paths) {
      const path = document.createElementNS(SVG_NS, "path");
      if (p.cls) path.setAttribute("class", p.cls);
      path.setAttribute("d", p.d);
      svg.appendChild(path);
    }
    return svg;
  }

  // --- Instagram Direct DOM Discovery ---
  function findChatContainer() {
    const grids = Array.from(document.querySelectorAll('div[role="grid"]')).filter((g) => {
      const rect = g.getBoundingClientRect();
      return rect.width > 200 && rect.height > 150 && g.querySelector('div[role="row"]');
    });
    if (grids.length > 0) {
      grids.sort((a, b) => {
        const aLabel = (a.getAttribute("aria-label") || "").toLowerCase();
        const bLabel = (b.getAttribute("aria-label") || "").toLowerCase();
        const aMsg = aLabel.includes("message") || aLabel.includes("conversation") ? 1 : 0;
        const bMsg = bLabel.includes("message") || bLabel.includes("conversation") ? 1 : 0;
        if (aMsg !== bMsg) return bMsg - aMsg;
        return b.getBoundingClientRect().right - a.getBoundingClientRect().right;
      });
      return grids[0];
    }

    const composer = document.querySelector(
      'div[contenteditable="true"][role="textbox"], div[aria-label="Message"][contenteditable="true"]'
    );
    if (composer) {
      let node = composer.parentElement;
      while (node && node !== document.body) {
        if (node.querySelector("nav")) break;
        if (node.querySelector('div[role="row"]') || node.querySelectorAll('div[dir="auto"]').length >= 2) {
          return node;
        }
        node = node.parentElement;
      }
    }

    return null;
  }

  function extractHandleFromAlt(alt) {
    if (!alt) return null;
    const m = /^([A-Za-z0-9._]{1,30})(?:'s|’s)?\s+profile\s+picture/i.exec(alt.trim());
    if (m) return `@${m[1]}`;
    return null;
  }

  function findChatPaneRoot(chatContainer) {
    if (!chatContainer) return document.querySelector('div[role="main"]') || document.body;
    let cur = chatContainer;
    while (cur && cur.parentElement && cur.parentElement !== document.body) {
      const pr = cur.parentElement.getBoundingClientRect();
      const cr = cur.getBoundingClientRect();
      // Stop right before the horizontal split container that includes the left inbox sidebar
      if (pr.width > cr.width + 140) return cur;
      cur = cur.parentElement;
    }
    return cur || chatContainer;
  }

  function getChatPeerLabel(chatContainer) {
    const pane = findChatPaneRoot(chatContainer);
    const paneRect = pane.getBoundingClientRect();
    const headerMaxY = paneRect.top + 100;

    // 1. Best: profile link in the chat top bar (<a href="/username/">)
    for (const a of pane.querySelectorAll("a[href]")) {
      const r = a.getBoundingClientRect();
      if (r.height === 0 || r.top > headerMaxY) continue;
      const handle = Core.extractInstagramHandleFromHref(a.getAttribute("href"));
      if (handle) return handle;
    }

    // 2. Fallback: avatar img alt text in the chat top bar
    for (const img of pane.querySelectorAll("img[alt]")) {
      const r = img.getBoundingClientRect();
      if (r.height === 0 || r.top > headerMaxY) continue;
      const handle = extractHandleFromAlt(img.getAttribute("alt"));
      if (handle) return handle;
    }

    // 3. Fallback: visible title text in the chat top bar (skipping "Active ..." status)
    for (const node of pane.querySelectorAll("h1, h2, h3, span[dir='auto']")) {
      if (node.closest(".it-header-controls")) continue;
      const r = node.getBoundingClientRect();
      if (r.height === 0 || r.top > headerMaxY || r.left > paneRect.left + paneRect.width * 0.7) continue;
      const txt = node.textContent?.trim() || "";
      if (!txt || txt.length > 60 || /^active\b/i.test(txt)) continue;
      return txt;
    }

    return "Instagram Direct";
  }

  function getRowSenderLabel(el, chatContainer) {
    const row = el.closest('div[role="row"]');
    if (row) {
      // Group chat / per-row profile link
      for (const a of row.querySelectorAll("a[href]")) {
        if (el.contains(a)) continue;
        const handle = Core.extractInstagramHandleFromHref(a.getAttribute("href"));
        if (handle) return handle;
      }
      // Per-row avatar alt text
      for (const img of row.querySelectorAll("img[alt]")) {
        if (el.contains(img)) continue;
        const handle = extractHandleFromAlt(img.getAttribute("alt"));
        if (handle) return handle;
      }
    }
    return getChatPeerLabel(chatContainer);
  }

  function isCandidateMessageNode(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (
      el.closest(
        ".it-translate-key, [contenteditable='true'], [role='textbox'], [role='dialog'], [role='alert'], [role='status'], form, nav, header, footer, button, a, time, [role='heading'], [aria-hidden='true']"
      )
    ) {
      return false;
    }
    if (/^H[1-6]$/.test(el.tagName)) return false;
    if (el.querySelector('[dir="auto"]')) return false;
    if (el.closest('div[role="list"][aria-label]')) return false;
    const text = el.textContent?.trim() || "";
    if (!text || Core.isInstagramUiLabel(text)) return false;
    return true;
  }

  function findMessageNodes(container) {
    if (!container) return [];
    const out = [];
    const seen = new Set();

    const rows = container.querySelectorAll('div[role="row"]');
    const roots = rows.length > 0 ? Array.from(rows) : [container];

    for (const root of roots) {
      const candidates = root.querySelectorAll('div[dir="auto"], span[dir="auto"]');
      for (const el of candidates) {
        if (!seen.has(el) && isCandidateMessageNode(el)) {
          seen.add(el);
          out.push(el);
        }
      }
    }
    return out;
  }

  function isVisibleBackground(bg) {
    if (!bg || bg === "transparent") return false;
    const m = /rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*([\d.]+))?\s*\)/.exec(bg);
    if (!m) return true;
    return m[1] === undefined || parseFloat(m[1]) > 0.05;
  }

  function hasBubbleSurface(style) {
    if (isVisibleBackground(style.backgroundColor)) return true;
    if (style.backgroundImage && style.backgroundImage !== "none") return true;
    if ((parseFloat(style.borderTopWidth) || 0) >= 1 && style.borderTopStyle !== "none") return true;
    return false;
  }

  function maxCornerRadius(style) {
    return Math.max(
      parseFloat(style.borderTopLeftRadius) || 0,
      parseFloat(style.borderTopRightRadius) || 0,
      parseFloat(style.borderBottomLeftRadius) || 0,
      parseFloat(style.borderBottomRightRadius) || 0
    );
  }

  function findBubbleHost(el, chatContainer) {
    const chatRect = chatContainer.getBoundingClientRect();
    const maxBubbleWidth = chatRect.width * 0.85;
    let best = null;
    let cur = el;
    let depth = 0;

    while (cur && cur !== chatContainer && depth < 7) {
      if (cur.getAttribute("role") === "row") break;
      const rect = cur.getBoundingClientRect();
      if (rect.width > maxBubbleWidth) break;
      const style = getComputedStyle(cur);
      if (maxCornerRadius(style) >= 6 && hasBubbleSurface(style)) {
        best = cur;
      }
      cur = cur.parentElement;
      depth += 1;
    }

    return best || el;
  }

  function detectIsOwnMessage(bubbleEl, chatContainer) {
    const chatRect = chatContainer.getBoundingClientRect();
    const bubbleRect = bubbleEl.getBoundingClientRect();
    if (chatRect.width <= 0 || bubbleRect.width <= 0) return false;
    const leftGap = bubbleRect.left - chatRect.left;
    const rightGap = chatRect.right - bubbleRect.right;
    // Sent messages hug the right side; received messages hug the left side
    return rightGap + 12 < leftGap;
  }

  function findHoverToolbarForRow(row, anchor, btn, own) {
    if (!row) return null;
    const anchorRect = anchor.getBoundingClientRect();
    const anchorMidX = anchorRect.left + anchorRect.width * 0.5;
    const actionBtns = Array.from(row.querySelectorAll('button, [role="button"]')).filter((b) => {
      if (b === btn || b.classList.contains("it-translate-key")) return false;
      if (anchor.contains(b)) return false;
      const r = b.getBoundingClientRect();
      if (!(r.width > 12 && r.width <= 48 && r.height > 12 && r.height <= 48)) return false;
      // Only match hover icons on the message's gutter side (never the left-side sender avatar!)
      return own ? r.right <= anchorMidX : r.left >= anchorMidX;
    });
    if (actionBtns.length === 0) return null;

    // Walk up from the first hover button to find the compact toolbar container holding them
    // without climbing into anything that contains the bubble anchor or our translate button.
    let toolbar = actionBtns[0];
    while (toolbar.parentElement && toolbar.parentElement !== row) {
      const parent = toolbar.parentElement;
      if (parent.contains(anchor) || parent.contains(btn)) break;
      const pr = parent.getBoundingClientRect();
      if (pr.width > 220 || pr.height > 64) break;
      toolbar = parent;
    }
    return toolbar;
  }

  function nudgeHoverToolbarOutside(state) {
    const { btn, slot, own } = state;
    if (!btn?.isConnected || !slot?.anchor?.isConnected) return;
    const row = slot.anchor.closest('div[role="row"]');
    const toolbar = findHoverToolbarForRow(row, slot.anchor, btn, own);
    if (!toolbar) return;

    const btnRect = btn.getBoundingClientRect();
    const barRect = toolbar.getBoundingClientRect();
    if (btnRect.width === 0 || barRect.width === 0) return;

    // Only adjust if vertically overlapping the translate icon's band
    if (barRect.bottom < btnRect.top - 8 || barRect.top > btnRect.bottom + 8) return;

    const currentShift = Number(toolbar.dataset.itShift || 0);
    const naturalLeft = barRect.left - currentShift;
    const naturalRight = barRect.right - currentShift;

    if (!own) {
      // Received: toolbar must sit to the RIGHT of btn
      if (naturalLeft < btnRect.right + 4) {
        const shift = Math.ceil(btnRect.right + 4 - naturalLeft);
        if (shift !== currentShift) {
          toolbar.style.translate = `${shift}px 0`;
          toolbar.dataset.itShift = String(shift);
        }
      } else if (currentShift !== 0) {
        toolbar.style.translate = "";
        delete toolbar.dataset.itShift;
      }
    } else {
      // Sent: toolbar must sit to the LEFT of btn
      if (naturalRight > btnRect.left - 4) {
        const shift = -Math.ceil(naturalRight - (btnRect.left - 4));
        if (shift !== currentShift) {
          toolbar.style.translate = `${shift}px 0`;
          toolbar.dataset.itShift = String(shift);
        }
      } else if (currentShift !== 0) {
        toolbar.style.translate = "";
        delete toolbar.dataset.itShift;
      }
    }
  }

  function findFlexRowSlot(bubbleEl, chatContainer) {
    const chatRect = chatContainer.getBoundingClientRect();
    const bubbleRect = bubbleEl.getBoundingClientRect();
    const maxSlotWidth = chatRect.width * 0.88;
    let cur = bubbleEl;
    let depth = 0;

    while (cur && cur.parentElement && cur.parentElement !== chatContainer && depth < 10) {
      if (cur.getAttribute("role") === "row") break;
      const parent = cur.parentElement;
      const curRect = cur.getBoundingClientRect();
      if (curRect.width > maxSlotWidth) break;

      const pStyle = getComputedStyle(parent);
      const isFlex = pStyle.display === "flex" || pStyle.display === "inline-flex";
      const isHoriz = pStyle.flexDirection === "row" || pStyle.flexDirection === "row-reverse";
      const pRect = parent.getBoundingClientRect();

      if (isFlex && isHoriz && pRect.width > bubbleRect.width + 24) {
        return {
          flexRow: parent,
          anchor: cur,
          reversed: pStyle.flexDirection === "row-reverse"
        };
      }
      cur = parent;
      depth += 1;
    }

    return null;
  }

  function insertPositionForSide(own, reversed) {
    // Visual right for received (!own), visual left for sent (own)
    const wantVisualRight = !own;
    if (reversed) {
      return wantVisualRight ? "beforebegin" : "afterend";
    }
    return wantVisualRight ? "afterend" : "beforebegin";
  }

  function keepButtonAdjacent(state) {
    const { btn, slot, own } = state;
    if (!btn || !slot?.anchor?.isConnected) return;
    const pos = insertPositionForSide(own, slot.reversed);
    const expectedSibling = pos === "afterend" ? slot.anchor.nextElementSibling : slot.anchor.previousElementSibling;
    if (expectedSibling !== btn) {
      slot.anchor.insertAdjacentElement(pos, btn);
    }
    nudgeHoverToolbarOutside(state);
  }

  function cloneChildrenFragment(el) {
    const frag = document.createDocumentFragment();
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE && child.classList?.contains("it-translate-key")) {
        continue;
      }
      frag.appendChild(child.cloneNode(true));
    }
    return frag;
  }

  function getCleanText(el) {
    let text = "";
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE && child.classList?.contains("it-translate-key")) {
        continue;
      }
      text += child.textContent || "";
    }
    return text.trim();
  }

  function attachTranslateKey(el, bubbleEl, chatContainer, state) {
    const slot = findFlexRowSlot(bubbleEl, chatContainer);
    if (!slot) return null;
    state.slot = slot;

    // Avoid duplicating a button if another text node already owns this bubble slot
    const pos = insertPositionForSide(state.own, slot.reversed);
    const adjacent = pos === "afterend" ? slot.anchor.nextElementSibling : slot.anchor.previousElementSibling;
    let btn = adjacent?.classList?.contains("it-translate-key") ? adjacent : null;

    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = `it-translate-key ${state.own ? "it-translate-key--own" : "it-translate-key--received"}`;
      btn.appendChild(createTranslateIconSvg());
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        handleToggleClick(el, bubbleEl, state, btn);
      });
      slot.anchor.insertAdjacentElement(pos, btn);
    } else {
      btn.classList.toggle("it-translate-key--own", state.own);
      btn.classList.toggle("it-translate-key--received", !state.own);
    }
    state.btn = btn;
    stateByButton.set(btn, state);
    renderMessageState(el, bubbleEl, state);
    nudgeHoverToolbarOutside(state);
    return btn;
  }

  function renderMessageState(el, bubbleEl, state) {
    const btn = state.btn;
    const btnInsideEl = btn && btn.parentElement === el;

    if (state.showingTranslated && state.translated) {
      el.textContent = state.translated;
      if (btnInsideEl) el.appendChild(btn);
      el.dataset.itState = "translated";
      if (btn) {
        btn.setAttribute("aria-pressed", "true");
        btn.setAttribute("aria-busy", "false");
        btn.setAttribute("aria-label", "Show original message");
        btn.title = `Translated via ${state.provider || "InstaTranslate"} — click for original`;
      }
    } else {
      if (el.dataset.itState === "translated") {
        el.textContent = "";
        if (state.originalFragment) {
          el.appendChild(state.originalFragment.cloneNode(true));
        } else {
          el.textContent = state.original;
        }
        if (btnInsideEl) el.appendChild(btn);
      }
      el.dataset.itState = "original";
      if (btn) {
        btn.setAttribute("aria-pressed", "false");
        btn.setAttribute("aria-busy", state.busy ? "true" : "false");
        btn.setAttribute("aria-label", "Translate message");
        btn.title = state.busy ? "Translating..." : "Translate message";
      }
    }
  }

  async function handleToggleClick(el, bubbleEl, state, btn) {
    if (state.busy) return;

    // Already have a translation -> instant toggle
    if (state.translated) {
      state.showingTranslated = !state.showingTranslated;
      renderMessageState(el, bubbleEl, state);
      return;
    }

    // On-demand translation (e.g. clicking the icon on a message you sent)
    state.busy = true;
    renderMessageState(el, bubbleEl, state);

    let res = await translateMessage(state.original);

    // If user clicked translate on their own message and it's already in targetLang,
    // try translating it into the chat partner's detected language!
    if (!res.ok && res.reason === "same" && detectedPeerLang && Core.primaryLang(detectedPeerLang) !== Core.primaryLang(settings.targetLang)) {
      res = await translateMessage(state.original, detectedPeerLang);
    }

    state.busy = false;
    if (!el.isConnected) return;

    if (res.ok) {
      state.translated = res.text;
      state.provider = res.provider;
      state.showingTranslated = true;
      stats.translatedCount += 1;
      stats.lastProvider = res.provider || "";
      stats.lastError = "";
    } else if (res.reason !== "same") {
      stats.lastError = res.error || res.reason || "translation failed";
    }

    renderMessageState(el, bubbleEl, state);
  }

  function isWebhookActiveHere() {
    if (!settings.webhookEnabled) {
      stats.webhookStatus = "Off";
      return false;
    }
    if (!Core.normalizeDiscordWebhookUrl(settings.webhookUrl)) {
      stats.webhookStatus = "Invalid webhook URL";
      return false;
    }
    const chatId = Core.getChatIdFromUrl(location.href);
    if (!chatId) {
      stats.webhookStatus = "Open a chat thread";
      return false;
    }
    if (settings.webhookScope === "current" && settings.webhookChatId && settings.webhookChatId !== chatId) {
      stats.webhookStatus = `Pinned to another chat (${settings.webhookChatId.slice(0, 8)}…)`;
      return false;
    }
    return true;
  }

  function storageGet(area, key) {
    return new Promise((resolve) => {
      try {
        area.get(key, (res) => {
          if (chrome.runtime.lastError) resolve({});
          else resolve(res || {});
        });
      } catch {
        resolve({});
      }
    });
  }

  function storageSet(area, obj) {
    return new Promise((resolve) => {
      try {
        area.set(obj, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  function mergeLedgers(a, b) {
    const out = { v: 1, chats: {} };
    for (const src of [a, b]) {
      const chats = src && typeof src === "object" && src.chats && typeof src.chats === "object" ? src.chats : {};
      for (const [id, entry] of Object.entries(chats)) {
        if (!entry || typeof entry !== "object") continue;
        const prev = out.chats[id] || { init: 1, at: 0, hashes: [] };
        const combined = [...prev.hashes, ...(Array.isArray(entry.hashes) ? entry.hashes : [])];
        out.chats[id] = {
          init: 1,
          at: Math.max(prev.at, Number(entry.at) || 0),
          hashes: [...new Set(combined)]
        };
      }
    }
    return Core.pruneWebhookLedger(out);
  }

  async function readMergedLedger() {
    const [localObj, syncObj] = await Promise.all([
      storageGet(chrome.storage.local, LEDGER_KEY),
      chrome.storage.sync ? storageGet(chrome.storage.sync, LEDGER_KEY) : Promise.resolve({})
    ]);
    return mergeLedgers(localObj[LEDGER_KEY], syncObj[LEDGER_KEY]);
  }

  function recordHashesToLedger(chatId, newHashes) {
    if (!chatId) return Promise.resolve();
    ledgerWriteChain = ledgerWriteChain.then(async () => {
      const ledger = await readMergedLedger();
      const prev = ledger.chats[chatId] || { init: 1, at: 0, hashes: [] };
      ledger.chats[chatId] = {
        init: 1,
        at: Date.now(),
        hashes: [...new Set([...prev.hashes, ...newHashes])]
      };
      const pruned = Core.pruneWebhookLedger(ledger);
      await storageSet(chrome.storage.local, { [LEDGER_KEY]: pruned });
      if (chrome.storage.sync) {
        await storageSet(chrome.storage.sync, { [LEDGER_KEY]: pruned });
      }
    }).catch(() => {});
    return ledgerWriteChain;
  }

  function getOriginalMessageText(el) {
    const st = processedNodes.get(el);
    if (st && typeof st.original === "string") return st.original;
    return getCleanText(el);
  }

  function isCandidateChatImage(img) {
    if (!img || img.nodeType !== Node.ELEMENT_NODE) return false;
    if (img.closest(".it-header-controls, header, nav, footer, form, [aria-hidden='true']")) return false;
    const parentLink = img.closest("a[href]");
    if (parentLink && Core.extractInstagramHandleFromHref(parentLink.getAttribute("href"))) return false;
    const alt = img.getAttribute("alt") || "";
    if (/profile\s+picture/i.test(alt)) return false;
    const src = img.currentSrc || img.src || "";
    if (!src || /(?:static\.cdninstagram\.com|\/rsrc\.php\/|\/images\/emoji\.php)/i.test(src)) return false;

    if (!img.complete || img.naturalWidth === 0) {
      if (!img.dataset.itImgWait) {
        img.dataset.itImgWait = "1";
        img.addEventListener("load", () => scheduleScan(), { once: true });
      }
      return false;
    }

    const r = img.getBoundingClientRect();
    return r.width >= 64 && r.height >= 64 && img.naturalWidth >= 64 && img.naturalHeight >= 64;
  }

  function getVideoMediaSrc(video) {
    if (!video) return "";
    return video.currentSrc || video.src || video.querySelector("source")?.src || video.poster || "";
  }

  function isCandidateChatVideo(video) {
    if (!video || video.nodeType !== Node.ELEMENT_NODE) return false;
    if (video.closest(".it-header-controls, header, nav, footer, form, [aria-hidden='true']")) return false;
    const src = getVideoMediaSrc(video);
    if (!src) {
      if (!video.dataset.itVidWait) {
        video.dataset.itVidWait = "1";
        video.addEventListener("loadeddata", () => scheduleScan(), { once: true });
      }
      return false;
    }
    const r = video.getBoundingClientRect();
    return r.width >= 64 && r.height >= 64;
  }

  function findChatImages(container) {
    if (!container) return [];
    const out = [];
    const seen = new Set();
    const rows = container.querySelectorAll('div[role="row"]');
    const roots = rows.length > 0 ? Array.from(rows) : [container];
    for (const root of roots) {
      for (const img of root.querySelectorAll("img")) {
        if (!seen.has(img) && isCandidateChatImage(img)) {
          seen.add(img);
          out.push(img);
        }
      }
      for (const video of root.querySelectorAll("video")) {
        if (!seen.has(video) && isCandidateChatVideo(video)) {
          seen.add(video);
          out.push(video);
        }
      }
    }
    return out;
  }

  async function readBlobUrlAsDataUrl(src) {
    try {
      const res = await fetch(src);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (!blob || blob.size === 0 || blob.size > 9.5 * 1024 * 1024) return null;
      return await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  async function prepareImageWebhookData(mediaEl, chatId, own, prevText) {
    const src = mediaEl.tagName === "VIDEO"
      ? getVideoMediaSrc(mediaEl)
      : (mediaEl.currentSrc || mediaEl.src || "");
    if (!src) return null;

    if (/^data:(?:image|video)\//i.test(src)) {
      const contentHash = Core.fnv1aHash(`${src.slice(0, 8192)}:${src.length}`);
      const hash = Core.makeWebhookFingerprint({ chatId, own, text: `imgb:${contentHash}`, prevText });
      return { hash, imageUrl: null, imageDataUrl: src };
    }

    if (src.startsWith("blob:")) {
      const dataUrl = await readBlobUrlAsDataUrl(src);
      if (!dataUrl) return null;
      const contentHash = Core.fnv1aHash(`${dataUrl.slice(0, 8192)}:${dataUrl.length}`);
      const hash = Core.makeWebhookFingerprint({ chatId, own, text: `imgb:${contentHash}`, prevText });
      return { hash, imageUrl: null, imageDataUrl: dataUrl };
    }

    if (/^https:\/\//i.test(src)) {
      const stableKey = Core.stableMediaKey(src) || src;
      const hash = Core.makeWebhookFingerprint({ chatId, own, text: `img:${stableKey}`, prevText });
      return { hash, imageUrl: src, imageDataUrl: null };
    }

    return null;
  }

  function isRealChatMessage(el, bubbleEl, text) {
    const trimmed = String(text || "").trim();
    if (!trimmed || Core.isInstagramUiLabel(trimmed)) return false;
    // If our translate button attached to this message, it is guaranteed to be a real chat bubble
    if (processedNodes.get(el)?.btn) return true;
    // Accept either a distinct styled bubble ancestor OR el itself styled as a bubble (common on IG sent messages!)
    if (bubbleEl !== el) return true;
    const style = getComputedStyle(el);
    if (maxCornerRadius(style) >= 6 && hasBubbleSurface(style)) return true;
    if (parseFloat(style.paddingLeft) >= 6 && parseFloat(style.paddingRight) >= 6) return true;
    const parent = el.parentElement;
    if (parent && parent.getAttribute("role") !== "row") {
      const pStyle = getComputedStyle(parent);
      if (maxCornerRadius(pStyle) >= 6 && hasBubbleSurface(pStyle)) return true;
      if (parseFloat(pStyle.paddingLeft) >= 6 && parseFloat(pStyle.paddingRight) >= 6) return true;
    }
    return false;
  }

  async function collectVisibleChatItems(chatContainer) {
    const rawEntries = [];
    for (const el of findMessageNodes(chatContainer)) {
      const bubbleEl = findBubbleHost(el, chatContainer);
      const text = getOriginalMessageText(el);
      if (!isRealChatMessage(el, bubbleEl, text)) continue;
      rawEntries.push({ kind: "text", node: el, bubbleEl, text });
    }

    if (settings.webhookImages !== false) {
      for (const img of findChatImages(chatContainer)) {
        rawEntries.push({ kind: "image", node: img, bubbleEl: img });
      }
    }

    // Sort in true DOM chronological order (top -> bottom)
    rawEntries.sort((a, b) => {
      if (a.node === b.node) return 0;
      const pos = a.node.compareDocumentPosition(b.node);
      return pos & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    const items = [];
    let prevText = "";
    for (const entry of rawEntries) {
      const own = detectIsOwnMessage(entry.bubbleEl, chatContainer);
      if (entry.kind === "text") {
        const hash = Core.makeWebhookFingerprint({
          chatId: currentChatId,
          own,
          text: entry.text,
          prevText
        });
        items.push({ kind: "text", el: entry.node, bubbleEl: entry.bubbleEl, own, text: entry.text, prevText, hash });
        prevText = entry.text;
      } else {
        const imgData = await prepareImageWebhookData(entry.node, currentChatId, own, prevText);
        if (!imgData) continue;
        items.push({
          kind: "image",
          el: entry.node,
          bubbleEl: entry.bubbleEl,
          own,
          text: "",
          prevText,
          hash: imgData.hash,
          imageUrl: imgData.imageUrl,
          imageDataUrl: imgData.imageDataUrl
        });
        prevText = `[img:${imgData.hash}]`;
      }
    }
    return items;
  }

  async function dispatchWebhookBatch(chatId, chatContainer, preparedItems) {
    if (!isWebhookActiveHere() || !chatId || preparedItems.length === 0) return;

    const batch = preparedItems.filter((it) => it.hash && !inFlightWebhookHashes.has(it.hash));
    if (batch.length === 0) return;
    for (const it of batch) inFlightWebhookHashes.add(it.hash);

    try {
      // If Backup device, wait ONCE for the whole batch (never once per message!),
      // then re-check chrome.storage.sync to skip anything Primary already sent.
      if (settings.webhookRole === "backup") {
        stats.webhookStatus = `Backup waiting 15s (${batch.length} msg${batch.length > 1 ? "s" : ""})…`;
        await new Promise((r) => setTimeout(r, BACKUP_DELAY_MS));
        if (!isWebhookActiveHere()) return;
      }

      const freshLedger = await readMergedLedger();
      const freshKnown = new Set(freshLedger.chats[chatId]?.hashes || []);
      const remaining = batch.filter((it) => !freshKnown.has(it.hash));
      if (remaining.length === 0) {
        stats.webhookStatus = "Synced (already sent by other device)";
        return;
      }

      const res = await sendRuntimeMessage({
        type: "IT_WEBHOOK_SEND",
        payload: {
          webhookUrl: settings.webhookUrl,
          items: remaining.map(({ el: _el, ...rest }) => rest)
        }
      });

      const sentHashes = Array.isArray(res?.sentHashes) ? res.sentHashes : [];
      const skippedHashes = Array.isArray(res?.skippedHashes) ? res.skippedHashes : [];
      const sentRefs = Array.isArray(res?.sentRefs) ? res.sentRefs : [];
      for (const ref of sentRefs) {
        if (ref?.hash && ref?.messageId) {
          discordRefsByHash.set(ref.hash, ref);
          if (discordRefsByHash.size > 300) {
            discordRefsByHash.delete(discordRefsByHash.keys().next().value);
          }
        }
      }
      // Attach Discord message reference + original timestamp to each row/node so later edits can PATCH in place
      for (const it of remaining) {
        if (!sentHashes.includes(it.hash)) continue;
        const ref = discordRefsByHash.get(it.hash) || null;
        const row = it.el?.closest?.('div[role="row"]');
        const meta = {
          original: it.original,
          translated: it.translated || null,
          own: it.own,
          hash: it.hash,
          originalAt: it.originalAt || Date.now(),
          discordRef: ref
        };
        if (row) rowMessageMeta.set(row, meta);
        const st = processedNodes.get(it.el);
        if (st) {
          st.webhookHash = it.hash;
          st.originalAt = meta.originalAt;
          st.discordRef = ref;
        }
      }

      const ackHashes = [...sentHashes, ...skippedHashes];
      if (ackHashes.length > 0) {
        await recordHashesToLedger(chatId, ackHashes);
      }
      if (sentHashes.length > 0) {
        stats.webhookSentCount += sentHashes.length;
        const lastSender = remaining[Math.min(sentHashes.length - 1, remaining.length - 1)]?.sender || "";
        stats.webhookStatus = `Last sent: ${lastSender} (${stats.webhookSentCount} total)`;
      } else if (!res?.ok) {
        stats.webhookStatus = `Webhook error: ${res?.error || "failed"}`;
        console.debug("[InstaTranslate] webhook failed:", res);
      }
    } finally {
      for (const it of batch) inFlightWebhookHashes.delete(it.hash);
    }
  }

  // Single unified webhook sync loop — translates missed items in parallel and sends
  // up to 10 embeds per Discord POST so catch-up finishes in ~1 second!
  async function syncWebhooksForChat(chatContainer) {
    currentChatId = Core.getChatIdFromUrl(location.href);
    const chatId = currentChatId;
    if (!chatId || !chatContainer?.isConnected || !isWebhookActiveHere()) return;

    if (webhookSyncBusy) {
      webhookSyncPending = true;
      return;
    }

    webhookSyncBusy = true;
    try {
      const items = await collectVisibleChatItems(chatContainer);
      if (items.length === 0) {
        stats.webhookStatus = "Waiting for messages…";
        return;
      }

      const ledger = await readMergedLedger();
      const chatEntry = ledger.chats[chatId];
      const initialized = Boolean(chatEntry?.init);
      const knownHashes = new Set(chatEntry?.hashes || []);

      if (!initialized) {
        await recordHashesToLedger(chatId, items.map((it) => it.hash));
        visitedChatsThisSession.add(chatId);
        stats.webhookStatus = `Ready (seeded ${items.length} existing msgs)`;
        return;
      }

      if (settings.webhookCatchUp === false && !visitedChatsThisSession.has(chatId)) {
        await recordHashesToLedger(chatId, items.map((it) => it.hash));
        visitedChatsThisSession.add(chatId);
        stats.webhookStatus = "Ready (live only)";
        return;
      }

      visitedChatsThisSession.add(chatId);

      const { toSend } = Core.selectCatchUpMessages(items, knownHashes, {
        initialized: true,
        maxItems: 40
      });

      if (toSend.length === 0) {
        if (!stats.webhookStatus || stats.webhookStatus.startsWith("Waiting")) {
          stats.webhookStatus = `Active (${stats.webhookSentCount} sent)`;
        }
        return;
      }

      const chatTitle = getChatPeerLabel(chatContainer);

      // Translate any untranslated items in parallel chunks of 6 for fast catch-up
      const prepared = new Array(toSend.length);
      const CONCURRENCY = 6;
      for (let i = 0; i < toSend.length; i += CONCURRENCY) {
        const slice = toSend.slice(i, i + CONCURRENCY);
        await Promise.all(
          slice.map(async (item, offset) => {
            const idx = i + offset;
            const sender = item.own ? "You" : getRowSenderLabel(item.el, chatContainer);

            if (item.kind === "image") {
              prepared[idx] = {
                hash: item.hash,
                chatTitle,
                sender,
                own: item.own,
                original: "",
                translated: null,
                fromLang: null,
                toLang: settings.targetLang || "en",
                provider: null,
                imageUrl: item.imageUrl,
                imageDataUrl: item.imageDataUrl
              };
              return;
            }

            const st = processedNodes.get(item.el);
            let translated = st?.translated || null;
            let fromLang = st?.from || null;
            let provider = st?.provider || null;

            if (!translated && Core.isWorthTranslating(item.text)) {
              const res = await translateMessage(item.text);
              if (res.ok) {
                translated = res.text;
                fromLang = res.from || null;
                provider = res.provider || null;
              }
            }

            prepared[idx] = {
              hash: item.hash,
              el: item.el,
              chatTitle,
              sender,
              own: item.own,
              original: item.text,
              translated,
              fromLang,
              toLang: settings.targetLang || "en",
              provider,
              originalAt: Date.now(),
              imageUrl: null,
              imageDataUrl: null
            };
          })
        );
      }

      if (Core.getChatIdFromUrl(location.href) !== chatId || !isWebhookActiveHere()) return;
      await dispatchWebhookBatch(chatId, chatContainer, prepared.filter(Boolean));
    } finally {
      webhookSyncBusy = false;
      if (webhookSyncPending) {
        webhookSyncPending = false;
        const freshContainer = findChatContainer();
        if (freshContainer) syncWebhooksForChat(freshContainer);
      }
    }
  }

  async function handleEditedMessageWebhook({ el, row, chatContainer, own, beforeOriginal, beforeTranslated, originalAt, discordRef, newOriginal, newTranslated, fromLang, provider }) {
    const chatId = Core.getChatIdFromUrl(location.href);
    if (!chatId || !isWebhookActiveHere()) return;

    // Claim the edited message's new hash immediately so syncWebhooksForChat doesn't double-post it while PATCHing
    const preItems = await collectVisibleChatItems(chatContainer);
    const preMatch = preItems.find((it) => it.el === el);
    const newHash = preMatch?.hash || null;
    if (newHash) {
      if (inFlightWebhookHashes.has(newHash)) return;
      inFlightWebhookHashes.add(newHash);
    }

    try {
      const editedAt = Date.now();
      const chatTitle = getChatPeerLabel(chatContainer);
      const sender = own ? "You" : getRowSenderLabel(el, chatContainer);

      const res = await sendRuntimeMessage({
        type: "IT_WEBHOOK_EDIT",
        payload: {
          webhookUrl: settings.webhookUrl,
          ref: discordRef || null,
          data: {
            chatTitle,
            sender,
            own,
            beforeOriginal,
            beforeTranslated: beforeTranslated || null,
            original: newOriginal,
            translated: newTranslated || null,
            edited: true,
            originalAt,
            editedAt,
            fromLang: fromLang || null,
            toLang: settings.targetLang || "en",
            provider: provider || null
          }
        }
      });

      if (res?.ok) {
        const updatedRef = res.messageId
          ? { messageId: res.messageId, embedIndex: res.embedIndex ?? 0, embeds: res.embeds }
          : discordRef;

        if (newHash) {
          await recordHashesToLedger(chatId, [newHash]);
          if (updatedRef) discordRefsByHash.set(newHash, { ...updatedRef, hash: newHash });
        }
        if (row) {
          rowMessageMeta.set(row, {
            original: newOriginal,
            translated: newTranslated || null,
            own,
            hash: newHash,
            originalAt,
            discordRef: updatedRef
          });
        }
        const st = processedNodes.get(el);
        if (st) {
          st.originalAt = originalAt;
          st.discordRef = updatedRef;
        }
        stats.webhookStatus = `Edited: ${sender}`;
      }
    } finally {
      if (newHash) inFlightWebhookHashes.delete(newHash);
    }
  }

  async function processMessageNode(el, chatContainer) {
    if (!settings.enabled) return;
    const rawText = getCleanText(el);
    if (!rawText) return;

    const existing = processedNodes.get(el);
    if (existing && (existing.original === rawText || existing.translated === rawText)) {
      if (existing.btn) keepButtonAdjacent(existing);
      return;
    }

    const row = el.closest('div[role="row"]');
    const prevMeta = existing && existing.original && existing.original !== rawText
      ? {
          original: existing.original,
          translated: existing.translated || null,
          originalAt: existing.originalAt || Date.now(),
          discordRef: existing.discordRef || (existing.webhookHash ? discordRefsByHash.get(existing.webhookHash) : null)
        }
      : (row ? rowMessageMeta.get(row) : null);

    const isEdit = Boolean(prevMeta && prevMeta.original && prevMeta.original !== rawText);

    const bubbleEl = findBubbleHost(el, chatContainer);
    const own = detectIsOwnMessage(bubbleEl, chatContainer);

    if (!Core.isWorthTranslating(rawText)) {
      processedNodes.set(el, { original: rawText, skipped: true });
      if (isEdit && isWebhookActiveHere()) {
        handleEditedMessageWebhook({
          el,
          row,
          chatContainer,
          own,
          beforeOriginal: prevMeta.original,
          beforeTranslated: prevMeta.translated,
          originalAt: prevMeta.originalAt,
          discordRef: prevMeta.discordRef,
          newOriginal: rawText,
          newTranslated: null
        });
      }
      return;
    }

    const state = {
      original: rawText,
      originalFragment: cloneChildrenFragment(el),
      translated: null,
      from: null,
      showingTranslated: false,
      busy: false,
      own,
      provider: null,
      btn: existing?.btn || null,
      slot: existing?.slot || null,
      originalAt: prevMeta?.originalAt || Date.now(),
      discordRef: prevMeta?.discordRef || null
    };
    processedNodes.set(el, state);

    attachTranslateKey(el, bubbleEl, chatContainer, state);

    // Own (sent) messages stay in original text in IG UI (click icon to translate on demand)
    if (own) {
      if (isEdit && isWebhookActiveHere()) {
        const res = await translateMessage(rawText);
        handleEditedMessageWebhook({
          el,
          row,
          chatContainer,
          own: true,
          beforeOriginal: prevMeta.original,
          beforeTranslated: prevMeta.translated,
          originalAt: prevMeta.originalAt,
          discordRef: prevMeta.discordRef,
          newOriginal: rawText,
          newTranslated: res.ok ? res.text : null,
          fromLang: res.ok ? res.from : null,
          provider: res.ok ? res.provider : null
        });
      }
      return;
    }

    state.busy = true;
    renderMessageState(el, bubbleEl, state);

    const res = await translateMessage(rawText);
    state.busy = false;
    if (!el.isConnected) return;

    if (!res.ok) {
      if (res.reason !== "same") {
        stats.lastError = res.error || res.reason || "translation failed";
        console.debug("[InstaTranslate] failed:", res);
        processedNodes.delete(el);
      } else if (isEdit && isWebhookActiveHere()) {
        handleEditedMessageWebhook({
          el,
          row,
          chatContainer,
          own: false,
          beforeOriginal: prevMeta.original,
          beforeTranslated: prevMeta.translated,
          originalAt: prevMeta.originalAt,
          discordRef: prevMeta.discordRef,
          newOriginal: rawText,
          newTranslated: null
        });
      }
      renderMessageState(el, bubbleEl, state);
      return;
    }

    if (res.from && Core.primaryLang(res.from) !== Core.primaryLang(settings.targetLang)) {
      detectedPeerLang = Core.primaryLang(res.from);
    }

    stats.translatedCount += 1;
    stats.lastProvider = res.provider || "";
    stats.lastError = "";

    state.translated = res.text;
    state.from = res.from || null;
    state.provider = res.provider;
    state.showingTranslated = true;

    renderMessageState(el, bubbleEl, state);

    if (isEdit && isWebhookActiveHere()) {
      handleEditedMessageWebhook({
        el,
        row,
        chatContainer,
        own: false,
        beforeOriginal: prevMeta.original,
        beforeTranslated: prevMeta.translated,
        originalAt: prevMeta.originalAt,
        discordRef: prevMeta.discordRef,
        newOriginal: rawText,
        newTranslated: res.text,
        fromLang: res.from,
        provider: res.provider
      });
    }
  }

  let scanTimer = null;
  let webhookSyncTimer = null;
  const uiController = UI
    ? UI.createUIController({
        getSettings: () => settings,
        updateSettings: (patch) => {
          settings = { ...settings, ...patch };
          chrome.storage.local.set(patch);
        },
        getStats: () => stats,
        getChatId: () => Core.getChatIdFromUrl(location.href),
        triggerRescan: () => {
          restoreAllToOriginal();
          scheduleScan();
        },
        sendWebhookTest: (webhookUrl) =>
          sendRuntimeMessage({ type: "IT_WEBHOOK_TEST", payload: { webhookUrl } })
      })
    : null;

  function scheduleWebhookSync(delayMs = 450) {
    if (!Core.isInstagramDirectUrl(location.href)) return;
    if (webhookSyncTimer) clearTimeout(webhookSyncTimer);
    webhookSyncTimer = setTimeout(() => {
      webhookSyncTimer = null;
      const container = findChatContainer();
      if (container) syncWebhooksForChat(container);
    }, delayMs);
  }

  function scheduleScan() {
    if (!Core.isInstagramDirectUrl(location.href)) {
      uiController?.sync(null);
      return;
    }
    currentChatId = Core.getChatIdFromUrl(location.href);
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      currentChatId = Core.getChatIdFromUrl(location.href);
      const container = findChatContainer();
      stats.chatFound = Boolean(container);
      uiController?.sync(container);
      if (!container) return;

      if (settings.enabled) {
        const nodes = findMessageNodes(container);
        stats.candidatesFound = nodes.length;
        for (const el of nodes) {
          processMessageNode(el, container);
        }
      }

      if (isWebhookActiveHere()) {
        // Trigger catch-up / live webhook check slightly after DOM & translations start
        scheduleWebhookSync(visitedChatsThisSession.has(currentChatId) ? 450 : 1000);
      }
    }, 150);
  }

  function restoreAllToOriginal() {
    for (const btn of document.querySelectorAll(".it-translate-key")) {
      btn.remove();
    }
    for (const el of document.querySelectorAll("[data-it-state]")) {
      const state = processedNodes.get(el);
      if (state?.originalFragment) {
        el.textContent = "";
        el.appendChild(state.originalFragment.cloneNode(true));
      } else if (state?.original) {
        el.textContent = state.original;
      }
      delete el.dataset.itState;
    }
    for (const shifted of document.querySelectorAll("[data-it-shift]")) {
      shifted.style.translate = "";
      delete shifted.dataset.itShift;
    }
    processedNodes = new WeakMap();
    stateByButton = new WeakMap();
    stats.translatedCount = 0;
  }

  function handleUrlChange() {
    if (location.href === currentUrl) return;
    currentUrl = location.href;
    const nextChatId = Core.getChatIdFromUrl(currentUrl);
    if (nextChatId !== currentChatId) {
      currentChatId = nextChatId;
      detectedPeerLang = null;
      if (webhookSyncTimer) {
        clearTimeout(webhookSyncTimer);
        webhookSyncTimer = null;
      }
      stats.translatedCount = 0;
      stats.candidatesFound = 0;
      stats.lastError = "";
      uiController?.closePopover();
    }
    if (Core.isInstagramDirectUrl(currentUrl)) {
      scheduleScan();
    } else {
      uiController?.sync(null);
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") return false;
    if (message.type === "IT_STATUS") {
      sendResponse({
        ok: true,
        isDirect: Core.isInstagramDirectUrl(location.href),
        chatId: Core.getChatIdFromUrl(location.href),
        enabled: settings.enabled,
        ...stats
      });
      return false;
    }
    if (message.type === "IT_RESCAN") {
      restoreAllToOriginal();
      scheduleScan();
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  chrome.storage.local.get(Core.DEFAULT_SETTINGS, (stored) => {
    settings = { ...Core.DEFAULT_SETTINGS, ...stored };
    if (Core.isInstagramDirectUrl(location.href)) {
      scheduleScan();
      setTimeout(() => scheduleScan(), 1200);
      setTimeout(() => scheduleScan(), 2800);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let settingsChanged = false;
    const prevLang = settings.targetLang;
    const prevProvider = settings.provider;
    for (const [k, v] of Object.entries(changes)) {
      // Ignore ledger writes so saving sent hashes never re-triggers scan loops
      if (!(k in Core.DEFAULT_SETTINGS)) continue;
      settings[k] = v.newValue;
      settingsChanged = true;
    }
    if (!settingsChanged) return;

    if (!settings.enabled) {
      restoreAllToOriginal();
    } else if (Core.isInstagramDirectUrl(location.href)) {
      if (settings.targetLang !== prevLang || settings.provider !== prevProvider) {
        restoreAllToOriginal();
      }
      scheduleScan();
    }
    uiController?.refreshIcons();
  });

  function nudgeRowHoverToolbars(target) {
    if (!settings.enabled || !Core.isInstagramDirectUrl(location.href)) return;
    const row = target?.closest?.('div[role="row"]');
    if (!row) return;
    const btns = row.querySelectorAll(".it-translate-key");
    if (btns.length === 0) return;
    const run = () => {
      for (const btn of btns) {
        const st = stateByButton.get(btn);
        if (st) {
          keepButtonAdjacent(st);
          nudgeHoverToolbarOutside(st);
        }
      }
    };
    requestAnimationFrame(run);
    setTimeout(run, 60);
  }

  document.body.addEventListener(
    "pointerover",
    (ev) => {
      nudgeRowHoverToolbars(ev.target);
    },
    true
  );

  const observer = new MutationObserver((mutations) => {
    if (!Core.isInstagramDirectUrl(location.href)) return;
    let shouldScan = false;
    for (const m of mutations) {
      if (m.type === "characterData") {
        const parentEl = m.target?.parentElement;
        if (parentEl && parentEl.closest('div[role="row"]') && !parentEl.closest(".it-translate-key, [contenteditable='true']")) {
          shouldScan = true;
        }
        continue;
      }
      if (m.addedNodes.length > 0) {
        if (
          m.addedNodes.length === 1 &&
          m.addedNodes[0]?.nodeType === Node.ELEMENT_NODE &&
          (m.addedNodes[0].classList?.contains("it-translate-key") ||
            m.addedNodes[0].classList?.contains("it-header-controls") ||
            m.addedNodes[0].classList?.contains("it-popover") ||
            m.addedNodes[0].classList?.contains("it-pane-resizer"))
        ) {
          continue;
        }
        shouldScan = true;
        if (settings.enabled) nudgeRowHoverToolbars(m.target);
      }
    }
    if (shouldScan) scheduleScan();
  });

  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(handleUrlChange, 600);
  // Safety heartbeat: ensures newly sent/received messages are caught even if Instagram mutates text in place
  setInterval(() => {
    if (Core.isInstagramDirectUrl(location.href) && isWebhookActiveHere()) {
      const container = findChatContainer();
      if (container) syncWebhooksForChat(container);
    }
  }, 2500);
})();
