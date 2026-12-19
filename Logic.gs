/* Oldham Athletics Admin — shared logic.
 * Used by BOTH the Apps Script backend (paste as Logic.gs) and the in-browser demo mode.
 * Keep logic.js and apps-script/Logic.gs identical.
 * All money is handled in integer cents. All stored values are strings.
 */
var OA = (function () {
  'use strict';

  var PROGRAMMES = ['Junior', 'Primary'];
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December'];

  var TABLES = {
    Users: ['email', 'name', 'role', 'active'],
    Settings: ['key', 'value'],
    Athletes: ['id', 'name', 'programme', 'specialRate', 'familyGroup', 'active',
      'parent1Name', 'parent1Phone', 'parent2Name', 'parent2Phone', 'billingParent',
      'notes', 'updatedAt', 'updatedBy'],
    Schedule: ['from', 'days'],          // ongoing schedule versions: applies from date onwards
    ScheduleMonth: ['month', 'days'],    // one-month overrides
    Sessions: ['id', 'date', 'programme', 'status', 'note', 'createdBy', 'createdAt'],
    Attendance: ['sessionId', 'athleteId', 'present', 'updatedBy', 'updatedAt'],
    Misc: ['id', 'month', 'athleteId', 'description', 'amount', 'voided', 'createdBy', 'createdAt'],
    Months: ['month', 'status', 'finalisedBy', 'finalisedAt', 'summary',
      'unlockedBy', 'unlockedAt', 'unlockReason'],
    Billing: ['month', 'unitKey', 'label', 'contactName', 'phone', 'amount', 'message',
      'sentAt', 'sentBy', 'paidAt', 'paidBy', 'note'],
    Log: ['ts', 'email', 'action', 'detail']
  };

  var DEFAULT_SETTINGS = {
    CLUB_NAME: 'Oldham Athletics',
    JUNIOR_RATE: '40',
    PRIMARY_RATE: '30',
    MONTHLY_CAP: '220',
    PAYNOW: '82985752'
  };

  // ---------- helpers ----------
  function str(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function truthy(v) { var s = str(v).toUpperCase(); return v === true || s === 'TRUE' || s === '1' || s === 'YES'; }
  function toCents(v) {
    var s = str(v).replace(/[$,\s]/g, '');
    if (s === '') return NaN;
    var n = Number(s);
    return isFinite(n) ? Math.round(n * 100) : NaN;
  }
  function money(c) {
    var s = (Math.abs(c) / 100).toFixed(2);
    if (s.slice(-3) === '.00') s = s.slice(0, -3);
    return s;
  }
  function isDate(d) { return /^\d{4}-\d{2}-\d{2}$/.test(str(d)); }
  function isMonth(m) { return /^\d{4}-\d{2}$/.test(str(m)); }
  function monthOf(d) { return str(d).slice(0, 7); }
  function daysInMonth(month) { return new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate(); }
  function lastDay(month) { return month + '-' + ('0' + daysInMonth(month)).slice(-2); }
  function weekdayOf(d) {
    var p = d.split('-');
    return WEEKDAYS[new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay()];
  }
  function nextMonthFirst(month) { var y = +month.slice(0, 4), m = +month.slice(5, 7) + 1; if (m > 12) { m = 1; y++; } return y + '-' + ('0' + m).slice(-2) + '-01'; }
  function monthLabel(month) { return MONTH_NAMES[+month.slice(5, 7) - 1] + ' ' + month.slice(0, 4); }
  function normPhone(p) {
    var d = str(p).replace(/\D/g, '');
    if (d.length === 8) d = '65' + d;
    return d;
  }
  function validPhone(p) {
    var d = normPhone(p);
    if (/^65/.test(d)) return /^65[3689]\d{7}$/.test(d);
    return d.length >= 10 && d.length <= 15;
  }
  function normName(n) { return str(n).toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function newId(prefix) { return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function byName(a, b) { return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }); }

  function settingsOf(store) {
    var s = {};
    Object.keys(DEFAULT_SETTINGS).forEach(function (k) { s[k] = DEFAULT_SETTINGS[k]; });
    store.all('Settings').forEach(function (r) { if (str(r.key)) s[str(r.key)] = str(r.value); });
    return s;
  }
  function rateFor(settings, programme) {
    return toCents(programme === 'Junior' ? settings.JUNIOR_RATE : programme === 'Primary' ? settings.PRIMARY_RATE : '');
  }

  // ---------- schedule ----------
  // days string: "Junior:Mon,Wed,Fri;Primary:Mon,Wed,Fri"
  function parseDays(txt) {
    var set = {};
    PROGRAMMES.forEach(function (p) { set[p] = []; });
    str(txt).split(';').forEach(function (part) {
      var kv = part.split(':');
      if (set[kv[0]]) set[kv[0]] = (kv[1] || '').split(',').filter(function (w) { return WEEKDAYS.indexOf(w) >= 0; });
    });
    return set;
  }
  function formatDays(set) {
    return PROGRAMMES.map(function (p) { return p + ':' + ((set && set[p]) || []).filter(function (w) { return WEEKDAYS.indexOf(w) >= 0; }).join(','); }).join(';');
  }
  function scheduleOf(store) {
    var rows = store.all('Schedule'), versions = [], legacy = {};
    rows.forEach(function (r) {
      if (r.programme) { (legacy[r.programme] = legacy[r.programme] || []).push(r.weekday); } // old format (demo data)
      else versions.push({ from: str(r.from), set: parseDays(r.days) });
    });
    if (Object.keys(legacy).length) versions.push({ from: '', set: parseDays(PROGRAMMES.map(function (p) { return p + ':' + (legacy[p] || []).join(','); }).join(';')) });
    versions.sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    var overrides = {};
    store.all('ScheduleMonth').forEach(function (r) { overrides[r.month] = parseDays(r.days); });
    return { versions: versions, overrides: overrides };
  }
  function setForDate(S, date) {
    if (S.overrides[monthOf(date)]) return S.overrides[monthOf(date)];
    var v = null;
    S.versions.forEach(function (x) { if (x.from <= date) v = x; });
    return v ? v.set : null;
  }
  function scheduledOn(S, date) {
    var set = setForDate(S, date), wd = weekdayOf(date);
    return set ? PROGRAMMES.filter(function (p) { return set[p].indexOf(wd) >= 0; }) : [];
  }
  function hasSchedule(S) { return S.versions.length > 0 || Object.keys(S.overrides).length > 0; }
  function missingSessions(S, sessions, month, today) {
    var have = {}, out = [];
    sessions.forEach(function (x) { have[x.date + '|' + x.programme] = 1; });
    var upTo = today < lastDay(month) ? today : lastDay(month);
    for (var d = 1; d <= daysInMonth(month); d++) {
      var date = month + '-' + ('0' + d).slice(-2);
      if (date > upTo) break;
      scheduledOn(S, date).forEach(function (p) { if (!have[date + '|' + p]) out.push({ date: date, programme: p }); });
    }
    return out;
  }

  function loadMonth(store, month) {
    var sessions = store.all('Sessions').filter(function (s) { return monthOf(s.date) === month; });
    var sessionIds = {};
    sessions.forEach(function (s) { sessionIds[s.id] = s; });
    return {
      settings: settingsOf(store),
      athletes: store.all('Athletes'),
      schedule: scheduleOf(store),
      sessions: sessions,
      attendance: store.all('Attendance').filter(function (a) { return sessionIds[a.sessionId]; }),
      misc: store.all('Misc').filter(function (m) { return m.month === month && !truthy(m.voided); })
    };
  }

  // ---------- billing ----------
  function billingContact(a) {
    var which = str(a.billingParent) === '2' ? '2' : '1';
    return { name: str(a['parent' + which + 'Name']), phone: str(a['parent' + which + 'Phone']) };
  }

  function computeBilling(data, month) {
    var settings = data.settings;
    var capC = toCents(settings.MONTHLY_CAP);
    var sessById = {};
    data.sessions.forEach(function (s) { sessById[s.id] = s; });
    var athById = {};
    data.athletes.forEach(function (a) { athById[a.id] = a; });

    var rows = {};
    function row(id) {
      if (!rows[id]) {
        var a = athById[id];
        rows[id] = {
          id: id, name: a ? str(a.name) : '(unknown ' + id + ')', programme: a ? str(a.programme) : '',
          familyGroup: a ? str(a.familyGroup) : '', specialRate: a ? str(a.specialRate) : '',
          sessions: 0, sessionDates: [], rawC: 0, discC: 0, finalC: 0, miscC: 0, miscItems: [], payC: 0
        };
      }
      return rows[id];
    }

    var seen = {};
    data.attendance.forEach(function (att) {
      if (!truthy(att.present)) return;
      var s = sessById[att.sessionId];
      if (!s || str(s.status) === 'CANCELLED') return;
      var k = att.sessionId + '|' + att.athleteId;
      if (seen[k]) return; // duplicates are flagged by audit, never double billed
      seen[k] = 1;
      var r = row(att.athleteId);
      var a = athById[att.athleteId];
      var fee = a && str(a.specialRate) !== '' ? toCents(a.specialRate) : rateFor(settings, s.programme);
      r.sessions += 1;
      r.sessionDates.push(s.date);
      r.rawC += fee;
    });
    data.misc.forEach(function (m) {
      var r = row(m.athleteId);
      var c = toCents(m.amount);
      r.miscItems.push({ id: m.id, description: str(m.description), amountC: c });
      r.miscC += c;
    });

    var list = Object.keys(rows).map(function (k) { return rows[k]; });
    list.forEach(function (r) {
      r.discC = Math.max(0, r.rawC - capC);
      r.finalC = r.rawC - r.discC;
      r.payC = r.finalC + r.miscC;
      r.sessionDates.sort();
    });
    list.sort(byName);

    var lists = { Junior: [], Primary: [], Other: [] };
    list.forEach(function (r) { (lists[r.programme] || lists.Other).push(r); });

    function sum(arr, f) { return arr.reduce(function (t, r) { return t + r[f]; }, 0); }
    var totals = {};
    ['Junior', 'Primary', 'Other'].forEach(function (p) {
      totals[p] = { sessions: sum(lists[p], 'sessions'), rawC: sum(lists[p], 'rawC'), discC: sum(lists[p], 'discC'),
        finalC: sum(lists[p], 'finalC'), miscC: sum(lists[p], 'miscC'), payC: sum(lists[p], 'payC') };
    });
    totals.All = { sessions: sum(list, 'sessions'), rawC: sum(list, 'rawC'), discC: sum(list, 'discC'),
      finalC: sum(list, 'finalC'), miscC: sum(list, 'miscC'), payC: sum(list, 'payC') };

    // billing units (family or individual)
    var units = {};
    list.forEach(function (r) {
      if (r.payC <= 0 && r.sessions === 0) return;
      var key = r.familyGroup ? 'F:' + normName(r.familyGroup) : 'A:' + r.id;
      if (!units[key]) units[key] = { key: key, family: r.familyGroup || '', members: [] };
      units[key].members.push(r);
    });
    var unitList = Object.keys(units).map(function (k) {
      var u = units[k];
      u.members.sort(byName);
      var contact = { name: '', phone: '' };
      for (var i = 0; i < u.members.length; i++) {
        var a = athById[u.members[i].id];
        var c = a ? billingContact(a) : contact;
        if (c.phone) { contact = c; break; }
      }
      u.label = u.members.map(function (m) { return m.name; }).join(', ');
      u.contactName = contact.name;
      u.phone = contact.phone;
      u.totalC = sum(u.members, 'payC');
      u.message = buildMessage(u, month, settings);
      return u;
    });
    unitList.sort(function (a, b) { return a.label.localeCompare(b.label); });

    return { month: month, athletes: list, lists: lists, totals: totals, units: unitList };
  }

  function athleteLines(r, withTotal) {
    var lines = [r.name];
    lines.push('• Sessions attended: ' + r.sessions);
    lines.push('• Training fees: $' + money(r.rawC));
    if (r.discC > 0) lines.push('• Monthly cap discount: -$' + money(r.discC));
    r.miscItems.forEach(function (m) { lines.push('• ' + m.description + ': $' + money(m.amountC)); });
    if (withTotal) lines.push('• Total payable: $' + money(r.payC));
    return lines.join('\n');
  }

  function buildMessage(unit, month, settings) {
    var head = "Hi! Here's the training fees for " + monthLabel(month) + ' 😊';
    var foot = 'Kindly make payment via PayNow to ' + settings.PAYNOW + '.\n\nThank you for your support of ' +
      settings.CLUB_NAME + '! 🙏';
    if (unit.members.length === 1) {
      var r = unit.members[0];
      return head + '\n\n' + athleteLines(r, false) + '\n\nTotal payable: $' + money(r.payC) + '\n\n' + foot;
    }
    var blocks = unit.members.map(function (m) { return athleteLines(m, true); });
    return head + '\n\n' + blocks.join('\n\n') + '\n\nFamily total payable: $' + money(unit.totalC) + '\n\n' + foot;
  }

  // ---------- audit ----------
  function audit(data, month, today, billing) {
    var errors = [], warnings = [], notes = [];
    var s = data.settings;
    ['JUNIOR_RATE', 'PRIMARY_RATE', 'MONTHLY_CAP'].forEach(function (k) {
      if (!(toCents(s[k]) > 0)) errors.push('Setting ' + k + ' is not a valid amount: "' + s[k] + '"');
    });
    if (!str(s.PAYNOW)) errors.push('PayNow number is missing in Settings.');

    if (today <= lastDay(month)) errors.push('Month not over yet — billing opens on ' + nextMonthFirst(month) + '.');

    var athById = {}, nameSeen = {};
    data.athletes.forEach(function (a) {
      athById[a.id] = a;
      if (PROGRAMMES.indexOf(str(a.programme)) < 0) errors.push('Athlete "' + a.name + '" has invalid programme "' + a.programme + '".');
      if (str(a.specialRate) !== '' && !(toCents(a.specialRate) >= 0)) errors.push('Athlete "' + a.name + '" has invalid special rate "' + a.specialRate + '".');
      var n = normName(a.name);
      if (nameSeen[n]) warnings.push('Two athletes with near-identical names: "' + nameSeen[n] + '" and "' + a.name + '". Check they are different people.');
      else nameSeen[n] = a.name;
    });

    // sessions
    var sessKey = {}, sessById = {};
    data.sessions.forEach(function (x) {
      sessById[x.id] = x;
      var k = x.date + '|' + x.programme;
      if (sessKey[k]) errors.push('Duplicate session: ' + x.programme + ' on ' + x.date + '.');
      sessKey[k] = x;
    });

    // scheduled days without a session
    if (!hasSchedule(data.schedule)) notes.push('No training schedule set — cannot list days with no attendance taken.');
    missingSessions(data.schedule, data.sessions, month, today).forEach(function (m) {
      notes.push('No attendance taken: ' + m.programme + ' on ' + weekdayOf(m.date) + ' ' + m.date + ' — treated as cancelled.');
    });

    // attendance
    var attSeen = {}, presentCount = {};
    data.attendance.forEach(function (att) {
      var k = att.sessionId + '|' + att.athleteId;
      if (attSeen[k]) errors.push('Duplicate attendance record for ' + ((athById[att.athleteId] || {}).name || att.athleteId) + ' in session ' + att.sessionId + '.');
      attSeen[k] = 1;
      var a = athById[att.athleteId], x = sessById[att.sessionId];
      if (!a) { errors.push('Attendance references unknown athlete id ' + att.athleteId + '.'); return; }
      if (!truthy(att.present) || !x) return;
      if (str(x.status) === 'CANCELLED') { warnings.push(a.name + ' is marked present in a cancelled session (' + x.date + '). Not billed.'); return; }
      presentCount[x.id] = (presentCount[x.id] || 0) + 1;
      if (str(a.programme) !== str(x.programme)) warnings.push(a.name + ' (' + a.programme + ') attended a ' + x.programme + ' session on ' + x.date + ' — billed at ' + (str(a.specialRate) ? 'special' : x.programme) + ' rate.');
      if (!truthy(a.active)) warnings.push(a.name + ' is inactive but marked present on ' + x.date + '.');
    });
    data.sessions.forEach(function (x) {
      if (str(x.status) !== 'CANCELLED' && !presentCount[x.id]) notes.push(x.programme + ' on ' + x.date + ': register opened but nobody marked present — treated as cancelled.');
    });

    // misc
    data.misc.forEach(function (m) {
      if (!athById[m.athleteId]) errors.push('Misc charge "' + m.description + '" is linked to an unknown athlete.');
      if (!str(m.description)) errors.push('A misc charge has no description.');
      if (!(toCents(m.amount) > 0)) errors.push('Misc charge "' + m.description + '" has invalid amount "' + m.amount + '".');
    });

    // families
    var fam = {};
    data.athletes.forEach(function (a) {
      if (!str(a.familyGroup)) return;
      var k = normName(a.familyGroup);
      (fam[k] = fam[k] || { name: a.familyGroup, members: [] }).members.push(a);
    });
    Object.keys(fam).forEach(function (k) {
      var f = fam[k];
      if (f.members.length === 1) warnings.push('Family group "' + f.name + '" has only one athlete (' + f.members[0].name + '). Typo in group name?');
      var phones = {};
      f.members.forEach(function (a) { var p = normPhone(billingContact(a).phone); if (p) phones[p] = 1; });
      if (Object.keys(phones).length > 1) warnings.push('Family "' + f.name + '" has different billing numbers — message goes to the first athlete\'s contact.');
    });

    // units & reconciliation
    if (billing) {
      billing.units.forEach(function (u) {
        if (!u.phone) errors.push('No billing contact number for ' + u.label + '.');
        else if (!validPhone(u.phone)) errors.push('Invalid billing number "' + u.phone + '" for ' + u.label + '.');
      });
      billing.athletes.forEach(function (r) {
        if (isNaN(r.rawC) || isNaN(r.payC)) errors.push('Fee could not be calculated for ' + r.name + '.');
        if (r.finalC > toCents(s.MONTHLY_CAP)) errors.push('Cap not applied for ' + r.name + '.');
        if (r.rawC - r.discC !== r.finalC || r.finalC + r.miscC !== r.payC) errors.push('Arithmetic mismatch for ' + r.name + '.');
      });
      billing.lists.Other.forEach(function (r) { errors.push(r.name + ' has no valid programme and is billed outside Junior/Primary.'); });
      var t = billing.totals;
      ['sessions', 'rawC', 'discC', 'finalC', 'miscC', 'payC'].forEach(function (f) {
        if (t.Junior[f] + t.Primary[f] + t.Other[f] !== t.All[f]) errors.push('Category totals do not reconcile for ' + f + '.');
      });
      var unitSum = billing.units.reduce(function (x, u) { return x + u.totalC; }, 0);
      if (unitSum !== t.All.payC) errors.push('Family/individual bills ($' + money(unitSum) + ') do not reconcile to grand total ($' + money(t.All.payC) + ').');
      // independent recount from raw attendance
      var recount = 0, seen2 = {};
      data.attendance.forEach(function (att) {
        var x = sessById[att.sessionId];
        if (truthy(att.present) && x && str(x.status) !== 'CANCELLED' && !seen2[att.sessionId + '|' + att.athleteId]) { seen2[att.sessionId + '|' + att.athleteId] = 1; recount++; }
      });
      if (recount !== t.All.sessions) errors.push('Attendance recount (' + recount + ') does not match billed sessions (' + t.All.sessions + ').');
    }

    return { status: errors.length ? 'REVIEW REQUIRED' : 'RECONCILED', errors: errors, warnings: warnings, notes: notes };
  }

  // ---------- request handler (storage-agnostic) ----------
  var ADMIN = { 'athletes.save': 1, 'settings.save': 1, 'schedule.save': 1, 'misc.add': 1, 'misc.void': 1,
    'billing.preview': 1, 'billing.finalise': 1, 'billing.unlock': 1, 'billing.markSent': 1, 'billing.markPaid': 1,
    'users.list': 1, 'users.save': 1, 'log.list': 1, 'session.delete': 1, 'athletes.full': 1 };

  function fail(msg) { var e = new Error(msg); e.userFacing = true; throw e; }

  function monthStatus(store, month) {
    var m = store.all('Months').filter(function (r) { return r.month === month; })[0];
    return m ? str(m.status) || 'OPEN' : 'OPEN';
  }
  function requireOpen(store, month) {
    if (monthStatus(store, month) === 'FINALISED') fail(monthLabel(month) + ' is finalised and locked. An admin must unlock it to make changes.');
  }
  function log(ctx, action, detail) {
    ctx.store.append('Log', { ts: ctx.now, email: ctx.user.email, action: action, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  }
  function coachAthlete(a) { return { id: a.id, name: a.name, programme: a.programme, active: a.active }; }

  function handle(req, ctx) {
    var store = ctx.store, user = ctx.user, isAdmin = user.role === 'admin';
    function sessionView(sess) {
      var marks = {};
      if (sess.id) store.all('Attendance').forEach(function (a) { if (a.sessionId === sess.id) marks[a.athleteId] = { present: truthy(a.present), by: a.updatedBy, at: a.updatedAt }; });
      var roster = store.all('Athletes').filter(function (a) { return truthy(a.active) || marks[a.id]; })
        .map(function (a) { var m = marks[a.id]; return { id: a.id, name: a.name, programme: a.programme, active: truthy(a.active), present: !!(m && m.present), by: m ? m.by : '', at: m ? m.at : '' }; })
        .sort(byName);
      return { session: sess, monthStatus: monthStatus(store, monthOf(sess.date)), roster: roster };
    }
    var action = req.action, p = req.payload || {};
    if (ADMIN[action] && !isAdmin) fail('Admin only.');

    switch (action) {
      case 'me':
        return { user: user, isAdmin: isAdmin, settings: settingsOf(store), today: ctx.today, programmes: PROGRAMMES };

      case 'athletes.list':
        return store.all('Athletes').map(isAdmin ? function (a) { return a; } : coachAthlete).sort(byName);

      case 'sessions.list': {
        if (!isMonth(p.month)) fail('Bad month.');
        var sessions = store.all('Sessions').filter(function (s) { return monthOf(s.date) === p.month; });
        var att = store.all('Attendance');
        var counts = {};
        att.forEach(function (a) { if (truthy(a.present)) counts[a.sessionId] = (counts[a.sessionId] || 0) + 1; });
        var missing = missingSessions(scheduleOf(store), sessions, p.month, ctx.today);
        return {
          status: monthStatus(store, p.month),
          sessions: sessions.map(function (s) { return { id: s.id, date: s.date, programme: s.programme, status: s.status || 'HELD', note: s.note, present: counts[s.id] || 0 }; })
            .sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : a.programme.localeCompare(b.programme); }),
          missing: missing
        };
      }

      case 'session.create': {
        if (!isDate(p.date)) fail('Pick a valid date.');
        if (PROGRAMMES.indexOf(p.programme) < 0) fail('Pick a programme.');
        if (p.date > ctx.today) fail('Cannot create a session in the future.');
        requireOpen(store, monthOf(p.date));
        var existing = store.all('Sessions').filter(function (s) { return s.date === p.date && s.programme === p.programme; })[0];
        if (existing) return { id: existing.id, existed: true };
        var s = { id: newId('S'), date: p.date, programme: p.programme, status: p.cancelled ? 'CANCELLED' : 'HELD',
          note: str(p.note), createdBy: user.email, createdAt: ctx.now };
        store.append('Sessions', s);
        log(ctx, 'session.create', s);
        return { id: s.id, existed: false };
      }

      case 'session.open': {
        // open a register by date + programme without creating anything; the session is created on the first tick
        if (!isDate(p.date)) fail('Bad date.');
        if (PROGRAMMES.indexOf(p.programme) < 0) fail('Bad programme.');
        if (p.date > ctx.today) fail('Cannot open a future session.');
        var found = store.all('Sessions').filter(function (s) { return s.date === p.date && s.programme === p.programme; })[0];
        return sessionView(found || { id: '', date: p.date, programme: p.programme, status: 'HELD', note: '' });
      }

      case 'session.get': {
        var sess = store.all('Sessions').filter(function (s) { return s.id === p.id; })[0];
        if (!sess) fail('Session not found.');
        return sessionView(sess);
      }
      case 'session.setStatus': {
        var ss = store.all('Sessions').filter(function (s) { return s.id === p.id; })[0];
        if (!ss) fail('Session not found.');
        requireOpen(store, monthOf(ss.date));
        var st = p.status === 'CANCELLED' ? 'CANCELLED' : 'HELD';
        store.updateWhere('Sessions', function (s) { return s.id === p.id; }, { status: st, note: str(p.note) || ss.note });
        log(ctx, 'session.setStatus', { id: p.id, date: ss.date, programme: ss.programme, from: ss.status, to: st, note: p.note });
        return { ok: true };
      }

      case 'session.delete': {
        var sd = store.all('Sessions').filter(function (s) { return s.id === p.id; })[0];
        if (!sd) fail('Session not found.');
        requireOpen(store, monthOf(sd.date));
        var anyPresent = store.all('Attendance').some(function (a) { return a.sessionId === p.id && truthy(a.present); });
        if (anyPresent) fail('Untick everyone first — this session has athletes marked present.');
        store.replaceWhere('Attendance', function (a) { return a.sessionId === p.id; }, []);
        store.replaceWhere('Sessions', function (s) { return s.id === p.id; }, []);
        log(ctx, 'session.delete', sd);
        return { ok: true };
      }

      case 'attendance.set': {
        var sx = p.sessionId ? store.all('Sessions').filter(function (s) { return s.id === p.sessionId; })[0] : null;
        if (!sx && isDate(p.date) && PROGRAMMES.indexOf(p.programme) >= 0) {
          // offline-safe: identify the session by date + programme and create it on the first tick
          sx = store.all('Sessions').filter(function (s) { return s.date === p.date && s.programme === p.programme; })[0];
          if (!sx) {
            if (p.date > ctx.today) fail('Cannot take attendance for a future date.');
            requireOpen(store, monthOf(p.date));
            sx = { id: newId('S'), date: p.date, programme: p.programme, status: 'HELD', note: '', createdBy: user.email, createdAt: ctx.now };
            store.append('Sessions', sx);
            log(ctx, 'session.create', sx);
          }
        }
        if (!sx) fail('Session not found.');
        p.sessionId = sx.id;
        if (sx.status === 'CANCELLED') fail('Session is marked cancelled.');
        requireOpen(store, monthOf(sx.date));
        var ath = store.all('Athletes').filter(function (a) { return a.id === p.athleteId; })[0];
        if (!ath) fail('Athlete not found.');
        var val = p.present ? 'TRUE' : 'FALSE';
        var n = store.updateWhere('Attendance', function (a) { return a.sessionId === p.sessionId && a.athleteId === p.athleteId; },
          { present: val, updatedBy: user.email, updatedAt: ctx.now });
        if (!n) store.append('Attendance', { sessionId: p.sessionId, athleteId: p.athleteId, present: val, updatedBy: user.email, updatedAt: ctx.now });
        log(ctx, 'attendance.set', { date: sx.date, programme: sx.programme, athlete: ath.name, present: !!p.present });
        return { ok: true, sessionId: sx.id };
      }

      case 'athletes.save': {
        var a = p.athlete || {};
        var clean = {};
        TABLES.Athletes.forEach(function (c) { clean[c] = str(a[c]); });
        if (!clean.name) fail('Name is required.');
        if (PROGRAMMES.indexOf(clean.programme) < 0) fail('Programme must be Junior or Primary.');
        if (clean.specialRate !== '' && !(toCents(clean.specialRate) >= 0)) fail('Special rate must be a number or blank.');
        ['parent1Phone', 'parent2Phone'].forEach(function (k) { if (clean[k] && !validPhone(clean[k])) fail('Invalid phone: ' + clean[k]); });
        clean.billingParent = clean.billingParent === '2' ? '2' : '1';
        if (!clean['parent' + clean.billingParent + 'Phone']) fail('The billing contact needs a phone number.');
        clean.active = truthy(a.active) ? 'TRUE' : 'FALSE';
        clean.updatedAt = ctx.now; clean.updatedBy = user.email;
        var all = store.all('Athletes');
        var dupe = all.filter(function (x) { return x.id !== clean.id && normName(x.name) === normName(clean.name); })[0];
        if (dupe && !p.confirmDuplicateName) fail('DUPLICATE_NAME:An athlete named "' + dupe.name + '" already exists.');
        if (clean.id) {
          var before = all.filter(function (x) { return x.id === clean.id; })[0];
          if (!before) fail('Athlete not found.');
          var changes = {};
          TABLES.Athletes.forEach(function (c) { if (c !== 'updatedAt' && c !== 'updatedBy' && str(before[c]) !== clean[c]) changes[c] = [str(before[c]), clean[c]]; });
          if (!Object.keys(changes).length) return { id: clean.id, unchanged: true };
          store.updateWhere('Athletes', function (x) { return x.id === clean.id; }, clean);
          log(ctx, 'athlete.update', { id: clean.id, name: clean.name, changes: changes });
        } else {
          clean.id = newId('A');
          store.append('Athletes', clean);
          log(ctx, 'athlete.create', clean);
        }
        return { id: clean.id };
      }

      case 'settings.save': {
        var sv = p.settings || {};
        var cur = settingsOf(store);
        ['JUNIOR_RATE', 'PRIMARY_RATE', 'MONTHLY_CAP'].forEach(function (k) { if (k in sv && !(toCents(sv[k]) > 0)) fail(k + ' must be a positive amount.'); });
        Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
          if (!(k in sv) || str(sv[k]) === cur[k]) return;
          var n2 = store.updateWhere('Settings', function (r) { return r.key === k; }, { value: str(sv[k]) });
          if (!n2) store.append('Settings', { key: k, value: str(sv[k]) });
          log(ctx, 'settings.update', { key: k, from: cur[k], to: str(sv[k]) });
        });
        return settingsOf(store);
      }

      case 'schedule.get': {
        var S = scheduleOf(store);
        var cur = null; S.versions.forEach(function (x) { if (x.from <= ctx.today) cur = x; });
        var res = { ongoing: cur ? cur.set : parseDays(''), ongoingFrom: cur ? cur.from : '',
          upcoming: S.versions.filter(function (x) { return x.from > ctx.today; }) };
        if (isMonth(p.month)) {
          res.month = p.month;
          res.override = !!S.overrides[p.month];
          var base = null; S.versions.forEach(function (x) { if (x.from <= lastDay(p.month)) base = x; });
          res.monthSet = S.overrides[p.month] || (base ? base.set : parseDays(''));
        }
        return res;
      }

      case 'schedule.save': {
        var days = formatDays(p.set || {});
        if (p.scope === 'month') {
          if (!isMonth(p.month)) fail('Bad month.');
          requireOpen(store, p.month);
          if (p.clear) store.replaceWhere('ScheduleMonth', function (r) { return r.month === p.month; }, []);
          else if (!store.updateWhere('ScheduleMonth', function (r) { return r.month === p.month; }, { days: days })) store.append('ScheduleMonth', { month: p.month, days: days });
          log(ctx, 'schedule.month', { month: p.month, days: p.clear ? '(back to normal schedule)' : days });
        } else {
          // ongoing: applies from today; past days keep the schedule they had
          var legacy = store.all('Schedule').some(function (r) { return r.programme; });
          if (legacy) { var old = scheduleOf(store).versions[0]; store.replaceWhere('Schedule', function () { return true; }, [{ from: '', days: formatDays(old.set) }]); }
          store.replaceWhere('Schedule', function (r) { return str(r.from) >= ctx.today; }, [{ from: ctx.today, days: days }]);
          log(ctx, 'schedule.save', { from: ctx.today, days: days });
        }
        return { ok: true };
      }

      case 'misc.add': {
        if (!isMonth(p.month)) fail('Bad month.');
        requireOpen(store, p.month);
        if (!store.all('Athletes').some(function (a) { return a.id === p.athleteId; })) fail('Pick an athlete.');
        if (!str(p.description)) fail('Description required.');
        if (!(toCents(p.amount) > 0)) fail('Amount must be positive.');
        var m = { id: newId('M'), month: p.month, athleteId: p.athleteId, description: str(p.description), amount: money(toCents(p.amount)), voided: '', createdBy: user.email, createdAt: ctx.now };
        store.append('Misc', m);
        log(ctx, 'misc.add', m);
        return m;
      }

      case 'misc.void': {
        var mv = store.all('Misc').filter(function (m) { return m.id === p.id; })[0];
        if (!mv) fail('Charge not found.');
        requireOpen(store, mv.month);
        store.updateWhere('Misc', function (m) { return m.id === p.id; }, { voided: 'TRUE' });
        log(ctx, 'misc.void', mv);
        return { ok: true };
      }

      case 'billing.preview': {
        if (!isMonth(p.month)) fail('Bad month.');
        var data = loadMonth(store, p.month);
        var bill = computeBilling(data, p.month);
        var aud = audit(data, p.month, ctx.today, bill);
        var status = monthStatus(store, p.month);
        var miscAll = data.misc.map(function (m) {
          var at = data.athletes.filter(function (a) { return a.id === m.athleteId; })[0];
          return { id: m.id, athleteId: m.athleteId, athleteName: at ? at.name : '?', description: m.description, amount: m.amount };
        });
        var sent = store.all('Billing').filter(function (b) { return b.month === p.month; });
        var monthRow = store.all('Months').filter(function (r) { return r.month === p.month; })[0] || null;
        // sessions that did not count towards billing, so admin can see why a month is lighter
        var notHeld = [], held = {}, presentIn = {};
        data.attendance.forEach(function (x) { if (truthy(x.present)) presentIn[x.sessionId] = 1; });
        data.sessions.forEach(function (x) {
          held[x.date + '|' + x.programme] = 1;
          if (str(x.status) === 'CANCELLED') notHeld.push({ date: x.date, programme: x.programme, reason: 'Cancelled' + (str(x.note) ? ': ' + x.note : '') });
          else if (!presentIn[x.id]) notHeld.push({ date: x.date, programme: x.programme, reason: 'Register opened, nobody ticked' });
        });
        var upTo2 = ctx.today < lastDay(p.month) ? ctx.today : lastDay(p.month);
        for (var dd = 1; dd <= daysInMonth(p.month); dd++) {
          var dt = p.month + '-' + ('0' + dd).slice(-2);
          if (dt > upTo2) break;
          scheduledOn(data.schedule, dt).forEach(function (pg) { if (!held[dt + '|' + pg]) notHeld.push({ date: dt, programme: pg, reason: 'No attendance taken' }); });
        }
        notHeld.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : a.programme.localeCompare(b.programme); });
        return { status: status, billing: bill, audit: aud, misc: miscAll, sendList: status === 'FINALISED' ? sent : [], monthRow: monthRow, notHeld: notHeld, scheduleSet: hasSchedule(data.schedule) };
      }

      case 'billing.finalise': {
        if (!isMonth(p.month)) fail('Bad month.');
        requireOpen(store, p.month);
        var d2 = loadMonth(store, p.month);
        var b2 = computeBilling(d2, p.month);
        var a2 = audit(d2, p.month, ctx.today, b2);
        if (a2.errors.length) fail('Cannot finalise: ' + a2.errors.length + ' discrepancy(ies) remain.');
        if (a2.warnings.length && !p.ackWarnings) fail('Review and acknowledge the warnings first.');
        var prev = {};
        store.all('Billing').forEach(function (r) { if (r.month === p.month) prev[r.unitKey] = r; });
        var newRows = b2.units.map(function (u) {
          var amt = money(u.totalC), old = prev[u.key];
          var row = { month: p.month, unitKey: u.key, label: u.label, contactName: u.contactName, phone: normPhone(u.phone), amount: amt, message: u.message, sentAt: '', sentBy: '', paidAt: '', paidBy: '', note: '' };
          if (old) {
            if (old.amount === amt) { row.sentAt = old.sentAt; row.sentBy = old.sentBy; row.paidAt = old.paidAt; row.paidBy = old.paidBy; }
            else if (old.sentAt) row.note = 'RESEND: amount changed from $' + old.amount + ' (sent ' + old.sentAt.slice(0, 10) + ')';
          }
          return row;
        });
        store.replaceWhere('Billing', function (r) { return r.month === p.month; }, newRows);
        var summary = JSON.stringify({ totals: b2.totals, warningsAcknowledged: a2.warnings });
        var upd = { month: p.month, status: 'FINALISED', finalisedBy: user.email, finalisedAt: ctx.now, summary: summary };
        if (!store.updateWhere('Months', function (r) { return r.month === p.month; }, upd)) store.append('Months', upd);
        log(ctx, 'billing.finalise', { month: p.month, grandTotal: money(b2.totals.All.payC), units: newRows.length, warnings: a2.warnings.length });
        return { ok: true };
      }

      case 'billing.unlock': {
        if (!str(p.reason)) fail('A reason is required to unlock.');
        if (monthStatus(store, p.month) !== 'FINALISED') fail('Month is not finalised.');
        store.updateWhere('Months', function (r) { return r.month === p.month; }, { status: 'OPEN', unlockedBy: user.email, unlockedAt: ctx.now, unlockReason: str(p.reason) });
        log(ctx, 'billing.unlock', { month: p.month, reason: p.reason });
        return { ok: true };
      }

      case 'billing.markSent':
      case 'billing.markPaid': {
        if (monthStatus(store, p.month) !== 'FINALISED') fail('Finalise the month first.');
        var field = action === 'billing.markSent' ? 'sent' : 'paid';
        var patch = {};
        patch[field + 'At'] = p.value === false ? '' : ctx.now;
        patch[field + 'By'] = p.value === false ? '' : user.email;
        if (field === 'sent' && p.value !== false) patch.note = '';
        var cnt = store.updateWhere('Billing', function (r) { return r.month === p.month && r.unitKey === p.unitKey; }, patch);
        if (!cnt) fail('Bill not found.');
        log(ctx, action, { month: p.month, unitKey: p.unitKey, value: p.value !== false });
        return { ok: true };
      }

      case 'users.list':
        return store.all('Users');

      case 'users.save': {
        var u = p.user || {};
        var email = str(u.email).toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('Valid email required.');
        var role = u.role === 'admin' ? 'admin' : 'coach';
        var active = truthy(u.active) ? 'TRUE' : 'FALSE';
        var users = store.all('Users');
        var others = users.filter(function (x) { return str(x.email).toLowerCase() !== email && x.role === 'admin' && truthy(x.active); });
        if ((role !== 'admin' || active !== 'TRUE') && !others.length) fail('There must be at least one active admin.');
        var rec = { email: email, name: str(u.name), role: role, active: active };
        if (!store.updateWhere('Users', function (x) { return str(x.email).toLowerCase() === email; }, rec)) store.append('Users', rec);
        log(ctx, 'users.save', rec);
        return rec;
      }

      case 'log.list':
        return store.all('Log').slice(-300).reverse();

      default:
        fail('Unknown action: ' + action);
    }
  }

  return {
    PROGRAMMES: PROGRAMMES, WEEKDAYS: WEEKDAYS, TABLES: TABLES, DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    handle: handle, computeBilling: computeBilling, audit: audit, loadMonth: loadMonth,
    money: money, toCents: toCents, normPhone: normPhone, validPhone: validPhone, monthLabel: monthLabel,
    lastDay: lastDay, scheduleOf: scheduleOf, scheduledOn: scheduledOn, parseDays: parseDays, nextMonthFirst: nextMonthFirst, weekdayOf: weekdayOf, truthy: truthy, newId: newId
  };
})();

if (typeof module !== 'undefined') module.exports = OA;
