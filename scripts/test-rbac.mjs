// Proves the Cedar spec (policies/) and the Postgres RLS (supabase/*.sql) agree.
//
// For every kind of account × every kind of request × every data action, asks
// Cedar what should happen, then actually tries it as that account against a
// local Supabase and compares. Plus direct checks for what Cedar does not model
// (storage, profiles, role grants, the legacy migration).
//
//   supabase start            # once; needs Docker
//   npm run test:rbac
//
// Destructive to the LOCAL database only: it re-applies the schema and recreates
// everything under @rbac.test. It refuses to run against a non-local URL.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { createClient } from '@supabase/supabase-js';
import {
  baseEntities, decide, lineItemEntity, ref, requestEntity, userEntity,
} from './cedar.mjs';

const PASSWORD = 'rbac-Test-password-1';
const DOMAIN = 'rbac.test';
const SQL = ['supabase/schema.sql', 'supabase/hardening.sql'];

function localStack() {
  try {
    const s = JSON.parse(execSync('supabase status -o json', { stdio: ['ignore', 'pipe', 'ignore'] }));
    return /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(s.API_URL) ? s : null;
  } catch {
    return null;
  }
}

const stack = localStack();
// Newer auth services reject the legacy JWT keys; prefer the sb_ keys when present.
const PUBLIC_KEY = stack?.PUBLISHABLE_KEY ?? stack?.ANON_KEY;
const ADMIN_KEY = stack?.SECRET_KEY ?? stack?.SERVICE_ROLE_KEY;
const skip = stack ? false : 'local Supabase is not running (`supabase start`)';

let db;
let admin;
const users = {};     // key -> { id, email, client, roles, lifeGroups, legacyShared }
const groups = {};    // key -> uuid
let claimable;        // a request subA filed via the shared login

// Each account the matrix runs as. Emails are lowercase on purpose.
const PEOPLE = {
  finance:   { roles: ['finance'] },
  pastor:    { roles: ['pastor'] },
  leader:    { roles: ['leader'] },
  lgLeader:  { lifeGroups: ['g1'] },
  subA:      { roles: ['submitter'] },
  subB:      { roles: ['submitter'] },
  nobody:    {},
  legacy:    { roles: ['submitter'], legacyShared: true },
};

async function applySchema() {
  for (const f of SQL) await db.query(readFileSync(f, 'utf8'));
}

async function wipe() {
  // Triggers off just to drop the test roles: keep_one_finance would refuse to
  // remove the last finance user, and that is the point of it everywhere else.
  // (Only for this statement — foreign-key cascades are triggers too.)
  await db.query('set session_replication_role = replica');
  await db.query(`delete from public.user_roles where user_id in
                    (select id from auth.users where email like '%@${DOMAIN}')`);
  await db.query('set session_replication_role = origin');
  await db.query(`delete from public.requests where submitter_email like '%@${DOMAIN}'`);
  await db.query(`delete from public.submitters where email like '%@${DOMAIN}'`);
  await db.query(`delete from public.historical_expenses where payee like 'rbac-%'`);
  await db.query(`delete from public.life_groups where name like 'rbac-%'`);
  await db.query(`delete from public.offerings where giver_id in (select id from public.givers where name like 'rbac-%')`);
  await db.query(`delete from public.givers where name like 'rbac-%'`);
  await db.query(`delete from auth.users where email like '%@${DOMAIN}'`);
}

async function signIn(email) {
  const client = createClient(stack.API_URL, PUBLIC_KEY, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return client;
}

async function createUser(key) {
  const email = `${key.toLowerCase()}@${DOMAIN}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) throw error;
  return { id: data.user.id, email };
}

/** A request with one line item, inserted as postgres (no RLS). Old created_at keeps it out of the rate limiter. */
async function makeRequest({ owner, email, status = 'requested', lifeGroup = null }) {
  const { rows: [r] } = await db.query(
    `insert into public.requests (submitter_email, payee_name, status, created_by, created_at)
     values ($1, 'Fixture', $2, $3, now() - interval '2 hours') returning id`,
    [email, status, owner ?? null]);
  const { rows: [li] } = await db.query(
    `insert into public.line_items (request_id, description, amount, spend_date, receipt_mode,
                                    item_category, life_group_id)
     values ($1, 'fixture', 10, current_date, 'in_person', $2, $3) returning id`,
    [r.id, lifeGroup ? 'Life Groups' : null, lifeGroup ? groups[lifeGroup] : null]);
  return { id: r.id, lineItem: li.id, owner, email, status, lifeGroup };
}

function cedarEntities(fixture) {
  return [
    ...baseEntities(Object.keys(groups)),
    ...Object.entries(users).map(([key, u]) => userEntity({ id: key, email: u.email, ...PEOPLE[key] })),
    requestEntity({ id: 'r', owner: fixture.ownerKey, status: fixture.status, submitterEmail: fixture.email }),
    lineItemEntity({ id: 'li', request: 'r', lifeGroup: fixture.lifeGroup }),
  ];
}

const expect = (who, action, fixture, resourceType = 'Request') =>
  decide({
    principal: { type: 'User', id: who },
    action,
    resource: { type: resourceType, id: resourceType === 'Request' ? 'r' : 'li' },
    entities: cedarEntities(fixture),
  });

const ok = ({ data, error }) => !error && Array.isArray(data) && data.length === 1;

/** Each data action, performed for real as `client`. Returns 'allow' or 'deny'. */
const ACT = {
  readRequest: (c, f) => c.from('requests').select('id').eq('id', f.id),
  readLineItem: (c, f) => c.from('line_items').select('id').eq('id', f.lineItem),
  editRequest: (c, f) => c.from('requests').update({ payee_address: 'edited' }).eq('id', f.id).select('id'),
  setStatus: (c, f) => c.from('requests').update({ status: 'reviewed' }).eq('id', f.id).select('id'),
  signRequest: (c, f) => c.from('requests')
    .update({ pastor_name: 'P', pastor_signature: 'data:image/png;base64,x', pastor_signed_at: new Date().toISOString() })
    .eq('id', f.id).select('id'),
  deleteRequest: (c, f) => c.from('requests').delete().eq('id', f.id).select('id'),
};

// Who owns each kind of request, and what state it is in.
const FIXTURES = {
  'subA, requested':       { ownerKey: 'subA', status: 'requested', lifeGroup: 'g1' },
  'subA, reviewed':        { ownerKey: 'subA', status: 'reviewed', lifeGroup: 'g1' },
  'subB, requested':       { ownerKey: 'subB', status: 'requested', lifeGroup: 'g2' },
  'legacy login, requested': { ownerKey: 'legacy', status: 'requested' },
  'no owner, requested':   { ownerKey: null, status: 'requested', emailOf: 'pastor' },
};

before(async () => {
  if (skip) return;
  db = new pg.Client(stack.DB_URL);
  await db.connect();
  admin = createClient(stack.API_URL, ADMIN_KEY, { auth: { persistSession: false } });

  await applySchema();
  await wipe();

  for (const key of Object.keys(PEOPLE)) users[key] = { ...(await createUser(key)) };

  // `legacy` starts life the way the shared logins do today: a profiles.role and
  // nothing in user_roles. Re-running the schema is what moves it over.
  await db.query(`update public.profiles set role = 'user', legacy_shared = false where id = $1`, [users.legacy.id]);

  // A request subA filed through the shared login, before subA had an account of their own.
  claimable = await makeRequest({ owner: users.legacy.id, email: users.subA.email });

  await applySchema();

  for (const g of ['g1', 'g2']) {
    const { rows: [row] } = await db.query(`insert into public.life_groups (name) values ($1) returning id`, [`rbac-${g}`]);
    groups[g] = row.id;
  }
  await db.query(`insert into public.life_group_leaders (life_group_id, display_name, user_id) values ($1, 'LG Leader', $2)`,
    [groups.g1, users.lgLeader.id]);

  for (const [key, spec] of Object.entries(PEOPLE)) {
    if (key === 'legacy') continue;     // its role came from the migration
    for (const role of spec.roles ?? []) {
      await db.query(`insert into public.user_roles (user_id, role) values ($1, $2)`, [users[key].id, role]);
    }
  }
  for (const key of Object.keys(PEOPLE)) users[key].client = await signIn(users[key].email);
});

after(async () => {
  if (db) await db.end();
});

test('the shared logins migrate onto user_roles, once', { skip }, async () => {
  const { rows } = await db.query(
    `select p.legacy_shared, array_agg(ur.role) as roles
       from public.profiles p left join public.user_roles ur on ur.user_id = p.id
      where p.id = $1 group by p.legacy_shared`, [users.legacy.id]);
  assert.deepEqual(rows[0], { legacy_shared: true, roles: ['submitter'] });
});

test('granting submitter claims requests filed under that email', { skip }, async () => {
  const { rows: [r] } = await db.query('select created_by from public.requests where id = $1', [claimable.id]);
  assert.equal(r.created_by, users.subA.id);
});

test('RLS matches Cedar for every account, request and action', { skip }, async () => {
  const mismatches = [];
  let checked = 0;

  for (const [label, spec] of Object.entries(FIXTURES)) {
    const ownerEmail = spec.ownerKey ? users[spec.ownerKey].email : users[spec.emailOf].email;
    for (const who of Object.keys(PEOPLE)) {
      for (const [action, run] of Object.entries(ACT)) {
        // Mutating actions get a fresh request each time so one result cannot leak into the next.
        const f = await makeRequest({
          owner: spec.ownerKey ? users[spec.ownerKey].id : null,
          email: ownerEmail, status: spec.status, lifeGroup: spec.lifeGroup,
        });
        const fixture = { ...spec, email: ownerEmail };
        const want = expect(who, action, fixture, action === 'readLineItem' ? 'LineItem' : 'Request');
        const got = ok(await run(users[who].client, f)) ? 'allow' : 'deny';
        checked++;
        if (want !== got) mismatches.push(`${who} ${action} on [${label}]: cedar=${want} rls=${got}`);
      }
    }
  }

  // Filing: under your own email, and under someone else's.
  for (const who of Object.keys(PEOPLE)) {
    for (const target of ['self', 'other']) {
      const other = who === 'subB' ? users.subA.email : users.subB.email;
      const email = target === 'self' ? users[who].email : other;
      const fixture = { ownerKey: who, status: 'requested', email };
      const want = expect(who, 'createRequest', fixture);
      const got = ok(await users[who].client.from('requests')
        .insert({ submitter_email: email, payee_name: 'Created' }).select('id')) ? 'allow' : 'deny';
      checked++;
      if (want !== got) mismatches.push(`${who} createRequest as ${target}: cedar=${want} rls=${got}`);
    }
  }

  assert.deepEqual(mismatches, [], `${mismatches.length} of ${checked} checks disagree`);
  assert.ok(checked > 250, `only ${checked} checks ran`);
});

test('receipt files follow their request', { skip }, async () => {
  const mine = await makeRequest({ owner: users.subA.id, email: users.subA.email });
  const path = `${mine.id}/${mine.lineItem}/0-receipt.pdf`;
  const file = new Blob(['%PDF-1.4'], { type: 'application/pdf' });
  const upload = (who, p) => users[who].client.storage.from('receipts').upload(p, file, { contentType: 'application/pdf' });
  const signed = (who, p) => users[who].client.storage.from('receipts').createSignedUrl(p, 60);

  assert.equal((await upload('subB', `${mine.id}/${mine.lineItem}/1-intruder.pdf`)).error?.statusCode !== undefined, true,
    'subB uploaded into subA\'s request');
  assert.equal((await upload('subA', path)).error, null, 'subA could not upload to their own request');
  assert.equal((await upload('subA', `forms/${mine.id}/form.pdf`)).error !== null, true, 'a submitter wrote a finance form');
  assert.equal((await upload('finance', `forms/${mine.id}/form.pdf`)).error, null, 'finance could not store a form');

  for (const who of ['subA', 'finance', 'pastor', 'leader']) {
    assert.ok((await signed(who, path)).data?.signedUrl, `${who} should be able to open the receipt`);
  }
  for (const who of ['subB', 'lgLeader', 'nobody']) {
    assert.equal((await signed(who, path)).data, null, `${who} opened a receipt they cannot see`);
  }
});

test('profiles: your own, name-only edits; finance sees all', { skip }, async () => {
  const ids = async (who) => (await users[who].client.from('profiles').select('id')).data.map((r) => r.id);
  assert.deepEqual(await ids('nobody'), [users.nobody.id]);
  assert.ok((await ids('finance')).includes(users.nobody.id));

  const named = await users.nobody.client.from('profiles').update({ full_name: 'No Body' }).eq('id', users.nobody.id).select('id');
  assert.equal(named.error, null);
  const escalate = await users.nobody.client.from('profiles').update({ legacy_shared: true }).eq('id', users.nobody.id);
  assert.notEqual(escalate.error, null, 'a user flipped their own legacy flag');
});

test('roles: only finance grants, and the last finance cannot be removed', { skip }, async () => {
  const grant = (who, role) => users[who].client.from('user_roles').insert({ user_id: users.nobody.id, role });
  assert.notEqual((await grant('leader', 'finance')).error, null, 'a leader granted a role');
  assert.notEqual((await users.nobody.client.from('user_roles')
    .insert({ user_id: users.nobody.id, role: 'finance' })).error, null, 'someone granted themselves finance');

  assert.equal((await grant('finance', 'leader')).error, null);
  const removed = await users.finance.client.from('user_roles').delete().eq('user_id', users.nobody.id).eq('role', 'leader').select();
  assert.equal(removed.data?.length, 1);

  const { rows: [{ n }] } = await db.query(`select count(*)::int as n from public.user_roles where role = 'finance'`);
  if (n === 1) {
    const last = await users.finance.client.from('user_roles').delete().eq('user_id', users.finance.id).eq('role', 'finance');
    assert.match(last.error?.message ?? '', /keep the finance role/);
  }
});

test('an account with no role sees nothing', { skip }, async () => {
  const c = users.nobody.client;
  for (const table of ['categories', 'requests', 'line_items', 'receipts', 'submitters', 'life_groups', 'audit_log']) {
    const { data } = await c.from(table).select('*').limit(1);
    assert.deepEqual(data ?? [], [], `nobody can read ${table}`);
  }
  const { error } = await c.from('audit_log').insert({ actor: 'x', action: 'x' });
  assert.notEqual(error, null, 'nobody wrote to the audit log');
});

test('payee details are private to their owner', { skip }, async () => {
  await users.subB.client.from('submitters').upsert({ email: users.subB.email, full_name: 'B', address: '1 Secret St' });
  const { data } = await users.subA.client.from('submitters').select('address').eq('email', users.subB.email);
  assert.deepEqual(data, []);
  const spoof = await users.subA.client.from('submitters').upsert({ email: users.subB.email, full_name: 'Not B' });
  assert.notEqual(spoof.error, null, 'subA overwrote subB\'s payee details');
});

test('audit rows carry the real actor', { skip }, async () => {
  const spoof = await users.subA.client.from('audit_log').insert({ actor: 'x', action: 'x', actor_id: users.finance.id });
  assert.notEqual(spoof.error, null, 'subA logged an action as finance');
});

test('offerings: RLS matches Cedar, and leaders get totals without names', { skip }, async () => {
  const sunday = '2026-11-29';
  const { rows: [giver] } = await db.query(`insert into public.givers (name) values ('rbac-giver') returning id`);
  const { rows: [offering] } = await db.query(
    `insert into public.offerings (giver_id, sunday, amount) values ($1, $2, 50) returning id`, [giver.id, sunday]);

  const ACT_OFFERINGS = {
    viewGiving: (c) => c.from('offerings').select('id').eq('id', offering.id),
    logOfferings: (c) => c.from('offerings').insert({ giver_id: giver.id, sunday, amount: 1 }).select('id'),
    viewOfferingTotals: async (c) => {
      const res = await c.rpc('offering_totals', { from_date: sunday, to_date: sunday });
      return { ...res, data: res.data?.length ? [res.data[0]] : [] };
    },
  };
  const entities = [
    ...baseEntities(['g1', 'g2']),
    ...Object.entries(users).map(([key, u]) => userEntity({ id: key, email: u.email, ...PEOPLE[key] })),
  ];
  const mismatches = [];
  for (const who of Object.keys(PEOPLE)) {
    for (const [action, run] of Object.entries(ACT_OFFERINGS)) {
      const want = decide({ principal: { type: 'User', id: who }, action, resource: { type: 'App', id: 'chara' }, entities });
      const got = ok(await run(users[who].client)) ? 'allow' : 'deny';
      if (want !== got) mismatches.push(`${who} ${action}: cedar=${want} rls=${got}`);
    }
  }
  assert.deepEqual(mismatches, []);

  const { data: [row] } = await users.leader.client.rpc('offering_totals', { from_date: sunday, to_date: sunday });
  assert.deepEqual(Object.keys(row).sort(), ['offerings', 'sunday', 'total'], 'totals expose no giver');
  const { data: givers } = await users.leader.client.from('givers').select('name');
  assert.deepEqual(givers, [], 'leaders read giver names');

  const monday = await users.finance.client.from('offerings').insert({ giver_id: giver.id, sunday: '2026-11-30', amount: 1 });
  assert.notEqual(monday.error, null, 'an offering was logged on a Monday');
  const { rows: unmarked } = await db.query('select name from public.givers where unmarked');
  assert.equal(unmarked.length, 1);
});

test('budgets and history: RLS matches Cedar, life group leaders see their own group', { skip }, async () => {
  const entities = (lifeGroup) => [
    ...baseEntities(['g1', 'g2']),
    ...Object.entries(users).map(([key, u]) => userEntity({ id: key, email: u.email, ...PEOPLE[key] })),
    { uid: { type: 'GroupScoped', id: 'x' }, attrs: lifeGroup ? { lifeGroup: ref('LifeGroup', lifeGroup) } : {}, parents: [] },
  ];
  const mismatches = [];
  for (const lifeGroup of [null, 'g1', 'g2']) {
    const gid = lifeGroup ? groups[lifeGroup] : null;
    const { rows: [h] } = await db.query(
      `insert into public.historical_expenses (year, payee, amount, category, life_group_id)
       values (2026, 'rbac-payee', 10, $1, $2) returning id`, [lifeGroup ? 'Life Groups' : 'Communion', gid]);
    const { rows: [b] } = await db.query(
      `insert into public.budget_items (year, category, unit_cost, life_group_id) values (2027, 'Life Groups', 5, $1) returning id`, [gid]);
    const tables = { historical_expenses: h.id, budget_items: b.id };
    if (gid) {
      await db.query(`insert into public.life_group_budgets (year, half, life_group_id, amount) values (2026, 1, $1, 750)
                      on conflict do nothing`, [gid]);
    }
    for (const who of Object.keys(PEOPLE)) {
      const want = decide({ principal: { type: 'User', id: who }, action: 'readGroupSpending',
        resource: { type: 'GroupScoped', id: 'x' }, entities: entities(lifeGroup) });
      for (const [table, id] of Object.entries(tables)) {
        const got = ok(await users[who].client.from(table).select('id').eq('id', id)) ? 'allow' : 'deny';
        if (want !== got) mismatches.push(`${who} ${table} [${lifeGroup ?? 'no group'}]: cedar=${want} rls=${got}`);
      }
      if (gid) {
        const got = ok(await users[who].client.from('life_group_budgets').select('amount')
          .eq('year', 2026).eq('half', 1).eq('life_group_id', gid)) ? 'allow' : 'deny';
        if (want !== got) mismatches.push(`${who} life_group_budgets [${lifeGroup}]: cedar=${want} rls=${got}`);
      }
    }
    await db.query('delete from public.budget_items where id = $1', [b.id]);
  }
  const app = entities(null);
  for (const who of Object.keys(PEOPLE)) {
    for (const [action, run] of Object.entries({
      viewBudget: (c) => c.from('other_income').select('id').limit(1).then((r) => ({ ...r, data: r.error ? null : [1] })),
      manageBudget: (c) => c.from('other_income')
        .insert({ received_on: '2026-05-02', description: 'rbac income', amount: 1 }).select('id'),
    })) {
      const want = decide({ principal: { type: 'User', id: who }, action, resource: { type: 'App', id: 'chara' }, entities: app });
      let got = ok(await run(users[who].client)) ? 'allow' : 'deny';
      // An empty read is indistinguishable from a denied one; check visibility of a real row instead.
      if (action === 'viewBudget') {
        const { rows: [row] } = await db.query(`select id from public.other_income where description = 'rbac income' limit 1`);
        if (row) got = ok(await users[who].client.from('other_income').select('id').eq('id', row.id)) ? 'allow' : 'deny';
      }
      if (want !== got) mismatches.push(`${who} ${action}: cedar=${want} rls=${got}`);
    }
  }
  await db.query(`delete from public.other_income where description = 'rbac income'`);
  assert.deepEqual(mismatches, []);
});

test('finance creates an account that signs in and must choose a password', { skip }, async () => {
  const email = `made-by-finance@${DOMAIN}`;
  const temp = 'Temp-pass-1234';
  const denied = await users.leader.client.rpc('create_account', { new_email: email, new_name: 'X', temp_password: temp });
  assert.match(denied.error?.message ?? '', /Only finance/);

  const made = await users.finance.client.rpc('create_account',
    { new_email: email, new_name: 'Made Person', temp_password: temp, new_roles: ['submitter'] });
  assert.equal(made.error, null);
  const again = await users.finance.client.rpc('create_account', { new_email: email, new_name: 'X', temp_password: temp });
  assert.match(again.error?.message ?? '', /already an account/);

  const c = createClient(stack.API_URL, PUBLIC_KEY, { auth: { persistSession: false } });
  const signed = await c.auth.signInWithPassword({ email, password: temp });
  assert.equal(signed.error, null, 'the temporary password signs in');
  const { data: me } = await c.from('profiles').select('full_name, must_change_password').eq('id', made.data).single();
  assert.deepEqual(me, { full_name: 'Made Person', must_change_password: true });
  assert.deepEqual((await c.from('user_roles').select('role')).data, [{ role: 'submitter' }]);

  assert.equal((await c.auth.updateUser({ password: 'their-own-password-9' })).error, null);
  await c.rpc('password_changed');
  assert.equal((await c.from('profiles').select('must_change_password').eq('id', made.data).single()).data.must_change_password, false);

  const reset = await users.finance.client.rpc('reset_account_password', { target: made.data, temp_password: 'Another-temp-99' });
  assert.equal(reset.error, null);
  const c2 = createClient(stack.API_URL, PUBLIC_KEY, { auth: { persistSession: false } });
  assert.equal((await c2.auth.signInWithPassword({ email, password: 'Another-temp-99' })).error, null, 'reset password works');
  assert.notEqual((await users.subA.client.rpc('reset_account_password', { target: users.finance.id, temp_password: 'hijack-123' })).error, null,
    'a submitter reset someone else\'s password');
});

test('people and life groups: RLS matches Cedar; the finance role stays with finance', { skip }, async () => {
  const entities = [
    ...baseEntities(['g1', 'g2']),
    ...Object.entries(users).map(([key, u]) => userEntity({ id: key, email: u.email, ...PEOPLE[key] })),
  ];
  const want = (who, action, resource) => decide({ principal: { type: 'User', id: who }, action, resource, entities });
  const mismatches = [];
  const note = (who, what, w, g) => { if (w !== g) mismatches.push(`${who} ${what}: cedar=${w} rls=${g}`); };

  for (const who of Object.keys(PEOPLE)) {
    const c = users[who].client;
    // Granting each role to the role-less account, then taking it away again.
    for (const role of ['finance', 'pastor', 'leader', 'submitter']) {
      const w = want(who, 'grantRole', { type: 'Role', id: role });
      const ins = await c.from('user_roles').insert({ user_id: users.nobody.id, role }).select('role');
      note(who, `grant ${role}`, w, ok(ins) ? 'allow' : 'deny');
      await db.query('delete from public.user_roles where user_id = $1', [users.nobody.id]);
      // Removing it from someone who has it.
      const holder = { finance: 'finance', pastor: 'pastor', leader: 'leader', submitter: 'subB' }[role];
      if (holder === who) continue;
      const del = await c.from('user_roles').delete().eq('user_id', users[holder].id).eq('role', role).select('role');
      note(who, `revoke ${role}`, w, ok(del) ? 'allow' : 'deny');
      await db.query('insert into public.user_roles (user_id, role) values ($1, $2) on conflict do nothing', [users[holder].id, role]);
    }
    // Password resets: a finance member's, and a submitter's.
    for (const target of ['finance', 'subB']) {
      if (target === who) continue;
      const w = want(who, 'resetPassword', { type: 'User', id: target });
      const r = await c.rpc('reset_account_password', { target: users[target].id, temp_password: 'Rbac-reset-pass-1' });
      note(who, `reset ${target}`, w, r.error ? 'deny' : 'allow');
    }
    // Creating accounts, with and without finance.
    for (const roles of [['submitter'], ['finance']]) {
      const email = `made-by-${who.toLowerCase()}-${roles[0]}@${DOMAIN}`;
      const w = roles.every((r) => want(who, 'grantRole', { type: 'Role', id: r }) === 'allow')
        && want(who, 'manageRoles', { type: 'App', id: 'chara' }) === 'allow' ? 'allow' : 'deny';
      const r = await c.rpc('create_account', { new_email: email, new_name: 'X', temp_password: 'Rbac-temp-pass-1', new_roles: roles });
      note(who, `create account with ${roles[0]}`, w, r.error ? 'deny' : 'allow');
    }
    // Managing life groups.
    const lg = await c.from('life_groups').insert({ name: `rbac-made-by-${who}` }).select('id');
    note(who, 'add a life group', want(who, 'manageLifeGroups', { type: 'App', id: 'chara' }), ok(lg) ? 'allow' : 'deny');
  }
  assert.deepEqual(mismatches, []);
});

test('life group spending: leaders see their own group only, without payees', { skip }, async () => {
  const year = Number((await db.query('select extract(year from current_date)::int as y')).rows[0].y);
  const rows = async (who) => (await users[who].client.rpc('life_group_spending', { for_year: year })).data ?? [];
  const lg = await rows('lgLeader');
  assert.ok(lg.length > 0, 'a life group leader sees their group');
  assert.ok(lg.every((r) => r.life_group_id === groups.g1), 'only their own group');
  assert.ok(lg.every((r) => !('payee_name' in r) && !('payee_address' in r)), 'no payee details');
  const all = await rows('leader');
  assert.ok(all.some((r) => r.life_group_id === groups.g2), 'the leadership team sees every group');
  assert.deepEqual(await rows('subB'), [], 'a submitter who leads nothing sees nothing');
  assert.deepEqual(await rows('nobody'), []);
});

test('audit trail: every change is recorded by the database, finance-only, untouchable', { skip }, async () => {
  // A submitter edits their own request; the trail records who and exactly what changed.
  const f = await makeRequest({ owner: users.subA.id, email: users.subA.email });
  await users.subA.client.from('requests').update({ payee_address: '9 Audit Way' }).eq('id', f.id);
  const { rows: [entry] } = await db.query(
    `select actor_email, actor_roles, op, changes from public.change_log
      where table_name = 'requests' and row_key = $1 and op = 'update' order by id desc limit 1`, [f.id]);
  assert.equal(entry?.actor_email, users.subA.email);
  assert.deepEqual(entry.actor_roles, ['submitter']);
  assert.deepEqual(entry.changes.payee_address, [null, '9 Audit Way']);

  // Only finance may read it, matching Cedar.
  const entities = [
    ...baseEntities(['g1', 'g2']),
    ...Object.entries(users).map(([key, u]) => userEntity({ id: key, email: u.email, ...PEOPLE[key] })),
  ];
  const mismatches = [];
  for (const who of Object.keys(PEOPLE)) {
    const want = decide({ principal: { type: 'User', id: who }, action: 'viewChangeLog', resource: { type: 'App', id: 'chara' }, entities });
    const { data } = await users[who].client.from('change_log').select('id').limit(1);
    const got = data?.length ? 'allow' : 'deny';
    if (want !== got) mismatches.push(`${who} read change_log: cedar=${want} rls=${got}`);
    const signIns = (await users[who].client.rpc('sign_in_history', { max_rows: 5 })).data ?? [];
    if ((want === 'allow') !== (signIns.length > 0)) mismatches.push(`${who} sign-ins: cedar=${want} rows=${signIns.length}`);
  }
  assert.deepEqual(mismatches, []);

  // Nobody can forge, alter or erase entries — finance included.
  const fin = users.finance.client;
  assert.notEqual((await fin.from('change_log').insert({ table_name: 'x', op: 'insert', changes: {} })).error, null, 'forged an entry');
  await fin.from('change_log').update({ actor_email: 'someone-else' }).eq('id', 1);
  await fin.from('change_log').delete().gt('id', 0);
  const { rows: [{ n }] } = await db.query(`select count(*)::int as n from public.change_log where actor_email = 'someone-else'`);
  assert.equal(n, 0, 'altered an entry');
  const { rows: [{ total }] } = await db.query('select count(*)::int as total from public.change_log');
  assert.ok(total > 0, 'erased the trail');
});

test('sign-ins are recorded by the database', { skip }, async () => {
  const before = Number((await db.query('select count(*) from public.sign_ins where user_id = $1', [users.subA.id])).rows[0].count);
  await signIn(users.subA.email);
  const after = Number((await db.query('select count(*) from public.sign_ins where user_id = $1', [users.subA.id])).rows[0].count);
  assert.equal(after, before + 1);
  const rows = (await users.finance.client.rpc('sign_in_history', { max_rows: 50 })).data ?? [];
  assert.ok(rows.some((r) => r.email === users.subA.email && r.action === 'login'));
  assert.deepEqual((await users.subA.client.from('sign_ins').select('id').limit(1)).data, [], 'a submitter read sign-ins');
});
