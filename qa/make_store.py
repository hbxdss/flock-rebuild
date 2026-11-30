#!/usr/bin/env python3
"""Refresh the store screenshots and the demo gif from the current engine."""
import os
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STORE = os.path.join(ROOT, "store")
CHROME = "/usr/local/bin/chromium"


def nudge(pg):
    # the toolbar only appears when the pointer is in the bottom band
    pg.mouse.move(1100, 900)
    pg.mouse.move(620, 770)
    pg.wait_for_timeout(120)


def main():
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=CHROME, headless=True,
                               args=["--no-sandbox", "--allow-file-access-from-files"])
        pg = br.new_page(viewport={"width": 1280, "height": 800})
        pg.goto("file://" + ROOT + "/demo/index.html?auto=1&speed=2")
        pg.add_style_tag(content=".demo-bar{display:none!important}")
        # shot 1: early — cursors working on the hero
        pg.wait_for_timeout(3200)
        nudge(pg)
        pg.wait_for_timeout(200)
        pg.screenshot(path=os.path.join(STORE, "screenshot-1.png"))
        # shot 2: mid — scroll so the card grid is being typed in
        pg.evaluate("() => window.scrollTo(0, 640)")
        pg.wait_for_timeout(5000)
        nudge(pg)
        pg.screenshot(path=os.path.join(STORE, "screenshot-2.png"))
        # shot 3: finished — sweep the page so every layer unlocks, then top
        for _ in range(6):
            pg.evaluate("() => window.scrollBy(0, 700)")
            pg.wait_for_timeout(700)
        pg.wait_for_timeout(10000)
        pg.evaluate("() => window.scrollTo(0, 0)")
        pg.wait_for_timeout(2500)
        nudge(pg)
        pg.wait_for_timeout(300)
        pg.screenshot(path=os.path.join(STORE, "screenshot-3.png"))
        br.close()

    # gif: a short run from a clean start, 8 fps, 620px wide
    frames = []
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path=CHROME, headless=True,
                               args=["--no-sandbox", "--allow-file-access-from-files"])
        pg = br.new_page(viewport={"width": 1280, "height": 800})
        pg.goto("file://" + ROOT + "/demo/index.html?auto=1&speed=2")
        pg.add_style_tag(content=".demo-bar{display:none!important}")
        for i in range(34):
            pg.wait_for_timeout(260)
            if i == 12:
                pg.evaluate("() => window.scrollTo(0, 420)")
            frames.append(Image.open(__import__("io").BytesIO(pg.screenshot())).convert("P", palette=Image.ADAPTIVE, colors=128))
        br.close()
    small = [f.resize((620, 388)) for f in frames]
    small[0].save(os.path.join(STORE, "demo.gif"), save_all=True, append_images=small[1:],
                  duration=125, loop=0, optimize=True)
    print("ok", [os.getsize(os.path.join(STORE, f)) if False else os.path.getsize(os.path.join(STORE, f)) for f in ["screenshot-1.png", "screenshot-2.png", "screenshot-3.png", "demo.gif"]])


if __name__ == "__main__":
    main()
