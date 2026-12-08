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
  assert.ok(!out.passwords.has(OPERATOR.email), 'the operator password is not handed out');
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
