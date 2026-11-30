/* Flock — page analysis: turn a live DOM into a rebuild plan.
   Everything here is derived from measured geometry plus a whitelist of
   computed visual properties; no third-party code is involved. */
(function () {
  "use strict";
  const F = window.Flock;

  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "LINK", "META", "HEAD", "TITLE", "NOSCRIPT",
    "TEMPLATE", "BR", "OPTION", "PARAM", "SOURCE", "TRACK", "COLGROUP",
  ]);
  const MEDIA_TAGS = new Set(["IMG", "SVG", "VIDEO", "CANVAS", "IFRAME", "EMBED", "OBJECT"]);
  const TEXT_DISPLAY = new Set([
  "block", "inline-block", "list-item", "flex", "table-cell", "flow-root",
  "inline", "inline-flex", "inline-grid", "inline-table", "table",
]);

  // Properties copied onto frozen text clones. Layout engines stay out of it.
  const TEXT_PROPS = [
    "font-family", "font-size", "font-weight", "font-style", "font-stretch",
    "font-variant", "line-height", "letter-spacing", "word-spacing",
    "text-transform", "text-align", "text-indent", "white-space",
    "word-break", "overflow-wrap", "color",
    "text-decoration-line", "text-decoration-color", "text-decoration-thickness",
    "text-decoration-style", "vertical-align", "direction",
    "font-feature-settings", "font-kerning",
    "-webkit-text-stroke-width", "-webkit-text-stroke-color",
    "-webkit-text-fill-color", "background-clip",
    "background-color", "background-image", "background-size", "background-position",
    "border-top", "border-right", "border-bottom", "border-left",
    "border-radius", "padding", "display", "opacity", "list-style-type",
    "list-style-position",
  ];

  function alpha(color) {
    if (!color) return 0;
    if (color === "transparent") return 0;
    const m = color.match(/^rgba?\(([^)]+)\)/);
    if (m) {
      const p = m[1].split(",").map(parseFloat);
      return p.length < 4 ? 1 : p[3];
    }
    return 1;
  }

  function rectDoc(el, sx, sy) {
    const r = el.getBoundingClientRect();
    return { x: r.left + sx, y: r.top + sy, w: r.width, h: r.height };
  }

  // Inline icons inside a text clone are painted by page CSS that the shadow
  // tree cannot see, so bake their computed paint properties too.
  function svgSpacers(root, clone) {
    const srcs = Array.from(root.querySelectorAll("svg"));
    const dsts = Array.from(clone.querySelectorAll("svg"));
    dsts.forEach((dst, i) => {
      const src = srcs[i];
      if (src) bakeSvg(src, dst);
    });
  }

  // Deep-clone an element with a frozen, inline copy of its typography.
  function freezeSubtree(root) {
    const srcAll = [root].concat(Array.from(root.querySelectorAll("*")));
    const clone = root.cloneNode(true);
    Array.from(clone.querySelectorAll("script,video,audio,iframe,object,embed,canvas")).forEach((n) => n.remove());
    const cloneAll = [clone].concat(Array.from(clone.querySelectorAll("*")));
    const n = Math.min(srcAll.length, cloneAll.length);
    for (let i = 0; i < n; i++) {
      const src = srcAll[i];
      const dst = cloneAll[i];
      let cs;
      try {
        cs = getComputedStyle(src);
      } catch (e) {
        continue;
      }
      let css = "";
      for (const p of TEXT_PROPS) {
        const v = cs.getPropertyValue(p);
        if (v && v !== "none" && v !== "normal" && v !== "auto") css += p + ":" + v + ";";
      }
      css += "margin:0;float:none;transform:none;box-sizing:border-box;cursor:default;";
      dst.setAttribute("style", css);
      dst.removeAttribute("id");
      dst.removeAttribute("class");
      if (dst.tagName === "A") dst.removeAttribute("href");
      if (dst.tagName === "IMG") {
        dst.setAttribute("draggable", "false");
        if (dst.getAttribute("width")) dst.removeAttribute("width");
        if (dst.getAttribute("height")) dst.removeAttribute("height");
      }
    }
    svgSpacers(root, clone);
    return clone;
  }

  function lineBoxes(el, sx, sy) {
    const frags = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const t = node.nodeValue;
      if (!t || !t.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        if (r.width < 0.5 || r.height < 0.5) continue;
        frags.push({ x0: r.left + sx, x1: r.right + sx, y0: r.top + sy, y1: r.bottom + sy });
      }
      if (range.detach) range.detach();
    }
    // Merge fragments that share a baseline band into one logical line.
    const merged = [];
    for (const f of frags) {
      // Only fold fragments that actually touch: inline spans on one line merge,
      // neighbouring columns or nav items stay separate.
      const hit = merged.find(
        (m) =>
          Math.abs(f.y0 - m.y0) < 4 &&
          Math.abs(f.y1 - m.y1) < 6 &&
          f.x0 <= m.x1 + 2 &&
          m.x0 <= f.x1 + 2
      );
      if (hit) {
        hit.x0 = Math.min(hit.x0, f.x0);
        hit.x1 = Math.max(hit.x1, f.x1);
        hit.y0 = Math.min(hit.y0, f.y0);
        hit.y1 = Math.max(hit.y1, f.y1);
      } else {
        merged.push(Object.assign({}, f));
      }
    }
    merged.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    return merged.slice(0, 32).map((m) => ({
      dx: m.x0, dy: m.y0, w: m.x1 - m.x0, h: m.y1 - m.y0,
    }));
  }

  function isTextBlock(el, cs) {
    const txt = el.textContent;
    if (!txt || !txt.trim()) return false;
    if (!TEXT_DISPLAY.has(cs.display)) return false;
    if (el.children.length > 10) return false;
    for (const k of el.children) {
      const kcs = getComputedStyle(k);
      const d = kcs.display;
      if (d && !/^inline/.test(d) && d !== "contents" && d !== "none") return false;
      if (kcs.position === "absolute") return false;
    }
    return true;
  }

  function borderParts(cs) {
    const out = { top: null, right: null, bottom: null, left: null };
    const map = [
      ["top", "borderTopWidth", "borderTopStyle", "borderTopColor"],
      ["right", "borderRightWidth", "borderRightStyle", "borderRightColor"],
      ["bottom", "borderBottomWidth", "borderBottomStyle", "borderBottomColor"],
      ["left", "borderLeftWidth", "borderLeftStyle", "borderLeftColor"],
    ];
    for (const [side, w, st, c] of map) {
      const width = parseFloat(cs[w]);
      const style = cs[st];
      if (width > 0 && style !== "none" && alpha(cs[c]) > 0.02) {
        out[side] = width + "px " + style + " " + cs[c];
      }
    }
    return out;
  }

  function borderCss(cs) {
    const sides = [];
    const map = [
      ["top", "borderTopWidth", "borderTopStyle", "borderTopColor"],
      ["right", "borderRightWidth", "borderRightStyle", "borderRightColor"],
      ["bottom", "borderBottomWidth", "borderBottomStyle", "borderBottomColor"],
      ["left", "borderLeftWidth", "borderLeftStyle", "borderLeftColor"],
    ];
    for (const [side, w, st, c] of map) {
      const width = parseFloat(cs[w]);
      const style = cs[st];
      if (width > 0 && style !== "none" && alpha(cs[c]) > 0.02) {
        sides.push(width + "px " + style + " " + cs[c]);
      }
    }
    return sides.length === 4 ? sides.join(" ") : null;
  }

  // SVG inside a page is styled by page CSS that will not exist in our shadow
  // tree, so bake the computed paint properties into inline styles first.
  const SVG_PROPS = [
    "fill", "fill-opacity", "stroke", "stroke-opacity", "stroke-width",
    "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity",
    "color", "font-family", "font-size", "font-weight", "font-style",
    "text-anchor", "dominant-baseline", "letter-spacing", "word-spacing",
    "stop-color", "stop-opacity", "paint-order", "visibility", "display",
  ];

  function bakeSvg(src, dst) {
    const srcs = [src].concat(Array.from(src.querySelectorAll("*")));
    const dsts = [dst].concat(Array.from(dst.querySelectorAll("*")));
    for (let i = 0; i < srcs.length && i < dsts.length; i++) {
      let cs;
      try { cs = getComputedStyle(srcs[i]); } catch (e) { continue; }
      let decl = "";
      for (const prop of SVG_PROPS) {
        const v = cs.getPropertyValue(prop);
        if (v) decl += prop + ":" + v + ";";
      }
      if (decl) dsts[i].setAttribute("style", decl);
    }
  }

  function freezeSvg(el) {
    const clone = el.cloneNode(true);
    bakeSvg(el, clone);
    return new XMLSerializer().serializeToString(clone);
  }

  function sanitizeSvg(markup) {
    return markup
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\son\w+\s*=\s*"[^"]*"/gi, "")
      .replace(/\son\w+\s*=\s*'[^']*'/gi, "")
      .replace(/<iframe[\s\S]*?<\/iframe>/gi, "");
  }

  F.analyze = function (rootEl) {
    const sx = window.scrollX;
    const sy = window.scrollY;
    const vw = Math.max(window.innerWidth, 320);
    const vh = Math.max(window.innerHeight, 320);
    const root = document.documentElement;
    const body = document.body || root;

    const docW = Math.min(Math.max(root.scrollWidth, body.scrollWidth, vw), 3200);
    const docH = Math.min(Math.max(root.scrollHeight, body.scrollHeight, vh), 40000);

    // Page surface: body paint first, then html, then white.
    const bcs = getComputedStyle(body);
    const hcs = getComputedStyle(root);
    let bg = "rgb(255,255,255)";
    if (alpha(bcs.backgroundColor) > 0.05) bg = bcs.backgroundColor;
    else if (alpha(hcs.backgroundColor) > 0.05) bg = hcs.backgroundColor;
    const bgImage = bcs.backgroundImage && bcs.backgroundImage !== "none" ? bcs.backgroundImage : null;

    const layers = [];
    const rasters = [];
    const layerOf = new WeakMap();
    let seq = 0;
    let nodes = 0;
    // phones have far less head than a desktop tab; scale the budget down
    const LIGHT = (navigator.deviceMemory || 8) <= 4 ||
      Math.min(window.innerWidth, window.innerHeight) <= 500;
    const MAX_NODES = LIGHT ? 9000 : 16000;
    const MAX_LAYERS = LIGHT ? 1200 : 2600;
    let truncated = false;

    function add(layer) {
      if (layers.length >= MAX_LAYERS) return null;
      layer.id = "l" + ++seq;
      layer.depth = layer.depth || 0;
      layers.push(layer);
      return layer;
    }

    function visit(el, parentId, depth, dupOf) {
      if (!el || el.nodeType !== 1) return;
      if (nodes++ > MAX_NODES) { truncated = true; return; }
      if (layers.length >= MAX_LAYERS) { truncated = true; return; }
      const tag = el.tagName;
      if (SKIP_TAGS.has(tag)) return;
      if (el.hasAttribute && el.hasAttribute("data-flock")) return;
      let cs;
      try {
        cs = getComputedStyle(el);
      } catch (e) {
        return;
      }
      if (cs.display === "none" || cs.visibility === "hidden" || alpha(cs.opacity) === 0) return;
      if (cs.contentVisibility === "hidden") return;
      // visually-hidden helpers (sr-only and friends) keep full text but clip
      // it away; without this they show up as stray words in the rebuild
      if (cs.clip && cs.clip !== "auto") return;
      if (cs.clipPath && cs.clipPath !== "none" && /inset\(\s*50%/.test(cs.clipPath)) return;
      // a closed <details> still lays its content out in Chrome, but the page
      // shows only the <summary> — treat the rest as invisible
      const det = el.closest ? el.closest("details") : null;
      if (det && !det.open && el !== det) {
        const sum = det.querySelector("summary");
        if (!sum || !sum.contains(el)) return;
      }

      if (tag === "HR") {
        const r = rectDoc(el, sx, sy);
        if (r.w < 1) return;
        const th = Math.max(1, parseFloat(cs.borderTopWidth) || r.h || 1);
        const c = alpha(cs.borderTopColor) > 0.02 ? cs.borderTopColor : cs.backgroundColor;
        add({ kind: "line", x: r.x, y: r.y + Math.min(1, r.h), w: r.w, h: th, dx: 1, dy: 0, color: c, parent: parentId, depth });
        return;
      }

      // display:contents has no box of its own but is the usual wrapper for
      // real content, so descend through it instead of dropping the subtree.
      if (cs.display === "contents") {
        for (const c of el.children) visit(c, parentId, depth + 1, null);
        return;
      }

      const r = rectDoc(el, sx, sy);
      if (r.w < 1 || r.h < 1) {
        for (const c of el.children) visit(c, parentId, depth + 1, null);
        return;
      }

      if (MEDIA_TAGS.has(tag)) {
        const base = { kind: "media", x: r.x, y: r.y, w: r.w, h: r.h, parent: parentId, depth, radius: cs.borderRadius, dupOf: !!dupOf };
        if (tag === "IMG") {
          const src = el.currentSrc || el.src || "";
          if (src && el.getAttribute("srcset") == null || src) {
            const l = add(Object.assign(base, {
              sub: "img", src,
              fit: cs.objectFit || "fill",
              pos: cs.objectPosition || "50% 50%",
            }));
            if (l) { layerOf.set(el, l.id); if (dupOf) markDup(l, dupOf); }
            return;
          }
        } else if (tag === "SVG") {
          const l = add(Object.assign(base, { sub: "svg", markup: sanitizeSvg(freezeSvg(el)).slice(0, 30000) }));
          if (l) { layerOf.set(el, l.id); if (dupOf) markDup(l, dupOf); }
          return;
        } else {
          const l = add(Object.assign(base, { sub: "raster", poster: tag === "VIDEO" ? el.poster || "" : "" }));
          if (l) {
            layerOf.set(el, l.id);
            rasters.push({ id: l.id, x: r.x, y: r.y, w: r.w, h: r.h });
            if (dupOf) markDup(l, dupOf);
          }
          return;
        }
      }

      // A lone side border on a textless, childless box reads as a rule.
      const bw = [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].map(parseFloat);
      const paintedBg = alpha(cs.backgroundColor) > 0.02 || (cs.backgroundImage && cs.backgroundImage !== "none");
      const borderCount = bw.filter((v) => v > 0).length;
      if (!paintedBg && borderCount === 1 && el.children.length === 0 && !el.textContent.trim()) {
        const idx = bw.findIndex((v) => v > 0);
        const colors = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
        const col = colors[idx];
        const th = Math.max(1, bw[idx]);
        if (idx === 0) add({ kind: "line", x: r.x, y: r.y, w: r.w, h: th, dx: 1, dy: 0, color: col, parent: parentId, depth });
        if (idx === 2) add({ kind: "line", x: r.x, y: r.y + r.h - th, w: r.w, h: th, dx: 1, dy: 0, color: col, parent: parentId, depth });
        if (idx === 1) add({ kind: "line", x: r.x + r.w - th, y: r.y, w: r.w, h: r.h, dx: 0, dy: 1, color: col, parent: parentId, depth });
        if (idx === 3) add({ kind: "line", x: r.x, y: r.y, w: r.w, h: r.h, dx: 0, dy: 1, color: col, parent: parentId, depth });
        return;
      }

      let selfId = parentId;
      const shadow = cs.boxShadow && cs.boxShadow !== "none" ? cs.boxShadow : null;
      const painted = paintedBg || borderCount > 0 || shadow;

      const addBox = () => {
        const b = add({
          kind: "box", x: r.x, y: r.y, w: r.w, h: r.h,
          bg: alpha(cs.backgroundColor) > 0.02 ? cs.backgroundColor : null,
          bgImage: cs.backgroundImage && cs.backgroundImage !== "none" ? cs.backgroundImage : null,
          bgSize: cs.backgroundSize, bgRepeat: cs.backgroundRepeat, bgPos: cs.backgroundPosition,
          border: borderCss(cs), borders: borderParts(cs), radius: cs.borderRadius,
          shadow, opacity: parseFloat(cs.opacity), parent: parentId, depth,
        });
        if (b) {
          selfId = b.id;
          layerOf.set(el, b.id);
          if (dupOf) markDup(b, dupOf);
        }
      };

      if (isTextBlock(el, cs)) {
        // A text block that is also painted (buttons, pills, chips) needs both:
        // the surface first, the type on top of it.
        if (painted) addBox();
        // Range rects are absolute; the plan stores element-relative offsets.
        const lines = lineBoxes(el, sx, sy).map((ln) => ({
          dx: ln.dx - r.x, dy: ln.dy - r.y, w: ln.w, h: ln.h,
        }));
        const text = el.textContent.trim();
        if (lines.length && text.length < 6000) {
          const l = add({
            kind: "text", x: r.x, y: r.y, w: r.w, h: r.h, lines, textLen: text.length,
            clone: freezeSubtree(el), fs: parseFloat(cs.fontSize) || 16,
            color: alpha(cs.color) > 0.02 ? cs.color : "rgb(40,40,46)",
            parent: selfId, depth,
          });
          if (l) {
            layerOf.set(el, l.id);
            if (dupOf) markDup(l, dupOf);
          }
          return;
        }
      }

      if (painted && selfId === parentId) addBox();

      // components on modern sites paint from their own shadow roots
      if (el.shadowRoot && el.shadowRoot.children) {
        for (const k of el.shadowRoot.children) visit(k, selfId, depth + 1, null);
      }

      const kids = el.children;
      if (!kids.length) return;

      // Repeated siblings become one master plus duplicates.
      const masters = new Map();
      if (kids.length >= 3) {
        for (const k of kids) {
          const kr = k.getBoundingClientRect();
          if (kr.width < 28 || kr.height < 12) continue;
          if (getComputedStyle(k).position === "absolute") continue;
          const cls = typeof k.className === "string" ? k.className : "";
          const key = k.tagName + "|" + cls + "|" + Math.round(kr.width) + "x" + Math.round(kr.height);
          const bucket = masters.get(key);
          if (bucket) bucket.push(k);
          else masters.set(key, [k]);
        }
      }
      for (const k of kids) {
        let master = null;
        for (const [, list] of masters) {
          if (list.length >= 3 && list.indexOf(k) > 0) {
            master = list[0];
            break;
          }
        }
        visit(k, selfId, depth + 1, master);
      }
    }

    function markDup(layer, masterEl) {
      const mid = layerOf.get(masterEl);
      if (mid) {
        layer.masterId = mid;
        layer.dup = true;
      }
    }

    visit(rootEl || body, null, 0, null);

    // Guides: shared left edges and shared baselines.
    const guides = [];
    const edges = new Map();
    for (const l of layers) {
      if (l.kind !== "box") continue;
      if (l.w < 40 || l.h < 20) continue;
      const key = Math.round(l.x / 3) * 3;
      const rec = edges.get(key) || { n: 0, minY: 1e9 };
      rec.n++;
      rec.minY = Math.min(rec.minY, l.y);
      edges.set(key, rec);
    }
    const strong = Array.from(edges.entries())
      .filter(([, v]) => v.n >= 3)
      .sort((a, b) => b[1].n - a[1].n)
      .slice(0, 4)
      .map(([x, v]) => ({ axis: "x", x, y: v.minY }));

    const baselines = new Map();
    for (const l of layers) {
      if (l.kind !== "text") continue;
      for (const ln of l.lines) {
        const y = Math.round((l.y + ln.dy) / 3) * 3;
        baselines.set(y, (baselines.get(y) || 0) + 1);
      }
    }
    Array.from(baselines.entries())
      .filter(([, n]) => n >= 3)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .forEach(([y]) => guides.push({ axis: "y", y }));

    // Favicon candidates, absolute.
    const icons = Array.from(document.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'))
      .map((n) => n.href)
      .filter(Boolean);

    return {
      pageW: docW, pageH: docH, bg, bgImage, truncated,
      bgSize: bcs.backgroundSize, bgRepeat: bcs.backgroundRepeat,
      layers, guides, rasters,
      icons: icons.slice(0, 3),
      title: (document.title || "").trim(),
      host: location.hostname.replace(/^www\./, ""),
      scroll: { x: sx, y: sy },
      viewport: { w: vw, h: vh },
    };
  };
})();
