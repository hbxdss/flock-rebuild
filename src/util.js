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
