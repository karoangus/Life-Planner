/* ============================================================
   Life Planner — v25 early hooks (load BEFORE every other app script)

   1) Tray / minimised sleep (v25.1). When the window is hidden (minimised or
      sent to the Windows system tray) the renderer stops painting altogether:
        • requestAnimationFrame callbacks are HELD, not run. They run again on
          the first frame after the window is shown, so every loop resumes
          where it stopped and nothing is lost.
        • CSS animations, Web Animations and SVG (SMIL) animations are paused.
        • Playing audio and media elements are paused and resumed on show.
        • Repeating timers that only paint the screen are skipped. Only the
          timers marked with lpKeepAlive(fn) keep running: reminders, the
          Pomodoro finish check, the reward countdown and the update checks.
          Those are the «system notifications» that must still fire.
      Everything reads Date.now(), so nothing drifts after a restore.

   2) The hook wraps window.setInterval and requestAnimationFrame once, so
      code registered by any later script goes through it without changes.
   ============================================================ */
(function () {
  'use strict';
  var root = document.documentElement;
  var KEEP = new WeakSet();

  /* ---------- 1a) keep-alive marker + interval gate ---------- */
  var realSetInterval = window.setInterval.bind(window);
  window.lpKeepAlive = function (fn) {
    if (typeof fn === 'function') KEEP.add(fn);
    return fn;
  };
  window.setInterval = function (fn, ms) {
    var rest = Array.prototype.slice.call(arguments, 2);
    if (typeof fn !== 'function') return realSetInterval.apply(null, arguments);
    var wrapped = function () {
      if (document.hidden && !KEEP.has(fn)) return;
      return fn.apply(this, arguments);
    };
    return realSetInterval.apply(null, [wrapped, ms].concat(rest));
  };

  /* ---------- 1b) requestAnimationFrame gate ----------
     While hidden nothing is painted, so the frame callbacks are queued and
     the native frame is not requested. On show one native frame runs them. */
  var nativeRAF = window.requestAnimationFrame.bind(window);
  var rafQueue = new Map();
  var rafNext = 1;
  var rafScheduled = false;
  function rafSchedule() {
    if (rafScheduled || document.hidden || rafQueue.size === 0) return;
    rafScheduled = true;
    nativeRAF(rafPump);
  }
  function rafPump(ts) {
    rafScheduled = false;
    if (document.hidden) return; // held until the window is shown again
    var list = Array.from(rafQueue.values());
    rafQueue.clear();
    list.forEach(function (cb) {
      try { cb(ts); } catch (err) { setTimeout(function () { throw err; }, 0); }
    });
  }
  window.requestAnimationFrame = function (cb) {
    var id = rafNext++;
    if (typeof cb === 'function') rafQueue.set(id, cb);
    rafSchedule();
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    rafQueue.delete(id);
  };

  /* ---------- 1c) audio and media ---------- */
  var RealAC = window.AudioContext || window.webkitAudioContext;
  var contexts = [];
  if (RealAC) {
    var WrappedAC = function () {
      var ctx = Reflect.construct(RealAC, arguments);
      contexts.push(ctx);
      return ctx;
    };
    WrappedAC.prototype = RealAC.prototype;
    window.AudioContext = WrappedAC;
    if (window.webkitAudioContext) window.webkitAudioContext = WrappedAC;
  }
  var pausedByTray = { contexts: [], media: [], anims: [], svgs: [] };

  function sleepNow() {
    pausedByTray = { contexts: [], media: [], anims: [], svgs: [] };
    contexts.forEach(function (c) {
      if (c.state === 'running') {
        pausedByTray.contexts.push(c);
        c.suspend().catch(function () { /* already closed */ });
      }
    });
    document.querySelectorAll('audio, video').forEach(function (m) {
      if (!m.paused) { pausedByTray.media.push(m); m.pause(); }
    });
    if (typeof document.getAnimations === 'function') {
      document.getAnimations().forEach(function (a) {
        if (a.playState === 'running') { pausedByTray.anims.push(a); a.pause(); }
      });
    }
    document.querySelectorAll('svg').forEach(function (s) {
      if (typeof s.pauseAnimations === 'function' && !s.animationsPaused()) {
        pausedByTray.svgs.push(s);
        s.pauseAnimations();
      }
    });
  }

  function wakeNow() {
    pausedByTray.contexts.forEach(function (c) { c.resume().catch(function () { /* closed */ }); });
    pausedByTray.media.forEach(function (m) { m.play().catch(function () { /* needs a gesture */ }); });
    pausedByTray.anims.forEach(function (a) { a.play(); });
    pausedByTray.svgs.forEach(function (s) { s.unpauseAnimations(); });
    pausedByTray = { contexts: [], media: [], anims: [], svgs: [] };
  }

  /* ---------- 1d) switch ---------- */
  function applySleep() {
    var hidden = !!document.hidden;
    root.classList.toggle('lp-tray-sleep', hidden);
    window.lpTraySleeping = hidden;
    if (hidden) sleepNow();
    else { wakeNow(); rafSchedule(); }
  }
  document.addEventListener('visibilitychange', applySleep);
  applySleep();
})();
