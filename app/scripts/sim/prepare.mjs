// Flow simulator: the preparation step (runs before any persona acts).
// A scene starts in a company that has already signed up, set up the way the real service sets one up: the service has its own operator
// (an app admin account that is not a persona), the scene's setter signed up first with the company domain and was approved by the operator
// (so the setter is the company admin), the setter made the company default workspace, and the other people of the scene signed up and were
// approved by the setter into it. Channels are not made and nobody is invited to one: that is what the run measures.
// Every step goes through the room server's API exactly as the app sends it (the app's own sign-up and sign-in code, core/account.mjs, and
// the same request bodies as the app's approve controls and the company workspace dialog). Passwords are made here, kept in memory only and
// handed back to the runner, which signs each window in with them; they are never written.
import { randomBytes } from 'node:crypto';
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
 * Returns { operator: { id, email }, setterId, ids: Map(email → id), homeSpaceId, passwords: Map(email → password) } (persons only).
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
  return { operator: { id: op.id, email: OPERATOR.email }, setterId: s.id, ids, homeSpaceId, passwords };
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
