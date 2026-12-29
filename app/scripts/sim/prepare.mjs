// Flow simulator: the preparation step (runs before any persona acts).
// A scene starts in a company that has already signed up, set up the way the real service sets one up: the service has its own operator
// (an app admin account that is not a persona), the scene's setter signed up first with the company domain and was approved by the operator
// (so the setter is the company admin), the setter made the company default workspace, and the other people of the scene signed up and were
// approved by the setter into it. Channels are not made and nobody is invited to one: that is what the run measures.
// Every step goes through the room server's API exactly as the app sends it (the app's own sign-up and sign-in code, core/account.mjs, and
// the same request bodies as the app's approve controls and the company workspace dialog). Passwords are made here, kept in memory only and
// handed back to the runner, which signs each window in with them; they are never written.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { signup, login } from '../../core/account.mjs';
import { Connection } from '../../core/connection.mjs';
import { KDF_N } from '../../core/e2ee.mjs';

export const PERSONA_DOMAIN = 'example.com'; // the scene's company (run.mjs EMAIL_DOMAIN)
export const OPERATOR_DOMAIN = 'example.org'; // the service's own domain: a made-up example domain apart from the company
export const OPERATOR = Object.freeze({ name: 'Service Operator', title: 'Operator', email: `operator@${OPERATOR_DOMAIN}` });
export const SERVER_DOMAINS = `${PERSONA_DOMAIN},${OPERATOR_DOMAIN}`; // the sim server's allowed sign-up domains
export const WORKSPACE_NAME = 'Example Co.'; // the company default workspace (scenarios carry no company name)

/** A fresh strong password (memory only). */
export const newPassword = () => `Sim-${randomBytes(18).toString('base64url')}-9a`;

/**
 * Prepares the company on the server at serverUrl. setter/others: { name, email, title }. password(email) makes each password (default:
 * newPassword). kdf: { N, minN } (tests only; the default is the app's). onEvent(e): each step, without passwords.
 * Returns { operator: { id, email }, operatorPassword, setterId, ids: Map(email → id), homeSpaceId, passwords: Map(email → password) }
 * (passwords: persons only; the operator's is apart, for the runner's memory-only vault).
 */
export async function prepareCompany({ serverUrl, setter, others = [], workspace = WORKSPACE_NAME, password = newPassword, kdf = {}, onEvent = () => {} }) {
  const N = kdf.N ?? KDF_N;
  const minN = kdf.minN ?? KDF_N;
  const conn = new Connection();
  conn.configure({ serverUrl });
  const api = (method, path, body, token) => conn.api(method, path, body, token ? { token } : {});
  const passwords = new Map();
  const ids = new Map();
  const join = async (p) => {
    const pw = password(p.email);
    const r = await signup((m, path, body) => api(m, path, body), { email: p.email, name: p.name, title: String(p.title || '').slice(0, 30), password: pw }, { N });
    return { pw, id: r.user.id, status: r.user.status };
  };
  const signIn = async (email, pw) => (await login((m, path, body) => api(m, path, body), { email, password: pw }, { minN })).token;

  // 1. The operator: the first account of the server (the app admin).
  const op = await join(OPERATOR);
  if (op.status !== 'active') throw new Error('the server already had accounts: the operator must be its first account');
  onEvent({ kind: 'operator-account', email: OPERATOR.email, userId: op.id });
  const opToken = await signIn(OPERATOR.email, op.pw);

  // 2. The setter signs up first with the company domain; the operator approves that first sign-up (the app's approve control: list, then
  //    POST {status:'active'}), which makes the setter the company admin. The operator does nothing else.
  const s = await join(setter);
  passwords.set(setter.email, s.pw);
  ids.set(setter.email, s.id);
  const listed = (await api('GET', '/api/admin/users', undefined, opToken)).users.find((u) => u.id === s.id);
  if (!listed || listed.status !== 'pending' || !listed.orgAdminCandidate) throw new Error('the setter is not the first sign-up of the company');
  await api('POST', `/api/admin/users/${s.id}`, { status: 'active' }, opToken);
  onEvent({ kind: 'operator-approve', userId: s.id, email: setter.email, name: setter.name });
  await api('POST', '/api/logout', undefined, opToken).catch(() => {});

  // 3. The setter (now the company admin) makes the company default workspace (the app's dialog: PUT /api/org/home {name}).
  const setterToken = await signIn(setter.email, s.pw);
  const home = await api('PUT', '/api/org/home', { name: workspace }, setterToken);
  const homeSpaceId = home?.homeSpace?.id ?? home?.space?.id ?? null;
  onEvent({ kind: 'company-workspace', userId: s.id, spaceId: homeSpaceId, name: workspace });

  // 4. The others sign up; the company admin approves each from the company's waiting list (PATCH {status:'active'}).
  for (const p of others) {
    const o = await join(p);
    passwords.set(p.email, o.pw);
    ids.set(p.email, o.id);
    const waiting = (await api('GET', '/api/org/pending', undefined, setterToken)).users || [];
    if (!waiting.some((u) => u.id === o.id)) throw new Error(`${p.name} is not waiting for the company admin`);
    await api('PATCH', `/api/org/users/${o.id}`, { status: 'active' }, setterToken);
    onEvent({ kind: 'company-approve', userId: o.id, email: p.email, name: p.name, by: s.id });
  }
  await api('POST', '/api/logout', undefined, setterToken).catch(() => {});
  return { operator: { id: op.id, email: OPERATOR.email }, operatorPassword: op.pw, setterId: s.id, ids, homeSpaceId, passwords };
}

/** True when email is the active company admin (org_admin 1) on this server. */
export function isCompanyAdmin(db, email) {
  return companyState(db).users.some((u) => u.email === email && u.status === 'active' && u.orgAdmin === 1);
}

// ---- Reusing a prepared server (a shared --server across runs, a resumed run).
// Passwords live in this process only: a vault per server db, so the steps of one series (one process) can sign a new profile in and
// approve a person who joins later. Another process has no vault: a person it cannot prepare stays unprepared (never a silent pass).
const vaults = new Map();
/** The memory-only password vault for one server (key: its db path). Map(email → password). */
export function credentialsFor(key) {
  if (!vaults.has(key)) vaults.set(key, new Map());
  return vaults.get(key);
}
/** Drops a server's vault (tests; the runner keeps it for the process). */
export function forgetCredentials(key) { vaults.delete(key); }

/**
 * Whether the server is prepared fresh or reused. 'fresh': no account at all. 'reuse': the preparation finished (markerFile exists).
 * Anything else (accounts but no marker: a preparation that failed half-way, or a db made some other way) is refused, never reused.
 */
export function serverPlan(db, markerFile) {
  const n = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  if (n === 0) return 'fresh';
  if (existsSync(markerFile)) return 'reuse';
  throw new Error(`the server db has accounts but its preparation did not finish (no ${markerFile}): use a new --server folder`);
}
/** Marks the server prepared (after prepareCompany finished). info: ids and names only, never a password. */
export function markPrepared(markerFile, info = {}) {
  const { operator, setter, homeSpaceId, at = new Date().toISOString() } = info;
  writeFileSync(markerFile, JSON.stringify({ operator, setter, homeSpaceId, at }, null, 2) + '\n');
}

/**
 * On a reused server, makes sure every person of the scene has an active account in the company workspace, through the same API as
 * prepareCompany: a person with no account signs up and the company admin approves them from the waiting list (with the admin's password
 * from credentials); a person still waiting is approved the same way. New passwords go into credentials (memory only).
 * Returns { added: [email], unprepared: [{ person, email, why }] }; the runner leaves an unprepared person's run unchecked.
 */
export async function ensurePeople({ serverUrl, db, people, credentials, domain = PERSONA_DOMAIN, password = newPassword, kdf = {}, onEvent = () => {} }) {
  const N = kdf.N ?? KDF_N;
  const minN = kdf.minN ?? KDF_N;
  const conn = new Connection();
  conn.configure({ serverUrl });
  const api = (method, path, body, token) => conn.api(method, path, body, token ? { token } : {});
  const added = [];
  const unprepared = [];
  const state = () => companyState(db, { domain });
  let st = state();
  const admin = st.users.find((u) => u.orgAdmin === 1 && u.status === 'active') || null;
  let adminToken = null;
  const adminSignIn = async () => {
    if (adminToken) return adminToken;
    const pw = admin && credentials.get(admin.email);
    if (!pw) return null;
    adminToken = (await login((m, path, body) => api(m, path, body), { email: admin.email, password: pw }, { minN })).token;
    return adminToken;
  };
  for (const p of people) {
    const has = st.users.find((u) => u.email === p.email);
    if (has?.status === 'active') {
      if (st.homeSpaceId == null || !st.homeMembers.includes(has.id)) unprepared.push({ person: p.name, email: p.email, why: 'not in the company workspace' });
      continue;
    }
    try {
      const token = await adminSignIn();
      if (!token) { unprepared.push({ person: p.name, email: p.email, why: 'no company admin sign-in in this process to approve them' }); continue; }
      let id = has?.id;
      if (!has) {
        const pw = password(p.email);
        const r = await signup((m, path, body) => api(m, path, body), { email: p.email, name: p.name, title: String(p.title || '').slice(0, 30), password: pw }, { N });
        credentials.set(p.email, pw);
        id = r.user.id;
        added.push(p.email);
      }
      const waiting = (await api('GET', '/api/org/pending', undefined, token)).users || [];
      if (!waiting.some((u) => u.id === id)) { unprepared.push({ person: p.name, email: p.email, why: 'not waiting for the company admin' }); continue; }
      await api('PATCH', `/api/org/users/${id}`, { status: 'active' }, token);
      onEvent({ kind: 'company-approve', userId: id, email: p.email, name: p.name, by: admin.id });
      st = state();
      if (!st.homeMembers.includes(id)) unprepared.push({ person: p.name, email: p.email, why: 'not in the company workspace' });
    } catch (e) {
      unprepared.push({ person: p.name, email: p.email, why: String(e?.message || e).replace(/Sim-[\w-]+/g, '<password>').slice(0, 160) });
    }
  }
  if (adminToken) await api('POST', '/api/logout', undefined, adminToken).catch(() => {});
  return { added, unprepared };
}

/**
 * What the server db holds about the company (runner and tests only): the operator, every account, the company workspace and its members,
 * the number of channels (non-DM rooms), and the approval records.
 */
export function companyState(db, { domain = PERSONA_DOMAIN } = {}) {
  const users = db.prepare('SELECT id, email, name, status, is_admin, org_admin FROM users ORDER BY id').all()
    .map((u) => ({ id: u.id, email: u.email, name: u.name, status: u.status, isAdmin: !!u.is_admin, orgAdmin: u.org_admin }));
  const op = users.find((u) => u.email === OPERATOR.email) || null;
  const homeSpaceId = db.prepare('SELECT home_space FROM org_settings WHERE domain = ?').get(domain)?.home_space ?? null;
  const homeMembers = homeSpaceId == null ? [] : db.prepare(`SELECT sm.user_id AS id FROM space_members sm JOIN users u ON u.id = sm.user_id
    WHERE sm.space_id = ? AND u.status = 'active' ORDER BY sm.user_id`).all(homeSpaceId).map((r) => r.id);
  const channels = db.prepare("SELECT COUNT(*) AS n FROM rooms WHERE kind != 'dm'").get().n;
  const audit = db.prepare("SELECT actor_id AS actor, action, target_id AS target FROM audit WHERE action IN ('user.approve', 'org.approve') ORDER BY id").all();
  return { operator: op, users, homeSpaceId, homeMembers, channels, audit };
}
