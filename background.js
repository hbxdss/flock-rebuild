/* Flock Rebuild — service worker.
   Responsibilities: capture the page once (so media can be rasterised),
   inject the engine into the tab, and toggle it on repeated clicks. */
"use strict";

const SCRIPTS = [
  "src/util.js",
  "src/audio.js",
  "src/snapshot.js",
  "src/build.js",
  "src/main.js",
  "src/content.js",
];

const BLOCKED = /^(chrome|edge|brave|opera|vivaldi|about|devtools|view-source|chrome-extension|moz-extension):/i;
const BLOCKED_HOSTS = ["chromewebstore.google.com", "chrome.google.com"];

function isBlocked(url) {
  if (!url) return true;
  if (BLOCKED.test(url)) return true;
  try {
    const u = new URL(url);
    if (BLOCKED_HOSTS.includes(u.hostname)) return true;
    if (u.protocol === "file:" || u.protocol === "ftp:") return false;
  } catch (e) {
    return true;
  }
  return false;
}

function flash(tabId, text, color) {
  try {
    chrome.action.setBadgeBackgroundColor({ tabId, color: color || "#d14343" });
    chrome.action.setBadgeText({ tabId, text });
    setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }), 2200);
  } catch (e) {}
}

function send(tabId, msg) {
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(tabId, msg, (res) => {
        void chrome.runtime.lastError;
        resolve(res || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

async function grab(tab) {
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  } catch (e) {
    return null;
  }
}

async function inject(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: false },
    files: SCRIPTS,
    injectImmediately: true,
  });
}

async function toggle(tab) {
  if (!tab || tab.id == null) return;
  if (isBlocked(tab.url)) {
    flash(tab.id, "×");
    return;
  }

  const alive = await send(tab.id, { type: "flock:ping" });
  if (alive && alive.running) {
    await send(tab.id, { type: "flock:stop" });
    return;
  }

  // Capture before anything is drawn over the page.
  const shot = await grab(tab);
  if (!alive) {
    try {
      await inject(tab.id);
    } catch (e) {
      flash(tab.id, "!");
      return;
    }
  }
  const res = await send(tab.id, { type: "flock:start", shot: shot || null });
  if (!res || !res.ok) flash(tab.id, "!");
}

chrome.action.onClicked.addListener((tab) => {
  toggle(tab);
});

// Automatic mode: only on sites the user explicitly granted.
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== "complete" || !tab || !tab.url) return;
  if (isBlocked(tab.url)) return;

  let cfg;
  try {
    cfg = await chrome.storage.local.get({ mode: "click", sites: [] });
  } catch (e) {
    return;
  }
  if (cfg.mode === "click") return;

  let host = "";
  try {
    host = new URL(tab.url).hostname;
  } catch (e) {
    return;
  }

  if (cfg.mode === "sites" && !(cfg.sites || []).some((s) => host === s || host.endsWith("." + s))) return;

  const origin = "https://" + host + "/*";
  let granted = false;
  try {
    granted = await chrome.permissions.contains({ origins: [origin] });
  } catch (e) {
    granted = false;
  }
  if (!granted) return;

  const alive = await send(tabId, { type: "flock:ping" });
  if (alive) return;

  try {
    await inject(tabId);
  } catch (e) {
    return;
  }
  // Without activeTab there is no screenshot, so media falls back to placeholders.
  await new Promise((r) => setTimeout(r, 180));
  await send(tabId, { type: "flock:start", shot: null, auto: true });
});
