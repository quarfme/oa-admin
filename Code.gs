/**
 * Oldham Athletics Admin — Google Apps Script backend.
 * Files in this Apps Script project: Code.gs (this file) + Logic.gs (copy of logic.js).
 * See SETUP.md for deployment steps.
 */

// 1) Paste your Google OAuth Client ID here (from Google Cloud Console → Credentials).
var GOOGLE_CLIENT_ID = 'PASTE_YOUR_CLIENT_ID.apps.googleusercontent.com';

// ---------- one-time setup: run this from the Apps Script editor ----------
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(OA.TABLES).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var cols = OA.TABLES[name];
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@'); // store everything as plain text
    sh.setFrozenRows(1);
  });
  var settings = ss.getSheetByName('Settings');
  if (settings.getLastRow() < 2) {
    var rows = Object.keys(OA.DEFAULT_SETTINGS).map(function (k) { return [k, OA.DEFAULT_SETTINGS[k]]; });
    settings.getRange(2, 1, rows.length, 2).setValues(rows);
  }
  var users = ss.getSheetByName('Users');
  var me = Session.getEffectiveUser().getEmail().toLowerCase();
  if (users.getLastRow() < 2) users.getRange(2, 1, 1, 4).setValues([[me, 'Owner', 'admin', 'TRUE']]);
  var def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  Logger.log('Setup done. Admin: ' + me);
}

// ---------- HTTP entry ----------
function doGet() {
  return json({ ok: true, app: 'Oldham Athletics Admin' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var email = req.session ? checkSession(req.session) : verifyToken(req.token);
    var store = new SheetStore(SpreadsheetApp.getActiveSpreadsheet());
    var userRow = store.all('Users').filter(function (u) { return String(u.email).toLowerCase() === email && OA.truthy(u.active); })[0];
    if (!userRow) return json({ ok: false, error: 'NOT_ALLOWED', message: email + ' is not on the coach list. Ask an admin to add you.' });
    if (req.action === 'auth.session') return json({ ok: true, data: issueSession(email) });
    if (req.action === 'auth.logout') { if (req.session) PropertiesService.getScriptProperties().deleteProperty(sessKey(req.session)); return json({ ok: true, data: {} }); }
    var tz = 'Asia/Singapore';
    var ctx = {
      store: store,
      user: { email: email, name: userRow.name, role: userRow.role === 'admin' ? 'admin' : 'coach' },
      today: Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'),
      now: Utilities.formatDate(new Date(), tz, "yyyy-MM-dd'T'HH:mm:ss")
    };
    var isRead = /\.(list|get|preview|open)$|^me$/.test(req.action);
    var lock = LockService.getScriptLock();
    if (!isRead) lock.waitLock(20000);
    try {
      return json({ ok: true, data: OA.handle(req, ctx) });
    } finally {
      if (!isRead) lock.releaseLock();
    }
  } catch (err) {
    if (err.auth) return json({ ok: false, error: 'AUTH', message: err.message });
    return json({ ok: false, error: err.userFacing ? 'USER' : 'SERVER', message: err.message });
  }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- app sessions: Google sign-in once, then a long-lived app session (no hourly re-sign-in) ----------
var SESSION_DAYS = 60;
function sessKey(token) {
  return 'sess_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 43);
}
function issueSession(email) {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) { // tidy expired sessions
    if (k.indexOf('sess_') === 0) { try { if (JSON.parse(all[k]).exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); } }
  });
  var token = Utilities.getUuid() + Utilities.getUuid();
  var exp = now + SESSION_DAYS * 864e5;
  props.setProperty(sessKey(token), JSON.stringify({ email: email, exp: exp }));
  return { session: token, exp: exp, email: email };
}
function checkSession(token) {
  function authErr(m) { var e = new Error(m); e.auth = true; return e; }
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(sessKey(token));
  if (!raw) throw authErr('Please sign in again.');
  var s = JSON.parse(raw);
  if (s.exp < Date.now()) { props.deleteProperty(sessKey(token)); throw authErr('Please sign in again.'); }
  if (s.exp - Date.now() < 30 * 864e5) { s.exp = Date.now() + SESSION_DAYS * 864e5; props.setProperty(sessKey(token), JSON.stringify(s)); } // sliding renewal while in use
  return s.email;
}

// ---------- Google ID token verification ----------
function verifyToken(token) {
  function authErr(m) { var e = new Error(m); e.auth = true; return e; }
  if (!token) throw authErr('Not signed in.');
  var cache = CacheService.getScriptCache();
  var key = 'tok_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token)).slice(0, 40);
  var hit = cache.get(key);
  if (hit) return hit;
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw authErr('Sign-in expired. Please sign in again.');
  var info = JSON.parse(res.getContentText());
  if (info.aud !== GOOGLE_CLIENT_ID) throw authErr('Token was not issued for this app.');
  if (String(info.email_verified) !== 'true') throw authErr('Google email not verified.');
  var secsLeft = Number(info.exp) - Math.floor(Date.now() / 1000);
  if (secsLeft <= 0) throw authErr('Sign-in expired. Please sign in again.');
  var email = String(info.email).toLowerCase();
  cache.put(key, email, Math.min(600, secsLeft));
  return email;
}

// ---------- Sheets-backed store (same interface as the demo MemoryStore) ----------
function SheetStore(ss) { this.ss = ss; this.cache = {}; }

SheetStore.prototype._load = function (t) {
  if (this.cache[t]) return this.cache[t];
  var sh = this.ss.getSheetByName(t);
  if (!sh) throw new Error('Missing sheet "' + t + '". Run setup().');
  var cols = OA.TABLES[t];
  var n = sh.getLastRow() - 1;
  var values = n > 0 ? sh.getRange(2, 1, n, cols.length).getDisplayValues() : [];
  var rows = values.map(function (v) { var o = {}; cols.forEach(function (c, i) { o[c] = v[i]; }); return o; });
  this.cache[t] = { sheet: sh, cols: cols, rows: rows };
  return this.cache[t];
};
SheetStore.prototype.all = function (t) {
  return this._load(t).rows.map(function (r) { return Object.assign({}, r); });
};
SheetStore.prototype._toRow = function (cols, o) { return cols.map(function (c) { return o[c] === undefined || o[c] === null ? '' : String(o[c]); }); };
SheetStore.prototype.append = function (t, obj) {
  var cols = OA.TABLES[t];
  var sh = this.cache[t] ? this.cache[t].sheet : this.ss.getSheetByName(t); // no full read needed (keeps the Log fast)
  var row = this._toRow(cols, obj);
  sh.getRange(sh.getLastRow() + 1, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  if (this.cache[t]) { var o = {}; cols.forEach(function (k, i) { o[k] = row[i]; }); this.cache[t].rows.push(o); }
};
SheetStore.prototype.updateWhere = function (t, fn, patch) {
  var c = this._load(t), self = this, n = 0;
  c.rows.forEach(function (r, i) {
    if (!fn(Object.assign({}, r))) return;
    Object.keys(patch).forEach(function (k) { if (c.cols.indexOf(k) >= 0) r[k] = patch[k] === undefined ? '' : String(patch[k]); });
    c.sheet.getRange(i + 2, 1, 1, c.cols.length).setValues([self._toRow(c.cols, r)]);
    n++;
  });
  return n;
};
SheetStore.prototype.replaceWhere = function (t, fn, newRows) {
  var c = this._load(t), self = this;
  var keep = c.rows.filter(function (r) { return !fn(Object.assign({}, r)); });
  var all = keep.concat(newRows.map(function (r) { var o = {}; c.cols.forEach(function (k) { o[k] = r[k] === undefined ? '' : String(r[k]); }); return o; }));
  var oldCount = c.rows.length;
  if (oldCount) c.sheet.getRange(2, 1, oldCount, c.cols.length).clearContent();
  if (all.length) c.sheet.getRange(2, 1, all.length, c.cols.length).setNumberFormat('@').setValues(all.map(function (r) { return self._toRow(c.cols, r); }));
  c.rows = all;
};
