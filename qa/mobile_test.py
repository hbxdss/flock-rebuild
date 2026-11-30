#!/usr/bin/env python3
"""Emulate a phone, run the userscript, tap to start, swipe to unlock."""
import os
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa", "shots", "mobile")


def main():
    os.makedirs(OUT, exist_ok=True)
    with sync_playwright() as p:
        dev = p.devices["iPhone 13"]
        br = p.chromium.launch(executable_path="/usr/local/bin/chromium", headless=True,
                               args=["--no-sandbox", "--allow-file-access-from-files"])
        ctx = br.new_context(**dev)
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.goto("file://" + ROOT + "/demo/index.html")
        pg.wait_for_timeout(500)
        pg.add_script_tag(path=os.path.join(ROOT, "dist", "flock-rebuild.user.js"))
        pg.wait_for_timeout(500)
        pg.screenshot(path=os.path.join(OUT, "m0_idle.png"))

        pill = pg.locator("button[aria-label='Flock Rebuild']")
        pill.click()
        pg.wait_for_timeout(1500)
        state = pg.evaluate("() => ({ active: !!window.Flock.active, w: innerWidth, h: innerHeight })")
        pg.screenshot(path=os.path.join(OUT, "m1_start.png"))

        bar = pg.evaluate(
            """() => { const sr = document.querySelector('[data-flock]')?.shadowRoot;
                 const b = sr && sr.querySelector('.fl-bar'); if (!b) return null;
                 const r = b.getBoundingClientRect();
                 return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width),
                         h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom),
                         btns: b.querySelectorAll('button').length}; }""")

        # swipe up (touch pan) should scroll the document and unlock layers
        before = pg.evaluate("() => scrollY")
        cdp = ctx.new_cdp_session(pg)
        x, top, bottom = 195, 620, 220
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart",
                 "touchPoints": [{"x": x, "y": top}]})
        for i in range(1, 9):
            y = top + (bottom - top) * i / 8
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove",
                     "touchPoints": [{"x": x, "y": y}]})
            pg.wait_for_timeout(60)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        pg.wait_for_timeout(400)
        after = pg.evaluate("() => scrollY")

        for _ in range(6):
            pg.wait_for_timeout(900)
            pg.evaluate("() => window.scrollBy(0, innerHeight * 0.8)")
        pg.wait_for_timeout(2000)
        pg.evaluate("() => window.scrollTo(0,0)")
        pg.wait_for_timeout(1500)
        pg.screenshot(path=os.path.join(OUT, "m2_progress.png"))
        counts = pg.evaluate(
            """() => { const sr = document.querySelector('[data-flock]')?.shadowRoot;
                 if (!sr) return {}; const l = [...sr.querySelectorAll('.fl-layer')];
                 return {total: l.length, built: l.filter(n => getComputedStyle(n).opacity === '1').length}; }""")
        print({"active": state, "bar": bar, "scroll": [before, after], "counts": counts, "errors": errs[:6]})
        br.close()


if __name__ == "__main__":
    main()
