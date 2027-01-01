# Security notes

## SQL injection

**Not reachable through any form field.** The app never composes SQL. Every read
and write goes through `supabase-js`, which sends values as JSON to PostgREST;
PostgREST binds them as parameters. A submitter typing
`'; drop table requests; --` into a description stores that as a 40-character
string and nothing more.

Audited, and re-checkable with the greps below:

| Vector | Finding |
|---|---|
| Raw filter strings (`.or()`, `.filter()`, `.textSearch()`) | not used — only column/operator/value forms like `.eq()`, `.in()`, `.is()` |
| Template interpolation inside a query call | none |
| Dynamic SQL (`EXECUTE`, `format()`) in our functions | none in functions. One `DO` block uses `execute format('… %I …')` to attach the audit trigger to a fixed list of table names; `%I` quotes identifiers and no input reaches it |
| `SECURITY DEFINER` functions | 5, every one pinned with `SET search_path = public` so a hijacked `search_path` cannot redirect them |
| `.rpc()` | not used |
| Raw HTML (`dangerouslySetInnerHTML`, `innerHTML`, `eval`) | none — React escapes all interpolated text |

```sh
grep -rn "\.or(\|\.filter(\|\.textSearch(\|\.rpc(" app/src/          # raw filter strings
grep -rnE "\.(eq|in|is|like|ilike)\([^)]*\\\$\{" app/src/            # interpolation into filters
grep -rn "EXECUTE\|format(" supabase/                            # dynamic SQL
grep -rn "dangerouslySetInnerHTML\|innerHTML\|eval(" app/src/        # XSS
```

**Storage paths** are the one place a user-supplied string reaches a path.
`slug()` in `app/src/lib/api.ts` strips everything outside `[a-zA-Z0-9._-]`, so `/`
is removed and `../../etc` becomes `.._.._etc`. Each segment is also prefixed
with an index, so a segment can never be exactly `..`.

## What actually protects the data

Enforced in Postgres, not the browser — a caller wielding the anon key directly
is bound by all of it:

- **RLS default-deny** on every table. Unauthenticated reads return nothing,
  and neither do reads by a signed-in account with no role: open signup only
  creates an account, never access.
- **Roles live in `public.user_roles`**, which only finance can write. The rules
  are specified in `policies/policies.cedar`; `npm run test:rbac` runs every
  account type × request × action against a local Supabase and fails if RLS
  and Cedar disagree. The browser only uses Cedar's output to hide pages.
- **Column guards** (`guard_request_update`): only finance may reassign a request
  or change its email, and a pastor signing someone else's request may change
  the signature fields and nothing else.
- **Personal accounts file under their own email**, and see only what they filed.
- **Payee addresses are short-lived** (`request_addresses`): readable by finance
  and the account that filed the request, never written to `change_log`, and
  deleted by a trigger when the request is paid. After that only the generated
  form PDF has it, and those PDFs (`forms/`) have the same two readers.
- **Functions need a sign-in**: `EXECUTE` is revoked from `public` and `anon`,
  by default for new functions too.
- Status changes and deletes require the finance role; storage objects inherit
  access from the request named in their path.
- **Upload limits on the bucket itself**: 10 MB, and PDF/JPEG/PNG/HEIC only.
- **Rate limits as insert triggers**: 10 requests/hour per submitter email,
  100/hour overall.
- **Caps**: 40 line items per request, 10 files per line, $100,000 per amount.
- **Audit log is append-only** — `UPDATE`/`DELETE` revoked from all client roles —
  and `actor` is `NOT NULL`, so an action cannot be logged anonymously.

## Known, accepted weaknesses

These are design trade-offs, not oversights. Listed so they are not a surprise.

1. **The three shared logins still exist** and keep their pre-RBAC reach
   (`legacy_shared`): the submitter login reads every request, by design, until
   it is retired. Retire them by revoking their roles on the People page once
   everyone has a personal account.
2. **Signup does not prove an email.** Unless email confirmation is on (it needs
   custom SMTP in Supabase), anyone can register any address. That alone grants
   nothing. But granting `submitter` hands that account the old requests filed
   under its email, so finance should only grant to people they recognise.
3. **The operator name is self-declared** on the shared logins. The admin/pastor name modal makes the
   audit log useful among people acting in good faith. It proves nothing. The
   name and the pastor's drawn signature live in `sessionStorage`, so closing
   the tab forgets both and the next person at a shared login is asked afresh —
   one pastor's signature is never reused for another's approvals.
4. **Sheet links are bearer credentials.** The 10-year signed URLs pasted into
   the tracker grant access to whoever holds them, like a Drive "anyone with the
   link" share. Rotating the project's JWT secret invalidates all of them.
5. **The pastor's signature is an image, not a cryptographic signature.** It is
   stored per request so later changes cannot alter past approvals, but anyone
   with the pastor login could draw it.
6. **"A receipt must be attached" is enforced in the app, not the database.**
   The constraint spans two tables, so a `CHECK` cannot express it. The admin
   gate blocks PDF generation when a file is missing.

Personal accounts are attributed for real: `audit_log.actor_id` is stamped by
the database with the signed-in account and cannot be forged by the client.
