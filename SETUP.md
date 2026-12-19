# Oldham Athletics Admin — Setup

The app has two parts:
- **The app** (this repo), hosted free on GitHub Pages and installed to each coach's home screen.
- **The database**: a Google Sheet plus a small Apps Script, owned by your Google account. No athlete data is ever stored in GitHub.

Total setup time is about 30 minutes. Do it on a laptop.

---

## Step 0 — Try the demo first (5 min)
1. Create a GitHub repo, e.g. `oa-admin`, and upload every file in this folder.
2. Go to repo **Settings → Pages → Build and deployment**, choose **Deploy from a branch**, then **main / (root)** → Save.
3. After about a minute, open `https://<your-github-username>.github.io/oa-admin/` on your phone.

With `config.js` left empty, the app runs in **DEMO MODE**: fake athletes, and nothing leaves the phone. Try taking attendance, Billing → November → Finalise → Start sending. In Settings you can switch to "View as coach" to see the coach view.

## Step 1 — Create the database (10 min)
1. In Google Drive, create a new Google Sheet named **OA Admin Data**. Use the Google account that should own the club's data.
2. In the sheet: **Extensions → Apps Script**.
3. Replace the contents of `Code.gs` with `apps-script/Code.gs` from this repo.
4. Click **＋ → Script**, name it `Logic`, and paste in `apps-script/Logic.gs`.
5. Select the function **setup** in the toolbar → **Run** → approve the permissions. This creates all the tabs and makes you the first admin.
6. **Project Settings (⚙️)** → set the time zone to **(GMT+08:00) Singapore**.

## Step 2 — Google sign-in client ID (10 min)
1. Go to <https://console.cloud.google.com/> → create a project named "OA Admin".
2. **APIs & Services → OAuth consent screen**: choose External; set App name "OA Admin" and your email. No scopes are needed. Set the status to **In production**. Sign-in only reads name and email, so Google's verification review is not required.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   - Application type: **Web application**
   - Authorised JavaScript origins: `https://<your-github-username>.github.io`
4. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).

## Step 3 — Connect the pieces (5 min)
1. In Apps Script `Code.gs`, paste the Client ID into `GOOGLE_CLIENT_ID` and save.
2. **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**. This is safe: every request must carry a Google sign-in from an email on your Users list, or it is rejected.
3. Copy the web app URL (it ends in `/exec`).
4. In GitHub, edit `config.js`: fill in `API_URL` (the /exec URL) and `GOOGLE_CLIENT_ID`. Commit.
5. On your phone, open the site and sign in with Google. You should see "· admin".

## Step 4 — Go live
1. **Settings → Training schedule**: tick Mon, Wed and Fri for both Junior and Primary. "Every month" changes apply from today onwards; "One month only" sets a special schedule for a single month (e.g. school holidays).
2. **Settings → Coaches & access**: add each coach's Google email as Coach, or as Admin.
3. **Athletes → ＋ Add**: enter each athlete with programme, family group (use exactly the same spelling for siblings), parents and billing contact. For a long list, send it to Claude to bulk-load into the `Athletes` tab instead.
4. Each coach opens the site in their phone browser → Share → **Add to Home Screen** (iPhone, Safari) or ⋮ → **Install app** (Android, Chrome).

---

## Monthly workflow
- **Each session:** Attendance → tap today's session ("Take attendance") → tap names to mark Present. Off-schedule training: "＋ Extra session" at the bottom of the list. Everyone else stays Absent. To cancel a session, simply don't take attendance: it counts as cancelled, and Billing lists every session not held so a cheaper month is explained.
- **Corrections:** open the session again and tap. Every change is logged with who made it and when.
- **Misc charges:** Billing → Add charge (attire, competition entries). These are not capped.
- **From the 1st of the next month (admin):** Billing → choose the month → fix every ⛔ item → tick that you've reviewed the ⚠️ items → **Finalise & lock**.
- **Send:** tick the bills → Start sending. For each bill: Open WhatsApp → Send → come back → "I sent it — next".
- **Payments:** tap **Paid** as PayNow transfers come in.
- **Mistake after finalising?** Unlock (a reason is required and logged), fix it, and finalise again. Any bill whose amount changed shows **RESEND**.

## Rules built into the app
- Junior $40, Primary $30 per session (both editable in Settings). An athlete's special rate overrides the standard rate. The $220 cap applies per athlete and never per family.
- Each session is charged at the rate of the programme that session belongs to.
- Fees are calculated in the order: raw fees → cap discount → capped fees → + misc charges → payable.
- Billing for a month opens on the 1st of the following month (December is billed from 1 January). It can't be finalised while any ⛔ issue remains, or before the ⚠️ warnings are acknowledged.
- ⛔ checks include: duplicate sessions or attendance, invalid rates or phone numbers, an athlete with no programme, and totals that don't reconcile.
- ℹ️ For info only (no action needed): scheduled days with no attendance taken, and registers opened with nobody ticked. Both are treated as cancelled.
- ⚠️ checks include: an athlete in another programme's session, an inactive athlete marked present, a family group with only one member (likely a typo), near-identical names, and siblings with different billing numbers.

## Signal and sign-in
- No signal at the track? Keep ticking. Ticks are saved on the phone and a gold "to sync" badge appears in the header; they send automatically once the phone is back online. Don't sign out while the badge shows.
- Screens show the last loaded copy instantly, then refresh.
- Each coach signs in with Google once; the app then stays signed in for 60 days of non-use (renewed automatically while in use). Disabling a coach in Settings cuts off their access immediately.

## Updating the app later
- **Front end:** commit to GitHub. Phones pick up the update on the next open.
- **Apps Script:** paste the new code → **Deploy → Manage deployments → ✏️ → Version: New version** → Deploy. The URL stays the same.
- `logic.js` and `apps-script/Logic.gs` must always stay identical.

## Privacy (PDPA)
- Don't share the Google Sheet with anyone who isn't an admin. Coaches don't need sheet access, because the app talks to the sheet for them.
- Coaches can only see athlete names. Parent numbers, rates and billing are visible to admins only.
- The GitHub repo contains code only, so it can be public.

## Run the tests
`node test/test.js`
