/* Flock Rebuild — options logic. */
"use strict";

const $ = (id) => document.getElementById(id);
const status = $("status");

function setStatus(text, warn) {
  status.textContent = text;
  status.className = warn ? "warn" : "";
  if (text) setTimeout(() => { if (status.textContent === text) status.textContent = ""; }, 2600);
}

function parseSites(raw) {
  return (raw || "")
    .split(/\n|,|;|\s/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter((s) => s && s.includes(".") && !s.includes("*"));
}

function originsFor(sites) {
  return sites.map((h) => "https://" + h + "/*");
}

function paint(cfg) {
  const mode = cfg.mode || "click";
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === mode;
  $("sites").value = (cfg.sites || []).join("\n");
  $("sites").disabled = mode !== "sites";
}

async function load() {
  const cfg = await chrome.storage.local.get({ mode: "click", sites: [] });
  paint(cfg);
}

async function save() {
  const mode = (document.querySelector('input[name="mode"]:checked') || {}).value || "click";
  const sites = parseSites($("sites").value);

  if (mode === "sites" && !sites.length) {
    setStatus("先填至少一个域名", true);
    return;
  }

  if (mode !== "click") {
    const origins = mode === "all" ? ["<all_urls>"] : originsFor(sites);
    let granted = false;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (e) {
      granted = false;
    }
    if (!granted) {
      setStatus("未获授权，仍保持仅点击模式", true);
      await chrome.storage.local.set({ mode: "click" });
      paint({ mode: "click", sites });
      return;
    }
  }

  await chrome.storage.local.set({ mode, sites });
  setStatus("已保存");
  paint({ mode, sites });
}

async function release() {
  try {
    const all = await chrome.permissions.getAll();
    const origins = (all.origins || []).filter((o) => o !== "https://*/*" && o !== "<all_urls>");
    if (origins.length) await chrome.permissions.remove({ origins });
    if ((all.origins || []).includes("https://*/*")) await chrome.permissions.remove({ origins: ["https://*/*"] });
    await chrome.permissions.remove({ origins: ["<all_urls>"] });
  } catch (e) {}
  await chrome.storage.local.set({ mode: "click" });
  await load();
  setStatus("已收回站点权限");
}

for (const r of document.querySelectorAll('input[name="mode"]')) {
  r.addEventListener("change", () => {
    $("sites").disabled = r.value !== "sites";
  });
}

$("save").addEventListener("click", save);
$("release").addEventListener("click", release);
load();
