# Chara Reimbursement Form

Web form for Chara EM reimbursement requests. Submitters file receipts; the finance
team reviews them and generates the church's Payment Request Form as a filled PDF.

Deployed to GitHub Pages at <https://characommunity.github.io/>.
Pages publishes the root of `main` (the default for an `<org>.github.io` repo), so the
built site is committed at the repo root and the app's source lives in `app/`.

## Setup

1. `npm install`
2. `cp .env.example .env.local` and fill in `VITE_SUPABASE_ANON_KEY`
   (Supabase → Project Settings → API → anon/public key).
3. `npm run dev`

## Supabase

Run `supabase/schema.sql` in the SQL editor, then `supabase/hardening.sql`
(server-side rate limits, upload size/type caps, append-only audit log). Both are
safe to re-run, and re-running is how upgrades are applied.

### Accounts and roles

Everyone has their own account. A new account can see **nothing** until finance
gives it access on **People & roles** (`/admin/roles`):

| Role | Can |
|---|---|
| Admin – finance | everything except signing; assigns roles |
| Admin – pastor | signs requests, reads everything, submits |
| Leadership team | reads all spending, changes nothing |
| Submitter | files requests, sees their own |
| Life group leader | not a role: link a leader to an account under *Life groups* |
| Welcoming team | Sunday check-in and the attendance summary; nothing about money |
| Category viewer | not a role: on People & roles → *Budget access*, give someone one or more budget categories (every year they exist). They get *My budgets*: that plan, its spending and who was paid (never addresses), and nothing else |

People join either way:

- **They sign up** on the login page ("Create an account"). For that, turn on
  Authentication → Providers → Email → *Allow new users to sign up*. Supabase's
  built-in email only reaches your own team, so either set up custom SMTP and keep
  *Confirm email* on, or turn *Confirm email* off and only grant roles to people
  you recognise (see SECURITY.md).
- **You add them** in Authentication → Users → Add user (with *Auto Confirm User*).

Also set Authentication → URL Configuration → Site URL to
`https://characommunity.github.io` so confirmation links come back to the site.

The policy itself is written in Cedar, in `policies/`. RLS enforces it;
`npm run build` turns it into the page permissions the UI uses.

### The old shared logins

`finance.user@`, `finance.pastor@` and `finance.admin@` still work ("Use a shared
login") and keep exactly what they could do before. The schema moved them onto
roles automatically and marked them `legacy_shared`. When everyone has a personal
account, revoke their roles on People & roles to retire them.

### Welcoming team login

`welcoming@characommunity.org` is an ordinary account with only the **Welcoming team**
role, shared by whoever is on the door. It is listed under "Use a shared login";
the app asks each person their name and records it on every check-in. To set it
up, add it on People & roles (name "Welcoming team", that email, only *Welcoming
team* ticked) and sign in once with the temporary password to choose the shared
one. It can check people in on **Sunday check-in** and read **Attendance summary**
(per person, by quarter and year) and nothing about money. Pastors and finance can
do the same, and so can the leadership team. Individual welcomers can
also be given the role on their own accounts.

Check-in covers the **Sunday service** and **members meetings** (any date). Each person
is a member, regular, visitor or other (college students away, military…); change it
on the summary page. History from July 2024 was imported from the attendance sheets.

### Combining requests

When one person has several open requests to the same payee, the Finance queue
suggests folding them onto one reimbursement form, which has four line rows. Finance
can also tick requests and press *Combine*, or use *Combine into this* on a request.
The server (`merge_requests()`) only allows the same submitter and payee, the same
status, all signed or all unsigned, and four items at most. The newer requests are
removed once their receipts have moved; the audit trail records them.

### Recurring giving

*Offerings → Recurring giving* sets up someone who gives the same amount every week,
every other week, or monthly. Each due Sunday is added to the offerings automatically
(`post_recurring_gifts()`, called whenever offerings or totals are read), marked
"recurring" on Log offerings. Remove one there for a week it didn't come in and it
stays removed. Stopping a schedule keeps what was already added.

### Loading old spreadsheets

History from the tracker sheets (expenses, budgets, offerings, other income) is
loaded once, as SQL, not through the app:

```sh
node scripts/workbook-sql.mjs --year "2025 Ministry Expenses.xlsx" > /tmp/load.sql
```

`--detailed` takes a detailed budget workbook and `--leaders` names life group
leaders. The output contains names and giving amounts: never commit it. Run it
in the SQL editor, check the `CHECK` notice totals against the sheet, delete the
file. Re-running a year replaces what its earlier load put in.

### Testing the access rules

```sh
supabase start          # local Supabase in Docker
npm run test:rbac       # every account × request × action: RLS vs Cedar
```

This only ever touches the local database.

### Walking through the app in a browser

`npm run test:flows` drives headless Chrome through the main workflows (filing
a request, generating the form, marking it paid, logging an offering, adding a
person and their first sign-in, what each role can open) and checks the
database after each step. It needs the local stack, the test users from
`npm run test:rbac`, and the dev server pointed at it:

```sh
VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=<local publishable key> npx vite --port 5188
npm run test:flows
```

## Layout

- `app/` — Vite + React app source (`app/index.html`, `app/src/`, `app/public/`),
  plus `app/design/` static mockups served by the dev server.
- `index.html`, `404.html`, `favicon.png`, `assets/` — build output (what Pages serves).
  Don't edit these by hand.
- `form/` — PDF fill engine and its calibration harness. See `form/README.md`.
- `supabase/schema.sql` — tables, roles, RLS, seed categories, storage bucket.
- `policies/` — the access policy in Cedar. The spec RLS is tested against.
- `PLAN.md` — the project plan and what is built vs. pending.
- `SECURITY.md` — injection audit, what enforces what, and the accepted trade-offs.

## Deploy

Run any SQL changes in Supabase **before** pushing a build that depends on them.

`npm run build` clears the previous output and writes the new one to the repo root.
Commit `index.html`, `404.html`, `favicon.png` and `assets/`, then push.
`404.html` is a copy of `index.html` so deep links like `/admin` load the app.
