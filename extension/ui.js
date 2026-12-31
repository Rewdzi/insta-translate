(() => {
  "use strict";

  const Core = globalThis.InstaTranslateCore;
  if (!Core) return;

  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === "className") node.className = v;
      else if (k === "textContent") node.textContent = v;
      else if (k.startsWith("on") && typeof v === "function") {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    }
    return node;
  }

  function svgEl(tag, attrs = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  // Exact BetterBLOX top-bar language glyph (with optional diagonal slash when off)
  function createLangGlyphSvg(off = false) {
    const maskId = `it-lang-off-${Math.random().toString(36).slice(2, 8)}`;
    const groupAttrs = off ? { mask: `url(#${maskId})` } : {};
    const children = [];
    if (off) {
      children.push(
        svgEl("defs", {}, [
          svgEl("mask", { id: maskId, maskUnits: "userSpaceOnUse", x: "0", y: "0", width: "24", height: "24" }, [
            svgEl("rect", { x: "0", y: "0", width: "24", height: "24", fill: "#fff", stroke: "none" }),
            svgEl("path", { d: "M2.5 2.5 21.5 21.5", stroke: "#000", "stroke-width": "4.5" })
          ])
        ])
      );
    }
    children.push(
      svgEl("g", groupAttrs, [
        svgEl("path", { d: "m5 8 6 6" }),
        svgEl("path", { d: "m4 14 6-6 2-3" }),
        svgEl("path", { d: "M2 5h12" }),
        svgEl("path", { d: "M7 2h1" }),
        svgEl("path", { d: "m22 22-5-10-5 10" }),
        svgEl("path", { d: "M14 18h6" })
      ])
    );
    if (off) {
      children.push(svgEl("path", { d: "M2.5 2.5 21.5 21.5" }));
    }
    return svgEl(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: "22",
        height: "22",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true"
      },
      children
    );
  }

  // Clean cog / gear icon matching BetterBLOX & Instagram top-bar stroke weight
  function createCogSvg() {
    return svgEl(
      "svg",
      {
        viewBox: "0 0 24 24",
        width: "21",
        height: "21",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true"
      },
      [
        svgEl("circle", { cx: "12", cy: "12", r: "3" }),
        svgEl("path", {
          d: "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
        })
      ]
    );
  }

  function createUIController({ getSettings, updateSettings, getStats, getChatId, triggerRescan, sendWebhookTest }) {
    // --- Split Pane Finder & Session-only Resizer ---
    let resizerEl = null;
    let currentSplit = null; // { splitParent, leftPane, rightPane }
    let sessionLeftWidth = null; // null until dragged; resets on page refresh
    let cachedMinLeftWidth = null;
    let dragging = false;

    function computeMinLeftWidth(leftPane) {
      if (cachedMinLeftWidth !== null) return cachedMinLeftWidth;
      const lr = leftPane.getBoundingClientRect();
      // Find a chat preview avatar inside the left sidebar so dragging stops right past the avatar images
      const imgs = Array.from(leftPane.querySelectorAll("img"));
      let avatarEdge = null;
      for (const img of imgs) {
        const r = img.getBoundingClientRect();
        if (r.width >= 36 && r.width <= 72 && Math.abs(r.width - r.height) <= 4 && r.top > lr.top + 80) {
          const relRight = Math.ceil(r.right - lr.left) + 12;
          if (relRight >= 68 && relRight <= 130) {
            avatarEdge = relRight;
            break;
          }
        }
      }
      cachedMinLeftWidth = avatarEdge ?? 92;
      return cachedMinLeftWidth;
    }

    function isMainNavElement(node) {
      if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
      if (node.tagName === "NAV") return true;
      const r = node.getBoundingClientRect();
      // The far-left Instagram icon navigation rail contains Explore/Reels links and is narrow (~72-245px)
      if (node.querySelector('a[href="/explore/"], a[href="/reels/"]')) {
        // Only treat as main nav if it does NOT also contain the DM thread list
        if (!node.querySelector('div[role="list"], div[role="listitem"]')) return true;
      }
      return r.left < 5 && r.width < 110 && Boolean(node.querySelector('a[href="/"]'));
    }

    function findSplitPanes(chatContainer) {
      if (!chatContainer) return null;
      let right = chatContainer;
      const minPaneH = Math.min(260, window.innerHeight * 0.45);

      // Walk all the way up to document.body (Instagram's Comet DOM is often 20-35 divs deep!)
      while (right && right.parentElement && right.parentElement !== document.body) {
        const parent = right.parentElement;
        const rightRect = right.getBoundingClientRect();

        if (rightRect.height >= minPaneH && rightRect.width >= 200) {
          const siblings = Array.from(parent.children).filter(
            (c) =>
              c !== right &&
              c.nodeType === Node.ELEMENT_NODE &&
              !c.classList.contains("it-pane-resizer")
          );

          let bestLeft = null;
          let bestGap = Infinity;

          for (const sib of siblings) {
            if (isMainNavElement(sib)) continue;
            const sr = sib.getBoundingClientRect();
            if (sr.height < minPaneH) continue;
            if (sr.width < 120 && sessionLeftWidth === null) continue;
            // Must sit immediately to the left of rightPane (not overlapping vertically stacked)
            if (sr.right <= rightRect.left + 20 && sr.left < rightRect.left - 20) {
              const gap = Math.abs(rightRect.left - sr.right);
              if (gap < bestGap) {
                bestGap = gap;
                bestLeft = sib;
              }
            }
          }

          if (bestLeft) {
            return { splitParent: parent, leftPane: bestLeft, rightPane: right };
          }
        }
        right = parent;
      }

      // Fallback: find the DM inbox list element directly and compute LCA with chatContainer
      const chatRect = chatContainer.getBoundingClientRect();
      const leftLists = Array.from(document.querySelectorAll('div[role="list"], div[role="tablist"]')).filter((el) => {
        if (el.contains(chatContainer) || chatContainer.contains(el)) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 140 && r.height >= 120 && r.right <= chatRect.left + 24;
      });
      if (leftLists.length > 0) {
        const leftList = leftLists[0];
        const ancestors = new Set();
        let a = leftList;
        while (a && a !== document.body) {
          ancestors.add(a);
          a = a.parentElement;
        }
        let rNode = chatContainer;
        while (rNode && rNode.parentElement && rNode.parentElement !== document.body) {
          if (ancestors.has(rNode.parentElement)) {
            const parent = rNode.parentElement;
            let lNode = leftList;
            while (lNode && lNode.parentElement !== parent) {
              lNode = lNode.parentElement;
            }
            if (lNode && lNode !== rNode && !isMainNavElement(lNode)) {
              return { splitParent: parent, leftPane: lNode, rightPane: rNode };
            }
            break;
          }
          rNode = rNode.parentElement;
        }
      }

      return null;
    }

    function applySessionWidth(split, widthPx) {
      const { splitParent, leftPane, rightPane } = split;
      const pStyle = getComputedStyle(splitParent);

      if (pStyle.display === "grid") {
        splitParent.style.setProperty("grid-template-columns", `${widthPx}px minmax(0, 1fr)`, "important");
      }

      leftPane.style.setProperty("width", `${widthPx}px`, "important");
      leftPane.style.setProperty("min-width", `${widthPx}px`, "important");
      leftPane.style.setProperty("max-width", `${widthPx}px`, "important");
      leftPane.style.setProperty("flex", `0 0 ${widthPx}px`, "important");
      leftPane.style.setProperty("overflow", "hidden", "important");

      rightPane.style.setProperty("flex", "1 1 0%", "important");
      rightPane.style.setProperty("min-width", "0", "important");
      rightPane.style.setProperty("max-width", "none", "important");
    }

    function positionResizer(split) {
      if (!resizerEl || !split) return;
      const lr = split.leftPane.getBoundingClientRect();
      const rr = split.rightPane.getBoundingClientRect();
      const pr = split.splitParent.getBoundingClientRect();
      if (pr.height < 200) {
        resizerEl.style.display = "none";
        return;
      }
      const seamX = Math.round((lr.right + rr.left) / 2);
      resizerEl.style.display = "block";
      resizerEl.style.top = `${Math.max(0, Math.round(pr.top))}px`;
      resizerEl.style.height = `${Math.min(window.innerHeight, Math.round(pr.height))}px`;
      resizerEl.style.left = `${seamX - 6}px`;
    }

    function ensureResizer(chatContainer) {
      if (!Core.isInstagramDirectUrl(location.href)) {
        if (resizerEl) resizerEl.style.display = "none";
        return null;
      }

      const split = findSplitPanes(chatContainer);
      if (!split) {
        if (resizerEl && !dragging) resizerEl.style.display = "none";
        return null;
      }
      currentSplit = split;

      if (sessionLeftWidth !== null) {
        applySessionWidth(split, sessionLeftWidth);
      }

      if (!resizerEl) {
        resizerEl = el("div", {
          className: "it-pane-resizer",
          role: "separator",
          "aria-orientation": "vertical",
          "aria-label": "Drag to resize chat pane",
          title: "Drag to resize chat pane (resets on refresh)"
        });
        resizerEl.appendChild(el("div", { className: "it-pane-resizer__line" }));

        let startX = 0;
        let startWidth = 0;

        resizerEl.addEventListener("pointerdown", (ev) => {
          if (ev.button !== 0 || !currentSplit) return;
          ev.preventDefault();
          dragging = true;
          startX = ev.clientX;
          startWidth = currentSplit.leftPane.getBoundingClientRect().width;
          resizerEl.setPointerCapture(ev.pointerId);
          resizerEl.classList.add("it-pane-resizer--dragging");
          document.body.classList.add("it-resizing");
        });

        resizerEl.addEventListener("pointermove", (ev) => {
          if (!dragging || !currentSplit) return;
          const parentRect = currentSplit.splitParent.getBoundingClientRect();
          const minLeft = computeMinLeftWidth(currentSplit.leftPane);
          const maxLeft = Math.max(minLeft + 40, Math.min(600, parentRect.width - 280));
          const next = Math.round(Math.max(minLeft, Math.min(maxLeft, startWidth + (ev.clientX - startX))));
          sessionLeftWidth = next;
          applySessionWidth(currentSplit, next);
          positionResizer(currentSplit);
        });

        const endDrag = (ev) => {
          if (!dragging) return;
          dragging = false;
          try {
            resizerEl.releasePointerCapture(ev.pointerId);
          } catch {}
          resizerEl.classList.remove("it-pane-resizer--dragging");
          document.body.classList.remove("it-resizing");
          if (currentSplit) positionResizer(currentSplit);
        };

        resizerEl.addEventListener("pointerup", endDrag);
        resizerEl.addEventListener("pointercancel", endDrag);
        document.body.appendChild(resizerEl);
      }

      positionResizer(split);
      return split;
    }

    // --- Top Bar Buttons & Anchored Popovers (BetterBLOX-style) ---
    let openPopoverKind = null; // "translate" | "webhook" | null
    let popoverEl = null;
    let activeAnchorBtn = null;
    let headerControlsEl = null;
    let translateBtnEl = null;
    let webhookBtnEl = null;

    function closePopover() {
      if (popoverEl) {
        popoverEl.remove();
        popoverEl = null;
      }
      if (translateBtnEl) translateBtnEl.setAttribute("aria-expanded", "false");
      if (webhookBtnEl) webhookBtnEl.setAttribute("aria-expanded", "false");
      openPopoverKind = null;
      activeAnchorBtn = null;
    }

    function positionPopover(anchorBtn) {
      if (!popoverEl || !anchorBtn?.isConnected) return;
      const r = anchorBtn.getBoundingClientRect();
      const popW = popoverEl.offsetWidth || 292;
      const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.right - popW));
      const top = Math.min(window.innerHeight - 80, r.bottom + 8);
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.top = `${Math.round(top)}px`;
    }

    function buildSwitch(checked, onChange) {
      const input = el("input", { type: "checkbox" });
      input.checked = Boolean(checked);
      input.addEventListener("change", () => onChange(input.checked));
      return el("label", { className: "it-pop-switch" }, [
        input,
        el("span", { className: "it-pop-slider" })
      ]);
    }

    function openTranslatePopover(anchorBtn) {
      closePopover();
      openPopoverKind = "translate";
      activeAnchorBtn = anchorBtn;
      anchorBtn.setAttribute("aria-expanded", "true");

      const s = getSettings();
      const stats = getStats();

      const langSelect = el(
        "select",
        { className: "it-pop-input" },
        Core.SUPPORTED_LANGUAGES.map(([code, name]) => {
          const opt = el("option", { value: code, textContent: name });
          if (code === s.targetLang) opt.selected = true;
          return opt;
        })
      );

      const providerSelect = el("select", { className: "it-pop-input" }, [
        el("option", { value: "auto", textContent: "Auto (Chrome Local if ready → Google)" }),
        el("option", { value: "deepl", textContent: "DeepL (fallback → Google → Local)" }),
        el("option", { value: "google", textContent: "Google Translate (fallback → Local)" }),
        el("option", { value: "local", textContent: "Chrome Built-in Local (fallback → Google)" })
      ]);
      providerSelect.value = s.provider;

      const deeplInput = el("input", {
        type: "password",
        className: "it-pop-input",
        placeholder: "Paste DeepL Free (:fx) or Pro key",
        autocomplete: "off",
        value: s.deeplApiKey || ""
      });

      let keyShown = false;
      const showKeyBtn = el("button", {
        type: "button",
        className: "it-pop-link",
        textContent: "Show",
        onClick: () => {
          keyShown = !keyShown;
          deeplInput.type = keyShown ? "text" : "password";
          showKeyBtn.textContent = keyShown ? "Hide" : "Show";
        }
      });

      const deeplWrap = el("div", { className: s.provider === "deepl" ? "" : "it-pop-hidden" }, [
        el("div", { className: "it-pop-row" }, [
          el("span", { className: "it-pop-label", textContent: "DeepL API Key" }),
          showKeyBtn
        ]),
        deeplInput
      ]);

      const statusLine = el("div", {
        className: "it-pop-status",
        textContent: stats.lastError
          ? `Error: ${stats.lastError}`
          : `${stats.translatedCount} translated${stats.lastProvider ? ` via ${stats.lastProvider}` : ""}`
      });

      const enabledSwitch = buildSwitch(s.enabled, (checked) => {
        updateSettings({ enabled: checked });
        refreshHeaderIcons();
      });

      langSelect.addEventListener("change", () => {
        updateSettings({ targetLang: langSelect.value });
        statusLine.textContent = "Updated target language.";
      });

      providerSelect.addEventListener("change", () => {
        deeplWrap.classList.toggle("it-pop-hidden", providerSelect.value !== "deepl");
        updateSettings({ provider: providerSelect.value });
        statusLine.textContent = "Updated translator.";
      });

      deeplInput.addEventListener("change", () => {
        updateSettings({ deeplApiKey: deeplInput.value.trim() });
        statusLine.textContent = "Saved DeepL key.";
      });

      const rescanBtn = el("button", {
        type: "button",
        className: "it-pop-btn it-pop-btn--secondary",
        textContent: "Re-translate chat",
        onClick: () => {
          if (providerSelect.value === "deepl") {
            updateSettings({ deeplApiKey: deeplInput.value.trim() });
          }
          triggerRescan();
          statusLine.textContent = "Scanning chat...";
        }
      });

      popoverEl = el("div", { className: "it-popover", role: "dialog", "aria-label": "Translate settings" }, [
        el("div", { className: "it-pop-head" }, [
          el("span", { className: "it-pop-title", textContent: "Chat Translation" }),
          enabledSwitch
        ]),
        el("div", { className: "it-pop-body" }, [
          el("label", { className: "it-pop-label", textContent: "Translate messages to" }),
          langSelect,
          el("label", { className: "it-pop-label", textContent: "Translator engine" }),
          providerSelect,
          deeplWrap,
          el("div", { className: "it-pop-actions" }, [rescanBtn]),
          statusLine
        ])
      ]);

      document.body.appendChild(popoverEl);
      positionPopover(anchorBtn);
    }

    function openWebhookPopover(anchorBtn) {
      closePopover();
      openPopoverKind = "webhook";
      activeAnchorBtn = anchorBtn;
      anchorBtn.setAttribute("aria-expanded", "true");

      const s = getSettings();
      const chatId = getChatId();
      const liveStats = getStats();

      const statusLine = el("div", {
        className: "it-pop-status",
        textContent: liveStats?.webhookStatus || ""
      });

      const urlInput = el("input", {
        type: "password",
        className: "it-pop-input",
        placeholder: "Paste your Discord webhook link",
        autocomplete: "off",
        value: s.webhookUrl || ""
      });

      let linkShown = false;
      const showLinkBtn = el("button", {
        type: "button",
        className: "it-pop-link",
        textContent: "Show link",
        onClick: () => {
          linkShown = !linkShown;
          urlInput.type = linkShown ? "text" : "password";
          showLinkBtn.textContent = linkShown ? "Hide link" : "Show link";
        }
      });

      const scopeSelect = el("select", { className: "it-pop-input" }, [
        el("option", { value: "all", textContent: "All Instagram Direct chats" }),
        el("option", { value: "current", textContent: chatId ? "Only this chat" : "Only pinned chat ID" })
      ]);
      scopeSelect.value = s.webhookScope || "all";

      const chatIdInput = el("input", {
        type: "text",
        className: "it-pop-input",
        placeholder: "Chat ID from /direct/t/<id>",
        value: s.webhookChatId || chatId || ""
      });

      const chatIdWrap = el("div", { className: scopeSelect.value === "current" ? "" : "it-pop-hidden" }, [
        el("div", { className: "it-pop-row" }, [
          el("span", { className: "it-pop-label", textContent: "Pinned chat ID" }),
          el("button", {
            type: "button",
            className: "it-pop-link",
            textContent: "Use this chat",
            onClick: () => {
              const id = getChatId();
              if (id) chatIdInput.value = id;
            }
          })
        ]),
        chatIdInput
      ]);

      scopeSelect.addEventListener("change", () => {
        const isCurrent = scopeSelect.value === "current";
        chatIdWrap.classList.toggle("it-pop-hidden", !isCurrent);
        if (isCurrent && !chatIdInput.value.trim() && chatId) {
          chatIdInput.value = chatId;
        }
      });

      const webhookToggleInput = el("input", { type: "checkbox" });
      webhookToggleInput.checked = Boolean(s.webhookEnabled);
      const webhookSwitch = el("label", { className: "it-pop-switch" }, [
        webhookToggleInput,
        el("span", { className: "it-pop-slider" })
      ]);

      const catchUpInput = el("input", { type: "checkbox" });
      catchUpInput.checked = s.webhookCatchUp !== false;
      const catchUpSwitch = el("label", { className: "it-pop-switch" }, [
        catchUpInput,
        el("span", { className: "it-pop-slider" })
      ]);

      const imagesInput = el("input", { type: "checkbox" });
      imagesInput.checked = s.webhookImages !== false;
      const imagesSwitch = el("label", { className: "it-pop-switch" }, [
        imagesInput,
        el("span", { className: "it-pop-slider" })
      ]);

      const roleSelect = el("select", { className: "it-pop-input" }, [
        el("option", { value: "primary", textContent: "Primary (send immediately)" }),
        el("option", { value: "backup", textContent: "Backup (wait 15s, skip if synced)" })
      ]);
      roleSelect.value = s.webhookRole || "primary";

      const setMsg = (txt, kind = "") => {
        statusLine.textContent = txt;
        statusLine.className = `it-pop-status ${kind ? `it-pop-status--${kind}` : ""}`.trim();
      };

      const saveWebhook = () => {
        const url = urlInput.value.trim();
        const enabled = webhookToggleInput.checked;
        if (enabled && !Core.normalizeDiscordWebhookUrl(url)) {
          setMsg("That isn't a Discord webhook link.", "err");
          return false;
        }
        const scope = scopeSelect.value;
        const pinnedId = scope === "current" ? (chatIdInput.value.trim() || getChatId() || "") : chatIdInput.value.trim();
        updateSettings({
          webhookEnabled: enabled,
          webhookUrl: url,
          webhookScope: scope,
          webhookChatId: pinnedId,
          webhookCatchUp: catchUpInput.checked,
          webhookImages: imagesInput.checked,
          webhookRole: roleSelect.value
        });
        refreshHeaderIcons();
        setMsg("Saved.", "ok");
        return true;
      };

      webhookToggleInput.addEventListener("change", () => {
        if (!webhookToggleInput.checked) {
          updateSettings({ webhookEnabled: false });
          refreshHeaderIcons();
          setMsg("Webhook paused.");
        } else {
          saveWebhook();
        }
      });

      const testBtn = el("button", {
        type: "button",
        className: "it-pop-btn it-pop-btn--secondary",
        textContent: "Send test",
        onClick: async () => {
          const url = urlInput.value.trim();
          if (!Core.normalizeDiscordWebhookUrl(url)) {
            setMsg("That isn't a Discord webhook link.", "err");
            return;
          }
          setMsg("Sending...");
          const res = await sendWebhookTest(url);
          if (res?.ok) setMsg("Test sent.", "ok");
          else setMsg(res?.error || "Test didn't go through.", "err");
        }
      });

      const saveBtn = el("button", {
        type: "button",
        className: "it-pop-btn it-pop-btn--primary",
        textContent: "Save",
        onClick: saveWebhook
      });

      popoverEl = el("div", { className: "it-popover", role: "dialog", "aria-label": "Discord webhook settings" }, [
        el("div", { className: "it-pop-head" }, [
          el("span", { className: "it-pop-title", textContent: "Discord Webhook" }),
          webhookSwitch
        ]),
        el("div", { className: "it-pop-body" }, [
          el("p", {
            className: "it-pop-hint",
            textContent: "Original always comes first, the translation underneath it."
          }),
          el("div", { className: "it-pop-row" }, [
            el("span", { className: "it-pop-label", textContent: "Webhook URL" }),
            showLinkBtn
          ]),
          urlInput,
          el("label", { className: "it-pop-label", textContent: "Forward messages from" }),
          scopeSelect,
          chatIdWrap,
          el("div", { className: "it-pop-row", style: "margin-top:8px;" }, [
            el("span", { className: "it-pop-label", style: "margin:0;", textContent: "Catch up missed messages" }),
            catchUpSwitch
          ]),
          el("div", { className: "it-pop-row", style: "margin-top:8px;" }, [
            el("span", { className: "it-pop-label", style: "margin:0;", textContent: "Repost chat images as files" }),
            imagesSwitch
          ]),
          el("label", { className: "it-pop-label", textContent: "Device role (multi-device dedupe)" }),
          roleSelect,
          el("div", { className: "it-pop-actions" }, [testBtn, saveBtn]),
          statusLine
        ])
      ]);

      document.body.appendChild(popoverEl);
      positionPopover(anchorBtn);
    }

    function refreshHeaderIcons() {
      const s = getSettings();
      if (translateBtnEl) {
        translateBtnEl.textContent = "";
        translateBtnEl.appendChild(createLangGlyphSvg(!s.enabled));
        translateBtnEl.classList.toggle("it-head-btn--active", Boolean(s.enabled));
        translateBtnEl.title = s.enabled
          ? `Translate settings (Auto → ${s.targetLang.toUpperCase()})`
          : "Translate settings (Paused)";
      }
      if (webhookBtnEl) {
        const chatId = getChatId();
        const activeHere =
          s.webhookEnabled &&
          Boolean(Core.normalizeDiscordWebhookUrl(s.webhookUrl)) &&
          (s.webhookScope !== "current" || !s.webhookChatId || s.webhookChatId === chatId);
        webhookBtnEl.classList.toggle("it-head-btn--webhook-on", activeHere);
        webhookBtnEl.title = activeHere ? "Discord webhook settings (Active)" : "Discord webhook settings";
      }
    }

    function findChatHeaderActionsHost(rightPane) {
      if (!rightPane) return null;
      const paneRect = rightPane.getBoundingClientRect();
      if (paneRect.width < 200) return null;

      // Find the top header icons on the right side of the chat top bar (call, video, info)
      const topBtns = Array.from(rightPane.querySelectorAll('button, [role="button"]')).filter((b) => {
        if (b.closest(".it-header-controls")) return false;
        const r = b.getBoundingClientRect();
        return (
          r.width >= 20 &&
          r.width <= 56 &&
          r.height >= 20 &&
          r.height <= 56 &&
          r.top >= paneRect.top - 4 &&
          r.bottom <= paneRect.top + 96 &&
          r.left >= paneRect.left + paneRect.width * 0.45 &&
          Boolean(b.querySelector("svg"))
        );
      });

      if (topBtns.length === 0) return null;
      // Pick the leftmost of the right-side header action icons and insert cleanly right before it
      topBtns.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      const firstActionBtn = topBtns[0];

      // Walk up slightly if each icon is wrapped in its own small button container inside the horizontal action bar
      let anchor = firstActionBtn;
      while (anchor.parentElement && anchor.parentElement !== rightPane) {
        const p = anchor.parentElement;
        const pStyle = getComputedStyle(p);
        const isHorizFlex =
          (pStyle.display === "flex" || pStyle.display === "inline-flex") &&
          (pStyle.flexDirection === "row" || pStyle.flexDirection === "row-reverse");
        if (isHorizFlex && p.getBoundingClientRect().width > anchor.getBoundingClientRect().width + 16) {
          return { parent: p, beforeNode: anchor };
        }
        anchor = p;
      }
      return { parent: firstActionBtn.parentElement, beforeNode: firstActionBtn };
    }

    function ensureHeaderControls(chatContainer, split) {
      if (!Core.isInstagramDirectUrl(location.href) || !Core.getChatIdFromUrl(location.href)) {
        if (headerControlsEl?.isConnected) headerControlsEl.remove();
        closePopover();
        return;
      }

      const rightPane = split?.rightPane || chatContainer?.closest('div[role="main"]') || chatContainer?.parentElement;
      if (!rightPane) return;

      if (headerControlsEl?.isConnected && rightPane.contains(headerControlsEl)) {
        refreshHeaderIcons();
        return;
      }

      const host = findChatHeaderActionsHost(rightPane);
      if (!host?.parent) return;

      translateBtnEl = el("button", {
        type: "button",
        className: "it-head-btn",
        "aria-label": "Translate settings",
        "aria-expanded": "false",
        onClick: (ev) => {
          ev.stopPropagation();
          if (openPopoverKind === "translate") closePopover();
          else openTranslatePopover(translateBtnEl);
        }
      });

      webhookBtnEl = el(
        "button",
        {
          type: "button",
          className: "it-head-btn",
          "aria-label": "Discord webhook settings",
          "aria-expanded": "false",
          onClick: (ev) => {
            ev.stopPropagation();
            if (openPopoverKind === "webhook") closePopover();
            else openWebhookPopover(webhookBtnEl);
          }
        },
        [createCogSvg(), el("span", { className: "it-head-btn__dot", "aria-hidden": "true" })]
      );

      headerControlsEl = el("div", { className: "it-header-controls" }, [translateBtnEl, webhookBtnEl]);
      host.parent.insertBefore(headerControlsEl, host.beforeNode);
      refreshHeaderIcons();
    }

    // Close popover on outside click or Escape
    document.addEventListener(
      "pointerdown",
      (ev) => {
        if (!popoverEl) return;
        if (popoverEl.contains(ev.target)) return;
        if (headerControlsEl && headerControlsEl.contains(ev.target)) return;
        closePopover();
      },
      true
    );

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && popoverEl) closePopover();
    });

    window.addEventListener("resize", () => {
      if (currentSplit) positionResizer(currentSplit);
      if (activeAnchorBtn) positionPopover(activeAnchorBtn);
    });

    return {
      sync(chatContainer) {
        const split = ensureResizer(chatContainer);
        ensureHeaderControls(chatContainer, split);
      },
      refreshIcons: refreshHeaderIcons,
      closePopover
    };
  }

  globalThis.InstaTranslateUI = { createUIController };
})();
