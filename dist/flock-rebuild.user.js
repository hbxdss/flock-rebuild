// ==UserScript==
// @name         Flock Rebuild
// @namespace    flock-rebuild
// @version      0.2.1
// @description  清空当前网页，再让一群光标把页面一块块重建回来（拉框/打字/划线/拖拽复制）
// @author       Flock Rebuild
// @license      MIT
// @match        *://*/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/* ===== src/util.js ===== */
/* Flock — engine utilities. Original implementation, no third-party code. */
(function () {
  "use strict";
  const F = (window.Flock = window.Flock || {});

  F.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  F.lerp = (a, b, t) => a + (b - a) * t;
  F.dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

  F.ease = {
    linear: (t) => t,
    outCubic: (t) => 1 - Math.pow(1 - t, 3),
    outQuart: (t) => 1 - Math.pow(1 - t, 4),
    inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    outBack: (t) => {
      const c1 = 1.4, c3 = c1 + 1;
      return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
    },
    outElastic: (t) => {
      const c4 = (2 * Math.PI) / 3.2;
      return t === 0 || t === 1 ? t : Math.pow(2, -9 * t) * Math.sin((t * 8 - 0.7) * c4) + 1;
    },
  };

  // Promise-based sleep; the clock speed is applied at call time.
  F.sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

  F.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  F.round = (v, n) => {
    const p = Math.pow(10, n || 0);
    return Math.round(v * p) / p;
  };

  // Cursor identities. Deliberately a muted set so the swarm reads as teamwork,
  // not confetti; each one carries a slightly different trail weight.
  F.CREW = [
    { id: "a", color: "#5b5bd6", ink: "#ffffff", weight: 1.0 },
    { id: "b", color: "#0f9d8f", ink: "#ffffff", weight: 0.94 },
    { id: "c", color: "#d9822b", ink: "#ffffff", weight: 1.08 },
    { id: "d", color: "#c94f7c", ink: "#ffffff", weight: 0.9 },
    { id: "e", color: "#3f7fd6", ink: "#ffffff", weight: 1.02 },
    { id: "f", color: "#6f8f34", ink: "#ffffff", weight: 0.88 },
    { id: "g", color: "#8a5cd6", ink: "#ffffff", weight: 1.04 },
    { id: "h", color: "#2f8f9d", ink: "#ffffff", weight: 0.96 },
    { id: "i", color: "#b25ba8", ink: "#ffffff", weight: 1.0 },
    { id: "j", color: "#4a6b8a", ink: "#ffffff", weight: 0.92 },
    { id: "k", color: "#9a6a2f", ink: "#ffffff", weight: 1.05 },
    { id: "l", color: "#4f7f4f", ink: "#ffffff", weight: 0.97 },
  ];

  // Small DOM helpers used by both the renderer and the chrome UI.
  F.el = function (tag, cls, styles) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (styles) for (const k in styles) n.style[k] = styles[k];
    return n;
  };

  F.svgEl = function (tag, attrs) {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    return n;
  };

  F.canvasEdge = function (urls, cb) {
    // Resolve the first url that loads as an image.
    let i = 0;
    const next = () => {
      if (i >= urls.length) return cb(null);
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => cb(img);
      img.onerror = () => { i++; next(); };
      img.src = urls[i];
    };
    next();
  };
})();

/* ===== src/audio.js ===== */
/* Flock — sample-free audio synthesizer (Web Audio). */
(function () {
  "use strict";
  const F = window.Flock;

  class Synth {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.enabled = true;
      this.unlocked = false;
      this._room = 0.9;
    }

    init() {
      if (this.ctx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch (e) {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 6;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this._noiseBuf = this._makeNoise(2.0);
    }

    _makeNoise(sec) {
      const sr = this.ctx.sampleRate;
      const buf = this.ctx.createBuffer(1, Math.floor(sr * sec), sr);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        // Slightly brown-tinted noise: softer than pure white on speakers.
        last = 0.72 * white + 0.28 * last;
        data[i] = last * 0.8;
      }
      return buf;
    }

    unlock() {
      this.init();
      if (!this.ctx) return false;
      if (this.ctx.state === "suspended") this.ctx.resume();
      this.unlocked = this.ctx.state === "running";
      return true;
    }

    _pan(node, pan) {
      if (!this.ctx.createStereoPanner) return;
      const p = this.ctx.createStereoPanner();
      p.pan.value = F.clamp(pan, -1, 1);
      node.connect(p);
      return p;
    }

    _gate(gainNode, dur, attack, peak, curve) {
      const t = this.ctx.currentTime;
      const g = gainNode.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0.0001, t);
      g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
      if (curve === "hold") {
        g.setValueAtTime(Math.max(0.0002, peak), t + dur);
        g.exponentialRampToValueAtTime(0.0001, t + dur * 1.5);
      } else {
        g.exponentialRampToValueAtTime(0.0001, t + dur);
      }
    }

    // Mouse press: short, bright, mechanical.
    click(pan, strength) {
      if (!this.ctx || !this.enabled) return;
      const k = strength == null ? 1 : strength;
      // noise crack
      const n = this.ctx.createBufferSource();
      n.buffer = this._noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = 3200 + Math.random() * 900;
      bp.Q.value = 1.1;
      const ng = this.ctx.createGain();
      n.connect(bp).connect(ng);
      const p = this._pan(ng, pan || 0);
      (p || ng).connect(this.master);
      this._gate(ng, 0.055, 0.004, 0.55 * k);
      n.start();
      n.stop(this.ctx.currentTime + 0.09);
      // body thump
      const o = this.ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(760, this.ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(240, this.ctx.currentTime + 0.06);
      const og = this.ctx.createGain();
      o.connect(og);
      const op = this._pan(og, pan || 0);
      (op || og).connect(this.master);
      this._gate(og, 0.06, 0.004, 0.16 * k);
      o.start();
      o.stop(this.ctx.currentTime + 0.09);
    }

    // Keyboard: two layers, deeper on wide characters.
    key(pan, deep) {
      if (!this.ctx || !this.enabled) return;
      const n = this.ctx.createBufferSource();
      n.buffer = this._noiseBuf;
      const hp = this.ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 1800;
      const ng = this.ctx.createGain();
      n.connect(hp).connect(ng);
      const p = this._pan(ng, pan || 0);
      (p || ng).connect(this.master);
      this._gate(ng, 0.032, 0.002, 0.22);
      n.start();
      n.stop(this.ctx.currentTime + 0.07);

      const o = this.ctx.createOscillator();
      o.type = "square";
      o.frequency.value = deep ? 148 : 196 + Math.random() * 26;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 900;
      const og = this.ctx.createGain();
      o.connect(lp).connect(og);
      const op = this._pan(og, pan || 0);
      (op || og).connect(this.master);
      this._gate(og, 0.05, 0.003, deep ? 0.13 : 0.08);
      o.start();
      o.stop(this.ctx.currentTime + 0.08);
    }

    // Structural note: sparse, glass-piano-ish, E major pentatonic by default.
    note(midi, pan, gain) {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const freq = 440 * Math.pow(2, (midi - 69) / 12);
      const g = this.ctx.createGain();
      const p = this._pan(g, pan || 0);
      (p || g).connect(this.master);
      const peak = (gain == null ? 0.16 : gain) * 0.16;

      const tones = [
        { type: "sine", mul: 1, amp: 1 },
        { type: "triangle", mul: 2.02, amp: 0.28 },
      ];
      tones.forEach((tn) => {
        const o = this.ctx.createOscillator();
        o.type = tn.type;
        o.frequency.value = freq * tn.mul;
        const og = this.ctx.createGain();
        og.gain.value = tn.amp;
        o.connect(og).connect(g);
        o.start(t);
        o.stop(t + 0.55);
      });

      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    }

    // Airy rise while the page dissolves.
    swell(pan) {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const n = this.ctx.createBufferSource();
      n.buffer = this._noiseBuf;
      n.loop = true;
      const lp = this.ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(2600, t + 1.15);
      const g = this.ctx.createGain();
      n.connect(lp).connect(g);
      const p = this._pan(g, pan || 0);
      (p || g).connect(this.master);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.35);
      n.start(t);
      n.stop(t + 1.4);
    }

    finaleChord() {
      if (!this.ctx || !this.enabled) return;
      const notes = [64, 68, 71, 76, 79]; // E major spread
      notes.forEach((m, i) => {
        setTimeout(() => this.note(m, (i / (notes.length - 1)) * 1.2 - 0.6, 0.55), i * 42);
      });
    }

    sweepDown() {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const n = this.ctx.createBufferSource();
      n.buffer = this._noiseBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(2400, t);
      bp.frequency.exponentialRampToValueAtTime(180, t + 0.5);
      const g = this.ctx.createGain();
      n.connect(bp).connect(g);
      (this._pan(g, 0) || g).connect(this.master);
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      n.start(t);
      n.stop(t + 0.6);
    }

    tick(pitch) {
      if (!this.ctx || !this.enabled) return;
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = 1100 + pitch * 220;
      const g = this.ctx.createGain();
      o.connect(g).connect(this.master);
      g.gain.setValueAtTime(0.02, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      o.start(t);
      o.stop(t + 0.1);
    }
  }

  F.Synth = Synth;
})();

/* ===== src/snapshot.js ===== */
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

/* ===== src/build.js ===== */
/* Flock Rebuild — animation engine.
   Pure JS, zero dependencies. Depends only on the F.* helpers shipped in util.js,
   the F.Synth surface from audio.js and the blueprint contract from snapshot.js.
   Exposes F.Engine. Do not add eval / new Function / external resources. */
(function () {
  "use strict";

  const F = window.Flock || window.F || {};
  window.Flock = F;

  var CAP = 12;            // concurrent active tasks / max cursors
  var MIN_CURSORS = 8;
  var PENTA = [64, 67, 69, 71, 74, 76, 79];

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ------------------------------------------------------------------ */
  class Engine {
    constructor(ctx) {
      this.ctx = ctx || {};
      this.root = this.ctx.root || null;
      this.stage = this.ctx.stage || null;
      this.bp = this.ctx.blueprint || { layers: [], guides: [], rasters: [], viewport: { w: 1280, h: 800 }, pageW: 1280, pageH: 800 };
      this.sound = this.ctx.sound || null;
      this.shot = this.ctx.shot || null;
      this.speed = clamp(this.ctx.speed || 1, 1, 3);
      this.styleFn = typeof this.ctx.style === "function" ? this.ctx.style : null;
      this.onProgress = typeof this.ctx.onProgress === "function" ? this.ctx.onProgress : null;
      this.onDone = typeof this.ctx.onDone === "function" ? this.ctx.onDone : null;
      this.dpr = this.ctx.dpr || window.devicePixelRatio || 1;
      this.reducedMotion = !!this.ctx.reducedMotion;

      this._raf = 0;
      this._jobs = [];
      this._timers = [];
      this._disposed = false;
      this._doneFired = false;
      this._tour = false;

      this.tasks = [];
      this.taskById = new Map();
      this._running = 0;
      this._doneCount = 0;
      this._inView = 0;
      this._inViewDone = 0;
      this._guidesShown = false;

      this.cursors = [];
      this._scrollX = window.scrollX || 0;
      this._scrollY = window.scrollY || 0;
      this._lastScrollY = this._scrollY;
      this._scrollAccel = 0;
      this._pokeView = null;
      this._phase = "idle";
      this._startTime = 0;
      this._lastNow = 0;
      this._lastProgress = -1;
      this._lastProgressT = 0;
      this._introTarget = null;
      this._finalTarget = null;
      this._flashTimers = [];
    }

    /* ----------------------------- setup ----------------------------- */

    mount() {
      if (this._disposed) return;
      this._injectCss();

      var stage = this.stage;
      this.blank = F.el("div", "fl-blank");
      this.guidesEl = F.el("div", "fl-guides");
      this.layersEl = F.el("div", "fl-layers");
      this.cursorsEl = F.el("div", "fl-cursors");
      stage.appendChild(this.blank);
      stage.appendChild(this.guidesEl);
      stage.appendChild(this.layersEl);
      stage.appendChild(this.cursorsEl);

      var bp = this.bp;
      this.blank.style.background = bp.bg || "var(--fl-paper)";
      if (bp.bgImage) {
        this.blank.style.backgroundImage = bp.bgImage;
        if (bp.bgSize) this.blank.style.backgroundSize = bp.bgSize;
        if (bp.bgRepeat) this.blank.style.backgroundRepeat = bp.bgRepeat;
      }

      // Build task records + hidden nodes, chunked so long pages yield frames.
      this._buildChunk(0);

      for (var i = 0; i < MIN_CURSORS; i++) this._spawnCursor(true);
    }

    _buildChunk(start) {
      if (this._disposed) return;
      var layers = this.bp.layers || [];
      var end = Math.min(layers.length, start + 400);
      for (var i = start; i < end; i++) this._addTask(layers[i]);
      if (end < layers.length) {
        this._timers.push(setTimeout(() => this._buildChunk(end), 0));
      }
    }

    _addTask(layer) {
      var task = {
        id: layer.id,
        layer: layer,
        state: "pending",
        node: null,
        startedAt: 0,
        doneAt: 0,
        reset: null,
        parentId: layer.parent || null,
        masterId: layer.masterId || null,
        dup: !!layer.dup,
      };
      this.tasks.push(task);
      this.taskById.set(task.id, task);

      var node = F.el("div", "fl-layer fl-k-" + layer.kind);
      node.style.left = layer.x + "px";
      node.style.top = layer.y + "px";
      node.style.width = Math.max(0, layer.w) + "px";
      node.style.height = Math.max(0, layer.h) + "px";
      node.style.opacity = "0";
      this.layersEl.appendChild(node);
      task.node = node;

      task.reset = () => {
        node.innerHTML = "";
        node.style.opacity = "0";
        node.style.transform = "none";
        node.style.clipPath = "none";
        node.style.background = "none";
        node.style.border = "none";
        node.style.borderRadius = "0";
        node.style.boxShadow = "none";
      };

      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      if (layer.y <= vh * 1.1) this._inView++;
    }

    start() {
      if (this._disposed) return;
      this._startTime = performance.now();
      this._lastNow = this._startTime;
      this._phase = "intro";
      this._enterIntro();
      this._raf = requestAnimationFrame((t) => this._tick(t));
    }

    dispose() {
      if (this._disposed) return;
      this._disposed = true;
      cancelAnimationFrame(this._raf);
      this._timers.forEach((t) => clearTimeout(t));
      this._flashTimers.forEach((t) => clearTimeout(t));
      this._timers = [];
      this._flashTimers = [];
      this._jobs = [];
      if (this.layersEl) this.layersEl.innerHTML = "";
      if (this.guidesEl) this.guidesEl.innerHTML = "";
      if (this.cursorsEl) this.cursorsEl.innerHTML = "";
      this.cursors = [];
      this.tasks = [];
      this.taskById.clear();
      this.stage = null;
      this.root = null;
    }

    setSpeed(n) { this.speed = clamp(n || 1, 1, 3); }
    setTour(on) { this._tour = !!on; }
    isDone() { return this._doneCount === this.tasks.length && this.tasks.length > 0; }

    // Snapshot concatenates four side declarations into one string; the CSS
    // `border` shorthand only accepts one, so keep the first side's triple.
    static _normBorder(b) {
      if (!b) return null;
      var parts = String(b).split(/\s+(?=\d+(?:\.\d+)?px\s+\w+\s+)/);
      return parts[0] || b;
    }

    poke(x, y) { this._pokeView = { x: x, y: y }; }

    progress() {
      if (!this.tasks.length) return 0;
      return this._doneCount / this.tasks.length;
    }

    stats() {
      return {
        total: this.tasks.length,
        done: this._doneCount,
        inView: this._inView,
        inViewDone: this._inViewDone,
        cursors: this.cursors.length,
        running: this._running,
        doneAll: this.isDone(),
        elapsed: performance.now() - this._startTime,
      };
    }

    replay() {
      if (this._disposed) return;
      this._jobs = [];
      this._running = 0;
      this._doneCount = 0;
      this._inViewDone = 0;
      this._doneFired = false;
      this._guidesShown = false;
      this.guidesEl.innerHTML = "";
      this.guidesEl.style.opacity = "0";
      this.tasks.forEach((t) => {
        t.state = "pending";
        t.startedAt = 0;
        t.doneAt = 0;
        if (t.reset) t.reset();
      });
      this._phase = "run";
      this.cursors.forEach((c) => this._assignHome(c));
    }

    /* ----------------------------- helpers --------------------------- */

    _sound(fn) {
      var s = this.sound;
      if (s && s.enabled) {
        try { fn(s); } catch (e) { /* never let audio break the render */ }
      }
    }

    _tween(dur, update) {
      var self = this;
      var motionDiv = this.reducedMotion ? 1.8 : 1;
      return new Promise((resolve) => {
        var job = {
          t0: performance.now(),
          dur: Math.max(20, dur / this.speed / motionDiv),
          update: update,
          resolve: resolve,
          done: false,
        };
        self._jobs.push(job);
      });
    }

    _sleep(ms) {
      return new Promise((r) => { this._timers.push(setTimeout(r, Math.max(0, ms / this.speed))); });
    }

    _pan(x) {
      var w = this.bp.pageW || window.innerWidth || 1280;
      return clamp((x / w) * 2 - 1, -1, 1);
    }

    /* ----------------------------- css ------------------------------- */

    _injectCss() {
      if (!this.styleFn) return;
      var css = [
        ".fl-blank{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;}",
        ".fl-guides{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;opacity:0;transition:opacity .4s;}",
        ".fl-layers{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;}",
        ".fl-cursors{position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;}",
        ".fl-layer{position:absolute;pointer-events:none;opacity:0;}",
        /* guides */
        ".fl-guide-v{position:absolute;top:0;bottom:0;width:1px;background:var(--fl-warn);opacity:.55;}",
        ".fl-guide-h{position:absolute;left:0;right:0;height:1px;background:var(--fl-warn);opacity:.55;}",
        ".fl-guide-v::before{content:'';position:absolute;left:-4px;top:0;width:9px;height:1px;background:var(--fl-warn);opacity:.55;}",
        ".fl-guide-h::before{content:'';position:absolute;top:-4px;left:0;height:9px;width:1px;background:var(--fl-warn);opacity:.55;}",
        /* box */
        ".fl-box-ph{position:absolute;inset:0;background:rgba(28,28,31,.08);border:1px dashed var(--fl-line);border-radius:inherit;}",
        ".fl-box-fill{position:absolute;inset:0;opacity:0;}",
        ".fl-badge{position:absolute;left:8px;top:8px;z-index:2;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:var(--fl-ink);background:var(--fl-paper);border:1px solid var(--fl-line);border-radius:3px;padding:2px 6px;white-space:nowrap;}",
        ".fl-cross{position:absolute;z-index:1;pointer-events:none;}",
        ".fl-cross.h{left:0;right:0;height:1px;border-top:1px dashed rgba(28,28,31,.12);}",
        ".fl-cross.v{top:0;bottom:0;width:1px;border-left:1px dashed rgba(28,28,31,.12);}",
        ".fl-flash{outline:2px solid var(--fl-accent);outline-offset:2px;}",
        /* text */
        ".fl-text-wrap{position:absolute;inset:0;overflow:visible;}",
        ".fl-layer.fl-k-text{overflow:visible;}",
        ".fl-line-win{position:absolute;overflow:hidden;}",
        ".fl-line-span{position:absolute;white-space:nowrap;overflow:hidden;}",
        ".fl-plain-text{position:absolute;left:0;top:0;width:100%;white-space:pre-wrap;}",
        ".fl-caretain{position:absolute;width:1.5px;background:currentColor;animation:fl-blink 1s steps(1) infinite;}",
        "@keyframes fl-blink{50%{opacity:0;}}",
        /* media */
        ".fl-media-ph{position:absolute;inset:0;background:#ecebe7;border:1px solid rgba(28,28,31,.10);}",
        ".fl-media-content{position:absolute;inset:0;overflow:hidden;}",
        ".fl-media-content img,.fl-media-content svg,.fl-media-content canvas{width:100%;height:100%;display:block;object-fit:cover;}",
        ".fl-media-icon{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);opacity:.35;}",
        /* line */
        ".fl-rule{position:absolute;background:var(--fl-ink);}",
        ".fl-band{position:absolute;border-top:1px dashed var(--fl-dim);}",
        ".fl-anchor{position:absolute;width:6px;height:6px;transform:rotate(45deg);background:var(--fl-accent);border:1px solid #fff;border-radius:1px;}",
        /* dup ruler */
        ".fl-ruler{position:absolute;height:1px;background:var(--fl-warn);transform-origin:0 50%;}",
        ".fl-ruler-label{position:absolute;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;color:var(--fl-warn);background:var(--fl-paper);border:1px solid var(--fl-line);border-radius:3px;padding:1px 5px;white-space:nowrap;}",
        /* cursor */
        ".fl-cursor{position:absolute;left:0;top:0;width:22px;height:22px;will-change:transform;}",
        ".fl-cursor svg{display:block;}",
        ".fl-cur-dot{position:absolute;right:0;bottom:0;width:7px;height:7px;border-radius:50%;background:var(--fl-ink);border:1px solid #fff;}",
      ].join("\n");
      this.styleFn(css);
    }

    /* --------------------------- cursors ---------------------------- */

    _spawnCursor(initial) {
      if (this.cursors.length >= CAP) return;
      var i = this.cursors.length;
      var crew = F.CREW[i % F.CREW.length];
      var el = F.el("div", "fl-cursor");
      var svg = F.svgEl("svg", { width: "22", height: "22", viewBox: "0 0 22 22" });
      var path = F.svgEl("path", {
        d: "M3 2.5 L19.5 11 L11.5 12.6 L8.6 19.2 Z",
        fill: crew.color,
        stroke: "#ffffff",
        "stroke-width": "1",
        "stroke-linejoin": "round",
      });
      svg.appendChild(path);
      el.appendChild(svg);
      el.appendChild(F.el("i", "fl-cur-dot"));
      this.cursorsEl.appendChild(el);

      var vw = (this.bp.viewport && this.bp.viewport.w) || window.innerWidth || 1280;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      var x, y;
      if (initial) {
        x = this._scrollX + Math.random() * vw;
        y = this._scrollY + Math.random() * vh;
      } else {
        // fly in from right / bottom edge of the viewport
        if (Math.random() < 0.5) { x = this._scrollX + vw + 24; y = this._scrollY + Math.random() * vh; }
        else { x = this._scrollX + Math.random() * vw; y = this._scrollY + vh + 24; }
      }
      var c = {
        el: el,
        idx: i,
        color: crew.color,
        x: x, y: y, vx: 0, vy: 0,
        home: { x: x, y: y },
        target: null,
        angle: Math.random() * Math.PI * 2,
      };
      this._assignHome(c);
      this.cursors.push(c);
    }

    _assignHome(c) {
      // pick a loose slot over an in-view pending/running task, else viewport scatter
      var candidates = this.tasks.filter((t) => t.state !== "done");
      var vw = (this.bp.viewport && this.bp.viewport.w) || window.innerWidth || 1280;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      if (candidates.length) {
        var t = candidates[c.idx % candidates.length];
        c.home = { x: t.layer.x + t.layer.w / 2, y: t.layer.y + t.layer.h / 2 };
      } else {
        c.home = {
          x: this._scrollX + vw * (0.2 + 0.6 * ((c.idx + 1) / (this.cursors.length + 1))),
          y: this._scrollY + vh * (0.25 + 0.5 * Math.random()),
        };
      }
    }

    _enterIntro() {
      var bp = this.bp;
      var vw = (bp.viewport && bp.viewport.w) || window.innerWidth || 1280;
      var vh = (bp.viewport && bp.viewport.h) || window.innerHeight || 800;
      var cx = this._scrollX + vw / 2;
      var cy = this._scrollY + vh * 0.4;

      // favicon fallback: 18px accent square + first letter
      var marker = F.el("div", "fl-intro-marker");
      marker.style.cssText = "position:absolute;left:" + (cx - 9) + "px;top:" + (cy - 9) +
        "px;width:18px;height:18px;border-radius:3px;background:var(--fl-accent);color:#fff;" +
        "font:600 11px ui-monospace,Menlo,monospace;display:flex;align-items:center;justify-content:center;";
      var letter = ((bp.title || bp.host || "F").trim() || "F").charAt(0).toUpperCase();
      marker.textContent = letter;
      this.cursorsEl.appendChild(marker);
      this._introTarget = { x: cx, y: cy, marker: marker };

      var icon = bp.icons && bp.icons[0];
      if (icon && /^(data:|blob:)/i.test(icon)) {
        var img = new Image();
        img.onload = () => {
          if (this._disposed) return;
          marker.innerHTML = "";
          img.style.width = "18px"; img.style.height = "18px";
          marker.appendChild(img);
        };
        img.src = icon;
      }

      this._sound((s) => s.swell(0));

      var self = this;
      this._tween(900, (p) => {
        // gather on an elliptical orbit around the favicon marker
        self.cursors.forEach((c, i) => {
          var a = c.angle + p * Math.PI * 2;
          var rx = lerp(120, 34, p), ry = lerp(80, 24, p);
          c.x = cx + Math.cos(a) * rx;
          c.y = cy + Math.sin(a) * ry;
          c.vx = 0; c.vy = 0;
        });
      }).then(() => self._tween(400, (p) => {
        self.cursors.forEach((c) => {
          var h = c.home;
          c.x = lerp(c.x, h.x, p);
          c.y = lerp(c.y, h.y, p);
        });
      })).then(() => {
        if (self._disposed) return;
        self._phase = "run";
        if (marker.parentNode) marker.parentNode.removeChild(marker);
      });
    }

    _updateCursors(now, dt) {
      if (!this.cursors.length) return;
      var vw = (this.bp.viewport && this.bp.viewport.w) || window.innerWidth || 1280;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      var k = dt / 16.7;

      // active running tasks attract a subset of the flock
      var running = this.tasks.filter((t) => t.state === "running");
      this.cursors.forEach((c, i) => {
        var target;
        if (this._phase === "finale" || this._phase === "done") {
          target = this._finalTarget || { x: this._scrollX + vw / 2, y: this._scrollY + vh * 0.65 };
        } else if (running.length) {
          var t = running[i % running.length];
          target = { x: t.layer.x + t.layer.w / 2, y: t.layer.y + t.layer.h / 2 };
        } else {
          target = c.home;
        }

        // separation
        var fx = 0, fy = 0;
        for (var j = 0; j < this.cursors.length; j++) {
          if (j === i) continue;
          var o = this.cursors[j];
          var dx = c.x - o.x, dy = c.y - o.y;
          var d2 = dx * dx + dy * dy;
          if (d2 < 676 && d2 > 0.01) {
            var d = Math.sqrt(d2);
            fx += (dx / d) * (26 - d) * 0.06;
            fy += (dy / d) * (26 - d) * 0.06;
          }
        }
        // alignment (slight)
        var ax = 0, ay = 0, n = 0;
        for (j = 0; j < this.cursors.length; j++) {
          if (j === i) continue;
          o = this.cursors[j];
          if (Math.abs(o.x - c.x) < 70 && Math.abs(o.y - c.y) < 70) { ax += o.vx; ay += o.vy; n++; }
        }
        if (n) { fx += (ax / n - c.vx) * 0.02; fy += (ay / n - c.vy) * 0.02; }

        // target attraction
        var tx = target.x - c.x, ty = target.y - c.y;
        var td = Math.hypot(tx, ty) || 1;
        var attract = this._phase === "finale" ? 0.09 : 0.03;
        fx += (tx / td) * attract * Math.min(td, 120);
        fy += (ty / td) * attract * Math.min(td, 120);

        // mouse avoidance (doc coords)
        if (this._pokeView) {
          var px = this._pokeView.x + this._scrollX;
          var py = this._pokeView.y + this._scrollY;
          var mdx = c.x - px, mdy = c.y - py;
          var md = Math.hypot(mdx, mdy);
          if (md < 80 && md > 0.01) {
            fx += (mdx / md) * (80 - md) * 0.12;
            fy += (mdy / md) * (80 - md) * 0.12;
          }
        }

        c.vx += fx * k; c.vy += fy * k;
        // damping + speed cap
        c.vx *= 0.86; c.vy *= 0.86;
        var sp = Math.hypot(c.vx, c.vy);
        var maxSp = this._phase === "finale" ? 2.4 : 1.7;
        if (sp > maxSp) { c.vx = (c.vx / sp) * maxSp; c.vy = (c.vy / sp) * maxSp; }
        c.x += c.vx * k; c.y += c.vy * k;

        // stage bounds
        c.x = clamp(c.x, -20, this.bp.pageW + 20);
        c.y = clamp(c.y, -20, this.bp.pageH + 20);

        c.el.style.transform = "translate3d(" + (c.x - 3) + "px," + (c.y - 2) + "px,0)";
      });
    }

    /* --------------------------- scheduler -------------------------- */

    _tick(now) {
      if (this._disposed) return;
      var dt = Math.min(64, now - this._lastNow || 16.7);
      this._lastNow = now;

      this._syncScroll();
      this._updateJobs(now);
      if (this._phase === "run" || this._phase === "finale") this._schedule(now);
      this._updateCursors(now, dt);
      this._checkDone(now);
      this._reportProgress(now);

      this._raf = requestAnimationFrame((t) => this._tick(t));
    }

    _syncScroll() {
      var sx = window.scrollX || 0, sy = window.scrollY || 0;
      this.stage.style.transform = "translate3d(" + (-sx) + "px," + (-sy) + "px,0)";
      var dy = Math.abs(sy - this._lastScrollY);
      if (sy !== this._scrollY) {
        if (dy > 40) this._scrollAccel += dy;
        this._lastScrollY = sy;
      }
      this._scrollX = sx; this._scrollY = sy;
      if (this._scrollAccel > 120) {
        this._spawnCursor(false);
        this._scrollAccel = 0;
      } else {
        this._scrollAccel *= 0.9;
      }
    }

    _schedule(now) {
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      var self = this;

      this.tasks.forEach((t) => {
        if (t.state !== "pending") return;
        if (!self._unlockReady(t, now)) return;
        t.state = "unlocked";
      });

      var queue = this.tasks
        .filter((t) => t.state === "unlocked")
        .sort((a, b) => a.layer.y - b.layer.y);

      for (var i = 0; i < queue.length && this._running < CAP; i++) {
        this._startTask(queue[i], now);
      }
    }

    _unlockReady(task, now) {
      var L = task.layer;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      if (L.y > this._scrollY + vh * 1.1) return false;
      if (task.parentId) {
        var p = this.taskById.get(task.parentId);
        if (!p || p.state !== "done") return false;
        if (now - p.doneAt < 60) return false;
      }
      if (task.masterId) {
        var m = this.taskById.get(task.masterId);
        if (!m || m.state !== "done") return false;
        if (now - m.doneAt < 120) return false;
      }
      return true;
    }

    _startTask(task, now) {
      task.state = "running";
      task.startedAt = now;
      this._running++;
      var renderer = task.dup ? this._renderers.dup : this._renderers[task.layer.kind];
      var self = this;
      Promise.resolve(renderer.call(this, task)).then(() => {
        if (self._disposed) return;
        self._finishTask(task, performance.now());
      }).catch(() => {
        // A broken renderer must never stall the queue.
        if (self._disposed) return;
        self._finishTask(task, performance.now());
      });
    }

    _finishTask(task, now) {
      if (task.state === "done") return;
      task.state = "done";
      task.doneAt = now;
      this._running--;
      this._doneCount++;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      if (task.layer.y <= vh * 1.1) this._inViewDone++;
      if (task.layer.kind === "box" && !this._guidesShown) this._showGuides();
    }

    _checkDone(now) {
      if (this._phase !== "run" || !this.isDone()) return;
      this._phase = "finale";
      if (this.guidesEl) this.guidesEl.style.opacity = "0";
      var vw = (this.bp.viewport && this.bp.viewport.w) || window.innerWidth || 1280;
      var vh = (this.bp.viewport && this.bp.viewport.h) || window.innerHeight || 800;
      this._finalTarget = this._pokeView
        ? { x: this._pokeView.x + this._scrollX, y: this._pokeView.y + this._scrollY }
        : { x: this._scrollX + vw / 2, y: this._scrollY + vh * 0.65 };
      this._sound((s) => s.finaleChord());
      var self = this;
      this._tween(700, () => {}).then(() => { self._phase = "done"; });
    }

    _reportProgress(now) {
      var p = this.progress();
      if (this.onProgress && (p - this._lastProgress >= 0.01 || now - this._lastProgressT > 120)) {
        this._lastProgress = p;
        this._lastProgressT = now;
        this.onProgress(p);
      }
      if (this.isDone() && !this._doneFired) {
        this._doneFired = true;
        if (this.onDone) { try { this.onDone(); } catch (e) {} }
      }
    }

    _showGuides() {
      this._guidesShown = true;
      var self = this;
      (this.bp.guides || []).forEach((gu) => {
        var line = F.el("div", gu.axis === "x" ? "fl-guide-v" : "fl-guide-h");
        if (gu.axis === "x") {
          line.style.left = gu.x + "px";
          line.style.top = (gu.y || 0) + "px";
          line.style.height = self.bp.pageH + "px";
        } else {
          line.style.top = gu.y + "px";
          line.style.left = "0";
          line.style.width = self.bp.pageW + "px";
        }
        self.guidesEl.appendChild(line);
      });
      this.guidesEl.style.opacity = "1";
    }

    _updateJobs(now) {
      for (var i = this._jobs.length - 1; i >= 0; i--) {
        var j = this._jobs[i];
        var p = clamp((now - j.t0) / j.dur, 0, 1);
        try { j.update(p); } catch (e) {}
        if (p >= 1) {
          this._jobs.splice(i, 1);
          j.resolve();
        }
      }
    }

    /* --------------------------- renderers -------------------------- */

    _renderers = {
      box(task) {
        var L = task.layer, node = task.node, self = this;
        self._sound((s) => s.click(self._pan(L.x), 0.9));

        // crosshair + size badge only where they read as deliberate; the
        // full-page paper is never annotated (it would sit in the corner)
        var bp = self.ctx && self.ctx.blueprint;
        var fullPage = !!(bp && L.w >= bp.pageW - 2 && L.h >= bp.pageH - 2);
        var loud = L.w >= 40 && L.h >= 20 && !fullPage;
        if (loud) {
          var hc = F.el("div", "fl-cross h"); hc.style.top = (L.y + L.h / 2 - L.y) + "px";
          var vc = F.el("div", "fl-cross v"); vc.style.left = (L.x + L.w / 2 - L.x) + "px";
          node.appendChild(hc); node.appendChild(vc);
        }

        var ph = F.el("div", "fl-box-ph"); node.appendChild(ph);
        if (loud) {
          var badge = F.el("div", "fl-badge");
          badge.textContent = Math.round(L.w) + " × " + Math.round(L.h);
          node.appendChild(badge);
        }

        var fill = F.el("div", "fl-box-fill");
        if (L.bg) fill.style.backgroundColor = L.bg;
        if (L.bgImage) {
          fill.style.backgroundImage = L.bgImage;
          if (L.bgSize) fill.style.backgroundSize = L.bgSize;
          if (L.bgRepeat) fill.style.backgroundRepeat = L.bgRepeat;
          if (L.bgPos) fill.style.backgroundPosition = L.bgPos;
        }
        if (L.radius) fill.style.borderRadius = L.radius;
        if (L.borders) {
          ["top", "right", "bottom", "left"].forEach(function (k) {
            if (L.borders[k]) fill.style["border" + k.charAt(0).toUpperCase() + k.slice(1)] = L.borders[k];
          });
        } else if (L.border) {
          fill.style.border = Engine._normBorder(L.border);
        }
        if (L.shadow) fill.style.boxShadow = L.shadow;
        node.appendChild(fill);

        node.style.opacity = "1";
        // drag-out placeholder
        ph.style.transformOrigin = "0 0";
        return self._tween(480, (p) => {
          var e = F.ease.outCubic(p);
          ph.style.transform = "scale(" + lerp(0.15, 1, e) + "," + lerp(0.15, 1, e) + ")";
          badge.style.opacity = String(clamp(p * 2, 0, 1));
        }).then(() => self._tween(380, (p) => {
          // border first, then fill
          fill.style.opacity = String(p);
          ph.style.opacity = String(1 - p);
          hc.style.opacity = String(1 - p);
          vc.style.opacity = String(1 - p);
          badge.style.opacity = String(1 - p);
        })).then(() => {
          var area = L.w * L.h;
          var areaRatio = clamp(area / (self.bp.pageW * self.bp.pageH || 1), 0, 1);
          var ai = Math.round((1 - areaRatio) * 3);
          var xi = Math.round(clamp(L.x / (self.bp.pageW || 1), 0, 1) * 3);
          var midi = PENTA[clamp(ai + xi, 0, PENTA.length - 1)];
          self._sound((s) => s.note(midi, self._pan(L.x), 0.9));
        });
      },

      text(task) {
        var L = task.layer, node = task.node, self = this;
        var lines = self._normalizeLines(L);
        node.style.opacity = "1";
        if (!lines.length) return Promise.resolve();
        if (!L.clone) return self._textPlain(task);

        // Each measured line gets its own clipping window; the frozen clone sits
        // at the element's origin inside every window, so type lands exactly
        // where the page had it - inline styles, links and icons included.
        var wrap = F.el("div", "fl-text-wrap");
        node.appendChild(wrap);
        var wins = lines.map(function (ln) {
          var win = F.el("div", "fl-line-win");
          // inline icons shrink inside a frozen clone, so a line can start a
          // little left of where it was measured; widen the window to cover it
          var pad = Math.min(Math.max(ln.x, 0), 30);
          win.style.left = ln.x - pad + "px";
          win.style.top = ln.y + "px";
          win.style.width = Math.max(2, ln.w + pad + 2) + "px";
          win.style.height = Math.max(2, ln.h + 2) + "px";
          var host = L.clone.cloneNode(true);
          host.style.position = "absolute";
          host.style.left = -(ln.x - pad) + "px";
          host.style.top = -ln.y + "px";
          host.style.width = Math.max(1, L.w) + "px";
          host.style.height = "auto";
          host.style.pointerEvents = "none";
          win.appendChild(host);
          wrap.appendChild(win);
          return win;
        });

        var chain = Promise.resolve();
        wins.forEach(function (win, i) {
          var ln = lines[i];
          chain = chain.then(function () {
            if (self._disposed) return;
            var caret = F.el("i", "fl-caretain");
            caret.style.left = "0px";
            caret.style.top = Math.max(0, Math.round((ln.h - Math.min(ln.h, 18)) / 2)) + "px";
            caret.style.height = Math.min(ln.h, 18) + "px";
            caret.style.background = L.color || "rgba(28,28,31,.85)";
            win.appendChild(caret);
            var dur = clamp(70 + ln.w * 1.6, 110, 460);
            var ticks = 0;
            return self._tween(dur, function (p) {
              win.style.clipPath = "inset(-6px " + (100 - p * 100) + "% -6px 0)";
              caret.style.left = Math.round(p * ln.w) + "px";
              var t = Math.floor((p * ln.w) / 16);
              if (t > ticks) {
                ticks = t;
                self._sound(function (s) { s.key(self._pan(L.x + ln.x), false); });
              }
            }).then(function () {
              win.style.clipPath = "none";
              if (caret.parentNode) caret.parentNode.removeChild(caret);
            });
          });
        });
        return chain;
      },

      media(task) {
        var L = task.layer, node = task.node, self = this;
        var ph = F.el("div", "fl-media-ph");
        var icon = F.svgEl("svg", { width: "24", height: "24", viewBox: "0 0 24 24", class: "fl-media-icon" });
        icon.innerHTML = '<g fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 18l5-5 4 4 3-3 4 4"/></g>';
        ph.appendChild(icon);
        var content = F.el("div", "fl-media-content");
        node.appendChild(ph); node.appendChild(content);

        var ready;
        if (L.sub === "img") ready = self._loadImg(L, content);
        else if (L.sub === "svg") {
          content.innerHTML = L.markup || "";
          ready = Promise.resolve(true);
        } else {
          ready = self._cropRaster(L, content);
        }

        node.style.opacity = "1";
        return ready.then((ok) => {
          if (!ok) { ph.style.opacity = "1"; content.style.opacity = "0"; return; }
          ph.style.opacity = "0";
          content.style.clipPath = "inset(0 0 100% 0)";
          if (L.sub === "img") content.style.transform = "scale(1.04)";
          return self._tween(620, (p) => {
            var e = F.ease.outCubic(p);
            content.style.clipPath = "inset(0 0 " + (100 - e * 100) + "% 0)";
            if (L.sub === "img") content.style.transform = "scale(" + lerp(1.04, 1, e) + ")";
          });
        }).then(() => {
          self._sound((s) => s.note(PENTA[clamp(Math.round(L.x / (self.bp.pageW || 1) * 6), 0, 6)], self._pan(L.x), 0.7));
        });
      },

      line(task) {
        var L = task.layer, node = task.node, self = this;
        var horiz = L.dy !== 1;
        var anchor = F.el("i", "fl-anchor");
        var rule = F.el("div", "fl-rule");
        rule.style.background = L.color || "var(--fl-ink)";
        var band = F.el("div", "fl-band");
        node.appendChild(anchor); node.appendChild(band); node.appendChild(rule);

        if (horiz) {
          rule.style.left = "0"; rule.style.top = "50%";
          rule.style.width = L.w + "px"; rule.style.height = Math.max(1, L.h) + "px";
          rule.style.transform = "translateY(-50%) scaleX(0)";
          rule.style.transformOrigin = "0 50%";
          anchor.style.left = "-3px"; anchor.style.top = "50%"; anchor.style.transform = "translateY(-50%) rotate(45deg)";
          band.style.left = "0"; band.style.top = "50%"; band.style.width = L.w + "px";
        } else {
          rule.style.left = "50%"; rule.style.top = "0";
          rule.style.width = Math.max(1, L.w) + "px"; rule.style.height = L.h + "px";
          rule.style.transform = "translateX(-50%) scaleY(0)";
          rule.style.transformOrigin = "50% 0";
          anchor.style.left = "50%"; anchor.style.top = "-3px"; anchor.style.transform = "translateX(-50%) rotate(45deg)";
          band.style.top = "0"; band.style.left = "50%"; band.style.height = L.h + "px";
        }

        node.style.opacity = "1";
        return self._tween(300, (p) => {
          anchor.style.opacity = String(p);
          band.style.opacity = String(1 - p * 0.5);
        }).then(() => self._tween(420, (p) => {
          var e = F.ease.outCubic(p);
          if (horiz) rule.style.transform = "translateY(-50%) scaleX(" + e + ")";
          else rule.style.transform = "translateX(-50%) scaleY(" + e + ")";
          band.style.opacity = String(1 - p);
        })).then(() => {
          self._sound((s) => s.tick(0.5));
        });
      },

      dup(task) {
        var L = task.layer, node = task.node, self = this;
        var master = self.taskById.get(task.masterId);
        var m = master ? master.layer : null;
        var base = self._renderers[task.layer.kind];
        var dx0 = m ? m.x - L.x : 0;
        var dy0 = m ? m.y - L.y : 0;

        if (master && master.node) {
          master.node.classList.add("fl-flash");
          self._flashTimers.push(setTimeout(() => master.node.classList.remove("fl-flash"), 260));
        }
        self._sound((s) => s.click(self._pan(L.x), 0.8));

        // Pre-offset the copy to the master's box, then slide it into place.
        node.style.transform = "translate(" + dx0 + "px," + dy0 + "px)";
        return Promise.resolve(base ? base.call(self, task) : undefined).then(() => {
          return self._tween(900, (p) => {
            var e = F.ease.outQuart(p);
            node.style.transform = "translate(" + (dx0 * (1 - e)) + "px," + (dy0 * (1 - e)) + "px)";
          });
        }).then(() => {
          self._sound((s) => s.click(self._pan(L.x), 0.8));
          if (!m || L.w < 40 || L.h < 20) return;
          var cx1 = m.x + m.w / 2, cy1 = m.y + m.h / 2;
          var cx2 = L.x + L.w / 2, cy2 = L.y + L.h / 2;
          var dx = Math.round(cx2 - cx1), dy = Math.round(cy2 - cy1);
          var ruler = F.el("div", "fl-ruler");
          var len = Math.hypot(dx, dy);
          ruler.style.left = (cx1 - L.x) + "px";
          ruler.style.top = (cy1 - L.y) + "px";
          ruler.style.width = len + "px";
          ruler.style.transform = "rotate(" + Math.atan2(dy, dx) + "rad)";
          var label = F.el("div", "fl-ruler-label");
          label.textContent = "Δ " + dx + "," + dy;
          label.style.left = (len / 2) + "px";
          label.style.top = "-16px";
          ruler.appendChild(label);
          node.appendChild(ruler);
          self._flashTimers.push(setTimeout(function () {
            ruler.style.transition = "opacity .45s ease";
            ruler.style.opacity = "0";
            self._flashTimers.push(setTimeout(function () {
              if (ruler.parentNode) ruler.parentNode.removeChild(ruler);
            }, 480));
          }, 620 / self.speed));
        });
      },
    };

    _normalizeLines(L) {
      // Offsets are relative to the element's border box (snapshot contract).
      return (L.lines || []).map((ln) => ({
        x: ln.dx, y: ln.dy, w: ln.w, h: ln.h,
      }));
    }

    _textPlain(task) {
      var L = task.layer, node = task.node;
      node.style.opacity = "1";
      var wrap = F.el("div", "fl-text-wrap");
      var div = F.el("div", "fl-plain-text");
      div.textContent = (L.clone ? L.clone.textContent : "") || "";
      div.style.fontSize = (L.fs || 16) + "px";
      div.style.lineHeight = "1.45";
      div.style.color = L.color || "inherit";
      wrap.appendChild(div);
      node.appendChild(wrap);
      return this._tween(300, function (p) { wrap.style.opacity = String(p); });
    }

    _typeLine(sp, li, total) {
      var self = this;
      var span = sp.span, text = sp.text;
      var caret = F.el("i", "fl-caretain");
      caret.style.left = "0px";
      caret.style.top = "0px";
      caret.style.height = sp.ln.h + "px";
      span.appendChild(caret);
      var chars = Array.from(text);
      var i = 0;

      var step = () => {
        if (self._disposed) return Promise.resolve();
        if (i >= chars.length) {
          span.removeChild(caret);
          return Promise.resolve();
        }
        var ch = chars[i];
        span.insertBefore(document.createTextNode(ch), caret);
        var deep = /\s|[.,;:!?，。；：！？、·]/.test(ch);
        self._sound((s) => s.key(self._pan(sp.ln.x), deep));
        i++;
        var delay = (deep ? 34 : 18) + Math.random() * 16;
        return self._sleep(delay).then(step);
      };
      return step();
    }

    _loadImg(L, content) {
      return new Promise((resolve) => {
        var src = L.src || "";
        if (!src) { resolve(false); return; }
        var img = new Image();
        img.alt = "";
        img.decoding = "sync";
        img.loading = "eager";
        img.onload = () => {
          img.style.objectFit = L.fit || "fill";
          img.style.objectPosition = L.pos || "50% 50%";
          content.appendChild(img);
          resolve(true);
        };
        img.onerror = () => resolve(false);
        img.src = src;
      });
    }

    _cropRaster(L, content) {
      var shot = this.shot;
      if (!shot) return Promise.resolve(false);
      var img = shot && shot.image ? shot.image : shot;
      if (!img || !img.width) return Promise.resolve(false);
      var bp = this.bp;
      var scroll = bp.scroll || { x: 0, y: 0 };
      var vw = (bp.viewport && bp.viewport.w) || window.innerWidth || 1280;
      var scale = img.width / Math.max(1, vw);
      var sx = (L.x - scroll.x) * scale;
      var sy = (L.y - scroll.y) * scale;
      var sw = L.w * scale;
      var sh = L.h * scale;
      // Only pixels that were on screen at capture time can be cropped.
      if (sx < 0 || sy < 0 || sx + sw > img.width + 1 || sy + sh > img.height + 1) {
        return Promise.resolve(false);
      }
      try {
        var cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(sw));
        cv.height = Math.max(1, Math.round(sh));
        var c = cv.getContext("2d");
        if (!c) return Promise.resolve(false);
        c.drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
        cv.style.width = "100%";
        cv.style.height = "100%";
        content.appendChild(cv);
        return Promise.resolve(true);
      } catch (e) {
        return Promise.resolve(false);
      }
    }
  }

  F.Engine = Engine;
})();

/* ===== src/main.js ===== */
/* Flock Rebuild — chrome shell.
   Owns: F.start / F.stop, host + shadow root, stage container, toolbar,
   shortcuts, wheel forwarding, pointer capture, Tour loop, sound unlock,
   Hide, Replay, Go live, and full teardown. Depends on F.* from util/audio/snapshot. */
(function () {
  "use strict";

  const F = (window.Flock = window.Flock || {});
  if (typeof F.start === "function" && typeof F.stop === "function") return;

  /* ------------------------------------------------------------------ */
  /* internal state                                                      */
  /* ------------------------------------------------------------------ */

  let host = null;
  let shadow = null;
  let stage = null;
  let toolbar = null;
  let engine = null;
  let synth = null;
  let blueprint = null;
  let opts = null;

  let timerId = 0;
  let timers = [];
  let observers = [];
  let listeners = []; // { target, type, fn, capture }

  let tourOn = false;
  let speed = 1;
  let soundEnabled = true;
  let unlocked = false;
  let leaving = false;
  let idleTimer = 0;

  let ringArc = null;
  let soundBtn = null;
  let soundIcon = null;
  let soundLabel = null;
  let tourBtn = null;
  let speedBtns = [];

  const RING_R = 9;
  const RING_CIRC = 2 * Math.PI * RING_R;
  const HIDE_IDLE_MS = 1200;
  const BAND_PX = 120;
  const TOUCH = (function () {
    try {
      return (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
        ("ontouchstart" in window) || (navigator.maxTouchPoints || 0) > 1;
    } catch (e) { return false; }
  })();
  const COMPACT_MAX = 560;
  const GOLIVE_FADE_MS = 600;

  /* ------------------------------------------------------------------ */
  /* small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function on(target, type, fn, opts) {
    const isObj = opts && typeof opts === "object";
    const capture = isObj ? !!opts.capture : !!opts;
    target.addEventListener(type, fn, isObj ? opts : capture);
    listeners.push({ target, type, fn, capture: capture });
  }

  function later(fn, ms) {
    const t = setTimeout(fn, ms);
    timers.push(t);
    return t;
  }

  function clearTimers() {
    timers.forEach((t) => clearTimeout(t));
    timers = [];
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
  }

  function offAll() {
    listeners.forEach(({ target, type, fn, capture }) => {
      target.removeEventListener(type, fn, capture);
    });
    listeners = [];
  }

  function disconnectObservers() {
    observers.forEach((o) => { try { o.disconnect(); } catch (e) {} });
    observers = [];
  }

  /* ------------------------------------------------------------------ */
  /* chrome styles — SPEC §4: CSS variables live on :host, engine reads  */
  /* ------------------------------------------------------------------ */

  function buildStyle() {
    const css =
      ":host{" +
      "--fl-ink:#1c1c1f;" +
      "--fl-paper:#f6f5f2;" +
      "--fl-line:#d8d6d0;" +
      "--fl-accent:#5b5bd6;" +
      "--fl-warn:#d1424f;" +
      "--fl-dim:rgba(28,28,31,.55);" +
      "position:fixed;inset:0;z-index:2147483000;pointer-events:auto;contain:strict;" +
      "opacity:0;transition:opacity .35s ease;" +
      "}" +
      ":host(.fl-in){opacity:1;}" +
      ":host(.fl-leaving){opacity:0;transition:opacity .6s ease;}" +

      ".fl-stage{position:absolute;top:0;left:0;transform-origin:0 0;}" +

      ".fl-bar{" +
      "position:fixed;left:20px;bottom:20px;height:40px;z-index:20;" +
      "display:flex;align-items:center;gap:6px;padding:0 10px;" +
      "max-width:calc(100vw - 24px);white-space:nowrap;flex-wrap:nowrap;" +
      "background:var(--fl-paper);border:1px solid var(--fl-line);border-radius:12px;" +
      "box-shadow:0 6px 24px rgba(20,20,25,.14);" +
      "backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);" +
      "color:var(--fl-ink);" +
      "font-family:-apple-system,'PingFang SC',system-ui,sans-serif;" +
      "font-size:12px;font-weight:500;letter-spacing:.02em;" +
      "transition:transform .28s cubic-bezier(.2,.7,.3,1),opacity .28s;" +
      "}" +
      ".fl-bar.fl-hidden{transform:translateY(calc(100% + 28px));opacity:0;pointer-events:none;}" +

      ".fl-sep{width:1px;height:20px;background:var(--fl-line);margin:0 4px;flex:0 0 auto;}" +

      ".fl-btn{" +
      "appearance:none;border:0;background:transparent;color:var(--fl-ink);" +
      "font:inherit;padding:6px 10px;border-radius:8px;cursor:pointer;line-height:1;" +
      "display:flex;align-items:center;gap:5px;" +
      "}" +
      ".fl-btn:hover{background:rgba(28,28,31,.06);}" +
      ".fl-btn.fl-active{background:var(--fl-accent);color:#fff;}" +
      ".fl-btn[disabled]{opacity:.45;cursor:default;}" +
      ".fl-btn[disabled]:hover{background:transparent;}" +
      ".fl-num{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;}" +

      ".fl-ring{width:22px;height:22px;flex:0 0 auto;}" +
      ".fl-ring circle{stroke-width:2;}" +

      ".fl-live{color:var(--fl-accent);}" +
      ".fl-close{font-size:14px;padding:6px 9px;}" +

      "@media (max-width:420px){" +
      ".fl-bar{left:12px;bottom:12px;gap:2px;padding:0 6px;max-width:calc(100vw - 16px);}" +
      ".fl-btn{padding:6px 7px;gap:4px;}" +
      ".fl-sep{display:none;}" +
      ".fl-txt{display:none;}" +
      "}" +
      "@media (pointer:coarse){" +
      ".fl-bar{backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:0 4px 16px rgba(20,20,25,.18);}" +
      ".fl-btn:hover{background:transparent;}" +
      "}" +
      "@media (max-width:560px){" +
      ".fl-bar{left:8px;right:8px;bottom:calc(8px + env(safe-area-inset-bottom,0px));" +
      "max-width:none;height:auto;flex-wrap:wrap;row-gap:2px;padding:4px 8px;border-radius:14px;}" +
      ".fl-btn{padding:9px 8px;}" +
      ".fl-sep{display:none;}" +
      ".fl-txt{display:none;}" +
      ".fl-close{padding:9px 10px;}" +
      "}";

    const style = document.createElement("style");
    style.textContent = css;
    return style;
  }

  /* ------------------------------------------------------------------ */
  /* toolbar construction                                                */
  /* ------------------------------------------------------------------ */

  function makeButton(label, cls, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fl-btn" + (cls ? " " + cls : "");
    b.textContent = label;
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!b.disabled) onClick();
    });
    return b;
  }

  function makeIconButton(icon, text, cls, onClick) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "fl-btn" + (cls ? " " + cls : "");
    const ic = document.createElement("span");
    ic.textContent = icon;
    const tx = document.createElement("span");
    tx.className = "fl-txt";
    tx.textContent = text;
    b.appendChild(ic);
    b.appendChild(tx);
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  function buildRing() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "fl-ring");
    svg.setAttribute("viewBox", "0 0 22 22");
    svg.setAttribute("aria-hidden", "true");

    const track = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    track.setAttribute("cx", "11");
    track.setAttribute("cy", "11");
    track.setAttribute("r", String(RING_R));
    track.setAttribute("fill", "none");
    track.setAttribute("stroke", "var(--fl-line)");

    ringArc = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    ringArc.setAttribute("cx", "11");
    ringArc.setAttribute("cy", "11");
    ringArc.setAttribute("r", String(RING_R));
    ringArc.setAttribute("fill", "none");
    ringArc.setAttribute("stroke", "var(--fl-accent)");
    ringArc.setAttribute("stroke-linecap", "round");
    ringArc.setAttribute("stroke-dasharray", RING_CIRC.toFixed(2));
    ringArc.setAttribute("stroke-dashoffset", RING_CIRC.toFixed(2));
    ringArc.setAttribute("transform", "rotate(-90 11 11)");

    svg.appendChild(track);
    svg.appendChild(ringArc);
    return svg;
  }

  function buildToolbar() {
    const bar = document.createElement("div");
    bar.className = "fl-bar";
    bar.setAttribute("role", "toolbar");

    bar.appendChild(buildRing());
    bar.appendChild(makeSep());

    // speed 1× / 2× / 3×
    speedBtns = [1, 2, 3].map((n) => {
      const b = makeButton(n + "×", "fl-num", () => setSpeed(n));
      if (n === speed) b.classList.add("fl-active");
      bar.appendChild(b);
      return b;
    });

    bar.appendChild(makeSep());

    // Tour (auto scroll)
    tourBtn = makeIconButton("▶", "Tour", "", toggleTour);
    bar.appendChild(tourBtn);

    // Sound
    soundBtn = makeIconButton("🔊", labelForSound(), "", toggleSound);
    soundIcon = soundBtn.querySelector("span");
    soundLabel = soundBtn.querySelector(".fl-txt");
    renderSound();
    bar.appendChild(soundBtn);

    bar.appendChild(makeSep());

    // Hide
    bar.appendChild(makeIconButton("▾", "Hide", "", hideBar));

    // Replay
    bar.appendChild(makeIconButton("↺", "Replay", "", () => {
      if (engine && typeof engine.replay === "function") {
        try { engine.replay(); } catch (e) {}
      }
    }));

    bar.appendChild(makeSep());

    // Go live
    const live = makeButton(window.innerWidth <= COMPACT_MAX ? "Live" : "Go live", "fl-live", goLive);
    live.dataset.full = "Go live";
    live.dataset.short = "Live";
    bar.appendChild(live);

    // Close
    const close = makeButton("✕", "fl-close", () => F.stop());
    bar.appendChild(close);

    return bar;
  }

  function makeSep() {
    const s = document.createElement("div");
    s.className = "fl-sep";
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* sound                                                               */
  /* ------------------------------------------------------------------ */

  function labelForSound() {
    if (!synth) return "Sound";
    if (!unlocked) return "Tap for sound";
    return soundEnabled ? "Sound" : "Muted";
  }

  function renderSound() {
    if (!soundBtn) return;
    if (soundLabel) soundLabel.textContent = labelForSound();
    if (soundIcon) soundIcon.textContent = !synth || !soundEnabled ? "🔇" : "🔊";
    soundBtn.disabled = !synth;
    soundBtn.classList.toggle("fl-active", !!synth && unlocked && soundEnabled);
  }

  function unlockSound() {
    if (!synth) return;
    if (!unlocked) {
      try { synth.unlock(); } catch (e) {}
      unlocked = true;
    }
    renderSound();
  }

  function toggleSound() {
    if (!synth) return;
    if (!unlocked) { unlockSound(); return; }
    soundEnabled = !soundEnabled;
    synth.enabled = soundEnabled;
    renderSound();
  }

  /* ------------------------------------------------------------------ */
  /* toolbar visibility                                                  */
  /* ------------------------------------------------------------------ */

  function hideBar() {
    if (!toolbar) return;
    toolbar.classList.add("fl-hidden");
  }

  function showBar() {
    if (!toolbar) return;
    toolbar.classList.remove("fl-hidden");
    resetIdle();
  }

  function resetIdle() {
    if (idleTimer) clearTimeout(idleTimer);
    // a finger has no "hover away" gesture, so the bar stays put on touch
    if (TOUCH) return;
    idleTimer = setTimeout(hideBar, HIDE_IDLE_MS);
  }

  /* ------------------------------------------------------------------ */
  /* speed / tour                                                        */
  /* ------------------------------------------------------------------ */

  function setSpeed(n) {
    speed = n === 2 || n === 3 ? n : 1;
    if (engine && typeof engine.setSpeed === "function") {
      try { engine.setSpeed(speed); } catch (e) {}
    }
    speedBtns.forEach((b, i) => b.classList.toggle("fl-active", i + 1 === speed));
  }

  function startTour() {
    tourOn = true;
    if (tourBtn) tourBtn.classList.add("fl-active");
    if (engine && typeof engine.setTour === "function") {
      try { engine.setTour(true); } catch (e) {}
    }
  }

  function stopTour() {
    tourOn = false;
    if (tourBtn) tourBtn.classList.remove("fl-active");
    if (engine && typeof engine.setTour === "function") {
      try { engine.setTour(false); } catch (e) {}
    }
  }

  function toggleTour() {
    if (tourOn) stopTour();
    else startTour();
  }

  function stepTour() {
    let p = 0;
    let remaining = 1;
    let done = false;
    try {
      if (engine && typeof engine.progress === "function") p = engine.progress();
      if (engine && typeof engine.stats === "function") {
        const st = engine.stats();
        if (st && st.total > 0) remaining = Math.max(0, 1 - st.done / st.total);
      }
      if (engine && typeof engine.isDone === "function") done = engine.isDone();
    } catch (e) { return; }

    const docH = Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0
    );
    const atBottom = window.scrollY + window.innerHeight >= docH - 6;

    // slower as the remaining queue shrinks; base px/frame at 60fps
    const dy = 5 + 11 * remaining;
    window.scrollBy(0, dy);

    if (atBottom || done || p >= 0.999) stopTour();
  }

  /* ------------------------------------------------------------------ */
  /* frame loop: ring + tour                                              */
  /* ------------------------------------------------------------------ */

  function updateRing() {
    if (!ringArc || !engine) return;
    let p = 0;
    try { p = Math.max(0, Math.min(1, engine.progress())); } catch (e) { return; }
    ringArc.style.strokeDashoffset = (RING_CIRC * (1 - p)).toFixed(2);
  }

  function tick() {
    updateRing();
    if (tourOn) stepTour();
  }

  /* ------------------------------------------------------------------ */
  /* engine callbacks from ctx                                            */
  /* ------------------------------------------------------------------ */

  function handleProgress(/* p */) {
    // ring polls engine.progress() in the interval loop; hook kept for contract.
  }

  function handleDone() {
    stopTour();
  }

  /* ------------------------------------------------------------------ */
  /* event handlers                                                       */
  /* ------------------------------------------------------------------ */

  function onWheel(e) {
    e.preventDefault();
    const m = e.deltaMode === 1 ? 16 : 1;
    window.scrollBy({ left: e.deltaX * m, top: e.deltaY * m, behavior: "auto" });
  }

  function onPointerDown(e) {
    e.preventDefault();
    e.stopPropagation();
    unlockSound();
  }

  function onPointerMove(e) {
    resetIdle();
    if (engine && typeof engine.poke === "function") {
      try { engine.poke(e.clientX, e.clientY); } catch (err) {}
    }
    if (e.clientY >= window.innerHeight - BAND_PX) showBar();
  }

  function onKeyDown(e) {
    const k = e.key;
    if (k === "Escape") {
      e.preventDefault();
      F.stop();
    } else if (k === "m" || k === "M") {
      toggleSound();
    } else if (k === "h" || k === "H") {
      showBar();
    }
  }

  function onResize() {
    if (engine && typeof engine.poke === "function") {
      try { engine.poke(window.innerWidth / 2, window.innerHeight / 2); } catch (e) {}
    }
  }

  /* ------------------------------------------------------------------ */
  /* Go live                                                              */
  /* ------------------------------------------------------------------ */

  function goLive() {
    if (leaving) return;
    leaving = true;
    if (synth && synth.enabled && unlocked && typeof synth.sweepDown === "function") {
      try { synth.sweepDown(); } catch (e) {}
    }
    if (host) host.classList.add("fl-leaving");
    later(() => F.stop(), GOLIVE_FADE_MS);
  }

  /* ------------------------------------------------------------------ */
  /* public API                                                           */
  /* ------------------------------------------------------------------ */

  F.active = false;

  F.start = function (optsIn) {
    // idempotent: restart over a running session
    if (F.active) F.stop();

    opts = Object.assign(
      { shot: null, speed: 1, sound: true, tour: false, scrollY: null },
      optsIn || {}
    );
    speed = opts.speed === 2 || opts.speed === 3 ? opts.speed : 1;
    soundEnabled = !!opts.sound;
    unlocked = false;
    leaving = false;

    if (typeof opts.scrollY === "number" && isFinite(opts.scrollY)) {
      window.scrollTo(0, opts.scrollY);
    }

    blueprint = typeof F.analyze === "function"
      ? F.analyze()
      : { pageW: window.innerWidth, pageH: window.innerHeight, layers: [] };

    synth = opts.sound ? new F.Synth() : null;
    if (synth) synth.enabled = soundEnabled;

    // host + shadow
    host = document.createElement("div");
    host.setAttribute("data-flock", "");
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483000";
    host.style.pointerEvents = "auto";
    host.style.contain = "strict";

    shadow = host.attachShadow({ mode: "open" });
    shadow.appendChild(buildStyle());

    // stage: doc-sized, engine writes the scroll-sync transform itself
    stage = document.createElement("div");
    stage.className = "fl-stage";
    stage.style.width = blueprint.pageW + "px";
    stage.style.height = blueprint.pageH + "px";
    shadow.appendChild(stage);

    toolbar = buildToolbar();
    shadow.appendChild(toolbar);

    const styleInject = function (css) {
      const s = document.createElement("style");
      s.textContent = css;
      shadow.appendChild(s);
    };

    const reducedMotion = !!(window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);

    const ctx = {
      root: shadow,
      stage: stage,
      blueprint: blueprint,
      sound: synth,
      shot: opts.shot,
      speed: speed,
      style: styleInject,
      onProgress: handleProgress,
      onDone: handleDone,
      dpr: window.devicePixelRatio || 1,
      reducedMotion: reducedMotion
    };

    engine = new F.Engine(ctx);
    engine.mount();
    engine.start();

    // listeners
    on(host, "wheel", onWheel, { passive: false });
    on(host, "pointerdown", onPointerDown, true);
    on(host, "pointermove", onPointerMove, true);
    on(window, "keydown", onKeyDown, false);
    on(window, "resize", onResize, false);

    // On touch screens a fixed overlay swallows the pan gesture, so forward
    // vertical drags to the document to keep unlocking layers below the fold.
    if (TOUCH) {
      let lastY = 0;
      const inBar = (e) => {
        try {
          const path = e.composedPath ? e.composedPath() : [];
          for (const n of path) {
            if (n && n.classList && n.classList.contains("fl-bar")) return true;
          }
        } catch (err) {}
        return false;
      };
      on(host, "touchstart", function (e) {
        if (inBar(e) || !e.touches.length) return;
        lastY = e.touches[0].clientY;
      }, { passive: true });
      on(host, "touchmove", function (e) {
        if (inBar(e) || !e.touches.length) return;
        const y = e.touches[0].clientY;
        const dy = lastY - y;
        lastY = y;
        if (dy) {
          try { window.scrollBy(0, dy); } catch (err) {}
        }
      }, { passive: true });
      later(showBar, 120);
    }

    if (opts.tour) startTour();
    resetIdle();

    document.documentElement.appendChild(host);
    F.active = true;

    later(() => { if (host) host.classList.add("fl-in"); }, 16);
    timerId = setInterval(tick, 100);
  };

  F.stop = function () {
    stopTour();
    leaving = false;

    if (timerId) { clearInterval(timerId); timerId = 0; }
    clearTimers();
    offAll();
    disconnectObservers();

    if (engine) {
      try { engine.dispose(); } catch (e) {}
      engine = null;
    }

    if (host && host.parentNode) host.parentNode.removeChild(host);

    host = null;
    shadow = null;
    stage = null;
    toolbar = null;
    synth = null;
    blueprint = null;
    opts = null;
    ringArc = null;
    soundBtn = null;
    soundIcon = null;
    soundLabel = null;
    tourBtn = null;
    speedBtns = [];

    F.active = false;
  };

  F.isRunning = function () { return !!F.active; };
})();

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
