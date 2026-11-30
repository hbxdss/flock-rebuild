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
