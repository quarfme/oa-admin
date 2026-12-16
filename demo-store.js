/* Demo mode: in-browser store (localStorage) with fake data, implementing the same interface as the Sheets store. */
var DemoStore = (function () {
  var KEY = 'oa-demo-v1';
  function MemoryStore(data) { this.data = data; }
  MemoryStore.prototype.all = function (t) { return (this.data[t] || []).map(function (r) { return Object.assign({}, r); }); };
  MemoryStore.prototype.append = function (t, row) { (this.data[t] = this.data[t] || []).push(Object.assign({}, row)); };
  MemoryStore.prototype.updateWhere = function (t, fn, patch) {
    var n = 0;
    (this.data[t] || []).forEach(function (r) { if (fn(r)) { Object.assign(r, patch); n++; } });
    return n;
  };
  MemoryStore.prototype.replaceWhere = function (t, fn, rows) {
    this.data[t] = (this.data[t] || []).filter(function (r) { return !fn(r); }).concat(rows.map(function (r) { return Object.assign({}, r); }));
  };

  function pad(n) { return ('0' + n).slice(-2); }
  function seed(today) {
    var d = { ScheduleMonth: [], Users: [{ email: 'demo@example.com', name: 'Demo Admin', role: 'admin', active: 'TRUE' }], Settings: [],
      Athletes: [], Schedule: [], Sessions: [], Attendance: [], Misc: [], Months: [], Billing: [], Log: [] };
    var people = [
      ['Demo Ariel', 'Junior', 'Fam A', '81110001'], ['Demo Malachi', 'Primary', 'Fam A', '81110001'],
      ['Demo Bryce', 'Junior', 'Fam B', '81110002'], ['Demo Bree', 'Primary', 'Fam B', '81110002'], ['Demo Quinn', 'Primary', 'Fam B', '81110002'],
      ['Demo Chloe', 'Junior', '', '81110003'], ['Demo Darren', 'Junior', '', '81110004'], ['Demo Ethan', 'Primary', '', '81110005'],
      ['Demo Fiona', 'Primary', '', '81110006'], ['Demo Gabriel', 'Junior', '', '81110007']
    ];
    people.forEach(function (p, i) {
      d.Athletes.push({ id: 'A' + i, name: p[0], programme: p[1], specialRate: i === 6 ? '35' : '', familyGroup: p[2], active: 'TRUE',
        parent1Name: 'Parent of ' + p[0].split(' ')[1], parent1Phone: p[3], parent2Name: '', parent2Phone: '', billingParent: '1', notes: i === 6 ? 'Demo special rate' : '' });
    });
    d.Schedule = [{ from: '', days: 'Junior:Mon,Wed,Fri;Primary:Mon,Wed,Fri' }];
    d.ScheduleMonth = [];
    var schedDays = ['Mon', 'Wed', 'Fri'];
    // previous month fully recorded, current month up to yesterday
    var y = +today.slice(0, 4), m = +today.slice(5, 7);
    var pm = m === 1 ? 12 : m - 1, py = m === 1 ? y - 1 : y;
    var months = [[py, pm, 31], [y, m, +today.slice(8, 10) - 1]];
    var rnd = 7;
    function r() { rnd = (rnd * 9301 + 49297) % 233280; return rnd / 233280; }
    months.forEach(function (mm) {
      var month = mm[0] + '-' + pad(mm[1]);
      var dim = OA.lastDay(month).slice(8);
      for (var day = 1; day <= Math.min(+dim, mm[2]); day++) {
        var date = month + '-' + pad(day);
        var wd = OA.weekdayOf(date);
        if (schedDays.indexOf(wd) < 0) continue;
        ['Junior', 'Primary'].map(function (p) { return { programme: p }; }).forEach(function (sc) {
          if (day === 6 || (day === 25 && sc.programme === 'Junior')) return; // demo: some days with no attendance taken
          var id = 'S' + date + sc.programme;
          d.Sessions.push({ id: id, date: date, programme: sc.programme, status: 'HELD', note: '', createdBy: 'demo@example.com', createdAt: date + 'T19:00:00' });
          d.Athletes.forEach(function (a) {
            if (a.programme !== sc.programme) return;
            d.Attendance.push({ sessionId: id, athleteId: a.id, present: r() < (a.id.charCodeAt(1) % 3 === 0 ? 0.85 : 0.45) ? 'TRUE' : 'FALSE', updatedBy: 'demo@example.com', updatedAt: date + 'T19:30:00' });
          });
        });
      }
      d.Misc.push({ id: 'M' + month, month: month, athleteId: 'A0', description: 'Competition entry (Relays)', amount: '15', voided: '', createdBy: 'demo@example.com', createdAt: month + '-10' });
    });
    return d;
  }

  function load(today) {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    var data = raw ? JSON.parse(raw) : seed(today);
    return new MemoryStore(data);
  }
  function save(store) { try { localStorage.setItem(KEY, JSON.stringify(store.data)); } catch (e) {} }
  function reset() { try { localStorage.removeItem(KEY); } catch (e) {} }

  return { MemoryStore: MemoryStore, load: load, save: save, reset: reset, seed: seed };
})();
if (typeof module !== 'undefined') module.exports = DemoStore;
