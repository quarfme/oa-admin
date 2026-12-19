/* Oldham Athletics Admin — front end */
(function () {
  'use strict';
  var CFG = window.OA_CONFIG || {};
  var DEMO = !CFG.API_URL;
  var TOKEN_KEY = 'oa-session';
  var state = { me: null, month: null };
  var $view = document.getElementById('view');

  // ---------- utils ----------
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sgDate(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(d || new Date()); }
  function sgNow() { var d = new Date(); return sgDate(d) + 'T' + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Singapore', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d); }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function m$(c) { return '$' + OA.money(c); }
  function fmtDate(d) { var p = d.split('-'); return OA.weekdayOf(d) + ' ' + (+p[2]) + ' ' + OA.monthLabel(d.slice(0, 7)).slice(0, 3); }
  function prettyPhone(p) { var d = OA.normPhone(p); return d.indexOf('65') === 0 ? '+65 ' + d.slice(2, 6) + ' ' + d.slice(6) : '+' + d; }
  var toastT;
  function toast(msg, isErr) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.className = isErr ? 'err' : ''; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, isErr ? 5000 : 2200);
  }
  function modal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; return $('#modalBody'); }
  function closeModal() { $('#modal').hidden = true; }
  // in-app replacement for confirm()/prompt(): resolves true / entered text, or null if cancelled
  function ask(msg, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var body = modal('<p style="white-space:pre-wrap;font-size:16px">' + esc(msg) + '</p>' + (opts.input ? '<input id="askIn" placeholder="' + esc(opts.placeholder || '') + '">' : '') +
        '<div class="row" style="margin-top:14px"><button id="askNo" class="grow">Cancel</button><button id="askYes" class="grow ' + (opts.danger ? 'danger' : 'primary') + '">' + esc(opts.ok || 'OK') + '</button></div>');
      var inp = $('#askIn', body); if (inp) inp.focus();
      $('#askNo', body).onclick = function () { closeModal(); resolve(null); };
      $('#askYes', body).onclick = function () {
        if (opts.input && opts.required && !inp.value.trim()) { inp.focus(); return; }
        closeModal(); resolve(opts.input ? inp.value.trim() : true);
      };
    });
  }
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });

  // ---------- API ----------
  var QUEUE_KEY = 'oa-queue', CACHE_PREFIX = 'oa-c:';
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function netError(msg) { var e = new Error(msg || 'No connection'); e.offline = true; return e; }

  function demoCall(action, payload) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () {
        try {
          var store = DemoStore.load(sgDate());
          var role = localStorage.getItem('oa-demo-role') || 'admin';
          var res = OA.handle({ action: action, payload: payload || {} }, { store: store, user: { email: 'demo@example.com', name: 'Demo', role: role }, today: sgDate(), now: sgNow() });
          DemoStore.save(store);
          resolve(JSON.parse(JSON.stringify(res)));
        } catch (e) { reject(e); }
      }, 120);
    });
  }
  function post(body) {
    return fetch(CFG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .catch(function () { throw netError(); })
      .then(function (r) { return r.json().catch(function () { throw new Error('Server error — try again.'); }); });
  }
  function rawCall(action, payload) {
    if (DEMO) return demoCall(action, payload);
    if (navigator.onLine === false) return Promise.reject(netError());
    return post({ action: action, payload: payload || {}, session: getToken() }).then(function (j) {
      if (j.ok) return j.data;
      var e = new Error(j.message || 'Request failed');
      if (j.error === 'AUTH' || j.error === 'NOT_ALLOWED') { e.auth = true; localStorage.removeItem(TOKEN_KEY); setTimeout(showSignIn.bind(null, j.message), 0); }
      throw e;
    });
  }

  // Attendance ticks are queued on the phone when there is no signal, then sent in order once back online.
  function queue() { return lsGet(QUEUE_KEY) || []; }
  function tickKey(p) { return (p.sessionId || (p.date + '|' + p.programme)) + '|' + p.athleteId; }
  function enqueue(payload) {
    var q = queue().filter(function (x) { return tickKey(x) !== tickKey(payload); });
    q.push(payload); lsSet(QUEUE_KEY, q); syncBadge();
  }
  var flushing = false;
  function flushQueue() {
    if (DEMO || flushing || !getToken()) return;
    var q = queue(); if (!q.length) return syncBadge();
    flushing = true;
    (function next() {
      var q2 = queue(); if (!q2.length) { flushing = false; syncBadge(); return; }
      rawCall('attendance.set', q2[0]).then(function () {
        lsSet(QUEUE_KEY, queue().slice(1)); syncBadge(); next();
      }).catch(function (e) {
        if (e.offline || e.auth) { flushing = false; syncBadge(); return; }
        lsSet(QUEUE_KEY, queue().slice(1)); toast('A tick could not be saved: ' + errMsg(e), true); next();
      });
    })();
  }
  window.addEventListener('online', function () { syncBadge(); flushQueue(); });
  window.addEventListener('offline', syncBadge);
  setInterval(flushQueue, 20000);
  function syncBadge() {
    var b = document.getElementById('sync'); if (!b) return;
    var n = DEMO ? 0 : queue().length, off = !DEMO && navigator.onLine === false;
    b.hidden = !n && !off;
    b.textContent = off ? (n ? 'Offline · ' + n + ' to sync' : 'Offline') : n + ' to sync';
  }

  function api(action, payload) {
    if (action === 'attendance.set' && !DEMO) {
      if (queue().length) { enqueue(payload); flushQueue(); return Promise.resolve({ queued: true }); }
      return rawCall(action, payload).catch(function (e) {
        if (e.offline) { enqueue(payload); return { queued: true }; }
        throw e;
      });
    }
    return rawCall(action, payload).then(function (d) { if (queue().length) flushQueue(); return d; });
  }

  // Show the last copy straight away, then refresh from the server. onData(data, isCached)
  function live(key, fetchFn, onData, onError) {
    var k = CACHE_PREFIX + key, hit = DEMO ? null : lsGet(k), shown = !!hit;
    if (hit) onData(hit, true);
    fetchFn().then(function (d) {
      lsSet(k, d);
      if (!shown || JSON.stringify(d) !== JSON.stringify(hit)) onData(d, false);
    }).catch(function (e) {
      if (shown && e.offline) return syncBadge();
      if (onError) onError(e); else toast(errMsg(e), true);
    });
  }
  function clearCache() {
    Object.keys(localStorage).forEach(function (k) { if (k.indexOf(CACHE_PREFIX) === 0) localStorage.removeItem(k); });
  }
  function errMsg(e) { return e && e.offline ? 'No connection — showing the last saved copy.' : String(e && e.message || e).replace(/^DUPLICATE_NAME:/, ''); }

  // ---------- auth ----------
  // Google sign-in happens once; the server then issues an app session that lasts 60 days and renews while in use.
  function getToken() {
    var s = lsGet(TOKEN_KEY);
    return s && s.session && s.exp > Date.now() ? s.session : null;
  }
  function loadGis(cb) {
    if (window.google && google.accounts) return cb();
    var s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = cb;
    document.head.appendChild(s);
  }
  function showSignIn(msg) {
    $('#tabs').hidden = true;
    $view.innerHTML = '<div class="signin"><h2>Sign in</h2><p class="muted">Use the Google account your admin added.</p>' +
      (msg ? '<p class="pill red">' + esc(msg) + '</p>' : '') + '<div id="gbtn" style="display:inline-block;margin-top:14px"></div></div>';
    loadGis(function () {
      google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, auto_select: true, callback: function (r) {
        post({ action: 'auth.session', token: r.credential }).then(function (j) {
          if (!j.ok) throw new Error(j.message || 'Sign-in failed');
          lsSet(TOKEN_KEY, { session: j.data.session, exp: j.data.exp, email: j.data.email });
          start(); flushQueue();
        }).catch(function (e) { showSignIn(errMsg(e)); });
      } });
      google.accounts.id.renderButton(document.getElementById('gbtn'), { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'signin_with' });
      google.accounts.id.prompt();
    });
  }
  function signOut() {
    var t = getToken();
    if (t) post({ action: 'auth.logout', session: t }).catch(function () {});
    localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(QUEUE_KEY); clearCache();
    if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    state.me = null; showSignIn();
  }

  // ---------- routing ----------
  function route() {
    if (!state.me) return;
    var h = location.hash.replace(/^#\/?/, '') || 'attendance';
    var cut = h.indexOf('-');
    var parts = cut < 0 ? [h] : [h.slice(0, cut), h.slice(cut + 1)];
    var tab = parts[0];
    $$('#tabs a').forEach(function (a) { a.classList.toggle('on', a.dataset.tab === tab || (tab === 'session' && a.dataset.tab === 'attendance') || (tab === 'athlete' && a.dataset.tab === 'athletes')); });
    var admin = state.me.isAdmin;
    var views = { attendance: viewAttendance, session: viewSession, billing: admin && viewBilling, athletes: admin && viewAthletes, athlete: admin && viewAthlete, setup: viewSettings };
    var fn = views[tab] || viewAttendance;
    window.scrollTo(0, 0);
    fn(parts[1]);
  }
  window.addEventListener('hashchange', route);

  function start() {
    if (!DEMO && !getToken()) return showSignIn();
    var booted = false;
    live('me', function () { return api('me'); }, function (me) {
      if (state.me && state.me.user.email !== me.user.email) clearCache();
      state.me = me;
      state.month = state.month || me.today.slice(0, 7);
      $('#who').textContent = (me.user.name || me.user.email) + (me.isAdmin ? ' · admin' : ' · coach');
      $('#tabs').hidden = false;
      $$('#tabs .admin').forEach(function (a) { a.hidden = !me.isAdmin; });
      if (!booted) { booted = true; route(); }
      syncBadge(); flushQueue();
    }, function (e) { if (DEMO || getToken()) $view.innerHTML = '<p class="pad">⛔ ' + esc(errMsg(e)) + '</p><p class="pad"><button onclick="location.reload()">Retry</button></p>'; });
  }

  function monthStepper(onChange) {
    var cur = state.me.today.slice(0, 7);
    setTimeout(function () {
      function shift(n) {
        var y = +state.month.slice(0, 4), m = +state.month.slice(5, 7) + n;
        if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
        state.month = y + '-' + ('0' + m).slice(-2); onChange();
      }
      var p = $('#mPrev'), n = $('#mNext');
      if (p) p.onclick = function () { shift(-1); };
      if (n) n.onclick = function () { shift(1); };
    });
    return '<div class="stepper"><button id="mPrev" aria-label="Previous month">‹</button><b>' + OA.monthLabel(state.month) + '</b>' +
      '<button id="mNext" aria-label="Next month"' + (state.month >= cur ? ' disabled' : '') + '>›</button></div>';
  }

  // ---------- Attendance ----------
  function sessKey(date, programme) { return date + '_' + programme; }
  function queuedFor(date, programme) {
    return queue().filter(function (q) { return q.date === date && q.programme === programme; });
  }
  function viewAttendance() {
    var month = state.month;
    $view.innerHTML = monthStepper(viewAttendance) + '<p class="muted">Loading…</p>';
    live('sessions:' + month, function () { return api('sessions.list', { month: month }); }, function (d) {
      if (state.month !== month || !/^#?(attendance)?$/.test(location.hash)) return;
      var locked = d.status === 'FINALISED', today = state.me.today;
      var rows = d.sessions.map(function (s) { return { date: s.date, programme: s.programme, status: s.status, present: s.present }; })
        .concat(d.missing.map(function (m) { return { date: m.date, programme: m.programme, status: 'NONE', present: 0 }; }));
      if (today.slice(0, 7) === month && !locked) { // today's scheduled sessions may be missing from an old cached copy
        queue().forEach(function (q) {
          if (q.date.slice(0, 7) === month && !rows.some(function (r) { return r.date === q.date && r.programme === q.programme; })) rows.push({ date: q.date, programme: q.programme, status: 'HELD', present: 0 });
        });
      }
      rows.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.programme.localeCompare(b.programme); });
      var h = monthStepper(viewAttendance);
      if (locked) h += '<div class="banner ok">🔒 Finalised — read only</div>';
      h += rows.length ? '<div class="list">' + rows.map(function (r, i) {
        var right, pend = queuedFor(r.date, r.programme).length;
        if (pend) right = '<span class="pill blue">Waiting to sync</span>';
        else if (r.status === 'CANCELLED') right = '<span class="pill grey">Cancelled</span>';
        else if (r.status === 'NONE') right = r.date === today && !locked ? '<span class="pill go">Take attendance ›</span>' : '<span class="pill grey">Not taken · cancelled</span>';
        else if (!r.present) right = '<span class="pill grey">Nobody ticked · cancelled</span>';
        else right = '<span class="pill blue">' + r.present + ' present</span>';
        var dim = !pend && r.status !== 'HELD' && !(r.status === 'NONE' && r.date === today) ? ' dim' : '';
        return '<button class="item' + dim + '" data-i="' + i + '"><div class="grow"><b>' + fmtDate(r.date) + '</b> <span class="muted">' + r.programme + '</span></div>' + right + '</button>';
      }).join('') + '</div>' : '<p class="muted pad">No sessions this month.</p>';
      if (!locked) h += '<button class="link" id="extra">＋ Extra session (not on schedule)</button>';
      $view.innerHTML = h;
      $$('[data-i]').forEach(function (b) {
        b.onclick = function () { var r = rows[+b.dataset.i]; location.hash = '#session-' + sessKey(r.date, r.programme); };
      });
      var ex = $('#extra'); if (ex) ex.onclick = newSessionDialog;
    });
  }
  function newSessionDialog() {
    var progs = state.me.programmes;
    var body = modal('<h2>Extra session</h2><label>Date</label><input type="date" id="nsDate" value="' + state.me.today + '" max="' + state.me.today + '">' +
      '<label>Programme</label><div class="row">' + progs.map(function (p, i) { return '<button class="grow ' + (i === 0 ? 'primary' : '') + '" data-prog="' + p + '">' + p + '</button>'; }).join('') + '</div>' +
      '<button id="nsGo" class="primary" style="width:100%;margin-top:14px">Open register</button>');
    var prog = progs[0];
    $$('[data-prog]', body).forEach(function (b) { b.onclick = function () { prog = b.dataset.prog; $$('[data-prog]', body).forEach(function (x) { x.classList.toggle('primary', x === b); }); }; });
    $('#nsGo').onclick = function () {
      var dt = $('#nsDate').value;
      if (!dt || dt > state.me.today) return toast('Pick today or an earlier date.', true);
      closeModal(); location.hash = '#session-' + sessKey(dt, prog);
    };
  }

  function viewSession(key) {
    var cut = String(key || '').lastIndexOf('_'), date = key.slice(0, cut), programme = key.slice(cut + 1);
    var cacheKey = 'session:' + key, touched = false, d = null;
    $view.innerHTML = '<p class="muted">Loading…</p>';
    function fromRoster() { // offline and never opened before: build the register from the last athlete list seen
      var roster = lsGet(CACHE_PREFIX + 'roster');
      if (!roster) return null;
      return { session: { id: '', date: date, programme: programme, status: 'HELD', note: '' }, monthStatus: 'OPEN',
        roster: roster.map(function (a) { return { id: a.id, name: a.name, programme: a.programme, active: a.active, present: false }; }) };
    }
    function show(data) {
      if (touched || location.hash !== '#session-' + key) return;
      d = JSON.parse(JSON.stringify(data));
      queuedFor(date, programme).forEach(function (q) { d.roster.forEach(function (a) { if (a.id === q.athleteId) a.present = !!q.present; }); });
      lsSet(CACHE_PREFIX + 'roster', d.roster.filter(function (a) { return a.active; }).map(function (a) { return { id: a.id, name: a.name, programme: a.programme, active: true }; }));
      draw();
    }
    function save() { lsSet(CACHE_PREFIX + cacheKey, d); }
    function draw() {
      var s = d.session, locked = d.monthStatus === 'FINALISED', cancelled = s.status === 'CANCELLED';
      var showAll = false, filter = '', flashId = '';
      function render() {
        var list = d.roster.filter(function (a) {
          if (filter && a.name.toLowerCase().indexOf(filter) < 0) return false;
          return showAll || a.present || (a.programme === s.programme && a.active);
        });
        var inProg = d.roster.filter(function (a) { return a.programme === s.programme && a.active; }).length;
        var present = d.roster.filter(function (a) { return a.present; }).length;
        $('#count').innerHTML = '<b>' + present + '</b> present <span class="muted">of ' + inProg + '</span>';
        $('#roster').innerHTML = list.map(function (a) {
          return '<div class="ath ' + (a.present ? 'present' : '') + (a.id === flashId ? ' flash' : '') + '" data-id="' + a.id + '"><div class="box"></div>' +
            '<div class="grow">' + esc(a.name) + (a.programme !== s.programme ? ' <span class="pill grey">' + a.programme + '</span>' : '') + '</div></div>';
        }).join('') || '<p class="pad muted">No athletes.</p>';
        if (locked || cancelled) return;
        $$('.ath', $('#roster')).forEach(function (el) {
          el.onclick = function () {
            if (el.classList.contains('busy')) return;
            touched = true;
            var a = d.roster.filter(function (x) { return x.id === el.dataset.id; })[0];
            a.present = !a.present; flashId = a.present ? a.id : ''; render(); flashId = ''; save();
            var me = $('.ath[data-id="' + a.id + '"]'); if (me) me.classList.add('busy');
            api('attendance.set', { sessionId: s.id, date: s.date, programme: s.programme, athleteId: a.id, present: a.present })
              .then(function (r) {
                if (r && r.sessionId && !s.id) { s.id = r.sessionId; save(); }
                var e2 = $('.ath[data-id="' + a.id + '"]'); if (e2) e2.classList.remove('busy');
              })
              .catch(function (e) { a.present = !a.present; save(); render(); toast('Not saved: ' + errMsg(e), true); });
          };
        });
      }
      $view.innerHTML = '<a href="#attendance" class="back">‹ Attendance</a>' +
        '<div class="row" style="align-items:baseline"><h2 class="grow">' + esc(s.programme) + ' · ' + fmtDate(s.date) + '</h2><div id="count"></div></div>' +
        (locked ? '<div class="banner ok">🔒 Finalised — read only</div>' : '') +
        (cancelled ? '<div class="banner warn">Marked cancelled' + (s.note ? ': ' + esc(s.note) : '') + ' — not billed</div>' : '') +
        '<input id="q" placeholder="Search" style="margin-bottom:8px">' +
        '<div class="list" id="roster"></div>' +
        (!locked ? '<details class="more"><summary>More options</summary>' +
          '<label class="check"><input type="checkbox" id="all"> Show athletes from other programmes</label>' +
          '</details>' : '');
      $('#q').oninput = function () { filter = this.value.toLowerCase().trim(); render(); };
      var all = $('#all'); if (all) all.onchange = function () { showAll = this.checked; render(); };
      render();
    }
    live(cacheKey, function () { return api('session.open', { date: date, programme: programme }); }, show, function (e) {
      var fb = e.offline && fromRoster();
      if (fb) { show(fb); toast('No connection — ticks will be saved on this phone and synced later.'); }
      else toast(errMsg(e), true);
    });
  }

  // ---------- Billing ----------
  function billTable(rows) {
    return '<div class="scroll"><table><tr><th>Athlete</th><th>Sess</th><th>Fees</th><th>Cap</th><th>Misc</th><th>Pay</th></tr>' + rows.map(function (r) {
      return '<tr><td>' + esc(r.name) + '</td><td>' + r.sessions + '</td><td>' + m$(r.rawC) + '</td><td>' + (r.discC ? '-' + m$(r.discC) : '') + '</td><td>' + (r.miscC ? m$(r.miscC) : '') + '</td><td><b>' + m$(r.payC) + '</b></td></tr>';
    }).join('') + '</table></div>';
  }
  function stPill(u) { return (u.note ? '<span class="pill red">Resend</span> ' : '') + ''; }
  function section(title, right, body, open) {
    return '<details class="sec"' + (open ? ' open' : '') + '><summary><span class="grow">' + title + '</span><span class="muted">' + right + '</span></summary>' + body + '</details>';
  }

  function viewBilling() {
    $view.innerHTML = monthStepper(viewBilling) + '<p class="muted">Loading…</p>';
    var month = state.month;
    live('billing:' + month, function () { return Promise.all([api('billing.preview', { month: month }), api('athletes.list')]); }, function (res) {
      if (state.month !== month || location.hash !== '#billing') return;
      var d = res[0], athletes = res[1], b = d.billing, a = d.audit, fin = d.status === 'FINALISED', T = b.totals.All;
      var notOpen = a.errors.some(function (x) { return /Month not over/.test(x); });
      var errs = a.errors.filter(function (x) { return !/Month not over/.test(x); });
      var h = monthStepper(viewBilling);

      if (fin) h += '<div class="banner ok row" style="padding:6px 6px 6px 14px"><span class="grow">🔒 Finalised</span><button class="danger" id="unlock" style="min-height:36px;padding:4px 12px;font-size:14px">Unlock month</button></div>';
      else if (notOpen) h += '<div class="banner info">Billing opens ' + fmtDate(OA.nextMonthFirst(state.month)) + '</div>';
      else h += '<div class="banner ' + (errs.length ? 'bad' : 'ok ready') + '">' + (errs.length ? '⚠️ Review required' : 'Ready to Bill') + '</div>';

      h += '<div class="figs"><div><span>Payable</span><b>' + m$(T.payC) + '</b></div><div><span>Sessions</span><b>' + T.sessions + '</b></div><div><span>Cap discounts</span><b>' + m$(T.discC) + '</b></div></div>';

      if (!fin && errs.length) h += '<div class="card bad"><b>Fix before finalising</b><ul class="issues">' + errs.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
      if (!fin && a.warnings.length) h += '<div class="card warn"><b>Check</b><ul class="issues">' + a.warnings.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' +
        (!notOpen ? '<label class="check"><input type="checkbox" id="ack"> Checked</label>' : '') + '</div>';

      if (fin) {
        var sentN = d.sendList.filter(function (u) { return u.sentAt; }).length, paidN = d.sendList.filter(function (u) { return u.paidAt; }).length;
        h += '<div class="billhead"><span>Paid</span></div><div class="list bills">' + d.sendList.map(function (u) {
          var st = stPill(u);
          return '<div class="unit"><input type="checkbox" class="paybox" data-pk="' + esc(u.unitKey) + '" aria-label="Paid: ' + esc(u.label) + '"' + (u.paidAt ? ' checked' : '') + '>' +
            '<details class="grow"><summary><span class="grow">' + esc(u.label) + '</span> <span class="stp">' + st + '</span> <b>$' + esc(u.amount) + '</b><span class="chev">›</span></summary>' +
            '<div class="small muted" style="margin-top:6px">' + esc(u.contactName) + ' · ' + prettyPhone(u.phone) + (u.note ? '<br>' + esc(u.note) : '') + '</div><pre class="msg">' + esc(u.message) + '</pre>' +
            
            (u.sentAt ? '<div class="row" style="margin-top:8px"><button data-unsent="' + esc(u.unitKey) + '">Mark not billed</button></div>' : '') + '</details></div>';
        }).join('') + '</div>' + (d.sendList.some(function (u) { return !u.sentAt; }) ? '<button class="primary wide" id="startSend">Start Billing</button>' : '');
      }

      if (!fin) {
      h += section('Junior', b.lists.Junior.length + ' · ' + m$(b.totals.Junior.payC), billTable(b.lists.Junior));
      h += section('Primary', b.lists.Primary.length + ' · ' + m$(b.totals.Primary.payC), billTable(b.lists.Primary));
      if (b.lists.Other.length) h += section('No programme', b.lists.Other.length, billTable(b.lists.Other), true);
      h += section('Cancelled sessions', d.notHeld.length ? d.notHeld.length : 'none',
        (d.scheduleSet ? '' : '<p class="small muted">No training schedule set, so days with no attendance can’t be listed.</p>') +
        '<div class="list">' + (d.notHeld.map(function (x) { return '<div class="item"><div class="grow"><b>' + fmtDate(x.date) + '</b> <span class="muted">' + x.programme + '</span></div><span class="small muted">' + esc(x.reason) + '</span></div>'; }).join('') || '<p class="pad muted">None</p>') + '</div>',
        !fin && !notOpen && d.notHeld.length > 0);
      var miscBody = '<div class="list">' + (d.misc.map(function (m) {
        return '<div class="item"><div class="grow">' + esc(m.athleteName) + '<div class="small muted">' + esc(m.description) + '</div></div><b>$' + esc(m.amount) + '</b>' + (!fin ? '<button class="x" data-void="' + m.id + '" aria-label="Remove">✕</button>' : '') + '</div>';
      }).join('') || '<p class="pad muted">None</p>') + '</div>';
      if (!fin) miscBody += '<div class="card"><select id="mAth"><option value="">Athlete…</option>' +
        athletes.filter(function (x) { return OA.truthy(x.active); }).map(function (x) { return '<option value="' + x.id + '">' + esc(x.name) + '</option>'; }).join('') + '</select>' +
        '<div class="row" style="margin-top:6px"><input id="mDesc" class="grow" placeholder="e.g. Competition entry"><input id="mAmt" inputmode="decimal" placeholder="$" style="width:80px"></div>' +
        '<button id="mAdd" class="wide" style="margin-top:6px">Add charge</button></div>';
      h += section('Misc charges', d.misc.length + ' · ' + m$(T.miscC), miscBody);
      }

      if (!fin && !notOpen) h += '<button class="primary wide" id="finalise"' + (errs.length ? ' disabled' : '') + '>Finalise ' + OA.monthLabel(state.month) + '</button>';
      $view.innerHTML = h;

      var fz = $('#finalise');
      if (fz) fz.onclick = function () {
        if (a.warnings.length && !($('#ack') || {}).checked) return toast('Tick “Checked” on the warnings first.', true);
        ask('Finalise ' + OA.monthLabel(state.month) + '?\nTotal ' + m$(T.payC) + '. Attendance will be locked.', { ok: 'Finalise' }).then(function (ok) {
          if (ok) api('billing.finalise', { month: state.month, ackWarnings: true }).then(function () { toast('Finalised'); viewBilling(); }).catch(function (e) { toast(errMsg(e), true); });
        });
      };
      var ul = $('#unlock');
      if (ul) ul.onclick = function () {
        ask('Reason for unlocking ' + OA.monthLabel(state.month) + '? (logged)', { input: true, required: true, ok: 'Unlock', danger: true }).then(function (r) {
          if (r) api('billing.unlock', { month: state.month, reason: r }).then(function () { toast('Unlocked'); viewBilling(); }).catch(function (e) { toast(errMsg(e), true); });
        });
      };
      var ma = $('#mAdd');
      if (ma) ma.onclick = function () {
        api('misc.add', { month: state.month, athleteId: $('#mAth').value, description: $('#mDesc').value, amount: $('#mAmt').value })
          .then(function () { toast('Charge added'); viewBilling(); }).catch(function (e) { toast(errMsg(e), true); });
      };
      $$('[data-void]').forEach(function (bt) { bt.onclick = function () { ask('Remove this charge?', { ok: 'Remove', danger: true }).then(function (ok) { if (ok) api('misc.void', { id: bt.dataset.void }).then(viewBilling).catch(function (e) { toast(errMsg(e), true); }); }); }; });
      $$('[data-paid]').forEach(function (bt) { bt.onclick = function () { api('billing.markPaid', { month: state.month, unitKey: bt.dataset.paid, value: bt.dataset.v === '1' }).then(viewBilling).catch(function (e) { toast(errMsg(e), true); }); }; });
      function setPaid(key, v, row) {
        if (row.dataset.busy) return;
        var u = d.sendList.filter(function (x) { return x.unitKey === key; })[0];
        var box = $('.paybox', row), el = row;
        el.dataset.busy = '1';
        if (box) box.checked = v;
        api('billing.markPaid', { month: state.month, unitKey: u.unitKey, value: v }).then(function () {
            delete el.dataset.busy;
            u.paidAt = v ? 'yes' : '';
            $('.stp', row).innerHTML = stPill(u);
            var pc = $('.paychip', row); if (pc) pc.className = 'pill paychip ' + (v ? 'go' : 'off');
            $$('[data-paid]', row).forEach(function (bt) { bt.dataset.v = v ? '0' : '1'; bt.textContent = v ? 'Mark unpaid' : 'Mark paid'; });
            var sN = d.sendList.filter(function (x) { return x.sentAt; }).length, pN = d.sendList.filter(function (x) { return x.paidAt; }).length;
            var bc = $('#billCount'); if (bc) bc.textContent = sN + '/' + d.sendList.length + ' sent · ' + pN + ' paid';
            toast((v ? 'Paid: ' : 'Unpaid: ') + u.label);
          }).catch(function (e2) { delete el.dataset.busy; if (box) box.checked = !v; toast(errMsg(e2), true); });
      }
      $$('.paytap').forEach(function (el) {
        el.onclick = function (e) {
          e.preventDefault(); e.stopPropagation();
          var u = d.sendList.filter(function (x) { return x.unitKey === el.dataset.pt; })[0];
          setPaid(u.unitKey, !u.paidAt, el.closest('.unit'));
        };
      });
      $$('.unit').forEach(function (row) {
        row.addEventListener('click', function (e) {
          var c = e.target.closest('.paychip'); if (!c) return;
          e.preventDefault(); e.stopPropagation();
          var u = d.sendList.filter(function (x) { return x.unitKey === c.dataset.pc; })[0];
          setPaid(u.unitKey, !u.paidAt, row);
        });
      });
      $$('.paybox').forEach(function (cb) {
        cb.onchange = function () { setPaid(cb.dataset.pk, cb.checked, cb.closest('.unit')); };
      });
      $$('[data-unsent]').forEach(function (bt) { bt.onclick = function () { api('billing.markSent', { month: state.month, unitKey: bt.dataset.unsent, value: false }).then(viewBilling).catch(function (e) { toast(errMsg(e), true); }); }; });
      var ss = $('#startSend'), shownAt = Date.now();
      if (ss) ss.onclick = function () {
        if (Date.now() - shownAt < 900) return; // ignore a stray tap carried over from Finalise
        sendFlow(d.sendList.filter(function (u) { return !u.sentAt; }));
      };
    });
  }

  // Demo only: a mock WhatsApp screen so the flow can be tried without leaving the app
  function waPreview(u, done) {
    var ov = document.createElement('div');
    ov.className = 'wa';
    var time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Singapore', hour: '2-digit', minute: '2-digit' }).format(new Date());
    ov.innerHTML = '<div class="wa-demo">DEMO — this screen stands in for WhatsApp</div>' +
      '<div class="wa-top"><button class="wa-back" aria-label="Back">‹</button><div class="wa-av">' + esc((u.contactName || '?').charAt(0)) + '</div>' +
      '<div class="grow"><b>' + esc(u.contactName || prettyPhone(u.phone)) + '</b><div class="wa-sub">' + prettyPhone(u.phone) + '</div></div></div>' +
      '<div class="wa-chat" id="waChat"></div>' +
      '<div class="wa-bar"><textarea id="waText" rows="6">' + esc(u.message) + '</textarea><button class="wa-send" id="waSend" aria-label="Send">➤</button></div>';
    document.body.appendChild(ov);
    function close() { ov.remove(); done(); }
    $('.wa-back', ov).onclick = function () { ov.remove(); };
    $('#waSend', ov).onclick = function () {
      var t = $('#waText', ov).value;
      if (!t.trim()) return;
      $('#waChat', ov).innerHTML = '<div class="wa-msg">' + esc(t) + '<span class="wa-meta">' + time + ' ✓✓</span></div>';
      $('.wa-bar', ov).innerHTML = '<button class="primary wide" id="waReturn" style="margin:0">Message sent — back to OA Admin</button>';
      $('#waReturn', ov).onclick = close;
    };
  }

  function sendFlow(queue) {
    var i = 0, sentCount = 0;
    function step() {
      if (i >= queue.length) { closeModal(); toast(sentCount + ' billed'); viewBilling(); return; }
      var u = queue[i];
      var url = 'https://wa.me/' + OA.normPhone(u.phone) + '?text=' + encodeURIComponent(u.message);
      var body = modal('<div class="small muted">Bill ' + (i + 1) + ' of ' + queue.length + '</div><h2>' + esc(u.label) + ' · $' + esc(u.amount) + '</h2>' +
        '<div class="muted">To ' + esc(u.contactName) + ' · ' + prettyPhone(u.phone) + '</div>' + (u.sentAt ? '<p class="pill red">Already sent before — this will send again</p>' : '') +
        '<pre class="msg">' + esc(u.message) + '</pre>' +
        (DEMO ? '<button class="primary" id="waOpen" style="width:100%;margin-top:12px">Send to WhatsApp</button>'
          : '<a class="btn primary" id="waOpen" href="' + esc(url) + '" target="_blank" rel="noopener" style="width:100%;margin-top:12px">Send to WhatsApp</a>') +
        '<div class="row" style="margin-top:8px"><button id="waSkip" class="grow">Skip</button><button id="waStop" class="grow">Stop</button></div>');
      // opening WhatsApp counts as sent; the app then moves straight to the next bill
      function sentNext() {
        api('billing.markSent', { month: state.month, unitKey: u.unitKey }).then(function () { sentCount++; i++; step(); })
          .catch(function (e) { toast(errMsg(e), true); });
      }
      $('#waOpen', body).onclick = function () { if (DEMO) waPreview(u, sentNext); else sentNext(); };
      $('#waSkip', body).onclick = function () { i++; step(); };
      $('#waStop', body).onclick = function () { i = queue.length; step(); };
    }
    step();
  }

  // ---------- Athletes ----------
  function viewAthletes() {
    $view.innerHTML = '<p class="muted">Loading…</p>';
    live('athletes', function () { return api('athletes.list'); }, function (list) {
      if (location.hash !== '#athletes') return;
      var q = '', showInactive = false;
      function render() {
        var nOff = list.filter(function (a) { return !OA.truthy(a.active); }).length, ai = $('#ai');
        if (ai) { ai.hidden = !nOff; ai.textContent = showInactive ? 'Hide removed athletes' : 'Show removed athletes (' + nOff + ')'; }
        var f = list.filter(function (a) { return (showInactive || OA.truthy(a.active)) && (!q || (a.name + ' ' + a.familyGroup).toLowerCase().indexOf(q) >= 0); });
        $('#alist').innerHTML = state.me.programmes.map(function (p) {
          var rows = f.filter(function (a) { return a.programme === p; });
          return '<h3>' + p + ' (' + rows.length + ')</h3><div class="list">' + (rows.map(function (a) {
            return '<a class="item" href="#athlete-' + a.id + '"><div class="grow">' + esc(a.name) + (!OA.truthy(a.active) ? ' <span class="pill red">removed</span>' : '') +
              '<div class="small muted">' + [a.familyGroup ? 'Family: ' + esc(a.familyGroup) : '', a.specialRate ? 'Special $' + esc(a.specialRate) + '/session' : ''].filter(Boolean).join(' · ') + '</div></div>›</a>';
          }).join('') || '<p class="pad muted">None</p>') + '</div>';
        }).join('');
      }
      $view.innerHTML = '<div class="row" style="margin-bottom:12px"><h2 class="grow">Athletes</h2><a class="btn primary" href="#athlete-new">＋ Add</a></div>' +
        '<input id="aq" placeholder="Search name or family"><div id="alist"></div><button class="link" id="ai" hidden></button>';
      $('#aq').oninput = function () { q = this.value.toLowerCase().trim(); render(); };
      $('#ai').onclick = function () { showInactive = !showInactive; render(); };
      render();
    });
  }

  function viewAthlete(id) {
    api('athletes.list').then(function (list) {
      var a = id === 'new' ? { active: 'TRUE', programme: 'Junior', billingParent: '1' } : list.filter(function (x) { return x.id === id; })[0];
      if (!a) return toast('Not found', true);
      var fams = {}; list.forEach(function (x) { if (x.familyGroup) fams[x.familyGroup] = 1; });
      function f(k, label, extra) { return '<label>' + label + '</label><input id="f_' + k + '" value="' + esc(a[k] || '') + '" ' + (extra || '') + '>'; }
      $view.innerHTML = '<a href="#athletes" class="back">‹ Athletes</a><h2 style="margin-top:12px">' + (id === 'new' ? 'New athlete' : esc(a.name)) + '</h2><div class="card">' +
        f('name', 'Full name') +
        '<label>Programme</label><select id="f_programme">' + state.me.programmes.map(function (p) { return '<option' + (a.programme === p ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select>' +
        f('specialRate', 'Special rate per session ($) — blank = standard rate', 'inputmode="decimal"') +
        f('familyGroup', 'Family billing group — blank if billed alone', 'list="famList"') + '<datalist id="famList">' + Object.keys(fams).map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
        '</div>' +
        '<div class="card"><b>Parents</b>' + f('parent1Name', 'Parent 1 name') + f('parent1Phone', 'Parent 1 WhatsApp number', 'inputmode="tel"') +
        f('parent2Name', 'Parent 2 name (optional)') + f('parent2Phone', 'Parent 2 WhatsApp number', 'inputmode="tel"') +
        '<label>Billing contact (receives the bill)</label><select id="f_billingParent"><option value="1"' + (a.billingParent !== '2' ? ' selected' : '') + '>Parent 1</option><option value="2"' + (a.billingParent === '2' ? ' selected' : '') + '>Parent 2</option></select>' +
        '<p class="small muted">In a family group, the bill goes to the billing contact of the first athlete alphabetically. Keep it the same for all siblings.</p></div>' +
        '<div class="card"><label>Notes (e.g. approval for special rate)</label><textarea id="f_notes" rows="2">' + esc(a.notes || '') + '</textarea></div>' +
        (a.updatedAt ? '<p class="small muted">Last changed ' + esc(a.updatedAt.replace('T', ' ')) + ' by ' + esc(a.updatedBy) + '. All changes are logged.</p>' : '') +
        '<button class="primary" id="save" style="width:100%">Save</button>' +
        (id !== 'new' ? (OA.truthy(a.active) ? '<button class="danger wide" id="removeAth">Remove athlete</button>' : '<button class="wide" id="restoreAth">Restore athlete</button>') : '');
      function save(confirmDup, act) {
        if (act === undefined) act = OA.truthy(a.active);
        var o = { id: a.id || '' };
        ['name', 'programme', 'specialRate', 'familyGroup', 'parent1Name', 'parent1Phone', 'parent2Name', 'parent2Phone', 'billingParent', 'notes'].forEach(function (k) { o[k] = $('#f_' + k).value; });
        o.active = act;
        api('athletes.save', { athlete: o, confirmDuplicateName: !!confirmDup }).then(function (r) {
          toast(r.unchanged ? 'No changes' : act !== OA.truthy(a.active) ? (act ? 'Restored' : 'Removed') : 'Saved'); location.hash = '#athletes';
        }).catch(function (e) {
          if (/^DUPLICATE_NAME:/.test(e.message)) { ask(errMsg(e) + '\nAre these definitely two different athletes?', { ok: 'Yes, save' }).then(function (ok) { if (ok) save(true, act); }); }
          else toast(errMsg(e), true);
        });
      }
      $('#save').onclick = function () { save(false); };
      var rm = $('#removeAth');
      if (rm) rm.onclick = function () { ask('Remove ' + a.name + '?\nThey will no longer appear in registers or the athlete list. Past attendance and bills are kept.', { ok: 'Remove', danger: true }).then(function (ok) { if (ok) save(false, false); }); };
      var rs = $('#restoreAth');
      if (rs) rs.onclick = function () { save(false, true); };
    }).catch(function (e) { toast(errMsg(e), true); });
  }

  // ---------- Settings ----------
  function viewSettings() {
    var admin = state.me.isAdmin;
    var h = '<h2>Settings</h2>';
    if (DEMO) {
      var role = localStorage.getItem('oa-demo-role') || 'admin';
      h += '<div class="card"><b>Demo mode</b><p class="small muted">Not connected to the club database. Try the app here; nothing is saved online.</p>' +
        '<div class="row"><button id="demoRole">View as ' + (role === 'admin' ? 'coach' : 'admin') + '</button><button id="demoReset" class="danger">Reset demo data</button></div></div>';
    }
    if (admin) {
      var s = state.me.settings;
      h += '<details class="sec"><summary><span class="grow">Rates & billing</span></summary><div>' +
        [['JUNIOR_RATE', 'Junior rate per session ($)'], ['PRIMARY_RATE', 'Primary rate per session ($)'], ['MONTHLY_CAP', 'Monthly cap per athlete ($)'], ['PAYNOW', 'PayNow number'], ['CLUB_NAME', 'Club name in messages']]
          .map(function (r) { return '<label>' + r[1] + '</label><input id="s_' + r[0] + '" value="' + esc(s[r[0]]) + '">'; }).join('') +
        '<p class="small muted">Rate changes apply to every month not yet finalised. Finalised months keep their bills.</p><button id="saveSettings" class="primary">Save rates</button></div></details>' +
        '<details class="sec"><summary><span class="grow">Training schedule</span></summary><div id="sched"></div></details>' +
        '<details class="sec"><summary><span class="grow">Coaches & access</span></summary><div><div id="users">Loading…</div>' +
        '<label>Add / update Google account</label><input id="uEmail" placeholder="coach@gmail.com" inputmode="email"><input id="uName" placeholder="Name" style="margin-top:6px">' +
        '<div class="row" style="margin-top:6px"><select id="uRole"><option value="coach">Coach — attendance only</option><option value="admin">Admin — everything</option></select><button id="uSave" class="primary">Save</button></div></div></details>' +
        '<details class="sec" id="logSec"><summary><span class="grow">Activity log</span></summary><div id="log" class="small muted">Loading…</div></details>';
    }
    if (!DEMO) h += '<button id="signOut" style="width:100%">Sign out</button>';
    $view.innerHTML = h;

    if (DEMO) {
      $('#demoRole').onclick = function () { localStorage.setItem('oa-demo-role', (localStorage.getItem('oa-demo-role') || 'admin') === 'admin' ? 'coach' : 'admin'); location.hash = '#attendance'; start(); };
      $('#demoReset').onclick = function () { ask('Reset demo data?', { ok: 'Reset', danger: true }).then(function (ok) { if (ok) { DemoStore.reset(); location.hash = '#attendance'; start(); } }); };
    }
    var so = $('#signOut'); if (so) so.onclick = signOut;
    if (!admin) return;

    $('#saveSettings').onclick = function () {
      var o = {}; ['JUNIOR_RATE', 'PRIMARY_RATE', 'MONTHLY_CAP', 'PAYNOW', 'CLUB_NAME'].forEach(function (k) { o[k] = $('#s_' + k).value; });
      api('settings.save', { settings: o }).then(function (s) { state.me.settings = s; toast('Saved'); }).catch(function (e) { toast(errMsg(e), true); });
    };
    var schedScope = 'ongoing', schedMonth = OA.nextMonthFirst(state.me.today.slice(0, 7)).slice(0, 7);
    function schedGrid(set) {
      var days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      return '<div class="grid7"><div></div>' + days.map(function (d) { return '<div>' + d + '</div>'; }).join('') +
        state.me.programmes.map(function (p) { return '<div class="pl">' + p + '</div>' + days.map(function (d) { return '<div><input type="checkbox" aria-label="' + p + ' ' + d + '" data-p="' + p + '" data-d="' + d + '"' + (set[p] && set[p].indexOf(d) >= 0 ? ' checked' : '') + '></div>'; }).join(''); }).join('') + '</div>';
    }
    function readGrid() { var set = {}; state.me.programmes.forEach(function (p) { set[p] = []; }); $$('#sched .grid7 input').forEach(function (c) { if (c.checked) set[c.dataset.p].push(c.dataset.d); }); return set; }
    function loadSched() {
      var box = $('#sched'); box.innerHTML = '<p class="muted small">Loading…</p>';
      api('schedule.get', schedScope === 'month' ? { month: schedMonth } : {}).then(function (g) {
        var h = '<div class="seg"><button data-sc="ongoing" class="' + (schedScope === 'ongoing' ? 'on' : '') + '">Every month</button><button data-sc="month" class="' + (schedScope === 'month' ? 'on' : '') + '">One month only</button></div>';
        if (schedScope === 'ongoing') {
          h += schedGrid(g.ongoing) + '<p class="small muted">Applies from today onwards. Past days keep the schedule they had.' + (g.ongoingFrom ? ' Current schedule since ' + fmtDate(g.ongoingFrom) + '.' : '') + '</p>' +
            '<button id="saveSched" class="primary wide">Save schedule</button>';
        } else {
          h += '<div class="stepper"><button id="smPrev" aria-label="Previous month">‹</button><b>' + OA.monthLabel(schedMonth) + '</b><button id="smNext" aria-label="Next month">›</button></div>' + schedGrid(g.monthSet) +
            '<p class="small muted">' + (g.override ? 'Special schedule set for this month only.' : 'Showing the normal schedule. Change the days and save to override this month only (e.g. school holidays).') + '</p>' +
            '<button id="saveSched" class="primary wide">Save for ' + OA.monthLabel(schedMonth) + ' only</button>' +
            (g.override ? '<button id="clearSched" class="link">Undo — use normal schedule for ' + OA.monthLabel(schedMonth) + '</button>' : '');
        }
        box.innerHTML = h;
        $$('[data-sc]', box).forEach(function (b) { b.onclick = function () { schedScope = b.dataset.sc; loadSched(); }; });
        function mshift(n) { var y = +schedMonth.slice(0, 4), m = +schedMonth.slice(5, 7) + n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } schedMonth = y + '-' + ('0' + m).slice(-2); loadSched(); }
        if ($('#smPrev')) { $('#smPrev').onclick = function () { mshift(-1); }; $('#smNext').onclick = function () { mshift(1); }; }
        $('#saveSched').onclick = function () {
          api('schedule.save', schedScope === 'month' ? { scope: 'month', month: schedMonth, set: readGrid() } : { scope: 'ongoing', set: readGrid() })
            .then(function () { toast('Schedule saved'); loadSched(); }).catch(function (e) { toast(errMsg(e), true); });
        };
        var cl = $('#clearSched');
        if (cl) cl.onclick = function () { api('schedule.save', { scope: 'month', month: schedMonth, clear: true }).then(function () { toast('Back to normal schedule'); loadSched(); }).catch(function (e) { toast(errMsg(e), true); }); };
      }).catch(function (e) { toast(errMsg(e), true); });
    }
    loadSched();
    function loadUsers() {
      api('users.list').then(function (us) {
        $('#users').innerHTML = '<div class="list">' + us.map(function (u) {
          return '<div class="item"><div class="grow">' + esc(u.name || u.email) + '<div class="small muted">' + esc(u.email) + '</div></div><span class="pill ' + (u.role === 'admin' ? 'blue' : '') + '">' + esc(u.role) + '</span>' +
            '<button class="small" data-u="' + esc(u.email) + '" data-n="' + esc(u.name) + '" data-r="' + esc(u.role) + '" data-a="' + (OA.truthy(u.active) ? '0' : '1') + '">' + (OA.truthy(u.active) ? 'Disable' : 'Enable') + '</button></div>';
        }).join('') + '</div>';
        $$('[data-u]').forEach(function (b) {
          b.onclick = function () { api('users.save', { user: { email: b.dataset.u, name: b.dataset.n, role: b.dataset.r, active: b.dataset.a === '1' } }).then(loadUsers).catch(function (e) { toast(errMsg(e), true); }); };
        });
      });
    }
    loadUsers();
    $('#uSave').onclick = function () {
      api('users.save', { user: { email: $('#uEmail').value, name: $('#uName').value, role: $('#uRole').value, active: true } })
        .then(function () { toast('Saved'); $('#uEmail').value = ''; $('#uName').value = ''; loadUsers(); }).catch(function (e) { toast(errMsg(e), true); });
    };
    $('#logSec').ontoggle = function () { if (!this.open) return;
      api('log.list').then(function (rows) {
        if (!rows.length) { $('#log').textContent = 'No activity yet.'; return; }
        $('#log').innerHTML = '<div class="scroll" style="max-height:400px;overflow:auto"><table>' + rows.map(function (r) {
          return '<tr><td><div class="small muted">' + esc(r.ts.replace('T', ' ')) + ' · ' + esc(r.email) + '</div><b>' + esc(r.action) + '</b> <span class="small">' + esc(r.detail).slice(0, 400) + '</span></td></tr>';
        }).join('') + '</table></div>';
      });
    };
  }

  // ---------- boot ----------
  if (DEMO) document.getElementById('demoBanner').hidden = false;
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  start();
})();
