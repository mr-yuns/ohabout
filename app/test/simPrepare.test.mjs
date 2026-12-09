// Flow simulator preparation step (app/scripts/sim/prepare.mjs): before any persona acts, the scene's company is set up the way the real
// service sets one up (an operator account, the setter approved as the company admin, the company default workspace, the others approved
// into it). No channel is made. A real room server runs in this process; no Electron window and no AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomServer } from '../../server/src/server.js';
import { KDF_MIN_N } from '../core/e2ee.mjs';
import { prepareCompany, companyState, OPERATOR, OPERATOR_DOMAIN, SERVER_DOMAINS } from '../scripts/sim/prepare.mjs';
import { EMAIL_DOMAIN, emailsFor } from '../scripts/sim/run.mjs';
import { login } from '../core/account.mjs';
import { Connection } from '../core/connection.mjs';

const kdf = { N: KDF_MIN_N, minN: KDF_MIN_N }; // a light password cost for the check (the runner uses the app's default)
const people = (names) => { const emails = emailsFor(names.map((name) => ({ name }))); return names.map((name, i) => ({ name, title: 'dev', email: emails[i] })); };

let servers = [];
async function startServer() {
  const srv = createRoomServer({ allowedDomain: SERVER_DOMAINS, rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  servers.push(srv);
  return { srv, url: `http://127.0.0.1:${srv.server.address().port}` };
}
after(async () => { for (const s of servers) await s.close(); servers = []; });

const steps = [];
let team;
let srv;
let url;
let out;
let passwords;
before(async () => {
  ({ srv, url } = await startServer());
  team = people(['Mina Park', 'Leo Kim', 'Ann Lee']);
  passwords = new Map();
  out = await prepareCompany({ serverUrl: url, setter: team[0], others: team.slice(1), kdf, onEvent: (e) => steps.push(e),
    password: (email) => { const p = `Sim-prep-${email.length}-${Math.random().toString(36).slice(2)}9a`; passwords.set(email, p); return p; } });
});

test('the operator account exists first; it is the app admin, not a persona, on an example domain of its own', () => {
  const s = companyState(srv.db);
  assert.equal(s.operator.email, OPERATOR.email);
  assert.ok(OPERATOR.email.endsWith(`@${OPERATOR_DOMAIN}`) && OPERATOR_DOMAIN !== EMAIL_DOMAIN && /^example\./.test(OPERATOR_DOMAIN));
  assert.equal(s.operator.isAdmin, true);
  assert.equal(s.operator.status, 'active');
  assert.ok(!team.some((p) => p.email === s.operator.email));
  assert.equal(s.operator.id, Math.min(...s.users.map((u) => u.id)), 'the operator signed up before anyone else');
  assert.ok(s.users.filter((u) => u.isAdmin).length === 1, 'only the operator is an app admin');
});

test('the setter is the company admin, the company default workspace exists, and every person is active in it', () => {
  const s = companyState(srv.db);
  const setter = s.users.find((u) => u.email === team[0].email);
  assert.equal(setter.orgAdmin, 1, 'the setter is the main company admin');
  assert.equal(setter.isAdmin, false);
  assert.ok(Number.isInteger(s.homeSpaceId) && s.homeSpaceId === out.homeSpaceId);
  for (const p of team) {
    const u = s.users.find((x) => x.email === p.email);
    assert.equal(u.status, 'active', p.name);
    assert.ok(s.homeMembers.includes(u.id), `${p.name} is in the company workspace`);
  }
  assert.ok(!s.homeMembers.includes(s.operator.id), 'the operator is not in the company workspace');
});

test('no channel exists after the preparation (making and inviting to the channel is what is measured)', () => {
  assert.equal(companyState(srv.db).channels, 0);
});

test('the operator approves only the first sign-up of the company; the company admin approves the others; each step is recorded', () => {
  const s = companyState(srv.db);
  const byOperator = s.audit.filter((a) => a.actor === s.operator.id && /approve/.test(a.action));
  assert.deepEqual(byOperator.map((a) => a.target), [s.users.find((u) => u.email === team[0].email).id]);
  const setterId = s.users.find((u) => u.email === team[0].email).id;
  const bySetter = s.audit.filter((a) => a.actor === setterId && /approve/.test(a.action)).map((a) => a.target).sort();
  assert.deepEqual(bySetter, team.slice(1).map((p) => s.users.find((u) => u.email === p.email).id).sort());
  assert.deepEqual(steps.map((e) => e.kind), ['operator-account', 'operator-approve', 'company-workspace', 'company-approve', 'company-approve']);
  assert.ok(steps.every((e) => !JSON.stringify(e).includes('Sim-prep-')), 'no password in the records');
});

test('every person can sign in with the password made for them (kept in memory only, returned to the caller)', async () => {
  const conn = new Connection();
  conn.configure({ serverUrl: url });
  const api = (m, p, b) => conn.api(m, p, b);
  for (const p of team) {
    assert.equal(out.passwords.get(p.email), passwords.get(p.email));
    const r = await login(api, { email: p.email, password: out.passwords.get(p.email) }, { minN: kdf.minN });
    assert.equal(r.user.email, p.email);
  }
  assert.ok(!out.passwords.has(OPERATOR.email), 'the persons map holds persons only');
  assert.equal(typeof out.operatorPassword, 'string', 'the operator password is returned apart (kept in memory by the runner)');
});

test('a solo scene is prepared the same way: operator, the setter as the company admin, the company workspace, no channel', async () => {
  const { srv: solo, url: soloUrl } = await startServer();
  const [only] = people(['Annelie Vogt']);
  const r = await prepareCompany({ serverUrl: soloUrl, setter: only, others: [], kdf });
  const s = companyState(solo.db);
  assert.equal(s.operator.email, OPERATOR.email);
  const u = s.users.find((x) => x.email === only.email);
  assert.equal(u.status, 'active');
  assert.equal(u.orgAdmin, 1);
  assert.deepEqual(s.homeMembers, [u.id]);
  assert.equal(r.homeSpaceId, s.homeSpaceId);
  assert.equal(s.channels, 0);
  assert.deepEqual([...r.passwords.keys()], [only.email]);
});

// ---- reuse of a prepared server (a shared --server across runs, or a resumed run): review I1
import { ensurePeople, serverPlan, markPrepared, credentialsFor, forgetCredentials } from '../scripts/sim/prepare.mjs';
import { mkdtempSync, existsSync, readFileSync as readFile } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as pjoin } from 'node:path';

test('serverPlan: an empty server is prepared fresh; a server whose preparation did not finish is never reused; a marked one is reused', async () => {
  const dir = mkdtempSync(pjoin(tmpdir(), 'sim-plan-'));
  const marker = pjoin(dir, 'sim-prepared.json');
  const { srv: s1, url: u1 } = await startServer();
  assert.equal(serverPlan(s1.db, marker), 'fresh');
  const [one] = people(['Ida Berg']);
  await prepareCompany({ serverUrl: u1, setter: one, others: [], kdf });
  assert.throws(() => serverPlan(s1.db, marker), /did not finish/, 'operator but no marker: a half-prepared db');
  markPrepared(marker, { operator: OPERATOR.email, homeSpaceId: 1 });
  assert.ok(existsSync(marker));
  assert.doesNotMatch(readFile(marker, 'utf8'), /Sim-|password/i, 'the marker holds no password');
  assert.equal(serverPlan(s1.db, marker), 'reuse');
});

test('ensurePeople: on a reused server a new person signs up and is approved into the company workspace with the admin kept in memory; without it they stay unprepared', async () => {
  const { srv: s2, url: u2 } = await startServer();
  const [a, b, c] = people(['Ola Nord', 'Per Vik', 'Siv Lund']);
  const cred = credentialsFor('test-db-1');
  const first = await prepareCompany({ serverUrl: u2, setter: a, others: [b], kdf });
  cred.set(OPERATOR.email, first.operatorPassword);
  for (const [e, pw] of first.passwords) cred.set(e, pw);
  const steps2 = [];
  const r = await ensurePeople({ serverUrl: u2, db: s2.db, people: [a, b, c], credentials: cred, kdf, onEvent: (e) => steps2.push(e) });
  assert.deepEqual(r.unprepared, []);
  assert.deepEqual(r.added, [c.email]);
  assert.ok(cred.has(c.email), 'the new password is kept in memory for the window sign-in');
  const st = companyState(s2.db);
  const cu = st.users.find((u) => u.email === c.email);
  assert.equal(cu.status, 'active');
  assert.ok(st.homeMembers.includes(cu.id));
  assert.deepEqual(steps2.map((e) => e.kind), ['company-approve']);
  // Without the company admin's sign-in (another process), a missing person cannot be approved: unprepared, never a silent pass.
  forgetCredentials('test-db-1');
  const [d] = people(['Tor Ek']);
  const r2 = await ensurePeople({ serverUrl: u2, db: s2.db, people: [a, d], credentials: credentialsFor('test-db-1'), kdf });
  assert.deepEqual(r2.unprepared.map((x) => x.email), [d.email]);
  assert.match(r2.unprepared[0].why, /company admin/);
});

test('isCompanyAdmin: the prepared setter is the company admin; an approved colleague is not', async () => {
  const { isCompanyAdmin } = await import('../scripts/sim/prepare.mjs');
  const { srv: s3, url: u3 } = await startServer();
  const [a, b] = people(['Una Hed', 'Vik Sol']);
  await prepareCompany({ serverUrl: u3, setter: a, others: [b], kdf });
  assert.equal(isCompanyAdmin(s3.db, a.email), true);
  assert.equal(isCompanyAdmin(s3.db, b.email), false);
  assert.equal(isCompanyAdmin(s3.db, 'nobody@example.com'), false);
});
