/* ============================================================
   Life Planner — v25 (loads last)

   1) Action log (Settings → 📜 لاگ): every toast message is written to a
      15-minute log. A message that offered «برگرداندن» keeps its undo in
      memory, so the log can offer the same way back for as long as the app
      stays open.

   2) Event sub-blocks (🧩 بلوک‌های فرعی): an event can be split into smaller
      blocks that live INSIDE the event. The main block keeps its look in the
      calendar; the sub-blocks are listed in the event's sheet, where they can
      be moved (▲ ▼ in 15-minute steps), renamed (✏️) or removed (🗑️). Every
      change offers «برگرداندن».

   3) Mind map: opening an event shows the block as a small mind map — the
      event in the centre, its sub-blocks around it, and a dashed line that
      keeps moving around the block.
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 1) action log ---------- */
  var LOG_KEY = 'lp_action_log_v25';
  var LOG_WINDOW = 15 * 60 * 1000;
  var undoStore = new Map(); // entry id -> undo record (memory only)

  function readLog() {
    try {
      var raw = JSON.parse(localStorage.getItem(LOG_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter(function (e) { return e && e.id && e.t; }) : [];
    } catch (_) { return []; }
  }
  function writeLog(list) {
    try { localStorage.setItem(LOG_KEY, JSON.stringify(list.slice(-120))); } catch (_) { /* full storage: keep going */ }
  }
  function recentLog() {
    var now = Date.now();
    return readLog().filter(function (e) { return now - e.t < LOG_WINDOW; });
  }
  function plainText(html) {
    var d = document.createElement('div');
    d.innerHTML = String(html == null ? '' : html);
    d.querySelectorAll('button').forEach(function (b) { b.remove(); });
    return (d.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function clock(t) {
    var d = new Date(t);
    var s = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    return typeof toFaDigits === 'function' ? toFaDigits(s) : s;
  }

  function renderLog() {
    var box = document.getElementById('lpActionLog');
    if (!box) return;
    var list = recentLog();
    writeLog(list);
    if (!list.length) {
      box.innerHTML = '<p class="lp25-log-empty">در ۱۵ دقیقه‌ی اخیر کاری ثبت نشده است.</p>';
      return;
    }
    box.innerHTML = list.slice().reverse().map(function (e) {
      var action = e.done
        ? '<span class="lp25-log-done">↩️ برگردانده شد</span>'
        : (undoStore.has(e.id)
          ? '<button class="btn ghost sm lp25-log-undo" type="button" data-lp25-undo="' + e.id + '">↩️ برگرداندن به حالت قبل</button>'
          : '');
      return '<div class="lp25-log-row"><span class="lp25-log-time">' + clock(e.t) + '</span>' +
        '<span class="lp25-log-msg">' + esc(e.msg) + '</span>' + action + '</div>';
    }).join('');
  }

  function logEntry(text, undoRec) {
    var id = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    if (undoRec) undoStore.set(id, undoRec);
    var list = recentLog();
    list.push({ id: id, t: Date.now(), msg: text, undo: !!undoRec });
    writeLog(list);
    renderLog();
  }

  function runLogUndo(id) {
    var rec = undoStore.get(id);
    if (!rec) { toast('⚠️ این کار دیگر قابل برگرداندن نیست'); return; }
    undoStore.delete(id);
    var list = recentLog().map(function (e) { return e.id === id ? Object.assign({}, e, { done: true }) : e; });
    writeLog(list);
    rec.at = Date.now(); // the log has its own window; the pill's 8 s rule does not apply here
    window.lpEventUndoRecord = rec;
    if (typeof window.lpUndoEventResize === 'function') window.lpUndoEventResize();
    renderLog();
  }

  /* Wrap toast once: every message is logged, and the appearance is unchanged. */
  var baseToast = window.toast;
  if (typeof baseToast === 'function') {
    window.toast = function (msg) {
      try {
        var text = plainText(msg);
        if (text && text.indexOf('⚠️') !== 0) {
          var undoable = String(msg || '').indexOf('dp-undo-btn') >= 0;
          logEntry(text, undoable ? window.lpEventUndoRecord || null : null);
        }
      } catch (_) { /* logging must never break a toast */ }
      return baseToast.apply(this, arguments);
    };
  }

  document.addEventListener('click', function (e) {
    var b = e.target && e.target.closest && e.target.closest('[data-lp25-undo]');
    if (b) runLogUndo(b.getAttribute('data-lp25-undo'));
  });
  setInterval(function () { renderLog(); }, 20000);
  document.addEventListener('DOMContentLoaded', renderLog);
  renderLog();

  /* ---------- 2) event sub-blocks ---------- */
  function evById(id) { return (Array.isArray(DB.events) ? DB.events : []).find(function (x) { return x && x.id === id; }); }
  function spanOf(ev) {
    var s = eventStartMinutes(ev), e = eventEndMinutes(ev);
    return { s: s, d: Math.max(0, e - s) };
  }
  function subsOf(ev) {
    if (!Array.isArray(ev.subs)) return [];
    return ev.subs.filter(function (s) { return s && s.id; }).map(function (s) {
      return { id: String(s.id), title: String(s.title || '').trim().slice(0, 60) || 'بلوک', off: Math.max(0, Math.floor(+s.off || 0)), dur: Math.max(5, Math.floor(+s.dur || 30)) };
    });
  }
  function fa(n) { return typeof toFaDigits === 'function' ? toFaDigits(n) : String(n); }
  function hm(min) { return formatTimeMinutes(((min % 1440) + 1440) % 1440); }
  function short(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function mindMapSvg(title, subs) {
    var W = 340, H = 210, cx = 170, cy = 105, R = 58, rx = 120, ry = 70;
    var n = subs.length;
    var nodes = subs.map(function (s, i) {
      var a = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, n);
      return { s: s, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a), i: i };
    });
    var links = nodes.map(function (p) {
      return '<path class="lp25-mm-link" style="animation-delay:' + (p.i * 0.12).toFixed(2) + 's" d="M' + cx + ',' + cy + ' L' + p.x.toFixed(1) + ',' + p.y.toFixed(1) + '"/>';
    }).join('');
    var items = nodes.map(function (p) {
      return '<g class="lp25-mm-node" style="animation-delay:' + (0.15 + p.i * 0.1).toFixed(2) + 's">' +
        '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="24"/>' +
        '<text x="' + p.x.toFixed(1) + '" y="' + (p.y + 4).toFixed(1) + '">' + esc(short(p.s.title, 6)) + '</text></g>';
    }).join('');
    var ring = 'M' + cx + ',' + (cy - R) + ' a' + R + ',' + R + ' 0 1,1 0,' + (2 * R) + ' a' + R + ',' + R + ' 0 1,1 0,' + (-2 * R);
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="lp25-mm" role="img" aria-label="نقشه‌ی ذهنی رویداد">' +
      links +
      '<path class="lp25-mm-orbit" d="' + ring + '"/>' +
      '<circle class="lp25-mm-dot" r="4"><animateMotion dur="6s" repeatCount="indefinite" path="' + ring + '"/></circle>' +
      items +
      '<g class="lp25-mm-center"><circle cx="' + cx + '" cy="' + cy + '" r="44"/>' +
      '<text x="' + cx + '" y="' + (cy + 4) + '">' + esc(short(title, 11)) + '</text></g>' +
      '</svg>';
  }

  function lpRenderEventSub(ev) {
    var box = document.getElementById('lpEventSubs');
    var map = document.getElementById('lpMindMap');
    if (!ev || !box) return;
    var subs = subsOf(ev);
    var sp = spanOf(ev);
    if (map) map.innerHTML = mindMapSvg(ev.title || '', subs);
    var rows = subs.map(function (s) {
      var a = sp.s + s.off, b = a + s.dur;
      return '<div class="lp25-sub-row">' +
        '<div class="lp25-sub-time" dir="ltr">' + hm(a) + ' → ' + hm(b) + '</div>' +
        '<div class="lp25-sub-name">' + esc(s.title) + ' <small>' + fa(s.dur) + ' دقیقه</small></div>' +
        '<div class="lp25-sub-tools">' +
        '<button class="lp25-ib" type="button" title="بالا (۱۵ دقیقه زودتر)" aria-label="جابه‌جایی به بالا" onclick="lpSubMove(\'' + s.id + '\',-15)">▲</button>' +
        '<button class="lp25-ib" type="button" title="پایین (۱۵ دقیقه دیرتر)" aria-label="جابه‌جایی به پایین" onclick="lpSubMove(\'' + s.id + '\',15)">▼</button>' +
        '<button class="lp25-ib" type="button" title="ویرایش" aria-label="ویرایش بلوک فرعی" onclick="lpSubEdit(\'' + s.id + '\')">✏️</button>' +
        '<button class="lp25-ib lp25-ib-danger" type="button" title="حذف" aria-label="حذف بلوک فرعی" onclick="lpSubDelete(\'' + s.id + '\')">🗑️</button>' +
        '</div></div>';
    }).join('');
    box.dataset.eventId = ev.id;
    box.innerHTML =
      '<div class="lp25-sub-head"><b>🧩 بلوک‌های فرعی</b><span>' + fa(subs.length) + ' بلوک</span></div>' +
      (subs.length ? '<div class="lp25-sub-list">' + rows + '</div>'
        : '<p class="lp25-sub-empty">این رویداد هنوز تقسیم نشده. یک بلوک فرعی بساز؛ داخل همین رویداد جابه‌جا و ویرایش می‌شود.</p>') +
      '<div class="lp25-sub-form" id="lpSubForm" data-edit="">' +
      '<input id="lpSubTitle" type="text" maxlength="60" placeholder="اسم بلوک فرعی" dir="auto" aria-label="اسم بلوک فرعی">' +
      '<input id="lpSubDur" type="number" min="5" max="' + Math.max(5, sp.d) + '" step="5" value="30" aria-label="مدت (دقیقه)" dir="ltr">' +
      '<button class="lp25-ib lp25-ib-save" id="lpSubSaveBtn" type="button" title="ذخیره" aria-label="ذخیره بلوک فرعی" onclick="lpSubSave()">💾</button>' +
      '<button class="lp25-ib" type="button" title="پاک کردن فرم" aria-label="پاک کردن فرم" onclick="lpSubReset()">✖</button>' +
      '</div>';
  }

  function commitSubs(ev, before, msg) {
    save();
    lpRenderEventSub(ev);
    lpEventUndoRecord = { at: Date.now(), run: function () {
      var target = evById(ev.id);
      if (!target) return;
      target.subs = before;
      save();
      lpRenderEventSub(target);
    } };
    lpAnnounceEventChange(msg);
  }

  window.lpSubSave = function () {
    var box = document.getElementById('lpEventSubs');
    var ev = box && evById(box.dataset.eventId);
    if (!ev) return;
    var form = document.getElementById('lpSubForm');
    var title = (document.getElementById('lpSubTitle').value || '').trim().slice(0, 60);
    if (!title) { toast('⚠️ اسم بلوک فرعی را بنویس'); document.getElementById('lpSubTitle').focus(); return; }
    var sp = spanOf(ev);
    var dur = Math.floor(+document.getElementById('lpSubDur').value || 0);
    if (dur < 5) { toast('⚠️ مدت حداقل ۵ دقیقه است'); return; }
    if (dur > sp.d) dur = sp.d;
    var before = JSON.parse(JSON.stringify(Array.isArray(ev.subs) ? ev.subs : []));
    var editId = form.dataset.edit;
    if (editId) {
      var target = (ev.subs || []).find(function (s) { return s && s.id === editId; });
      if (!target) { toast('⚠️ این بلوک دیگر وجود ندارد'); return; }
      target.title = title; target.dur = dur;
      target.off = Math.min(Math.max(0, +target.off || 0), Math.max(0, sp.d - dur));
      commitSubs(ev, before, '✏️ بلوک فرعی ویرایش شد');
    } else {
      var subs = subsOf(ev);
      var end = subs.reduce(function (m, s) { return Math.max(m, s.off + s.dur); }, 0);
      if (end + dur > sp.d) { toast('⚠️ جای خالی کافی در این رویداد نیست'); return; }
      ev.subs = (ev.subs || []).concat([{ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: title, off: end, dur: dur }]);
      commitSubs(ev, before, '➕ بلوک فرعی اضافه شد');
    }
  };

  window.lpSubMove = function (id, delta) {
    var box = document.getElementById('lpEventSubs');
    var ev = box && evById(box.dataset.eventId);
    if (!ev) return;
    var s = (ev.subs || []).find(function (x) { return x && x.id === id; });
    if (!s) return;
    var sp = spanOf(ev);
    var next = Math.min(Math.max(0, (+s.off || 0) + delta), Math.max(0, sp.d - (+s.dur || 30)));
    if (next === s.off) { toast('⚠️ دیگر جایی برای جابه‌جایی نیست'); return; }
    var before = JSON.parse(JSON.stringify(ev.subs));
    s.off = next;
    commitSubs(ev, before, '↕️ بلوک فرعی جابه‌جا شد');
  };

  window.lpSubEdit = function (id) {
    var ev = evById(document.getElementById('lpEventSubs').dataset.eventId);
    var s = ev && (ev.subs || []).find(function (x) { return x && x.id === id; });
    if (!s) return;
    var form = document.getElementById('lpSubForm');
    form.dataset.edit = id;
    document.getElementById('lpSubTitle').value = s.title || '';
    document.getElementById('lpSubDur').value = s.dur || 30;
    var btn = document.getElementById('lpSubSaveBtn');
    if (btn) btn.setAttribute('title', 'ذخیره‌ی ویرایش');
    document.getElementById('lpSubTitle').focus();
  };

  window.lpSubReset = function () {
    var form = document.getElementById('lpSubForm');
    if (form) form.dataset.edit = '';
    var t = document.getElementById('lpSubTitle'); if (t) t.value = '';
    var d = document.getElementById('lpSubDur'); if (d) d.value = 30;
  };

  window.lpSubDelete = function (id) {
    var ev = evById(document.getElementById('lpEventSubs').dataset.eventId);
    if (!ev) return;
    var before = JSON.parse(JSON.stringify(ev.subs || []));
    ev.subs = (ev.subs || []).filter(function (x) { return x && x.id !== id; });
    commitSubs(ev, before, '🗑️ بلوک فرعی حذف شد');
  };

  window.lpRenderEventSub = lpRenderEventSub;
  window.lpLogRender = renderLog;
})();
