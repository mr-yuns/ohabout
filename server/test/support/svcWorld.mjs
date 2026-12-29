// 가짜 GitHub·GitLab·Jira·Slack 을 붙인 서버 하나(진짜 서비스에는 연결하지 않아요). 바깥 서비스의 답을 늦춰(hold) 그 사이에 지우거나 끊는 시험이 함께 써요.
//   people: 첫 사람(boss)이 관리자, gone 이 봇 주인. ok(): 200 이 아니면 던져요. logs: 운영자 로그(경고·오류) 줄들
import crypto from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../../src/server.js';
import { createGithubProvider } from '../../src/connectors/github.js';
import { createGitlabProvider } from '../../src/connectors/gitlab.js';
import { createJiraProvider } from '../../src/connectors/jira.js';
import { createSlackProvider } from '../../src/connectors/slack.js';
import { createGoogleProviders } from '../../src/connectors/google.js';
import { createFakeGithub } from './fakeGithub.js';
import { createFakeGitlab } from './fakeGitlab.js';
import { createFakeJira } from './fakeJira.js';
import { createFakeSlack } from './fakeSlack.js';
import { appClient } from './client.js';
import { createBrowser } from './browser.js';

export const DEVICE = 'mac-a';
export const PUBLIC = 'https://ohabout.example.com';
export const PAT = 'glpat-gone-token-000000001';
export const JIRA_TOKEN = 'ATATT3xFfGF0-cloud-token-0001';
const PEOPLE = [['boss', '박관리'], ['gone', '김떠남']];
const unhtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const hmac = (secret, body) => `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;

export async function svcWorld() {
  const w = { T: {}, ID: {}, now: Date.now(), dir: mkdtempSync(join(tmpdir(), 'svc-world-')), logs: [] };
  const saved = console.error;
  console.error = (...a) => { w.logs.push(a.join(' ')); };
  w.gh = createFakeGithub({ now: () => w.now, publicBase: PUBLIC });
  w.gl = createFakeGitlab({ publicBase: PUBLIC });
  w.jr = createFakeJira({ publicBase: PUBLIC });
  w.sl = createFakeSlack({ publicBase: PUBLIC, now: () => w.now });
  const fakes = [w.gh, w.gl, w.jr, w.sl];
  const [ghUrl, glUrl, jrUrl, slUrl] = await Promise.all(fakes.map((f) => f.listen()));
  w.gl.addToken(PAT, { user: 11 });
  w.jr.cloudAuth('gone@example.com', JIRA_TOKEN, 'acc-kim', true);
  const opts = { outGapMs: 0, recheckMs: [], waitAfterMs: 60e3, allowLocal: true };
  const providers = [createGithubProvider(opts), createGitlabProvider(opts), createJiraProvider(opts), createSlackProvider({ apiUrl: `${slUrl}/api`, authorizeUrl: `${slUrl}/oauth/v2/authorize`, outGapMs: 0, waitAfterMs: 60e3 })];
  w.srv = createRoomServer({ dbPath: join(w.dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off', backupDir: '',
    publicUrl: PUBLIC, svcProviders: [...providers, ...createGoogleProviders()], clock: () => w.now, svcTickMs: 3600e3 });
  await new Promise((r) => w.srv.server.listen(0, '127.0.0.1', r));
  w.base = `http://127.0.0.1:${w.srv.server.address().port}`;
  for (const f of fakes) f.st.realBase = w.base;
  w.call = appClient(async (method, path, body, token) => {
    const res = await fetch(w.base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  });
  w.ask = (method, path, body, who = 'gone') => w.call(method, path, body, who ? w.T[who] : null);
  w.ok = async (...a) => { const r = await w.ask(...a); if (r.status !== 200) throw new Error(`${a[0]} ${a[1]} ${r.status} ${JSON.stringify(r.error)}`); return r; };
  for (const [k, name] of PEOPLE) {
    await w.call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
    if (w.T.boss) { const u = (await w.ok('GET', '/api/admin/users', null, 'boss')).users.find((x) => x.email === `${k}@example.com`); await w.ok('POST', `/api/admin/users/${u.id}`, { status: 'active' }, 'boss'); }
    w.T[k] = (await w.ok('POST', '/api/login', { email: `${k}@example.com`, password: `password-${k}-1` }, null)).token;
  }
  for (const u of (await w.ok('GET', '/api/users?q=', null, 'boss')).users) w.ID[u.email.split('@')[0]] = u.id;
  w.browser = createBrowser([[() => PUBLIC, () => w.base]]);

  w.idle = async () => { for (let n = 0; n < 2; n += 1) { for (const p of providers) await p.idle?.(); await new Promise((r) => setTimeout(r, 25)); } };
  w.rows = (sql, ...a) => w.srv.db.prepare(sql).all(...a).map((r) => ({ ...r }));
  /** 가짜 서비스의 답을 붙잡아요 → { hit: 붙잡힌 요청이 왔는지, free() } */
  w.hold = (fake, match, { after = false } = {}) => {
    let free;
    const one = { match: { test: (s) => { const yes = match.test(s); if (yes) one.hits += 1; return yes; } }, hits: 0, after, until: new Promise((r) => { free = r; }) };
    fake.st.holds.push(one);
    return { came: async () => { for (let n = 0; n < 400 && !one.hits; n += 1) await new Promise((r) => setTimeout(r, 5)); if (!one.hits) throw new Error(`오지 않은 요청: ${match}`); if (after) await new Promise((r) => setTimeout(r, 30)); },
      free: () => { fake.st.holds.splice(fake.st.holds.indexOf(one), 1); free(); } };
  };
  /** 관리자가 GitHub 앱을 만들고 봇 주인이 설치해요 → 설치 번호 */
  w.github = async () => {
    const m = await w.ok('POST', '/api/svc-connect/github/manifest', { name: 'ohabout · acme', baseUrl: ghUrl }, 'boss');
    const pg = await w.browser.browse(m.url);
    await w.browser.browse(unhtml(/action="([^"]+)"/.exec(pg.text)[1]), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ manifest: unhtml(/name="manifest" value="([^"]+)"/.exec(pg.text)[1]) }).toString() });
    w.ID.gh = (await w.ok('GET', '/api/svc-connect/github', null, 'boss')).app.id;
    w.gh.st.installAs = 101;
    await w.browser.browse((await w.ok('POST', '/api/svc-connect/github/install', {})).url);
    return (await w.ok('GET', '/api/svc-connect/github')).installs.at(-1).installationId;
  };
  w.gitlab = async () => (await w.ok('POST', '/api/svc-connect/gitlab', { baseUrl: glUrl, token: PAT })).connection.id;
  w.jira = async () => (await w.ok('POST', '/api/svc-connect/jira', { site: jrUrl, flavor: 'cloud', email: 'gone@example.com', token: JIRA_TOKEN })).connection.id;
  w.slack = async () => (await w.ok('POST', '/api/svc-connect/slack', { token: w.sl.configToken('U0KIM') })).connection.id;
  w.urls = { gh: ghUrl, gl: glUrl, jr: jrUrl };
  w.bot = async (name, handle) => (await w.ok('POST', '/api/svc-bots', { name, handle, hostDevice: DEVICE })).bot.id;
  w.put = (bot, provider, body) => w.ok('PUT', `/api/svc-bots/${bot}/connectors/${provider}`, body);
  w.claim = async () => (await w.ok('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 1 })).items[0];
  w.apps = () => [...w.sl.st.apps.values()].filter((a) => !a.deleted).length;
  /** 직접 만든 받는 주소로 그 서비스 모양의 전달을 보내요 */
  w.toHook = async (hook, preset, body, headers = {}) => {
    const text = JSON.stringify(body);
    const sign = { github: { 'X-Hub-Signature-256': hmac(hook.secret, text), 'X-GitHub-Delivery': crypto.randomUUID() }, gitlab: { 'X-Gitlab-Token': hook.secret, 'X-Gitlab-Event-UUID': crypto.randomUUID() }, jira: { 'X-Hub-Signature': hmac(hook.secret, text) } }[preset];
    const res = await fetch(w.base + new URL(hook.url).pathname, { method: 'POST', headers: { 'Content-Type': 'application/json', ...sign, ...headers }, body: text });
    return { status: res.status, ...(await res.json()) };
  };
  w.close = async () => {
    await w.idle(); // 뒤에서 하던 정리가 다음 시험의 기록에 섞이지 않게
    for (const p of providers) p.close?.();
    await w.srv.close();
    for (const f of fakes) await f.close();
    console.error = saved;
    rmSync(w.dir, { recursive: true, force: true });
  };
  return w;
}
