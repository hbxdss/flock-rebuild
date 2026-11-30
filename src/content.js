/* Flock Rebuild — content bridge.
   Keeps a single engine instance per tab and relays the service worker's
   start/stop requests into Flock.start / Flock.stop. */
(function () {
  "use strict";
  if (window.__flockBridge) return;

  const F = window.Flock;
  if (!F || typeof F.start !== "function") return;

  window.__flockBridge = true;
  let running = false;
  let shotPromise = null;

  const rawStart = F.start.bind(F);
  const rawStop = F.stop.bind(F);

  F.stop = function () {
    running = false;
    try {
      rawStop();
    } catch (e) {}
    document.documentElement.removeAttribute("data-flock-on");
  };

  function decode(url) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  async function start(shot, opts) {
    if (running) return;
    const image = await decode(shot);
    running = true;
    shotPromise = image;
    try {
      await rawStart(Object.assign({ shot: image }, opts || {}));
    } catch (e) {
      running = false;
    }
    running = typeof F.isRunning === "function" ? !!F.isRunning() : running;
    document.documentElement.setAttribute("data-flock-on", "1");
  }

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || !msg.type) return;
    if (msg.type === "flock:ping") {
      respond({ ok: true, running });
      return true;
    }
    if (msg.type === "flock:start") {
      start(msg.shot, { auto: !!msg.auto }).then(() => respond({ ok: true })).catch(() => respond({ ok: false }));
      return true;
    }
    if (msg.type === "flock:stop") {
      F.stop();
      respond({ ok: true });
      return true;
    }
  });

  window.__flockDebug = { start: () => start(null, {}), stop: () => F.stop(), shot: () => shotPromise };
})();
