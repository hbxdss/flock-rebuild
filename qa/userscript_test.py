#!/usr/bin/env python3
"""Smoke-test dist/flock-rebuild.user.js against the local demo page."""
import os
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa", "shots")


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path="/usr/local/bin/chromium", headless=True,
                               args=["--no-sandbox", "--allow-file-access-from-files"])
        pg = br.new_page(viewport={"width": 1440, "height": 900})
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto("file://" + ROOT + "/demo/index.html")
        pg.wait_for_timeout(400)
        pg.add_script_tag(path=os.path.join(ROOT, "dist", "flock-rebuild.user.js"))
        pg.wait_for_timeout(400)
        pill = pg.evaluate("() => !!window.__flockUserscriptLoaded && !!window.Flock")
        pg.screenshot(path=os.path.join(OUT, "tm_0_idle.png"))
        pg.keyboard.down("Alt"); pg.keyboard.down("Shift"); pg.keyboard.press("KeyR")
        pg.keyboard.up("Shift"); pg.keyboard.up("Alt")
        pg.wait_for_timeout(1200)
        active = pg.evaluate("() => !!window.Flock.active")
        pg.screenshot(path=os.path.join(OUT, "tm_1_start.png"))
        for _ in range(8):
            pg.wait_for_timeout(1000)
            pg.evaluate("() => window.scrollBy(0, 700)")
        pg.wait_for_timeout(3000)
        pg.evaluate("() => window.scrollTo(0, 0)")
        pg.wait_for_timeout(2000)
        pg.screenshot(path=os.path.join(OUT, "tm_2_progress.png"))
        counts = pg.evaluate(
            """() => { const sr = document.querySelector('[data-flock]')?.shadowRoot;
                 if (!sr) return {}; const l = [...sr.querySelectorAll('.fl-layer')];
                 return {total: l.length, built: l.filter(n => getComputedStyle(n).opacity === '1').length}; }""")
        pg.keyboard.press("Escape")
        pg.wait_for_timeout(700)
        stopped = pg.evaluate("() => !window.Flock.active")
        pg.screenshot(path=os.path.join(OUT, "tm_3_stopped.png"))
        print({"loaded": pill, "activeAfterHotkey": active, "counts": counts,
               "escStopped": stopped, "errors": errs[:6]})
        br.close()


if __name__ == "__main__":
    main()
