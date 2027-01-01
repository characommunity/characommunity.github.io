-- Chara Reimbursement Form — schema, RLS and seed data.
-- Paste into the Supabase SQL editor. Safe to re-run.

-- ---------------------------------------------------------------- people
-- One row per account, created by trigger when someone signs up. `role` is the
-- old single-role column from the three shared logins; access is now decided by
-- public.user_roles, and `role` is only read by builds older than RBAC.
create table if not exists public.profiles (
  id    uuid primary key references auth.users on delete cascade,
  email text not null,
  role  text not null check (role in ('admin','pastor','user'))
);
alter table public.profiles alter column role drop not null;
alter table public.profiles add column if not exists full_name  text;
alter table public.profiles add column if not exists created_at timestamptz not null default now();
-- The three shared logins keep their pre-RBAC behaviour until they are retired.
alter table public.profiles add column if not exists legacy_shared boolean not null default false;

-- ---------------------------------------------------------------- roles
-- The policy spec is policies/policies.cedar; this file is what enforces it.
-- An account with no rows here (and no life group) can see nothing at all,
-- which is what makes open signup safe.
create table if not exists public.user_roles (
  user_id    uuid not null references auth.users on delete cascade,
  role       text not null check (role in ('finance','pastor','leader','submitter','welcomer')),
  granted_by uuid default auth.uid() references auth.users on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

-- Life group leaders are scoped to their own groups rather than granted a role.
-- A leader may exist here before they have an account (user_id null), so the
-- request form can offer them by name.
create table if not exists public.life_groups (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.life_group_leaders (
  id            uuid primary key default gen_random_uuid(),
  life_group_id uuid not null references public.life_groups on delete cascade,
  display_name  text not null,
  user_id       uuid references auth.users on delete set null,
  unique (life_group_id, display_name)
);
create index if not exists life_group_leaders_user_idx on public.life_group_leaders (user_id);

-- Kept for builds that predate user_roles.
create or replace function public.role_of(uid uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = uid
$$;

create or replace function public.has_role(r text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = r)
$$;

create or replace function public.is_admin()
returns boolean language sql stable as $$
  select public.has_role('finance')
$$;

create or replace function public.is_staff()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor')
$$;

create or replace function public.is_legacy_shared()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select legacy_shared from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.leads_life_group(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.life_group_leaders
                  where life_group_id = gid and user_id = auth.uid())
$$;

-- Any access at all: a role, or leadership of a life group.
create or replace function public.has_access()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid())
      or exists (select 1 from public.life_group_leaders where user_id = auth.uid())
$$;

create or replace function public.can_submit()
returns boolean language sql stable as $$
  select public.has_role('submitter') or public.has_role('finance')
      or public.has_role('pastor')    or public.is_legacy_shared()
$$;

-- Finance and pastors add people and assign roles; only finance touches the finance role.
create or replace function public.manages_people()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor')
$$;

-- Finance, pastors and the leadership team keep the life groups and their leaders.
create or replace function public.manages_life_groups()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor') or public.has_role('leader')
$$;

-- Finance, pastors and the leadership team set the budget and record other income.
create or replace function public.manages_budget()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor') or public.has_role('leader')
$$;

create or replace function public.reads_all_requests()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor')
      or public.has_role('leader')  or public.is_legacy_shared()
$$;

-- ---------------------------------------------------------------- reference
create table if not exists public.categories (
  name text primary key,
  code text not null
);

insert into public.categories (name, code) values
  ('College Ministry','104'), ('Summer Retreat','109'), ('Winter Retreat','109'),
  ('Books & Study Material','105'), ('All Meetings & Gathering','102'),
  ('Members Meeting','107'), ('Praise Team Equipment','103'),
  ('Media Team Equipment','103'), ('Sports Ministry','106'),
  ('Worship Room Supplies','108'), ('Communion','103'), ('Pastor''s Training','103'),
  ('Welcoming Team','103'), ('Outreach Ministry','106'), ('Life Groups','104'),
  ('Creative Team','103'), ('Men''s Ministry','106'), ('Women''s Ministry','106'),
  ('Mental Health Support','110'), ('Book Club','106'), ('Missions','111')
on conflict (name) do update set code = excluded.code;

-- Remembered payee details. Filled on a submitter's first request, prefilled after.
create table if not exists public.submitters (
  email      text primary key,
  full_name  text,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- requests
create table if not exists public.requests (
  id               uuid primary key default gen_random_uuid(),
  submitter_email  text not null,
  status           text not null default 'requested'
                     check (status in ('requested','reviewed','paid')),
  payee_name       text not null,
  requester_name   text,                      -- entered by finance at generate time
  requested_date   date,
  education_dept   text not null default 'Chara EM',
  form_pdf_paths   text[] not null default '{}',
  drive_form_links text[] not null default '{}',
  note             text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists requests_email_idx  on public.requests (lower(submitter_email));
create index if not exists requests_status_idx on public.requests (status, created_at desc);

-- Category / code / account_number are nullable on purpose: submitters may leave
-- them blank when unsure, and finance resolves them during review.
create table if not exists public.line_items (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references public.requests on delete cascade,
  position       int  not null default 0,
  item_category  text references public.categories(name),
  code           text,
  account_number text default '6060' check (account_number in ('6060','6070')),
  description    text not null check (char_length(description) <= 40),
  vendor         text,
  amount         numeric(10,2) not null check (amount > 0),
  spend_date     date not null,
  receipt_mode   text not null check (receipt_mode in ('in_person','needs_printing'))
);
create index if not exists line_items_request_idx on public.line_items (request_id, position);

create table if not exists public.receipts (
  id           uuid primary key default gen_random_uuid(),
  line_item_id uuid not null references public.line_items on delete cascade,
  storage_path text not null,
  drive_link   text,
  mime         text,
  size_bytes   int,
  created_at   timestamptz not null default now()
);

create table if not exists public.audit_log (
  id         bigserial primary key,
  actor      text,
  action     text not null,
  request_id uuid,
  payload    jsonb,
  at         timestamptz not null default now()
);

-- Server-side only; no client policy is granted, so it is unreachable with the anon key.
create table if not exists public.rate_limits (
  actor        text not null,
  window_start timestamptz not null,
  count        int not null default 1,
  primary key (actor, window_start)
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists requests_touch on public.requests;
create trigger requests_touch before update on public.requests
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- upgrades
-- `create table if not exists` will not add columns to a table that already
-- exists, so later additions live here. Re-run this file to pick them up.

-- Requests can now be turned down outright.
alter table public.requests drop constraint if exists requests_status_check;
alter table public.requests add constraint requests_status_check
  check (status in ('requested','reviewed','paid','rejected'));

-- Pastor sign-off. The signature is a PNG data URL drawn in the browser and
-- stamped into the form's Minister Signature box.
alter table public.requests add column if not exists pastor_name      text;
alter table public.requests add column if not exists pastor_signature text;
alter table public.requests add column if not exists pastor_signed_at timestamptz;
alter table public.requests add column if not exists rejected_reason  text;

-- When each stage happened. Set by trigger below so every path — single edit,
-- bulk action, direct SQL — records them, not just the buttons that remember to.
alter table public.requests add column if not exists reviewed_at timestamptz;
alter table public.requests add column if not exists paid_at     timestamptz;

-- Finance can hand a request back to the submitter with a note instead of
-- either rejecting it outright or silently fixing it themselves.
alter table public.requests add column if not exists note_to_submitter text;

create or replace function public.stamp_status_times()
returns trigger language plpgsql as $$
begin
  if new.status is distinct from old.status then
    if new.status = 'reviewed' and new.reviewed_at is null then new.reviewed_at = now(); end if;
    if new.status = 'paid'     and new.paid_at     is null then new.paid_at     = now(); end if;
  end if;
  return new;
end $$;

drop trigger if exists requests_stamp_times on public.requests;
create trigger requests_stamp_times
  before update on public.requests
  for each row execute function public.stamp_status_times();

-- Totals for the queue header. security invoker, so RLS still applies.
create or replace function public.queue_summary()
returns table (status text, requests bigint, total numeric)
language sql stable as $$
  select r.status, count(distinct r.id),
         coalesce(sum(li.amount), 0)
    from public.requests r
    left join public.line_items li on li.request_id = r.id
   group by r.status
$$;

-- Individual accounts. Who filed a request, who wrote an audit row, and which
-- life group a receipt belongs to.
alter table public.requests   add column if not exists created_by    uuid default auth.uid() references auth.users on delete set null;
alter table public.audit_log  add column if not exists actor_id      uuid default auth.uid();
alter table public.line_items add column if not exists life_group_id uuid references public.life_groups on delete set null;
create index if not exists requests_created_by_idx on public.requests (created_by);

-- Only a Life Groups receipt belongs to a life group; on one, no group means
-- spending shared across all groups.
alter table public.line_items drop constraint if exists line_items_life_group_category;
alter table public.line_items add constraint line_items_life_group_category
  check (life_group_id is null or item_category = 'Life Groups');

-- Every new account gets a profile, and nothing else: no role, so no access.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, nullif(trim(new.raw_user_meta_data->>'full_name'), ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do nothing;

-- One-time move of the three shared logins onto user_roles. Guarded by
-- legacy_shared so a re-run does not hand back a role finance later removed.
insert into public.user_roles (user_id, role, granted_by)
select id,
       case role when 'admin' then 'finance' when 'pastor' then 'pastor' else 'submitter' end,
       null
  from public.profiles
 where role is not null and not legacy_shared
on conflict do nothing;
update public.profiles set legacy_shared = true where role is not null and not legacy_shared;

-- Granting someone `submitter` hands them the requests already filed under
-- their email from the shared login. Finance granting the role is what vouches
-- for the email — signup alone does not, as it may be unverified.
create or replace function public.claim_requests_on_grant()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  em text;
begin
  if new.role <> 'submitter' then return new; end if;
  select email into em from public.profiles where id = new.user_id;
  if em is null then return new; end if;
  update public.requests r
     set created_by = new.user_id
   where lower(r.submitter_email) = lower(em)
     and (r.created_by is null
          or r.created_by in (select id from public.profiles where legacy_shared));
  return new;
end $$;

drop trigger if exists user_roles_claim on public.user_roles;
create trigger user_roles_claim
  after insert on public.user_roles
  for each row execute function public.claim_requests_on_grant();

-- Locking everyone out of the role page is not recoverable from the app.
create or replace function public.keep_one_finance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.role = 'finance'
     and not exists (select 1 from public.user_roles
                      where role = 'finance' and user_id <> old.user_id) then
    raise exception 'At least one person must keep the finance role.'
      using errcode = 'check_violation';
  end if;
  return old;
end $$;

drop trigger if exists user_roles_keep_finance on public.user_roles;
create trigger user_roles_keep_finance
  before delete on public.user_roles
  for each row execute function public.keep_one_finance();

-- ---------------------------------------------------------------- accounts made by finance
-- Finance can create an account with a temporary password to send the person,
-- instead of asking them to sign up. Done in SQL because creating a login
-- otherwise needs the service key, which must never reach the browser. The
-- person is made to choose their own password on first sign-in.
alter table public.profiles add column if not exists must_change_password boolean not null default false;

create or replace function public.create_account(
  new_email text, new_name text, temp_password text, new_roles text[] default array['submitter']
) returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare
  uid uuid := gen_random_uuid();
  em  text := lower(trim(new_email));
  r   text;
begin
  if not public.manages_people() then
    raise exception 'Only finance and pastors may create accounts.' using errcode = 'insufficient_privilege';
  end if;
  if 'finance' = any(coalesce(new_roles, array[]::text[])) and not public.is_admin() then
    raise exception 'Only finance may give someone the finance role.' using errcode = 'insufficient_privilege';
  end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That is not an email address.' using errcode = 'check_violation';
  end if;
  if char_length(temp_password) < 12 then
    raise exception 'The temporary password must be at least 12 characters.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from auth.users where lower(email) = em) then
    raise exception 'There is already an account for %.', em using errcode = 'unique_violation';
  end if;

  -- The token columns must be '' rather than NULL, or the auth service cannot read the row.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', em,
    crypt(temp_password, gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', nullif(trim(new_name), '')), now(), now(),
    '', '', '', '', '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), uid, uid::text,
          jsonb_build_object('sub', uid::text, 'email', em, 'email_verified', true),
          'email', now(), now(), now());

  -- on_auth_user_created has made the profile.
  update public.profiles set must_change_password = true where id = uid;
  foreach r in array coalesce(new_roles, array[]::text[]) loop
    insert into public.user_roles (user_id, role) values (uid, r) on conflict do nothing;
  end loop;
  insert into public.audit_log (actor, action, payload)
  values (coalesce((select full_name from public.profiles where id = auth.uid()), 'finance'),
          'account.created', jsonb_build_object('email', em, 'roles', new_roles));
  return uid;
end $$;

create or replace function public.reset_account_password(target uuid, temp_password text)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.manages_people() then
    raise exception 'Only finance and pastors may reset passwords.' using errcode = 'insufficient_privilege';
  end if;
  -- Resetting a finance member's password would hand over their finance access.
  if not public.is_admin() and exists (select 1 from public.user_roles where user_id = target and role = 'finance') then
    raise exception 'Only finance may reset a finance member''s password.' using errcode = 'insufficient_privilege';
  end if;
  if char_length(temp_password) < 12 then
    raise exception 'The temporary password must be at least 12 characters.' using errcode = 'check_violation';
  end if;
  update auth.users set encrypted_password = crypt(temp_password, gen_salt('bf')), updated_at = now()
   where id = target;
  if not found then raise exception 'No such account.'; end if;
  update public.profiles set must_change_password = true where id = target;
  insert into public.audit_log (actor, action, payload)
  values (coalesce((select full_name from public.profiles where id = auth.uid()), 'finance'),
          'account.password_reset', jsonb_build_object('user', target));
end $$;

-- Called once the person has set their own password.
create or replace function public.password_changed()
returns void language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where id = auth.uid()
$$;

revoke execute on function public.create_account(text, text, text, text[]) from anon;
revoke execute on function public.reset_account_password(uuid, text) from anon;
revoke execute on function public.password_changed() from anon;

-- RLS decides which rows someone may update; this decides which columns. Only
-- finance may reassign a request or change its email, and a pastor acting on
-- someone else's request may touch the signature fields and nothing else.
create or replace function public.guard_request_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  frozen constant text[] := array['pastor_name','pastor_signature','pastor_signed_at','updated_at'];
begin
  if auth.uid() is null or public.is_admin() then return new; end if;
  if new.created_by is distinct from old.created_by then
    raise exception 'Only finance may reassign a request.' using errcode = 'insufficient_privilege';
  end if;
  if new.submitter_email is distinct from old.submitter_email and not public.is_legacy_shared() then
    raise exception 'The email on a request cannot be changed.' using errcode = 'insufficient_privilege';
  end if;
  if old.created_by is distinct from auth.uid() and not public.is_legacy_shared()
     and (to_jsonb(new) - frozen) is distinct from (to_jsonb(old) - frozen) then
    raise exception 'Only the person who filed this request may edit it.'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

drop trigger if exists requests_guard_update on public.requests;
create trigger requests_guard_update
  before update on public.requests
  for each row execute function public.guard_request_update();

-- ---------------------------------------------------------------- RLS
alter table public.profiles           enable row level security;
alter table public.user_roles         enable row level security;
alter table public.life_groups        enable row level security;
alter table public.life_group_leaders enable row level security;
alter table public.categories         enable row level security;
alter table public.submitters         enable row level security;
alter table public.requests           enable row level security;
alter table public.line_items         enable row level security;
alter table public.receipts           enable row level security;
alter table public.audit_log          enable row level security;
alter table public.rate_limits        enable row level security;   -- no policies == deny all

create or replace function public.owns_request(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests where id = rid and created_by = auth.uid())
$$;

create or replace function public.can_read_request(rid uuid)
returns boolean language sql stable as $$
  select public.reads_all_requests() or public.owns_request(rid)
$$;

-- Line items and receipts may change while the request is still with its
-- submitter; after that only finance may touch them.
create or replace function public.request_open(rid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests r
                  where r.id = rid
                    and (public.is_admin()
                         or (r.status = 'requested'
                             and (r.created_by = auth.uid() or public.is_legacy_shared()))))
$$;

create or replace function public.can_read_line_item(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.line_items li
                  where li.id = lid and public.can_read_request(li.request_id))
$$;

-- Your own profile; finance sees everyone's to assign roles. Only the name is
-- client-editable, so nobody can rewrite their email or legacy flag.
drop policy if exists profiles_self on public.profiles;
create policy profiles_self on public.profiles for select to authenticated
  using (id = auth.uid() or public.manages_people());
drop policy if exists profiles_update_self on public.profiles;
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
revoke update on public.profiles from authenticated, anon;
grant update (full_name) on public.profiles to authenticated;

drop policy if exists user_roles_read on public.user_roles;
create policy user_roles_read on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.manages_people());
-- Pastors may grant and remove any role except finance; that stays with finance.
drop policy if exists user_roles_grant on public.user_roles;
create policy user_roles_grant on public.user_roles for insert to authenticated
  with check (public.is_admin() or (public.manages_people() and role <> 'finance'));
drop policy if exists user_roles_revoke on public.user_roles;
create policy user_roles_revoke on public.user_roles for delete to authenticated
  using (public.is_admin() or (public.manages_people() and role <> 'finance'));

drop policy if exists life_groups_read on public.life_groups;
create policy life_groups_read on public.life_groups for select to authenticated
  using (public.has_access());
drop policy if exists life_groups_write on public.life_groups;
create policy life_groups_write on public.life_groups for all to authenticated
  using (public.manages_life_groups()) with check (public.manages_life_groups());

drop policy if exists life_group_leaders_read on public.life_group_leaders;
create policy life_group_leaders_read on public.life_group_leaders for select to authenticated
  using (public.has_access());
drop policy if exists life_group_leaders_write on public.life_group_leaders;
create policy life_group_leaders_write on public.life_group_leaders for all to authenticated
  using (public.manages_life_groups()) with check (public.manages_life_groups());

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories for select to authenticated
  using (public.has_access());
-- New categories come in when someone sets up a year's budget.
drop policy if exists categories_write on public.categories;
create policy categories_write on public.categories for insert to authenticated
  with check (public.manages_budget());

-- Remembered payee details, addresses included: your own, unless finance.
drop policy if exists submitters_rw on public.submitters;
create policy submitters_rw on public.submitters for all to authenticated
  using (public.is_admin() or public.is_legacy_shared()
         or (public.can_submit() and lower(email) = lower(auth.jwt() ->> 'email')))
  with check (public.is_admin() or public.is_legacy_shared()
         or (public.can_submit() and lower(email) = lower(auth.jwt() ->> 'email')));

drop policy if exists requests_read on public.requests;
create policy requests_read on public.requests for select to authenticated
  using (public.reads_all_requests() or created_by = auth.uid());

-- File under your own account and email. Finance may file on someone's behalf.
drop policy if exists requests_insert on public.requests;
create policy requests_insert on public.requests for insert to authenticated
  with check (
    status = 'requested'
    and public.can_submit()
    and created_by is not distinct from auth.uid()
    and (public.is_admin() or public.is_legacy_shared()
         or lower(submitter_email) = lower(auth.jwt() ->> 'email'))
  );

-- The submitter edits while it is still 'requested'; a pastor may sign it then.
-- Once finance has picked it up, finance only. Columns: see guard_request_update.
drop policy if exists requests_update on public.requests;
create policy requests_update on public.requests for update to authenticated
  using (public.is_admin()
         or (status = 'requested'
             and (created_by = auth.uid() or public.is_legacy_shared() or public.has_role('pastor'))))
  with check (public.is_admin() or status = 'requested');

drop policy if exists requests_delete on public.requests;
create policy requests_delete on public.requests for delete to authenticated using (public.is_admin());

-- Life group leaders read their group's receipts and nothing else of the request.
drop policy if exists line_items_read on public.line_items;
create policy line_items_read on public.line_items for select to authenticated
  using (public.can_read_request(request_id)
         or (life_group_id is not null and public.leads_life_group(life_group_id)));
drop policy if exists line_items_write on public.line_items;
create policy line_items_write on public.line_items for all to authenticated
  using (public.request_open(request_id)) with check (public.request_open(request_id));

drop policy if exists receipts_read on public.receipts;
create policy receipts_read on public.receipts for select to authenticated
  using (public.can_read_line_item(line_item_id));
drop policy if exists receipts_write on public.receipts;
create policy receipts_write on public.receipts for all to authenticated
  using (exists (select 1 from public.line_items li
                 where li.id = line_item_id and public.request_open(li.request_id)))
  with check (exists (select 1 from public.line_items li
                 where li.id = line_item_id and public.request_open(li.request_id)));

drop policy if exists audit_insert on public.audit_log;
create policy audit_insert on public.audit_log for insert to authenticated
  with check (public.has_access() and actor_id is not distinct from auth.uid());
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (public.is_staff());

-- ---------------------------------------------------------------- offerings
-- Who gave what, each Sunday. Per-giver amounts are for finance and pastors;
-- leaders get weekly totals from offering_totals(), which never returns names.
create table if not exists public.givers (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique check (char_length(trim(name)) between 1 and 80),
  unmarked   boolean not null default false,   -- the envelope-without-a-name bucket
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists givers_one_unmarked on public.givers (unmarked) where unmarked;
insert into public.givers (name, unmarked) values ('Unmarked', true) on conflict do nothing;

create table if not exists public.offerings (
  id         uuid primary key default gen_random_uuid(),
  giver_id   uuid not null references public.givers on delete restrict,
  sunday     date not null check (extract(isodow from sunday) = 7),
  amount     numeric(10,2) not null check (amount > 0 and amount <= 100000),
  note       text check (char_length(note) <= 200),
  entered_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists offerings_sunday_idx on public.offerings (sunday);
create index if not exists offerings_giver_idx on public.offerings (giver_id, sunday);

create or replace function public.sees_giving()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor')
$$;

create or replace function public.sees_offering_totals()
returns boolean language sql stable as $$
  select public.sees_giving() or public.has_role('leader')
$$;

-- Finance and pastors count and log the Sunday envelopes.
create or replace function public.logs_offerings()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor')
$$;

alter table public.givers    enable row level security;
alter table public.offerings enable row level security;

drop policy if exists givers_read on public.givers;
create policy givers_read on public.givers for select to authenticated using (public.sees_giving());
drop policy if exists givers_write on public.givers;
create policy givers_write on public.givers for all to authenticated
  using (public.logs_offerings()) with check (public.logs_offerings());

drop policy if exists offerings_read on public.offerings;
create policy offerings_read on public.offerings for select to authenticated using (public.sees_giving());
drop policy if exists offerings_write on public.offerings;
create policy offerings_write on public.offerings for all to authenticated
  using (public.logs_offerings()) with check (public.logs_offerings());

-- offering_totals(): see the budgets section, which also folds in whole-week totals.

-- ---------------------------------------------------------------- budgets
-- Categories and their codes change between years (2027 renumbered them), so
-- each year lists its own. A receipt keeps the code it was filed with; this
-- only decides the code for new ones, by the year the money was spent.
create table if not exists public.category_years (
  year        int  not null check (year between 2000 and 2100),
  category    text not null references public.categories(name) on update cascade,
  code        text not null,
  budget_line text,          -- the church's line it rolls up into
  owners      text,
  notes       text,
  primary key (year, category)
);

insert into public.category_years (year, category, code)
select 2026, name, code from public.categories
 where name in ('College Ministry','Summer Retreat','Winter Retreat','Books & Study Material',
                'All Meetings & Gathering','Members Meeting','Praise Team Equipment','Media Team Equipment',
                'Sports Ministry','Worship Room Supplies','Communion','Pastor''s Training','Welcoming Team',
                'Outreach Ministry','Life Groups','Creative Team','Men''s Ministry','Women''s Ministry',
                'Mental Health Support','Book Club','Missions')
on conflict do nothing;

-- 2027: the church's "New Category Code and Allocations".
insert into public.categories (name, code) values
  ('Gatherings and Church Events','102'), ('Praise Team','103'), ('Media Team','103'),
  ('Pastoral Ministry','103'), ('Discipleship','105'), ('Bible Study','105'),
  ('Facility Maintenance','107'), ('Supplies (Church Care Ministry)','107')
on conflict (name) do nothing;

insert into public.category_years (year, category, code, budget_line)
select 2027, c, code, line from (values
  ('Gatherings and Church Events','102','EM Meetings & Gatherings'),
  ('Praise Team','103','EM Admin & Supplies'), ('Media Team','103','EM Admin & Supplies'),
  ('Communion','103','EM Admin & Supplies'), ('Pastoral Ministry','103','EM Admin & Supplies'),
  ('Welcoming Team','103','EM Admin & Supplies'), ('Creative Team','103','EM Admin & Supplies'),
  ('Mental Health Support','103','EM Admin & Supplies'),
  ('College Ministry','104','EM College & Life Group'), ('Life Groups','104','EM College & Life Group'),
  ('Discipleship','105','EM Bible Study Materials'), ('Bible Study','105','EM Bible Study Materials'),
  ('Sports Ministry','106','EM Men, Women & Outreach'), ('Outreach Ministry','106','EM Men, Women & Outreach'),
  ('Men''s Ministry','106','EM Men, Women & Outreach'), ('Women''s Ministry','106','EM Men, Women & Outreach'),
  ('Book Club','106','EM Men, Women & Outreach'),
  ('Facility Maintenance','107','EM Facility Maintenance'),
  ('Supplies (Church Care Ministry)','107','EM Facility Maintenance'),
  ('Winter Retreat','108','EM Retreats'), ('Missions','109','EM Missions')
) as v(c, code, line)
on conflict do nothing;

-- What each category plans to spend. A whole-year figure is one row with no month.
create table if not exists public.budget_items (
  id            uuid primary key default gen_random_uuid(),
  year          int  not null,
  category      text not null,
  month         smallint check (month between 1 and 12),
  item          text,
  unit_cost     numeric(12,2) not null,
  units         numeric(10,2) not null default 1,
  total         numeric(12,2) generated always as (round(unit_cost * units, 2)) stored,
  justification text,
  life_group_id uuid references public.life_groups on delete set null,
  imported      boolean not null default false,
  foreign key (year, category) references public.category_years (year, category) on update cascade on delete cascade
);
create index if not exists budget_items_year_idx on public.budget_items (year, category);

-- Half 1 is January–July, half 2 August–December, as the 2026 sheet split it.
create table if not exists public.life_group_budgets (
  year          int not null,
  half          smallint not null check (half in (1, 2)),
  life_group_id uuid not null references public.life_groups on delete cascade,
  amount        numeric(10,2) not null check (amount >= 0),
  primary key (year, half, life_group_id)
);

-- Money in that is not a Sunday offering: bazaars, one-off donations.
create table if not exists public.other_income (
  id          uuid primary key default gen_random_uuid(),
  received_on date not null,
  description text not null check (char_length(description) <= 200),
  category    text references public.categories(name) on update cascade,
  amount      numeric(10,2) not null check (amount <> 0 and abs(amount) <= 100000),
  note        text,
  imported    boolean not null default false,
  entered_by  uuid default auth.uid() references auth.users on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists other_income_date_idx on public.other_income (received_on);

-- Expenses from the old tracker sheets. A row that was really filed through the
-- app (its receipt link points at our storage) records that request instead,
-- and totals skip it so nothing is counted twice.
create table if not exists public.historical_expenses (
  id             uuid primary key default gen_random_uuid(),
  year           int  not null,
  payee          text not null,
  spent_on       date,
  amount         numeric(10,2) not null,
  category       text,
  code           text,
  description    text,
  life_group_id  uuid references public.life_groups on delete set null,
  receipt_links  text[] not null default '{}',
  expense_links  text[] not null default '{}',
  check_received boolean not null default false,
  request_id     uuid references public.requests on delete set null,
  source_row     int,
  issues         text[] not null default '{}',
  created_at     timestamptz not null default now()
);
create index if not exists historical_expenses_year_idx on public.historical_expenses (year, category);

-- Sunday totals for years logged before per-giver entries (2025's column).
create table if not exists public.offering_week_totals (
  sunday date primary key check (extract(isodow from sunday) = 7),
  total  numeric(10,2) not null check (total >= 0)
);
alter table public.offerings add column if not exists imported boolean not null default false;

create or replace function public.sees_budget()
returns boolean language sql stable as $$
  select public.has_role('finance') or public.has_role('pastor') or public.has_role('leader')
$$;

alter table public.category_years       enable row level security;
alter table public.budget_items         enable row level security;
alter table public.life_group_budgets   enable row level security;
alter table public.other_income         enable row level security;
alter table public.historical_expenses  enable row level security;
alter table public.offering_week_totals enable row level security;

drop policy if exists category_years_read on public.category_years;
create policy category_years_read on public.category_years for select to authenticated using (public.has_access());
drop policy if exists category_years_write on public.category_years;
create policy category_years_write on public.category_years for all to authenticated
  using (public.manages_budget()) with check (public.manages_budget());

drop policy if exists budget_items_read on public.budget_items;
create policy budget_items_read on public.budget_items for select to authenticated
  using (public.sees_budget() or (life_group_id is not null and public.leads_life_group(life_group_id)));
drop policy if exists budget_items_write on public.budget_items;
create policy budget_items_write on public.budget_items for all to authenticated
  using (public.manages_budget()) with check (public.manages_budget());

drop policy if exists life_group_budgets_read on public.life_group_budgets;
create policy life_group_budgets_read on public.life_group_budgets for select to authenticated
  using (public.sees_budget() or public.leads_life_group(life_group_id));
drop policy if exists life_group_budgets_write on public.life_group_budgets;
create policy life_group_budgets_write on public.life_group_budgets for all to authenticated
  using (public.manages_budget()) with check (public.manages_budget());

drop policy if exists other_income_read on public.other_income;
create policy other_income_read on public.other_income for select to authenticated using (public.sees_budget());
drop policy if exists other_income_write on public.other_income;
create policy other_income_write on public.other_income for all to authenticated
  using (public.manages_budget()) with check (public.manages_budget());

drop policy if exists historical_expenses_read on public.historical_expenses;
create policy historical_expenses_read on public.historical_expenses for select to authenticated
  using (public.sees_budget() or (life_group_id is not null and public.leads_life_group(life_group_id)));
drop policy if exists historical_expenses_write on public.historical_expenses;
create policy historical_expenses_write on public.historical_expenses for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists offering_week_totals_write on public.offering_week_totals;
create policy offering_week_totals_write on public.offering_week_totals for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Per-giver Sundays; whole-week totals only for years with no per-giver records
-- at all (a later year's sheet can disagree with that year's own records).
-- A changed result shape (the count column was renamed) needs a drop first.
drop function if exists public.offering_totals(date, date);
create function public.offering_totals(from_date date, to_date date)
returns table (sunday date, total numeric, offerings bigint)
language sql stable security definer set search_path = public as $$
  select t.sunday, t.total, t.offerings from (
    select o.sunday, sum(o.amount) as total, count(*) as offerings
      from public.offerings o
     group by o.sunday
    union all
    select w.sunday, w.total, 0
      from public.offering_week_totals w
     where not exists (select 1 from public.offerings o
                        where o.sunday >= date_trunc('year', w.sunday)::date
                          and o.sunday <  (date_trunc('year', w.sunday) + interval '1 year')::date)
  ) t
  where public.sees_offering_totals() and t.sunday between from_date and to_date
  order by t.sunday
$$;

-- ---------------------------------------------------------------- budget year
-- Which year's budget a receipt counts against. Normally the year it was spent,
-- but once finance closes a year, requests submitted from a cutoff date on count
-- toward the next budget even for receipts dated in the old year (a December
-- receipt filed after the books close goes to the new year). Each cutoff says
-- "requests submitted on or after starts_on (Eastern time) count toward year or
-- later". Receipts keep the year they were given; codes follow that year.
create table if not exists public.budget_cutoffs (
  starts_on date primary key,
  year      int  not null,
  note      text,
  created_at timestamptz not null default now()
);
insert into public.budget_cutoffs (starts_on, year, note)
values ('2026-12-21', 2027, 'Requests submitted after Dec 20, 2026 count toward the 2027 budget')
on conflict (starts_on) do nothing;

alter table public.budget_cutoffs enable row level security;
drop policy if exists budget_cutoffs_read on public.budget_cutoffs;
create policy budget_cutoffs_read on public.budget_cutoffs for select to authenticated using (true);
drop policy if exists budget_cutoffs_write on public.budget_cutoffs;
create policy budget_cutoffs_write on public.budget_cutoffs for all to authenticated
  using (public.is_admin() or public.has_role('finance'))
  with check (public.is_admin() or public.has_role('finance'));

create or replace function public.budget_year_for(submitted timestamptz, spent date)
returns int language sql stable security definer set search_path = public as $$
  select greatest(
    extract(year from spent)::int,
    coalesce((select c.year from public.budget_cutoffs c
               where c.starts_on <= (coalesce(submitted, now()) at time zone 'America/New_York')::date
               order by c.starts_on desc limit 1), 0))
$$;

alter table public.line_items add column if not exists budget_year int;
-- Everything already filed keeps counting where it did: the year it was spent.
update public.line_items set budget_year = extract(year from spend_date)::int where budget_year is null;
create index if not exists line_items_budget_year_idx on public.line_items (budget_year);

create or replace function public.line_items_budget_year()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  submitted timestamptz;
  yr int;
  c text;
begin
  if tg_op = 'UPDATE' and new.spend_date is not distinct from old.spend_date then
    yr := coalesce(new.budget_year, old.budget_year);
  else
    select r.created_at into submitted from public.requests r where r.id = new.request_id;
    yr := public.budget_year_for(submitted, new.spend_date);
  end if;
  new.budget_year := yr;
  -- That year's numbering for the category (codes were renumbered for 2027).
  if new.item_category is not null and (tg_op = 'INSERT'
      or new.item_category is distinct from old.item_category
      or new.budget_year is distinct from old.budget_year) then
    select cy.code into c from public.category_years cy where cy.year = yr and cy.category = new.item_category;
    if c is not null then new.code := c; end if;
  end if;
  return new;
end $$;
drop trigger if exists line_items_budget_year on public.line_items;
create trigger line_items_budget_year before insert or update on public.line_items
  for each row execute function public.line_items_budget_year();

-- When finance adds, moves or removes a cutoff, every receipt is re-sorted by
-- the cutoffs as they now stand: requests already submitted on or after a new
-- date move to that year, and moving a date back undoes it. Receipts before
-- every cutoff stay in the year they were spent.
create or replace function public.resort_budget_years()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.line_items li
     set budget_year = public.budget_year_for(r.created_at, li.spend_date)
    from public.requests r
   where r.id = li.request_id
     and li.budget_year is distinct from public.budget_year_for(r.created_at, li.spend_date);
  return null;
end $$;
drop trigger if exists budget_cutoffs_resort on public.budget_cutoffs;
create trigger budget_cutoffs_resort after insert or update or delete on public.budget_cutoffs
  for each statement execute function public.resort_budget_years();

-- A year can only start once.
create unique index if not exists budget_cutoffs_year_key on public.budget_cutoffs (year);

-- ---------------------------------------------------------------- life group spending
-- A life group's spending for a year, for its leaders (and anyone who sees the
-- budget). App receipts that were not rejected, plus imported tracker rows that
-- were not filed in the app. No payee or address: leaders see what was spent,
-- not who was paid.
create or replace function public.life_group_spending(for_year int)
returns table (life_group_id uuid, spent_on date, description text, amount numeric, source text)
language sql stable security definer set search_path = public as $$
  select li.life_group_id, li.spend_date,
         concat_ws(' - ', nullif(li.description, ''), nullif(li.vendor, '')), li.amount, 'app'
    from public.line_items li
    join public.requests r on r.id = li.request_id
   where li.life_group_id is not null
     and r.status <> 'rejected'
     and li.budget_year = for_year
     and (public.sees_budget() or public.leads_life_group(li.life_group_id))
  union all
  select h.life_group_id, h.spent_on, h.description, h.amount, 'sheet'
    from public.historical_expenses h
   where h.life_group_id is not null
     and h.request_id is null
     and h.year = for_year
     and (public.sees_budget() or public.leads_life_group(h.life_group_id))
$$;
revoke execute on function public.life_group_spending(int) from anon;

-- ---------------------------------------------------------------- budget access
-- Someone who leads a ministry can be given view access to that category's
-- budget and spending, in every year the category has one — several categories
-- if they lead several things. Like leading a life group, this is a scope, not a
-- role: it shows that category's plan and spending and nothing else. Finance and
-- pastors grant it on People & roles (policies.cedar: BudgetCategory, viewMyBudget).
create table if not exists public.budget_viewers (
  user_id    uuid not null references auth.users on delete cascade,
  category   text not null references public.categories(name) on update cascade on delete cascade,
  granted_by uuid default auth.uid() references auth.users on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, category)
);
-- Budget access used to be granted per year; it now covers every year. Keeps
-- each person's categories and drops the year.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'budget_viewers' and column_name = 'year') then
    alter table public.budget_viewers drop constraint if exists budget_viewers_year_category_fkey;
    delete from public.budget_viewers a using public.budget_viewers b
     where a.user_id = b.user_id and a.category = b.category and a.ctid > b.ctid;
    alter table public.budget_viewers drop constraint if exists budget_viewers_pkey;
    drop index if exists public.budget_viewers_cat_idx;
    alter table public.budget_viewers drop column year;
    alter table public.budget_viewers add primary key (user_id, category);
    alter table public.budget_viewers add constraint budget_viewers_category_fkey
      foreign key (category) references public.categories(name) on update cascade on delete cascade;
  end if;
end $$;
create index if not exists budget_viewers_category_idx on public.budget_viewers (category);


-- Takes the year so the policies that call it read naturally; access covers
-- every year, so it does not narrow anything.
create or replace function public.views_category(y int, c text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.budget_viewers where user_id = auth.uid() and category = c)
$$;

-- Redefined here, now that budget_viewers exists: any access at all is a role,
-- a life group, or a category to view.
create or replace function public.has_access()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.user_roles where user_id = auth.uid())
      or exists (select 1 from public.life_group_leaders where user_id = auth.uid())
      or exists (select 1 from public.budget_viewers where user_id = auth.uid())
$$;

alter table public.budget_viewers enable row level security;
drop policy if exists budget_viewers_read on public.budget_viewers;
create policy budget_viewers_read on public.budget_viewers for select to authenticated
  using (user_id = auth.uid() or public.manages_people() or public.sees_budget());
drop policy if exists budget_viewers_write on public.budget_viewers;
create policy budget_viewers_write on public.budget_viewers for all to authenticated
  using (public.manages_people()) with check (public.manages_people());

-- Planned lines and imported tracker rows of a category you were given.
drop policy if exists budget_items_read on public.budget_items;
create policy budget_items_read on public.budget_items for select to authenticated
  using (public.sees_budget()
      or (life_group_id is not null and public.leads_life_group(life_group_id))
      or public.views_category(year, category));

drop policy if exists historical_expenses_read on public.historical_expenses;
create policy historical_expenses_read on public.historical_expenses for select to authenticated
  using (public.sees_budget()
      or (life_group_id is not null and public.leads_life_group(life_group_id))
      or (category is not null and public.views_category(year, category)));

-- A category's spending for a year: app receipts that were not rejected (by
-- their budget year) plus tracker rows not filed in the app. Payee name
-- so a ministry lead can tell whose receipt it was; never the address.
create or replace function public.category_spending(for_year int)
returns table (category text, spent_on date, description text, payee text, amount numeric,
               status text, source text)
language sql stable security definer set search_path = public as $$
  select li.item_category, li.spend_date,
         concat_ws(' - ', nullif(li.description, ''), nullif(li.vendor, '')),
         r.payee_name, li.amount, r.status, 'app'
    from public.line_items li
    join public.requests r on r.id = li.request_id
   where li.item_category is not null
     and r.status <> 'rejected'
     and li.budget_year = for_year
     and (public.sees_budget() or public.views_category(for_year, li.item_category))
  union all
  select h.category, h.spent_on, h.description, h.payee, h.amount, null::text, 'sheet'
    from public.historical_expenses h
   where h.category is not null
     and h.request_id is null
     and h.year = for_year
     and (public.sees_budget() or public.views_category(for_year, h.category))
$$;
revoke execute on function public.category_spending(int) from anon;
revoke execute on function public.views_category(int, text) from anon;

-- ---------------------------------------------------------------- welcoming team attendance
-- Each Sunday someone on the welcoming team signs in (usually the shared
-- welcoming@ login) and checks people off as they arrive. The welcoming team,
-- finance, pastors and the leadership team all take and read attendance.
-- policies.cedar: takeAttendance, viewAttendance.
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('finance','pastor','leader','submitter','welcomer'));

create or replace function public.takes_attendance()
returns boolean language sql stable as $$
  select public.has_role('welcomer') or public.has_role('finance') or public.has_role('pastor')
      or public.has_role('leader')
$$;

create or replace function public.sees_attendance()
returns boolean language sql stable as $$
  select public.takes_attendance()
$$;

-- The people the welcoming team looks out for. Archived, never deleted, so
-- past attendance keeps its name.
create table if not exists public.attendees (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(trim(name)) between 1 and 120),
  note       text check (note is null or char_length(note) <= 300),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users on delete set null
);
create unique index if not exists attendees_name_uniq on public.attendees (lower(trim(name))) where active;
-- Member, regular, visitor or other (college students away, military, …). The
-- welcoming team changes it as people settle in.
alter table public.attendees add column if not exists classification text not null default 'visitor';
-- College joined the groups later; refresh the check so re-running upgrades it.
alter table public.attendees drop constraint if exists attendees_classification_check;
alter table public.attendees add constraint attendees_classification_check
  check (classification in ('member','regular','college','visitor','other'));

-- One row per person per Sunday they were there. recorded_name is who was at
-- the shared login (self-declared, like the finance operator name).
create table if not exists public.attendance (
  attendee_id   uuid not null references public.attendees on delete cascade,
  service_date  date not null,
  recorded_by   uuid default auth.uid() references auth.users on delete set null,
  recorded_name text check (recorded_name is null or char_length(recorded_name) <= 120),
  recorded_at   timestamptz not null default now(),
  primary key (attendee_id, service_date)
);
create index if not exists attendance_date_idx on public.attendance (service_date);
-- Sunday service by default; members meetings are tracked the same way on
-- their own dates.
alter table public.attendance add column if not exists event text not null default 'sunday'
  check (event in ('sunday','members_meeting'));
do $$
begin
  if (select array_agg(a.attname::text order by a.attname) from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
       where i.indrelid = 'public.attendance'::regclass and i.indisprimary) <> array['attendee_id','event','service_date'] then
    alter table public.attendance drop constraint attendance_pkey;
    alter table public.attendance add primary key (attendee_id, service_date, event);
  end if;
end $$;

alter table public.attendees enable row level security;
alter table public.attendance enable row level security;

drop policy if exists attendees_read on public.attendees;
create policy attendees_read on public.attendees for select to authenticated using (public.sees_attendance());
drop policy if exists attendees_insert on public.attendees;
create policy attendees_insert on public.attendees for insert to authenticated with check (public.takes_attendance());
drop policy if exists attendees_update on public.attendees;
create policy attendees_update on public.attendees for update to authenticated
  using (public.takes_attendance()) with check (public.takes_attendance());

drop policy if exists attendance_read on public.attendance;
create policy attendance_read on public.attendance for select to authenticated using (public.sees_attendance());
drop policy if exists attendance_insert on public.attendance;
create policy attendance_insert on public.attendance for insert to authenticated with check (public.takes_attendance());
drop policy if exists attendance_delete on public.attendance;
create policy attendance_delete on public.attendance for delete to authenticated using (public.takes_attendance());

-- ---------------------------------------------------------------- attendance years
-- Years opened ahead of time with "Add year" on the attendance summary. The
-- Sundays themselves are calculated (app/src/lib/sundays.ts), never stored.
create table if not exists public.attendance_years (
  year       int primary key check (year between 2020 and 2100),
  created_at timestamptz not null default now()
);
alter table public.attendance_years enable row level security;
revoke all on public.attendance_years from anon;
drop policy if exists attendance_years_read on public.attendance_years;
create policy attendance_years_read on public.attendance_years for select to authenticated using (public.sees_attendance());
drop policy if exists attendance_years_insert on public.attendance_years;
create policy attendance_years_insert on public.attendance_years for insert to authenticated with check (public.takes_attendance());
drop policy if exists attendance_years_delete on public.attendance_years;
create policy attendance_years_delete on public.attendance_years for delete to authenticated using (public.takes_attendance());

-- ---------------------------------------------------------------- payee addresses
-- A payee's address is only needed to fill in the form, so it lives apart from
-- the request: readable by finance and whoever filed it (not pastors, leaders
-- or other submitters), never written to change_log, and deleted when the
-- request is paid. After that the form PDF is the only copy.
create table if not exists public.request_addresses (
  request_id uuid primary key references public.requests(id) on delete cascade,
  address    text not null check (length(trim(address)) between 1 and 500)
);
alter table public.request_addresses enable row level security;
revoke all on public.request_addresses from anon;
drop policy if exists request_addresses_read on public.request_addresses;
create policy request_addresses_read on public.request_addresses for select to authenticated
  using (public.is_admin() or public.owns_request(request_id));
drop policy if exists request_addresses_write on public.request_addresses;
create policy request_addresses_write on public.request_addresses for all to authenticated
  using (public.is_admin() or (public.owns_request(request_id) and public.request_open(request_id)))
  with check (public.is_admin() or (public.owns_request(request_id) and public.request_open(request_id)));

create or replace function public.forget_paid_address()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.request_addresses where request_id = new.id;
  return null;
end $$;
drop trigger if exists requests_forget_address on public.requests;
create trigger requests_forget_address after update of status on public.requests
  for each row when (new.status = 'paid' and old.status is distinct from 'paid')
  execute function public.forget_paid_address();

-- Upgrade from when addresses were columns: keep the ones still needed (open
-- requests), then drop the columns and scrub the copies in the change log.
do $$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'requests' and column_name = 'payee_address') then
    insert into public.request_addresses (request_id, address)
    select id, trim(payee_address) from public.requests
     where status <> 'paid' and nullif(trim(payee_address), '') is not null
    on conflict (request_id) do nothing;
    alter table public.requests drop column payee_address;
  end if;
end $$;
alter table public.submitters drop column if exists address;

-- ---------------------------------------------------------------- combining requests
-- Finance can fold several open requests from the same person, paid to the same
-- payee, into one, as long as everything fits on one form: the form has four
-- line rows (app/src/form/layout.ts MAX_ROWS). The others are deleted once their
-- lines and receipts have moved; change_log and audit_log keep what they were.
create or replace function public.merge_requests(target uuid, sources uuid[], actor text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  ids    uuid[];
  t      public.requests;
  n      int;
  lines  int;
  signed int;
  max_rows constant int := 4;
begin
  if not public.is_admin() then
    raise exception 'Only finance can combine requests.' using errcode = 'insufficient_privilege';
  end if;
  ids := array(select distinct x from unnest(sources) x where x is not null and x <> target);
  if cardinality(ids) = 0 then raise exception 'Choose at least one other request to combine.'; end if;

  select * into t from public.requests where id = target for update;
  if not found then raise exception 'That request no longer exists.'; end if;
  perform 1 from public.requests where id = any(ids) for update;
  select count(*) into n from public.requests where id = any(ids);
  if n <> cardinality(ids) then raise exception 'One of those requests no longer exists.'; end if;

  if exists (select 1 from public.requests r where r.id = any(ids || target) and r.status not in ('requested','reviewed')) then
    raise exception 'Only open requests can be combined (not paid or rejected).';
  end if;
  if exists (select 1 from public.requests r where r.id = any(ids) and r.status <> t.status) then
    raise exception 'Those requests are at different stages. Move them to the same status first.';
  end if;
  if exists (select 1 from public.requests r where r.id = any(ids)
              and (lower(trim(r.submitter_email)) <> lower(trim(t.submitter_email))
                   or lower(regexp_replace(trim(r.payee_name), '\s+', ' ', 'g'))
                      <> lower(regexp_replace(trim(t.payee_name), '\s+', ' ', 'g')))) then
    raise exception 'Only requests from the same person, paid to the same payee, can be combined.';
  end if;
  if exists (select 1 from public.request_addresses a, public.request_addresses ta
              where a.request_id = any(ids) and ta.request_id = target
                and lower(trim(a.address)) <> lower(trim(ta.address))) then
    raise exception 'Those requests have different payee addresses.';
  end if;
  -- A signature approves what is on the form: combine signed with signed, or
  -- unsigned with unsigned, never a mix.
  select count(*) filter (where pastor_signed_at is not null) into signed
    from public.requests where id = any(ids || target);
  if signed not in (0, cardinality(ids) + 1) then
    raise exception 'Some of these are signed by a pastor and some are not. Combine them before signing, or after all are signed.';
  end if;
  select count(*) into lines from public.line_items where request_id = any(ids || target);
  if lines > max_rows then
    raise exception 'That would be % items; one form holds %.', lines, max_rows;
  end if;

  -- Oldest request's lines first, each request's own order kept.
  with ordered as (
    select li.id, row_number() over (order by r.created_at, r.id, li.position, li.id) - 1 as pos
      from public.line_items li join public.requests r on r.id = li.request_id
     where li.request_id = any(ids || target))
  update public.line_items li set request_id = target, position = o.pos
    from ordered o where o.id = li.id;

  insert into public.request_addresses (request_id, address)
  select target, a.address from public.request_addresses a join public.requests s on s.id = a.request_id
   where a.request_id = any(ids) order by s.created_at limit 1
  on conflict (request_id) do nothing;

  update public.requests r set
    note           = nullif(concat_ws(E'\n', nullif(trim(t.note), ''),
                       (select string_agg(nullif(trim(s.note), ''), E'\n' order by s.created_at)
                          from public.requests s where s.id = any(ids))), ''),
    form_pdf_paths = '{}',          -- the old form no longer lists everything
    drive_form_links = '{}',
    updated_at     = now()
   where r.id = target;

  insert into public.audit_log (actor, action, request_id, payload)
  values (actor, 'request.merged', target,
          jsonb_build_object('merged', (select jsonb_agg(jsonb_build_object(
              'id', s.id, 'created_at', s.created_at, 'note', s.note)) from public.requests s where s.id = any(ids)),
            'items', lines));
  delete from public.requests where id = any(ids);
end $$;
revoke execute on function public.merge_requests(uuid, uuid[], text) from anon;

-- Receipts keep their storage path (under the request they were first filed on),
-- so reading one follows the line item it belongs to now.
drop policy if exists receipts_bucket_read on storage.objects;
create policy receipts_bucket_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and case
    -- Generated forms carry the payee's address: finance and the filer only.
    when split_part(name, '/', 1) = 'forms' then
      public.is_admin() or public.owns_request(public.storage_request_id(name))
    else public.can_read_request(public.storage_request_id(name))
      or exists (select 1 from public.receipts rc join public.line_items li on li.id = rc.line_item_id
                  where rc.storage_path = name and public.can_read_request(li.request_id)) end);

-- ---------------------------------------------------------------- recurring giving
-- Someone who gives the same amount on a schedule (bank transfer, Zelle, a
-- standing check) gets a schedule instead of a weekly entry. Due Sundays are
-- posted as ordinary offerings, so every total and summary includes them, and
-- each Sunday is posted once: a posted row removed by hand (a missed month)
-- stays removed.
create table if not exists public.recurring_gifts (
  id             uuid primary key default gen_random_uuid(),
  giver_id       uuid not null references public.givers on delete restrict,
  amount         numeric(10,2) not null check (amount > 0 and amount <= 100000),
  frequency      text not null check (frequency in ('weekly','biweekly','monthly')),
  -- monthly: the day of the month it arrives; it counts toward that week's Sunday
  day_of_month   int check (day_of_month between 1 and 28),
  start_sunday   date not null check (extract(isodow from start_sunday) = 7),
  end_sunday     date check (end_sunday is null or (extract(isodow from end_sunday) = 7 and end_sunday >= start_sunday)),
  method         text check (char_length(method) <= 40),
  note           text check (char_length(note) <= 200),
  posted_through date,
  created_by     uuid default auth.uid() references auth.users on delete set null,
  created_at     timestamptz not null default now(),
  check (frequency <> 'monthly' or day_of_month is not null)
);
create index if not exists recurring_gifts_giver_idx on public.recurring_gifts (giver_id);

alter table public.offerings add column if not exists recurring_id uuid references public.recurring_gifts on delete set null;
create unique index if not exists offerings_recurring_once on public.offerings (recurring_id, sunday) where recurring_id is not null;

alter table public.recurring_gifts enable row level security;
drop policy if exists recurring_gifts_read on public.recurring_gifts;
create policy recurring_gifts_read on public.recurring_gifts for select to authenticated using (public.sees_giving());
drop policy if exists recurring_gifts_write on public.recurring_gifts;
create policy recurring_gifts_write on public.recurring_gifts for all to authenticated
  using (public.logs_offerings()) with check (public.logs_offerings());

-- The Sundays a schedule falls on between two dates (inclusive). Mirrored in
-- app/src/lib/sundays.ts recurringDue() for previews; the tests pin both.
create or replace function public.recurring_due(g public.recurring_gifts, from_d date, to_d date)
returns setof date language sql immutable as $$
  with bounds as (
    select greatest(from_d, g.start_sunday) as lo,
           least(to_d, coalesce(g.end_sunday, to_d)) as hi)
  select s::date from bounds,
         generate_series(g.start_sunday, (select hi from bounds),
                         case g.frequency when 'biweekly' then interval '14 days' else interval '7 days' end) s
   where g.frequency in ('weekly','biweekly') and s::date >= (select lo from bounds)
  union all
  select d from bounds, lateral (
    select (m + make_interval(days => g.day_of_month - 1))::date as day
      from generate_series(date_trunc('month', g.start_sunday), date_trunc('month', (select hi from bounds)), interval '1 month') m
  ) x, lateral (select (x.day - extract(dow from x.day)::int) as d) y
   where g.frequency = 'monthly' and d between (select lo from bounds) and (select hi from bounds)
     and d >= g.start_sunday
$$;

-- Post every due Sunday up to this week's that has not been posted yet. Safe to
-- call any time and from anywhere totals are read; offering_totals() readers
-- call it first so leaders' numbers include recurring gifts too.
create or replace function public.post_recurring_gifts()
returns int language plpgsql security definer set search_path = public as $$
declare
  upto date := (now() at time zone 'America/New_York')::date;
  g public.recurring_gifts;
  added int := 0;
  k int;
begin
  if auth.uid() is not null and not public.sees_offering_totals() then return 0; end if;
  upto := upto - extract(dow from upto)::int;           -- this week's Sunday
  for g in select * from public.recurring_gifts
            where start_sunday <= upto
              and coalesce(posted_through, '-infinity') < least(upto, coalesce(end_sunday, upto))
            for update skip locked loop
    insert into public.offerings (giver_id, sunday, amount, note, recurring_id, entered_by)
    select g.giver_id, d, g.amount, concat_ws(' · ', 'Recurring', nullif(g.method, '')), g.id, g.created_by
      from public.recurring_due(g, coalesce(g.posted_through + 1, g.start_sunday), upto) d
     -- don't double up a Sunday someone already logged by hand for the same amount
     where not exists (select 1 from public.offerings o
                        where o.giver_id = g.giver_id and o.sunday = d and o.amount = g.amount)
    on conflict do nothing;
    get diagnostics k = row_count;
    added := added + k;
    update public.recurring_gifts set posted_through = least(upto, coalesce(end_sunday, upto)) where id = g.id;
  end loop;
  return added;
end $$;
revoke execute on function public.post_recurring_gifts() from anon;

-- ---------------------------------------------------------------- audit trail
-- Every insert, update and delete on the tables below, recorded by the database
-- itself, so it cannot be skipped by going around the app or edited afterwards.
-- Who (account, email and roles at that moment), what table and row, and for
-- an update exactly which fields changed. Finance only.
create table if not exists public.change_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,                 -- null: the SQL editor, an import, or the service key
  actor_email text,
  actor_roles text[],
  table_name  text not null,
  op          text not null check (op in ('insert', 'update', 'delete')),
  row_key     text,
  changes     jsonb not null
);
create index if not exists change_log_at_idx on public.change_log (at desc);
create index if not exists change_log_actor_idx on public.change_log (actor_id, at desc);
create index if not exists change_log_table_idx on public.change_log (table_name, at desc);

alter table public.change_log enable row level security;
drop policy if exists change_log_read on public.change_log;
create policy change_log_read on public.change_log for select to authenticated using (public.has_role('finance'));
-- Written only by the trigger (as the table owner). Nobody else may write, fix or delete it.
revoke insert, update, delete, truncate on public.change_log from authenticated, anon;

-- {field: [before, after]} for the fields an update actually changed.
create or replace function public.row_diff(o jsonb, n jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(o -> k, n -> k)), '{}'::jsonb)
    from (select jsonb_object_keys(n) as k union select jsonb_object_keys(o)) keys
   where (o -> k) is distinct from (n -> k) and k not in ('updated_at')
$$;

-- A drawn signature is a large image; record that it changed, not the pixels.
create or replace function public.redact_row(r jsonb)
returns jsonb language sql immutable as $$
  -- Addresses are never logged, under either of the names they have had.
  select case when r ? 'pastor_signature' and r ->> 'pastor_signature' is not null
              then jsonb_set(r, '{pastor_signature}', '"[signature]"') else r end - 'payee_address' - 'address'
$$;

create or replace function public.log_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o   jsonb := case when tg_op in ('UPDATE', 'DELETE') then public.redact_row(to_jsonb(old)) end;
  n   jsonb := case when tg_op in ('INSERT', 'UPDATE') then public.redact_row(to_jsonb(new)) end;
  r   jsonb := coalesce(n, o);
  d   jsonb;
  uid uuid := auth.uid();
begin
  if tg_op = 'UPDATE' then
    d := public.row_diff(o, n);
    if d = '{}'::jsonb then return null; end if;
  else
    d := r;
  end if;
  insert into public.change_log (actor_id, actor_email, actor_roles, table_name, op, row_key, changes)
  values (
    uid,
    (select email from public.profiles where id = uid),
    (select array_agg(role order by role) from public.user_roles where user_id = uid),
    tg_table_name, lower(tg_op),
    coalesce(r ->> 'id', nullif(concat_ws(':', r ->> 'user_id', r ->> 'role', r ->> 'year', r ->> 'half',
             r ->> 'life_group_id', r ->> 'category', r ->> 'sunday', r ->> 'name', r ->> 'email'), '')),
    d);
  return null;
end $$;

update public.change_log set changes = changes - 'payee_address' - 'address'
 where changes ?| array['payee_address', 'address'];

do $$
declare t text;
begin
  foreach t in array array['requests', 'line_items', 'receipts', 'submitters', 'profiles', 'user_roles',
      'life_groups', 'life_group_leaders', 'categories', 'category_years', 'budget_items',
      'life_group_budgets', 'other_income', 'historical_expenses', 'givers', 'offerings',
      'offering_week_totals', 'budget_viewers', 'attendees', 'attendance', 'recurring_gifts',
      'budget_cutoffs', 'attendance_years'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_change_log', t);
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function public.log_change()', t || '_change_log', t);
  end loop;
end $$;

-- Sign-ins, recorded here: Supabase Auth stamps auth.users.last_sign_in_at on
-- every sign-in, and newer projects no longer keep its own event log in the
-- database. Finance only; nobody can write or change these rows.
create table if not exists public.sign_ins (
  id      bigserial primary key,
  at      timestamptz not null default now(),
  user_id uuid,
  email   text
);
create index if not exists sign_ins_at_idx on public.sign_ins (at desc);
alter table public.sign_ins enable row level security;
drop policy if exists sign_ins_read on public.sign_ins;
create policy sign_ins_read on public.sign_ins for select to authenticated using (public.has_role('finance'));
revoke insert, update, delete, truncate on public.sign_ins from authenticated, anon;

create or replace function public.record_sign_in()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.last_sign_in_at is distinct from old.last_sign_in_at then
    insert into public.sign_ins (at, user_id, email) values (coalesce(new.last_sign_in_at, now()), new.id, new.email);
  end if;
  return null;
end $$;

drop trigger if exists on_auth_user_signed_in on auth.users;
create trigger on_auth_user_signed_in
  after update of last_sign_in_at on auth.users
  for each row execute function public.record_sign_in();

-- Sign-ins from the table above, plus any other account events Auth still logs
-- in the database (sign-outs, password changes) where it does.
create or replace function public.sign_in_history(max_rows int default 300)
returns table (at timestamptz, email text, action text, ip text)
language sql stable security definer set search_path = public, auth as $$
  select * from (
    select s.at, s.email, 'login'::text, null::text from public.sign_ins s
    union all
    select e.created_at,
           coalesce(e.payload ->> 'actor_username', e.payload -> 'traits' ->> 'user_email'),
           e.payload ->> 'action', e.ip_address::text
      from auth.audit_log_entries e
     where e.payload ->> 'action' not in ('login', 'token_refreshed', 'token_revoked')
  ) x
  where public.has_role('finance')
  order by 1 desc
  limit least(greatest(max_rows, 1), 2000)
$$;
revoke execute on function public.sign_in_history(int) from anon;

-- ---------------------------------------------------------------- storage
insert into storage.buckets (id, name, public) values ('receipts','receipts',false)
on conflict (id) do nothing;

-- Objects live at <request id>/<line item id>/<file> and forms/<request id>/<file>,
-- so a path names its request and inherits that request's access.
create or replace function public.try_uuid(t text)
returns uuid language plpgsql immutable as $$
begin
  return t::uuid;
exception when others then
  return null;
end $$;

create or replace function public.storage_request_id(path text)
returns uuid language sql immutable as $$
  select case when split_part(path, '/', 1) = 'forms'
              then public.try_uuid(split_part(path, '/', 2))
              else public.try_uuid(split_part(path, '/', 1)) end
$$;

drop policy if exists receipts_bucket_read on storage.objects;
create policy receipts_bucket_read on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.can_read_request(public.storage_request_id(name)));

-- Generated forms are finance's; receipts follow the request's own edit rule.
drop policy if exists receipts_bucket_write on storage.objects;
create policy receipts_bucket_write on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and
              case when split_part(name, '/', 1) = 'forms' then public.is_admin()
                   else public.request_open(public.storage_request_id(name)) end);

drop policy if exists receipts_bucket_admin on storage.objects;
create policy receipts_bucket_admin on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.is_admin());

-- ---------------------------------------------------------------- signed-in callers only
-- Keep this last. Postgres lets everyone run a new function by default, which
-- through the API includes visitors who have not signed in. Nothing here is for
-- them. The default is changed too, so functions added later start out closed.
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated, service_role;
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
