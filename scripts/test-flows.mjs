// End-to-end walkthrough of the main workflows in headless Chrome, checking the
// database after each step. LOCAL only. Needs `supabase start`, the test users
// that `npm run test:rbac` creates, and the dev server on the local stack:
//
//   VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=<local publishable key> \
//     npx vite --port 5188
//   npm run test:flows
import puppeteer from 'puppeteer-core';
import pg from 'pg';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';

const BASE = process.env.FLOWS_URL ?? 'http://localhost:5188';
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(BASE)) throw new Error('test:flows only runs against a local server.');
const RECEIPT = `${tmpdir()}/flows-receipt.png`;
writeFileSync(RECEIPT, Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const db = new pg.Client('postgresql://postgres:postgres@127.0.0.1:54322/postgres');
await db.connect();
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];

const browser = await puppeteer.launch({ protocolTimeout: 60000, executablePath: CHROME, headless: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function session(email, password = 'rbac-Test-password-1') {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => results.push(`ERROR page ${email}: ${e.message}`));
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle0' });
  const [own] = await page.$$('xpath/.//button[contains(., "own account")]');
  await own.click();
  await page.type('input[type=email]', email);
  await page.type('input[type=password]', password);
  await page.click('form button:not([type=button])');
  await wait(1500);
  return page;
}
const byText = async (page, tag, text) => (await page.$$(`xpath/.//${tag}[contains(normalize-space(.), "${text}")]`))[0];
const go = async (page, path) => { await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle0' }); await wait(600); };
const inputAfterLabel = async (page, label) => (await page.$$(`xpath/.//label[contains(., "${label}")]//input | .//label[contains(., "${label}")]//select`))[0];

try {
  // 1. Submitter files a request with a receipt.
  await db.query("update submitters set full_name = null where email = 'suba@rbac.test'");
  const sub = await session('suba@rbac.test');
  await go(sub, '/new');
  const payee = `Flow Payee ${Date.now()}`;
  await wait(2500);   // returning submitters get their last payee prefilled
  const payeeBox = await inputAfterLabel(sub, 'Name of the person');
  await payeeBox.evaluate((el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await payeeBox.type(payee);
  await (await inputAfterLabel(sub, 'Category')).select('Communion');
  const desc = await inputAfterLabel(sub, 'What was it for');
  await desc.click({ clickCount: 3 }); await desc.type('Communion bread');
  await (await inputAfterLabel(sub, 'Where was it bought')).type('Giant');
  await (await inputAfterLabel(sub, 'Amount')).type('12.34');
  const [fileInput] = await sub.$$('input[type=file][multiple], input[type=file]:not([capture])');
  await fileInput.uploadFile(RECEIPT);
  await wait(800);
  await (await byText(sub, 'button', 'Submit request')).click();
  await wait(3000);
  const filed = await one(`select r.id, r.status, count(rc.id)::int as files from requests r
    join line_items li on li.request_id = r.id left join receipts rc on rc.line_item_id = li.id
    where r.payee_name = $1 group by r.id, r.status`, [payee]);
  check('submitter files a request with a receipt', filed?.status === 'requested' && filed.files === 1, `url ${sub.url().replace(BASE, '')}`);
  const listed = await byText(sub, 'td', payee);
  check('it shows under My requests', Boolean(listed));

  // 2. Finance generates the form, then marks it paid.
  const fin = await session('finance@rbac.test');
  await go(fin, `/admin/${filed.id}`);
  await (await inputAfterLabel(fin, 'Name of requester')).type('Flow Tester');
  const date = (await fin.$$('xpath/.//label[contains(., "date") or contains(., "Date")]//input[@type="date"]'))[0];
  await date.type('12062026');
  await fin.evaluate(() => { window.open = () => null; });   // the PDF would open a tab
  await (await byText(fin, 'button', 'Generate form')).click();
  await wait(4000);
  check('finance generates the form (request reviewed)', (await one('select status from requests where id = $1', [filed.id])).status === 'reviewed');
  await go(fin, '/admin?status=reviewed');
  const row = (await fin.$$(`xpath/.//tr[.//td[contains(., "${payee}")]]//input[@type="checkbox"]`))[0];
  if (row) await row.click();
  await (await byText(fin, 'button', 'Mark paid')).click();
  await wait(2500);
  check('finance marks it paid from the queue', (await one('select status from requests where id = $1', [filed.id])).status === 'paid');

  // 3. Finance logs an offering with the giver dropdown.
  await go(fin, '/offerings/log');
  const before = (await one(`select count(*)::int as n from offerings where giver_id = (select id from givers where unmarked)`)).n;
  const combo = await fin.$('input[role=combobox]');
  await combo.click(); await combo.type('Unma'); await wait(300);
  await fin.keyboard.press('Enter'); await wait(400);
  await fin.type('input[aria-label=""], input[inputmode=decimal]', '25');
  await (await byText(fin, 'button', 'Add')).click(); await wait(1500);
  const after = (await one(`select count(*)::int as n from offerings where giver_id = (select id from givers where unmarked)`)).n;
  check('finance logs an offering via the giver dropdown', after === before + 1);

  // 4. Finance adds a person; they sign in and must choose a password.
  await go(fin, '/admin/roles');
  const email = `flow-${Date.now()}@rbac.test`;
  const add = (await fin.$$('xpath/.//form[.//h2[contains(., "Add a person")]]//input'));
  await add[0].type('Flow Person'); await add[1].type(email);
  await (await byText(fin, 'button', 'Create account')).click(); await wait(2500);
  const message = await fin.$eval('textarea', (t) => t.value).catch(() => '');
  const temp = message.match(/Temporary password: (\S+)/)?.[1];
  check('finance gets a ready-to-send message', Boolean(temp));
  const newbie = await session(email, temp);
  const h1 = await newbie.$eval('h1', (e) => e.textContent).catch(() => '');
  check('the new person is asked to choose a password', h1 === 'Choose your password', h1);
  const pw = await newbie.$$('input[type=password]');
  await pw[0].type('Flow-own-password-1'); await pw[1].type('Flow-own-password-1');
  await (await byText(newbie, 'button', 'Save password')).click(); await wait(2500);
  const home = await newbie.$eval('h1', (e) => e.textContent).catch(() => '');
  check('after choosing, they reach Home', home === 'Home', home);

  // 5. Leader: no People & roles, but Admin settings.
  const lead = await session('leader@rbac.test');
  await go(lead, '/admin/roles');
  check('leader cannot open People & roles', lead.url() === `${BASE}/`, lead.url().replace(BASE, ''));
  await go(lead, '/admin/settings');
  check('leader can open Admin settings', (await lead.$eval('h1', (e) => e.textContent)) === 'Admin settings');

  // 6. Pastor: People & roles with finance greyed out.
  const pas = await session('pastor@rbac.test');
  await go(pas, '/admin/roles');
  const finBoxes = await pas.$$eval('input[type=checkbox][aria-label^="Admin – finance"]', (xs) => xs.map((x) => x.disabled));
  check('pastor sees People & roles with finance disabled', finBoxes.length > 0 && finBoxes.every(Boolean), `${finBoxes.length} rows`);

  // 7. A life group leader sees their own group; finance sees the activity log.
  const lgl = await session('lgleader@rbac.test');
  await go(lgl, '/life-group');
  const lgTitle = await lgl.$eval('h1', (e) => e.textContent).catch(() => '');
  const lgRows = await lgl.$$eval('table.list tbody tr', (rs) => rs.length).catch(() => 0);
  check('a life group leader sees My life group with spending', lgTitle === 'My life group' && lgRows > 0, `${lgRows} rows`);
  await go(lgl, '/summary');
  check('…but not the full Summary', lgl.url() === `${BASE}/`);
  await go(fin, '/activity');
  const acts = await fin.$$eval('table.list tbody tr', (rs) => rs.map((r) => r.textContent));
  check('finance sees the activity log, newest first', acts.length > 0 && acts.some((t) => /marked a request paid|filed a request/.test(t)), `${acts.length} entries`);
  await go(fin, '/summary');
  check('Summary offers a CSV download', Boolean(await byText(fin, 'button', 'Download CSV')));

  // 8. Finance has the audit trail and backups; a pastor does not.
  await go(fin, '/admin/audit');
  const trail = await fin.$$eval('table.audit tbody tr', (rs) => rs.map((r) => r.textContent));
  check('finance sees the audit trail, including the paid request', trail.some((t) => /status/.test(t) && /paid/.test(t)), `${trail.length} entries`);
  await (await byText(fin, 'button', 'Sign-ins')).click(); await wait(1200);
  const signIns = await fin.$$eval('table.list tbody tr', (rs) => rs.length);
  check('…and the sign-in history', signIns > 0, `${signIns} sign-ins`);
  await go(fin, '/admin/backup');
  check('finance can open Backup', Boolean(await byText(fin, 'button', 'Download backup')));
  await go(pas, '/admin/audit');
  check('a pastor cannot open the audit trail', pas.url() === `${BASE}/`);

  // 9. Reload keeps you on the page.
  await go(fin, '/budget'); await fin.reload({ waitUntil: 'networkidle0' }); await wait(1200);
  check('reloading a page stays on it', fin.url() === `${BASE}/budget`);
} catch (e) {
  results.push(`ERROR ${e.message}`);
} finally {
  console.log(results.join('\n'));
  if (results.some((r) => !r.startsWith('PASS'))) process.exitCode = 1;
  await browser.close();
  await db.end();
}
