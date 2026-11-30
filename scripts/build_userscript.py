#!/usr/bin/env python3
"""Bundle src/*.js into one Tampermonkey userscript."""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "dist", "flock-rebuild.user.js")
VERSION = json.load(open(os.path.join(ROOT, "manifest.json"), encoding="utf-8"))["version"]
FILES = ["util.js", "audio.js", "snapshot.js", "build.js", "main.js"]

HEADER = """// ==UserScript==
// @name         Flock Rebuild
// @namespace    flock-rebuild
// @version      {version}
// @description  清空当前网页，再让一群光标把页面一块块重建回来（拉框/打字/划线/拖拽复制）
// @author       Flock Rebuild
// @license      MIT
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==
"""

BOOT = r"""
/* ------------------------------------------------------------------ */
/* userscript shell: no toolbar icon exists, so ship a launcher pill    */
/* ------------------------------------------------------------------ */
(function () {
  "use strict";
  if (window.__flockUserscriptLoaded) return;
  window.__flockUserscriptLoaded = true;
  if (!window.Flock || typeof window.Flock.start !== "function") return;

  var pill = null;
  var busy = false;

  function makePill() {
    var b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", "Flock Rebuild");
    b.title = "Flock Rebuild — Alt+Shift+R";
    b.style.cssText = [
      "position:fixed", "right:16px", "bottom:96px", "z-index:2147483000",
      "width:38px", "height:38px", "border-radius:999px", "border:1px solid rgba(28,28,31,.18)",
      "background:#faf9f5", "box-shadow:0 6px 18px rgba(20,20,25,.18)", "cursor:pointer",
      "display:flex", "align-items:center", "justify-content:center", "padding:0",
      "transition:transform .16s ease, opacity .2s ease", "opacity:.92",
    ].join(";");
    b.innerHTML =
      '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">' +
      '<path d="M3 4l4 2-4 2z" fill="#2f6df6"/><path d="M9 9l4 2-4 2z" fill="#e0533d"/>' +
      '<path d="M14 5l4 2-4 2z" fill="#2a9d63"/><circle cx="10" cy="15" r="1.6" fill="#1c1c1f"/>' +
      "</svg>";
    b.addEventListener("mouseenter", function () { b.style.transform = "scale(1.06)"; b.style.opacity = "1"; });
    b.addEventListener("mouseleave", function () { b.style.transform = "none"; b.style.opacity = ".92"; });
    b.addEventListener("click", function (e) { e.preventDefault(); toggle(); });
    return b;
  }

  function showPill() {
    if (!pill) pill = makePill();
    if (!pill.parentNode) document.body.appendChild(pill);
    pill.style.display = "flex";
  }

  function hidePill() {
    if (pill) pill.style.display = "none";
  }

  function start() {
    if (window.Flock.active) return;
    busy = true;
    hidePill();
    window.Flock.start({ shot: null, sound: true, speed: 1, scrollY: window.scrollY });
    var t = setInterval(function () {
      if (!window.Flock.active) { clearInterval(t); busy = false; showPill(); }
    }, 400);
  }

  function stop() {
    if (window.Flock.active) window.Flock.stop();
    busy = false;
    showPill();
  }

  function toggle() { if (window.Flock.active) stop(); else start(); }

  window.addEventListener("keydown", function (e) {
    if (e.altKey && e.shiftKey && (e.key === "R" || e.key === "r")) {
      e.preventDefault(); e.stopPropagation(); toggle();
    } else if (e.key === "Escape" && window.Flock.active && !busy) {
      /* Esc is owned by the engine while a session is running */
    }
  }, true);

  showPill();
})();
"""


def main():
    parts = [HEADER.format(version=VERSION)]
    for name in FILES:
        parts.append("\n/* ===== src/%s ===== */\n" % name)
        parts.append(open(os.path.join(ROOT, "src", name), encoding="utf-8").read())
    parts.append(BOOT)
    code = "".join(parts)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(code)
    print("Built %s (%d bytes)" % (OUT, len(code)))


if __name__ == "__main__":
    main()
