#!/usr/bin/env python3
"""Flock Rebuild — headless acceptance harness.

  python3 qa/run.py demo --times 0.5,2,5,10,20
  python3 qa/run.py ext  --times 1,4,8,14

demo: opens demo/index.html?auto=1 and screenshots the rebuild.
ext : loads the unpacked extension, injects it into a tab from the service
      worker (toolbar clicks cannot be scripted), then screenshots.
"""
import argparse
import json
import os
import sys
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = "file://" + os.path.join(ROOT, "demo", "index.html")
SHOTS = os.path.join(ROOT, "qa", "shots")
CHROME = "/usr/local/bin/chromium"
SCRIPTS = ["src/util.js", "src/audio.js", "src/snapshot.js", "src/build.js", "src/main.js", "src/content.js"]


def ensure_dirs():
    os.makedirs(SHOTS, exist_ok=True)


def capture(page, tag, times, sink, errors, scroll_every=0):
    prev = 0.0
    for i, t in enumerate(times):
        page.wait_for_timeout(int((t - prev) * 1000))
        prev = t
        if scroll_every and i > 0:
            page.evaluate("(px) => window.scrollBy(0, px)", scroll_every)
            page.wait_for_timeout(600)
        path = os.path.join(SHOTS, f"{tag}_{str(t).replace('.', 'p')}.png")
        page.screenshot(path=path)
        sink.append(path)
        info = page.evaluate(
            """() => {
              const sr = document.querySelector('[data-flock]')?.shadowRoot;
              if (!sr) return { running: false };
              const layers = [...sr.querySelectorAll('.fl-layer')];
              return { running: true, total: layers.length,
                       built: layers.filter(n => getComputedStyle(n).opacity === '1').length };
            }"""
        )
        errors.append(f"---- t={t}s {info}")


def run_demo(p, times, speed, scroll_every=0):
    browser = p.chromium.launch(
        executable_path=CHROME, headless=True,
        args=["--no-sandbox", "--allow-file-access-from-files", "--autoplay-policy=no-user-gesture-required"],
    )
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    errors = []
    page.on("console", lambda m: errors.append(f"[console:{m.type}] {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))
    page.goto(f"{DEMO}?auto=1&speed={speed}", wait_until="load")
    sink = []
    capture(page, "demo", times, sink, errors, scroll_every)
    browser.close()
    return sink, errors


def run_ext(p, times):
    ext_dir = ROOT
    ctx = p.chromium.launch_persistent_context(
        user_data_dir="/tmp/flock-profile",
        executable_path=CHROME,
        headless=True,
        viewport={"width": 1440, "height": 900},
        args=[
            "--no-sandbox", "--disable-extensions-except=" + ext_dir,
            "--load-extension=" + ext_dir,
            "--autoplay-policy=no-user-gesture-required",
        ],
    )
    errors = []
    worker = None
    for _ in range(60):
        if ctx.service_workers:
            worker = ctx.service_workers[0]
            break
        time.sleep(0.25)
    if worker is None:
        errors.append("[ext] service worker never started")
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.on("console", lambda m: errors.append(f"[console:{m.type}] {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"[pageerror] {e}"))
    page.goto(DEMO + "?auto=1", wait_until="load")
    errors.append(f"[ext] worker={worker is not None}")
    sink = []
    capture(page, "ext", times, sink, errors)
    ctx.close()
    return sink, errors


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["demo", "ext"])
    ap.add_argument("--times", default="0.5,2,5,10,20")
    ap.add_argument("--speed", default="1")
    ap.add_argument("--scroll", type=int, default=0)
    args = ap.parse_args()
    times = [float(x) for x in args.times.split(",")]
    ensure_dirs()
    with sync_playwright() as p:
        if args.mode == "demo":
            shots, errors = run_demo(p, times, args.speed, args.scroll)
        else:
            shots, errors = run_ext(p, times)
    print(json.dumps({"shots": shots, "errors": errors}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
