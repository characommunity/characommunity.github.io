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
(server-side rate limits, upload size/type caps, append-only audit log). Then, under Authentication → Users,
create the three shared logins and add a matching row to `public.profiles`:

| email | role |
|---|---|
| `finance.user@characommunity.org` | `user` |
| `finance.pastor@characommunity.org` | `pastor` |
| `finance.admin@characommunity.org` | `admin` |

These are identifiers, not mailboxes — nothing is ever sent, as long as you create
each user with **Auto Confirm User** checked. The domain must match
`VITE_LOGIN_DOMAIN` (default `characommunity.org`).

Also turn **off** Authentication → Providers → Email → "Allow new users to sign up".
Without that, anyone holding the anon key from the JS bundle could self-register and
read every request, since RLS grants reads to any authenticated session.

```sql
insert into public.profiles (id, email, role)
select id, email,
       case when email like 'finance.admin@%'  then 'admin'
            when email like 'finance.pastor@%' then 'pastor'
            else 'user' end
from auth.users
on conflict (id) do update set role = excluded.role;
```

## Layout

- `app/` — Vite + React app source (`app/index.html`, `app/src/`, `app/public/`),
  plus `app/design/` static mockups served by the dev server.
- `index.html`, `404.html`, `favicon.png`, `assets/` — build output (what Pages serves).
  Don't edit these by hand.
- `form/` — PDF fill engine and its calibration harness. See `form/README.md`.
- `supabase/schema.sql` — tables, RLS, seed categories, storage bucket.
- `PLAN.md` — the project plan and what is built vs. pending.
- `SECURITY.md` — injection audit, what enforces what, and the accepted trade-offs.

## Deploy

`npm run build` clears the previous output and writes the new one to the repo root.
Commit `index.html`, `404.html`, `favicon.png` and `assets/`, then push.
`404.html` is a copy of `index.html` so deep links like `/admin` load the app.
