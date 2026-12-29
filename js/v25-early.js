/* ============================================================
   Life Planner — v25 early hooks (load BEFORE every other app script)

   1) Tray / minimised sleep. When the window is hidden (minimised or sent to
      the Windows system tray) the renderer stops every repeating timer that
      only paints the screen, and pauses CSS animations. Only the timers that
      must keep working in the background stay alive: reminders, the Pomodoro
      finish check, the reward countdown and the update checks. Those are
      marked with lpKeepAlive(fn). Everything resumes on the next tick once
      the window is shown again — all timers read Date.now(), so nothing drifts.

   2) The hook wraps window.setInterval once, so intervals registered by any
      later script go through it without touching their code.
   ============================================================ */
(function () {
  'use strict';
  var KEEP = new WeakSet();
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

  function applySleep() {
    var hidden = !!document.hidden;
    document.documentElement.classList.toggle('lp-tray-sleep', hidden);
    window.lpTraySleeping = hidden;
  }
  document.addEventListener('visibilitychange', applySleep);
  applySleep();
})();
