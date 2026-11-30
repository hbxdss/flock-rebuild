#!/usr/bin/env python3
"""Load a real site, run the engine, screenshot, and pixel-diff.

  python3 qa/sitecheck.py https://example.com --scroll 700 --time 30
"""
import argparse, base64, json, os, sys, time
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "qa", "sites")
CHROME = "/usr/local/bin/chromium"
SCRIPTS = ["src/util.js", "src/audio.js", "src/snapshot.js", "src/build.js", "src/main.js"]


def diff(a, b):
    from PIL import Image, ImageChops
    ia, ib = Image.open(a).convert("RGB"), Image.open(b).convert("RGB")
    if ia.size != ib.size:
        ib = ib.resize(ia.size)
    d = ImageChops.difference(ia, ib)
    px = list(d.convert("L").getdata())
    mean = sum(px) / len(px)
    bad = sum(1 for v in px if v > 26) / len(px) * 100
    return mean, bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("url")
    ap.add_argument("--scroll", type=int, default=700)
    ap.add_argument("--time", type=float, default=30)
    ap.add_argument("--width", type=int, default=1440)
    ap.add_argument("--height", type=int, default=900)
    ap.add_argument("--tag", default=None)
    ap.add_argument("--mobile", action="store_true")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    tag = a.tag or a.url.replace("https://", "").replace("/", "_")[:40]

    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=CHROME, headless=True, args=["--no-sandbox", "--autoplay-policy=no-user-gesture-required"])
        ctx = br.new_context(viewport={"width": a.width, "height": a.height}, bypass_csp=True, ignore_https_errors=True,
                             is_mobile=a.mobile, has_touch=a.mobile,
                             user_agent=("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" if a.mobile else None))
        pg = ctx.new_page()
        errs = []
        pg.on("pageerror", lambda e: errs.append(str(e)))
        pg.goto(a.url, wait_until="domcontentloaded", timeout=90000)
        pg.wait_for_timeout(2500)
        pg.evaluate("() => window.scrollTo(0,0)")
        pg.wait_for_timeout(300)
        orig = os.path.join(OUT, f"{tag}.orig.png")
        pg.screenshot(path=orig)

        shot = "data:image/png;base64," + base64.b64encode(open(orig, "rb").read()).decode()
        for f in SCRIPTS:
            pg.add_script_tag(path=os.path.join(ROOT, f))
        stat = pg.evaluate(
            """(shot) => { const plan = Flock.analyze();
                 Flock.start({shot: shot, sound: false, speed: 3});
                 return {layers: plan.layers.length, pageH: plan.pageH, truncated: !!plan.truncated}; }""",
            shot)
        # push the page down so offscreen layers unlock, then come back
        t0 = time.time()
        total = pg.evaluate("() => window.innerHeight + document.body.scrollHeight")
        y = 0
        while time.time() - t0 < a.time:
            y += a.scroll
            pg.evaluate("(y) => window.scrollTo(0, y)", y)
            pg.wait_for_timeout(1000)
            if y > 6000:
                break
        pg.evaluate("() => window.scrollTo(0,0)")
        pg.wait_for_timeout(1200)
        built = os.path.join(OUT, f"{tag}.built.png")
        pg.screenshot(path=built)
        counts = pg.evaluate(
            """() => { const sr = document.querySelector('[data-flock]')?.shadowRoot;
                 if (!sr) return {}; const l = [...sr.querySelectorAll('.fl-layer')];
                 return {total: l.length, built: l.filter(n => getComputedStyle(n).opacity === '1').length}; }""")
        br.close()

    m, bad = diff(orig, built)
    print(json.dumps({"tag": tag, "url": a.url, "layers": stat, "counts": counts,
                      "diffMean": round(m, 2), "diffPct": round(bad, 2),
                      "shots": [orig, built], "errors": errs[:5]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
