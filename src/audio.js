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
