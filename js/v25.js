/* ============================================================
   Life Planner — v25 (loads last)

   1) Action log (Settings → 📜 لاگ): every toast message is written to a
      15-minute log. A message that offered «برگرداندن» keeps its undo in
      memory, so the log can offer the same way back for as long as the app
      stays open.

   2) Event sub-blocks (🧩 بلوک‌های فرعی): an event can be split into smaller
      blocks that live INSIDE the event. v25.1: they are drawn as calendar
      blocks on a track inside the event's sheet — drag one to move it, drag
      its bottom edge to change its length, tap it to edit, and delete it from
      the edit form. Every change offers «برگرداندن».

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

  /* ---------- v25.1: the sub-block track ----------
     The sub-blocks are drawn like the calendar's own blocks (same shape, same
     name in the middle, the parent's colour), on a track that uses the same
     clock as the event: 1 minute = TL_K px. A block snaps to TL_STEP minutes
     when it is moved or resized, and it can never overlap its neighbours. */
  /* v25.2 — the track uses the calendar's own clock (CAL_PX_HOUR per hour) and
     its own minimum block height, so a sub-block of N minutes is exactly as
     tall as a calendar block of N minutes. */
  var TL_K = (typeof CAL_PX_HOUR === 'number' ? CAL_PX_HOUR : 52) / 60;
  var TL_STEP = 5;
  var TL_MIN_H = 10;
  var tlDrag = null;
  var tlSuppressClick = false; // the click that ends a drag is not a tap

  function snap(m) { return Math.round(m / TL_STEP) * TL_STEP; }
  function currentEv() {
    var box = document.getElementById('lpEventSubs');
    return box ? evById(box.dataset.eventId) : null;
  }
  /* The room a block may use: from the end of the block before it to the start of the block after it. */
  function roomFor(ev, id, sp) {
    var me = (ev.subs || []).find(function (x) { return x && x.id === id; });
    if (!me) return { s: null };
    var room = { s: me, off: +me.off || 0, dur: +me.dur || 30, lo: 0, hi: sp.d };
    subsOf(ev).forEach(function (o) {
      if (o.id === id) return;
      if (o.off + o.dur <= room.off) room.lo = Math.max(room.lo, o.off + o.dur);
      else if (o.off >= room.off + room.dur) room.hi = Math.min(room.hi, o.off);
    });
    return room;
  }
  /* v25.2 — same idea as the calendar's gap fit: a block dragged over others
     lands on the free start nearest to where it was dropped, of the same length. */
  function fitsAt(ev, id, off, dur, sp) {
    if (off < 0 || off + dur > sp.d) return false;
    return subsOf(ev).every(function (o) { return o.id === id || o.off + o.dur <= off || o.off >= off + dur; });
  }
  function landingFor(ev, id, dur, want, sp) {
    var best = null;
    for (var c = 0; c + dur <= sp.d; c += TL_STEP) {
      if (fitsAt(ev, id, c, dur, sp) && (best === null || Math.abs(c - want) < Math.abs(best - want))) best = c;
    }
    return best;
  }
  function firstFit(ev, dur, sp) {
    var list = subsOf(ev).sort(function (a, b) { return a.off - b.off; });
    var at = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].off - at >= dur) return at;
      at = Math.max(at, list[i].off + list[i].dur);
    }
    return sp.d - at >= dur ? at : null;
  }
  function blockStyle(ev, s) {
    var style = 'top:' + Math.round(s.off * TL_K) + 'px;height:' + Math.max(TL_MIN_H, Math.round(s.dur * TL_K) - 2) + 'px;';
    var col = typeof eventColor === 'function' ? eventColor(ev) : null;
    if (col && typeof lpHexToRgba === 'function') {
      style += 'background:linear-gradient(160deg,' + lpHexToRgba(col, .5) + ',' + lpHexToRgba(col, .26) + ');' +
        'border-color:' + lpHexToRgba(col, .7) + ';';
    }
    return style;
  }
  function tlBlock(ev, s, sp, selId) {
    var a = sp.s + s.off, b = a + s.dur;
    var h = Math.max(TL_MIN_H, Math.round(s.dur * TL_K) - 2);
    var lines = Math.max(1, Math.floor((h - 9) / 13));
    var cls = 'ev-block lp26-sub' + (s.dur < 15 ? ' event-tiny' : (s.dur < 30 ? ' event-short' : '')) + (selId === s.id ? ' lp26-sub-sel' : '');
    return '<button type="button" class="' + cls + '" data-sub-id="' + esc(s.id) + '" style="' + blockStyle(ev, s) +
      '--ev-lines:' + (lines > 1 ? lines : 'none') + '" aria-label="' + esc(s.title + ' — ' + hm(a) + ' تا ' + hm(b)) + '">' +
      '<span class="ev-title">' + esc(s.title) + '</span>' +
      '<span class="lp26-sub-tip" dir="ltr">' + hm(a) + ' → ' + hm(b) + '</span>' +
      '<span class="lp26-sub-grip" aria-hidden="true"></span></button>';
  }
  function tlScale(sp) {
    var out = '';
    for (var m = 0; m <= sp.d; m += 60) out += '<span style="top:' + Math.round(m * TL_K) + 'px">' + hm(sp.s + m) + '</span>';
    return out;
  }
  function tlLines(sp) {
    var out = '';
    for (var m = 60; m < sp.d; m += 60) out += '<i class="lp26-tl-line" style="top:' + Math.round(m * TL_K) + 'px"></i>';
    return out;
  }

  function lpRenderEventSub(ev) {
    var box = document.getElementById('lpEventSubs');
    var map = document.getElementById('lpMindMap');
    if (!ev || !box) return;
    if (box.dataset.eventId !== ev.id) box.dataset.sel = '';
    var subs = subsOf(ev);
    var sp = spanOf(ev);
    if (map) map.innerHTML = mindMapSvg(ev.title || '', subs);
    var H = Math.max(96, Math.round(sp.d * TL_K));
    var selId = box.dataset.sel || '';
    var editing = selId ? subs.find(function (s) { return s.id === selId; }) : null;
    if (selId && !editing) box.dataset.sel = '';
    box.dataset.eventId = ev.id;
    box.innerHTML =
      '<div class="lp25-sub-head"><b>🧩 بلوک‌های فرعی</b><span>' + fa(subs.length) + ' بلوک</span></div>' +
      '<div class="lp26-tl-wrap">' +
        '<div class="lp26-tl-scale" style="height:' + H + 'px">' + tlScale(sp) + '</div>' +
        '<div class="lp26-tl" id="lpSubTrack" style="height:' + H + 'px">' + tlLines(sp) +
          subs.map(function (s) { return tlBlock(ev, s, sp, selId); }).join('') + '</div>' +
      '</div>' +
      (subs.length ? '' : '<p class="lp25-sub-empty">این رویداد هنوز تقسیم نشده. با ➕ یک بلوک فرعی بساز؛ مثل بلوک تقویم، با کشیدن جابه‌جا و از لبه‌ی پایین تنظیم می‌شود.</p>') +
      '<div class="lp25-sub-form' + (editing ? ' lp26-sub-editing' : '') + '" id="lpSubForm" data-edit="' + (editing ? esc(editing.id) : '') + '">' +
        '<input id="lpSubTitle" type="text" maxlength="60" placeholder="اسم بلوک فرعی" dir="auto" aria-label="اسم بلوک فرعی" value="' + esc(editing ? editing.title : '') + '">' +
        '<input id="lpSubDur" type="number" min="5" max="' + Math.max(5, sp.d) + '" step="5" value="' + (editing ? editing.dur : 30) + '" aria-label="مدت (دقیقه)" dir="ltr">' +
        '<button class="lp25-ib lp25-ib-save" id="lpSubSaveBtn" type="button" title="ذخیره" aria-label="ذخیره بلوک فرعی" onclick="lpSubSave()">💾</button>' +
        '<button class="lp25-ib" type="button" title="پاک کردن فرم" aria-label="پاک کردن فرم" onclick="lpSubReset()">✖</button>' +
        '<button class="lp25-ib lp25-ib-danger lp26-sub-del" id="lpSubDelBtn" type="button" title="حذف بلوک فرعی" aria-label="حذف بلوک فرعی" onclick="lpSubDelete()">🗑️</button>' +
      '</div>';
    wireTrack(box);
    paintSubNow(ev);
  }

  function wireTrack(box) {
    if (box.dataset.wired) return;
    box.dataset.wired = '1';
    box.addEventListener('pointerdown', tlPointerDown);
    box.addEventListener('pointermove', tlPointerMove);
    box.addEventListener('pointerup', tlPointerUp);
    box.addEventListener('pointercancel', tlPointerCancel);
    box.addEventListener('click', tlClick);
    box.addEventListener('keydown', function (e) {
      var blk = e.target.closest && e.target.closest('.lp26-sub');
      if (!blk) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        lpSubMove(blk.dataset.subId, e.key === 'ArrowUp' ? -TL_STEP : TL_STEP);
      }
    });
  }

  /* The left button only: the right button drags the page (v24.31). */
  function tlPointerDown(e) {
    if (e.button !== 0) return;
    tlSuppressClick = false;
    var blk = e.target.closest && e.target.closest('.lp26-sub');
    if (!blk) return;
    var ev = currentEv();
    if (!ev) return;
    var sp = spanOf(ev);
    var room = roomFor(ev, blk.dataset.subId, sp);
    if (!room.s) return;
    tlDrag = {
      ev: ev, id: blk.dataset.subId, el: blk, sp: sp, pid: e.pointerId,
      mode: e.target.closest('.lp26-sub-grip') ? 'resize' : 'move',
      y0: e.clientY, off0: room.off, dur0: room.dur, lo: room.lo, hi: room.hi,
      off: room.off, dur: room.dur, moved: false
    };
    try { blk.setPointerCapture(e.pointerId); } catch (_) { /* best effort */ }
  }
  function tlPointerMove(e) {
    var d = tlDrag;
    if (!d || e.pointerId !== d.pid) return;
    var dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < 4) return;
    d.moved = true;
    var mins = Math.round(dy / TL_K);
    if (d.mode === 'move') {
      var want = Math.max(0, Math.min(snap(d.off0 + mins), d.sp.d - d.dur0));
      var land = landingFor(d.ev, d.id, d.dur0, want, d.sp);
      d.refused = land === null;
      d.off = land === null ? d.off0 : land;
      d.dur = d.dur0;
      d.el.classList.toggle('lp-resize-blocked', d.refused);
    } else {
      d.off = d.off0;
      var room = Math.min(d.hi, d.sp.d) - d.off0;
      d.dur = room < TL_STEP ? d.dur0 : Math.max(TL_STEP, Math.min(snap(d.dur0 + mins), room));
    }
    d.el.style.top = Math.round(d.off * TL_K) + 'px';
    d.el.style.height = Math.max(TL_MIN_H, Math.round(d.dur * TL_K) - 2) + 'px';
    d.el.classList.add('lp26-sub-drag');
    var tip = d.el.querySelector('.lp26-sub-tip');
    if (tip) tip.textContent = hm(d.sp.s + d.off) + ' → ' + hm(d.sp.s + d.off + d.dur);
  }
  function tlPointerUp(e) {
    var d = tlDrag;
    if (!d || e.pointerId !== d.pid) return;
    tlDrag = null;
    if (!d.moved) return; // a plain tap: the click handler opens the edit form
    tlSuppressClick = true;
    if (d.refused) { toast('⛔ جای خالی برای این بلوک نیست'); lpRenderEventSub(d.ev); return; }
    if (d.off === d.off0 && d.dur === d.dur0) { lpRenderEventSub(d.ev); return; }
    var msg = d.off !== d.off0 ? '↕️ بلوک فرعی جابه‌جا شد' : '⏱️ مدت بلوک فرعی عوض شد';
    var before = JSON.parse(JSON.stringify(d.ev.subs || []));
    var s = (d.ev.subs || []).find(function (x) { return x && x.id === d.id; });
    if (!s) { lpRenderEventSub(d.ev); return; }
    s.off = d.off;
    s.dur = d.dur;
    document.getElementById('lpEventSubs').dataset.sel = '';
    commitSubs(d.ev, before, msg);
  }
  function tlPointerCancel(e) {
    var d = tlDrag;
    if (!d || e.pointerId !== d.pid) return;
    tlDrag = null;
    if (d.moved) { tlSuppressClick = true; lpRenderEventSub(d.ev); }
  }
  function tlClick(e) {
    if (tlSuppressClick) { tlSuppressClick = false; return; }
    var blk = e.target.closest && e.target.closest('.lp26-sub');
    if (blk) lpSubEdit(blk.dataset.subId);
  }

  /* Every change goes through here: it saves, redraws and offers «برگرداندن». */
  function commitSubs(ev, before, msg) {
    save();
    lpRenderEventSub(ev);
    window.lpEventUndoRecord = { at: Date.now(), run: function () {
      var target = evById(ev.id);
      if (!target) return;
      target.subs = before;
      save();
      lpRenderEventSub(target);
    } };
    lpAnnounceEventChange(msg);
  }

  window.lpSubSave = function () {
    var ev = currentEv();
    if (!ev) return;
    var box = document.getElementById('lpEventSubs');
    var titleEl = document.getElementById('lpSubTitle');
    var durEl = document.getElementById('lpSubDur');
    var title = (titleEl.value || '').trim().slice(0, 60);
    if (!title) { toast('⚠️ اسم بلوک فرعی را بنویس'); titleEl.focus(); return; }
    var sp = spanOf(ev);
    if (sp.d < TL_STEP) { toast('⚠️ این رویداد برای بلوک فرعی خیلی کوتاه است'); return; }
    var dur = Math.floor(+durEl.value || 0);
    if (dur < TL_STEP) { toast('⚠️ مدت حداقل ۵ دقیقه است'); return; }
    if (dur > sp.d) dur = sp.d;
    var before = JSON.parse(JSON.stringify(ev.subs || []));
    var editId = box.dataset.sel;
    if (editId) {
      var room = roomFor(ev, editId, sp);
      if (!room.s) { toast('⚠️ این بلوک دیگر وجود ندارد'); return; }
      var fit = Math.min(dur, room.hi - room.off, sp.d - room.off);
      if (fit < TL_STEP) { toast('⚠️ جای کافی برای این مدت نیست'); return; }
      room.s.title = title;
      room.s.dur = fit;
      box.dataset.sel = '';
      commitSubs(ev, before, fit < dur ? '✏️ بلوک فرعی ویرایش شد؛ مدت به جای خالی کمتر شد' : '✏️ بلوک فرعی ویرایش شد');
    } else {
      var at = firstFit(ev, dur, sp);
      if (at === null) { toast('⚠️ جای خالی کافی در این رویداد نیست'); return; }
      ev.subs = (ev.subs || []).concat([{ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), title: title, off: at, dur: dur }]);
      box.dataset.sel = '';
      commitSubs(ev, before, '➕ بلوک فرعی اضافه شد');
    }
  };

  window.lpSubMove = function (id, delta) {
    var ev = currentEv();
    if (!ev) return;
    var sp = spanOf(ev);
    var room = roomFor(ev, id, sp);
    if (!room.s) return;
    var want = Math.max(0, Math.min(room.off + delta, sp.d - room.dur));
    var next = landingFor(ev, id, room.dur, want, sp);
    if (next === null || next === room.off) { toast('⚠️ دیگر جایی برای جابه‌جایی نیست'); return; }
    var before = JSON.parse(JSON.stringify(ev.subs || []));
    room.s.off = next;
    commitSubs(ev, before, '↕️ بلوک فرعی جابه‌جا شد');
  };

  window.lpSubEdit = function (id) {
    var ev = currentEv();
    var s = ev && (ev.subs || []).find(function (x) { return x && x.id === id; });
    if (!s) return;
    document.getElementById('lpEventSubs').dataset.sel = id;
    lpRenderEventSub(ev);
    var form = document.getElementById('lpSubForm');
    if (form) form.scrollIntoView({ block: 'nearest' });
    var t = document.getElementById('lpSubTitle');
    if (t) t.focus();
  };

  window.lpSubReset = function () {
    var ev = currentEv();
    document.getElementById('lpEventSubs').dataset.sel = '';
    if (ev) lpRenderEventSub(ev);
  };

  window.lpSubDelete = function (id) {
    var ev = currentEv();
    if (!ev) return;
    var box = document.getElementById('lpEventSubs');
    var target = id || box.dataset.sel;
    if (!target) return;
    var before = JSON.parse(JSON.stringify(ev.subs || []));
    ev.subs = (ev.subs || []).filter(function (x) { return x && x.id !== target; });
    box.dataset.sel = '';
    commitSubs(ev, before, '🗑️ بلوک فرعی حذف شد');
  };

  /* ---------- v25.2: the orange «now» line on the sub-block track ----------
     The same line the calendar draws (class lp-cal-now-line, same colour) and
     its time label, placed on the event's own track. It appears only when the
     event sheet is for TODAY's column and the current time falls inside the
     event. A sub-block that is running at this moment gets lp26-sub-live. */
  function subNowClock(ev) {
    var ctx = window.__eventActionCtx;
    if (!ctx || ctx.eventId !== ev.id) return null;
    var now = new Date();
    var today = (now.getDay() + 1) % 7;               // same column rule as the calendar
    var nightTail = now.getHours() < CAL_START_HOUR;  // 00:00–06:00 sits in the previous column
    var activeDay = nightTail ? (today + 6) % 7 : today;
    if (ctx.dayIdx !== activeDay) return null;
    var grid = (nightTail ? now.getHours() + 24 : now.getHours()) * 60 + now.getMinutes() + now.getSeconds() / 60;
    var sp = spanOf(ev);
    var shifts = [0, CAL_DAY_MIN];                    // own column, or the night-tail copy
    for (var i = 0; i < shifts.length; i++) {
      var t = grid - shifts[i];
      if (t >= sp.s && t <= sp.s + sp.d) return t;
    }
    return null;
  }
  function paintSubNow(ev) {
    var track = document.getElementById('lpSubTrack');
    if (!track || !ev) return;
    var scale = track.parentElement ? track.parentElement.querySelector('.lp26-tl-scale') : null;
    track.querySelectorAll('.lp26-tl-now').forEach(function (n) { n.remove(); });
    if (scale) scale.querySelectorAll('.lp-cal-now-label').forEach(function (n) { n.remove(); });
    var sp = spanOf(ev);
    var t = subNowClock(ev);
    track.querySelectorAll('.lp26-sub').forEach(function (b) {
      var sub = subsOf(ev).find(function (x) { return x.id === b.dataset.subId; });
      var live = !!sub && t !== null && t >= sp.s + sub.off && t < sp.s + sub.off + sub.dur;
      b.classList.toggle('lp26-sub-live', live);
    });
    if (t === null) return;
    var top = Math.round((t - sp.s) * TL_K) + 'px';
    var line = document.createElement('div');
    line.className = 'lp-cal-now-line lp26-tl-now';
    line.setAttribute('aria-hidden', 'true');
    line.style.top = top;
    track.appendChild(line);
    if (scale) {
      var label = document.createElement('div');
      label.className = 'lp-cal-now-label';
      label.setAttribute('aria-hidden', 'true');
      label.style.top = top;
      label.textContent = hm(Math.floor(t));
      scale.appendChild(label);
    }
  }
  /* keep the line moving while the sheet is open (a plain timer: it pauses in the tray) */
  setInterval(function () {
    var m = document.getElementById('eventActionModalBg');
    var box = document.getElementById('lpEventSubs');
    if (!m || !m.classList.contains('open') || !box || !box.dataset.eventId) return;
    paintSubNow(evById(box.dataset.eventId));
  }, 15000);

  window.lpRenderEventSub = lpRenderEventSub;
  window.lpLogRender = renderLog;
})();
