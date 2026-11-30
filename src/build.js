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
