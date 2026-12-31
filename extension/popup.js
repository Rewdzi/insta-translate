(() => {
  "use strict";

  const Core = globalThis.InstaTranslateCore;
  const $ = (id) => document.getElementById(id);

  const els = {
    enabled: $("enabled"),
    liveBanner: $("liveBanner"),
    targetLang: $("targetLang"),
    provider: $("provider"),
    deeplRow: $("deeplRow"),
    deeplApiKey: $("deeplApiKey"),
    toggleDeeplKey: $("toggleDeeplKey"),
    rescanBtn: $("rescanBtn"),
    webhookEnabled: $("webhookEnabled"),
    webhookUrl: $("webhookUrl"),
    toggleWebhookUrl: $("toggleWebhookUrl"),
    webhookScope: $("webhookScope"),
    chatIdRow: $("chatIdRow"),
    webhookChatId: $("webhookChatId"),
    webhookCatchUp: $("webhookCatchUp"),
    webhookImages: $("webhookImages"),
    webhookRole: $("webhookRole"),
    pinCurrentChat: $("pinCurrentChat"),
    testWebhook: $("testWebhook"),
    saveBtn: $("saveBtn"),
    status: $("status")
  };

  let activeTabId = null;
  let activeChatId = null;

  function setStatus(text, kind = "") {
    els.status.textContent = text;
    els.status.className = `status ${kind}`.trim();
  }

  function setBanner(text, kind = "") {
    els.liveBanner.textContent = text;
    els.liveBanner.className = `live-banner ${kind}`.trim();
  }

  function syncVisibility() {
    els.deeplRow.classList.toggle("hidden", els.provider.value !== "deepl");
    els.chatIdRow.classList.toggle("hidden", els.webhookScope.value !== "current");
  }

  function collectSettings() {
    return {
      enabled: els.enabled.checked,
      targetLang: els.targetLang.value,
      provider: els.provider.value,
      deeplApiKey: els.deeplApiKey.value.trim(),
      webhookEnabled: els.webhookEnabled.checked,
      webhookUrl: els.webhookUrl.value.trim(),
      webhookScope: els.webhookScope.value,
      webhookChatId: els.webhookChatId.value.trim(),
      webhookCatchUp: els.webhookCatchUp.checked,
      webhookImages: els.webhookImages.checked,
      webhookRole: els.webhookRole.value
    };
  }

  function saveSettings(silent = false) {
    const next = collectSettings();
    if (next.webhookEnabled && !Core.normalizeDiscordWebhookUrl(next.webhookUrl)) {
      if (!silent) setStatus("Invalid Discord webhook URL.", "err");
      return false;
    }
    chrome.storage.local.set(next, () => {
      if (!silent) setStatus("Saved.", "ok");
    });
    return true;
  }

  function refreshLiveStatus() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs?.[0];
      if (!tab?.id) {
        setBanner("Open instagram.com/direct to use.");
        return;
      }
      activeTabId = tab.id;
      const url = tab.url || "";
      if (url && !url.includes("instagram.com")) {
        setBanner("Open instagram.com/direct to use.");
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: "IT_STATUS" }, (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          setBanner("Refresh your Instagram tab (F5) to activate InstaTranslate.", "warn");
          return;
        }
        activeChatId = res.chatId || null;
        if (!res.isDirect) {
          setBanner("Open a chat under instagram.com/direct/t/...");
          return;
        }
        if (!res.enabled) {
          setBanner("Paused — toggle switch on to translate.");
          return;
        }
        if (res.lastError) {
          setBanner(`Error: ${res.lastError}`, "warn");
          return;
        }
        if (!res.chatFound) {
          setBanner("Open a conversation to start translating.");
          return;
        }
        const via = res.lastProvider ? ` via ${res.lastProvider}` : "";
        const wh = res.webhookStatus && res.webhookStatus !== "Off" ? ` • Webhook: ${res.webhookStatus}` : "";
        setBanner(
          `Active • ${res.candidatesFound} msgs • ${res.translatedCount} translated${via}${wh}`,
          "ok"
        );
      });
    });
  }

  chrome.storage.local.get(Core.DEFAULT_SETTINGS, (stored) => {
    const s = { ...Core.DEFAULT_SETTINGS, ...stored };
    els.enabled.checked = s.enabled;
    els.targetLang.value = s.targetLang;
    els.provider.value = s.provider;
    els.deeplApiKey.value = s.deeplApiKey;
    els.webhookEnabled.checked = s.webhookEnabled;
    els.webhookUrl.value = s.webhookUrl;
    els.webhookScope.value = s.webhookScope;
    els.webhookChatId.value = s.webhookChatId;
    els.webhookCatchUp.checked = s.webhookCatchUp !== false;
    els.webhookImages.checked = s.webhookImages !== false;
    els.webhookRole.value = s.webhookRole || "primary";
    syncVisibility();
    refreshLiveStatus();
  });

  els.enabled.addEventListener("change", () => saveSettings(true));
  els.targetLang.addEventListener("change", () => saveSettings(true));
  els.provider.addEventListener("change", () => {
    syncVisibility();
    saveSettings(true);
  });
  els.webhookEnabled.addEventListener("change", () => {
    if (!els.webhookEnabled.checked) {
      saveSettings(true);
      setStatus("Webhook paused.");
    } else if (!saveSettings(false)) {
      els.webhookEnabled.checked = false;
    }
  });
  els.webhookScope.addEventListener("change", () => {
    syncVisibility();
    saveSettings(true);
  });
  els.webhookCatchUp.addEventListener("change", () => saveSettings(true));
  els.webhookImages.addEventListener("change", () => saveSettings(true));
  els.webhookRole.addEventListener("change", () => saveSettings(true));

  els.toggleDeeplKey.addEventListener("click", () => {
    const show = els.deeplApiKey.type === "password";
    els.deeplApiKey.type = show ? "text" : "password";
    els.toggleDeeplKey.textContent = show ? "Hide" : "Show";
  });
  els.toggleWebhookUrl.addEventListener("click", () => {
    const show = els.webhookUrl.type === "password";
    els.webhookUrl.type = show ? "text" : "password";
    els.toggleWebhookUrl.textContent = show ? "Hide" : "Show";
  });

  els.pinCurrentChat.addEventListener("click", () => {
    if (activeChatId) {
      els.webhookChatId.value = activeChatId;
      saveSettings(false);
    } else {
      setStatus("Open an Instagram chat thread first.", "err");
    }
  });

  els.rescanBtn.addEventListener("click", () => {
    if (!activeTabId) return;
    chrome.tabs.sendMessage(activeTabId, { type: "IT_RESCAN" }, () => {
      if (chrome.runtime.lastError) {
        setBanner("Refresh your Instagram tab (F5) first.", "warn");
        return;
      }
      setStatus("Scanning chat...", "ok");
      setTimeout(refreshLiveStatus, 900);
    });
  });

  els.saveBtn.addEventListener("click", () => saveSettings(false));

  els.testWebhook.addEventListener("click", () => {
    const url = els.webhookUrl.value.trim();
    if (!Core.normalizeDiscordWebhookUrl(url)) {
      setStatus("Paste a valid Discord webhook URL first.", "err");
      return;
    }
    setStatus("Sending test...");
    chrome.runtime.sendMessage({ type: "IT_WEBHOOK_TEST", payload: { webhookUrl: url } }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) {
        setStatus(res?.error || "Test failed.", "err");
      } else {
        setStatus("Test sent to Discord.", "ok");
      }
    });
  });
})();
