// 로그인 전 화면을 실제 Electron 창에서 찍습니다(임시 서버·임시 프로필, 로그인하지 않은 채로).
// macOS 에서 npm run build 뒤에 실행합니다.
//   node scripts/ui-shot-auth.mjs --scenes scenes.json --out ./shots [--only a,b] [--server-options '{...}'] [--lang ko|en] [--audit]
//   --lang: 로그인 전 언어(config.json 의 lastLanguage 로 첫 그리기부터). --audit: 장면마다 검사해 <out>/audit.json 에 씀(ui-shot.mjs 와 같음). 장면 칸 "runner": "auth" 가 있는 것만 찍는 쪽은 --runner-auth 1(통합 장면 파일용).
// 장면 파일은 ui-shot.mjs 와 같은 모양이고, 단계는 같은 것에 아래가 더해집니다.
//   { "auth": { "mode": "waiting", "error": {"message":"..."} } }   로그인 화면의 상태를 직접 지정(React 상태 훅 이름: 아래 AUTH_STATE)
//   { "seed": [ { "email": "...", "name": "...", "password": "...", "approve": true } ] }  서버에 계정을 미리 만든 뒤 화면을 새로 고침
//   { "stopServer": true }                         서버를 끔(연결 오류 화면용)
// 장면 사이에는 로그인 화면이 새로 떠 있도록 화면을 다시 불러옵니다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness } from './electronHarness.mjs';
import { auditExpr, localize } from './shotLang.mjs';

const args = process.argv.slice(2);
const opt = { scenes: '', out: '', only: '', 'server-options': '', lang: '', audit: false, 'runner-auth': '' };
for (let i = 0; i < args.length; i++) { if (args[i] === '--audit') opt.audit = true; else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i]; }
if (!opt.scenes || !opt.out) { console.error('사용법: node scripts/ui-shot-auth.mjs --scenes <장면.json> --out <폴더> [--only 이름,이름]'); process.exit(2); }
const scenes = JSON.parse(await readFile(resolve(opt.scenes), 'utf8'));
const only = opt.only ? new Set(opt.only.split(',')) : null;
const picked = scenes.filter((scene) => (!opt['runner-auth'] || scene.runner === 'auth') && (!only || only.has(scene.name)));
await mkdir(resolve(opt.out), { recursive: true });
const SETTLE = 450;
// 임시 서버는 운영과 같게: 가입 인증번호와 비밀번호 재설정을 켜고, 이메일은 보내지 않는 가짜 발송부를 씁니다.
const FAKE_MAILER = { transport: 'fake', send: async () => {} };
const h = await createHarness({ prefix: 'ohabout-auth-shot-', lang: opt.lang, serverOptions: { signupCode: true, accountRecoveryEnabled: true, mailer: FAKE_MAILER, ...(opt['server-options'] ? JSON.parse(opt['server-options']) : {}) } });

// Auth 컴포넌트의 useState 이름을 선언 순서대로. 리액트 파이버에서 훅 목록을 찾아 값을 바꿉니다(제품 코드에는 시험용 길이 없음).
const AUTH_STATE = ['mode', 'signupPolicy', 'pwMin', 'needCode', 'canRecover', 'notMe', 'trustedDeviceRecovery', 'codeBy', 'code', 'codeSent', 'fixing', 'resendAt', 'now', 'resent', 'sending', 'waitInfo', 'form', 'busy', 'error', 'showPw', 'rejected', 'keep', 'recScene', 'locked'];
// 예전 장면 칸 이름을 지금 상태로 옮김: approval(참/거짓) → signupPolicy('approval'|'open'). 없어진 상태(waitSince·forgot·adoptError·resetInfo)와 다른 부품으로 옮긴 상태(newPw·newPw2)는 건너뜀.
const authPatch = (patch) => Object.fromEntries(Object.entries(patch).flatMap(([k, v]) => (k === 'approval' ? [['signupPolicy', v ? 'approval' : 'open']] : ['waitSince', 'forgot', 'adoptError', 'resetInfo', 'newPw', 'newPw2'].includes(k) ? [] : [[k, v]])));
const SET_AUTH = (raw) => { const patch = authPatch(raw); return `(() => {
  const names = ${JSON.stringify(AUTH_STATE)};
  const root = document.querySelector('.auth'); if (!root) return 'no .auth';
  const key = Object.keys(root).find((k) => k.startsWith('__reactFiber$')); let f = root[key];
  const count = (fb) => { let n = 0; for (let s = fb.memoizedState; s; s = s.next) if (s.queue && s.queue.dispatch) n++; return n; };
  while (f && !(typeof f.type === 'function' && f.memoizedState && count(f) >= names.length)) f = f.return;
  if (!f) return 'no Auth fiber';
  const hooks = []; for (let s = f.memoizedState; s; s = s.next) if (s.queue && s.queue.dispatch) hooks.push(s);
  const patch = ${JSON.stringify(patch)};
  // 대표 값 확인: 훅 순서가 어긋났으면(상태를 더하거나 뺐으면) 엉뚱한 칸을 바꾸지 않고 멈춥니다.
  const val = (n) => hooks[names.indexOf(n)]?.memoizedState;
  if (typeof val('mode') !== 'string' || typeof val('form') !== 'object' || typeof val('showPw') !== 'boolean' || typeof val('keep') !== 'boolean' || typeof val('pwMin') !== 'number') return 'Auth 상태 순서가 달라요(AUTH_STATE 를 고쳐 주세요)';
  for (const [k, v] of Object.entries(patch)) { const i = names.indexOf(k); if (i < 0 || !hooks[i]) return 'unknown ' + k; hooks[i].queue.dispatch(typeof v === 'object' && v && v.__merge ? (old) => ({ ...old, ...v.__merge }) : typeof v === 'object' && v && v.__future ? Date.now() + v.__future : typeof v === 'object' && v && v.__lock ? { until: Date.now() + v.__lock, span: 600000, email: v.email || 'me@example.com' } : typeof v === 'object' && v && v.__tomorrow ? (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(v.__tomorrow[0], v.__tomorrow[1], 0, 0); return { ...v.info, expiresAt: d.toISOString() }; })() : v); }
  return 'ok';
})()`; };

// 이 Mac에 로그인해 둔 다른 계정 목록(SavedAccounts 의 useState 하나)을 직접 채웁니다.
const SET_SAVED = (list) => `(() => {
  const root = document.querySelector('.auth'); const key = Object.keys(root).find((k) => k.startsWith('__reactFiber$'));
  const stack = [root[key]];
  while (stack.length) {
    const f = stack.pop(); if (!f) continue;
    if (typeof f.type === 'function' && f.memoizedState && f.memoizedState.queue && Array.isArray(f.memoizedState.memoizedState) && f.memoizedState.memoizedState.length === 0) { f.memoizedState.queue.dispatch(${JSON.stringify(list)}); return 'ok'; }
    if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child);
  }
  return 'no SavedAccounts';
})()`;
// 비밀번호 재설정 화면의 useState 를 이름으로 채웁니다. 차례는 PasswordRecovery → useRecovery → useDeviceRecovery(첫 상태를 device 로 부름)
const REC_STATE = ['showPw', 'acked', 'stage', 'email', 'sentTo', 'code', 'password', 'busy', 'problem', 'emailBad', 'codeBad', 'passwordBad', 'resent', 'blocked', 'again', 'told', 'ask', 'resendAt', 'device', 'bare', 'offline', 'until', 'live'];
const SET_REC = (patch) => `(() => {
  const names = ${JSON.stringify(REC_STATE)};
  const root = document.querySelector('.auth'); const key = Object.keys(root).find((k) => k.startsWith('__reactFiber$'));
  const count = (fb) => { let n = 0; for (let s = fb.memoizedState; s; s = s.next) if (s.queue && s.queue.dispatch) n++; return n; };
  const stack = [root[key]]; let hit = null;
  while (stack.length && !hit) { const f = stack.pop(); if (!f) continue; if (typeof f.type === 'function' && f.memoizedState && count(f) >= names.length) hit = f; if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child); }
  if (!hit) return 'no PasswordRecovery';
  const hooks = []; for (let s = hit.memoizedState; s; s = s.next) if (s.queue && s.queue.dispatch) hooks.push(s);
  const rv = (n) => hooks[names.indexOf(n)]?.memoizedState;
  if (typeof rv('stage') !== 'string' || typeof rv('codeBad') !== 'boolean' || typeof rv('resendAt') !== 'number' || typeof rv('device') !== 'string' || typeof rv('until') !== 'number') return 'PasswordRecovery 상태 순서가 달라요(REC_STATE 를 고쳐 주세요)';
  for (const [k, v] of Object.entries(${JSON.stringify(patch)})) { const i = names.indexOf(k); if (i < 0) return 'unknown ' + k; hooks[i].queue.dispatch(typeof v === 'object' && v && v.__future ? Date.now() + v.__future : typeof v === 'object' && v && v.__lock ? { until: Date.now() + v.__lock, span: 600000 } : v); }
  return 'ok';
})()`;
// App 의 맨 앞 상태(시작·연결 시도·설정·계정·안내 글)를 이름으로 채웁니다. 이것들은 App 함수의 맨 처음 useState 들이에요.
const APP_STATE = ['boot', 'loginUnread', 'connectTries', 'config', 'user', 'switchingAccount', 'authNotice', 'sealedLogin', 'deletionOpen', 'invitePending'];
const SET_APP = (patch) => `(() => {
  const names = ${JSON.stringify(APP_STATE)};
  const host = document.getElementById('root'); const key = Object.keys(host).find((k) => k.startsWith('__reactContainer$')); if (!key) return 'no react root';
  const stack = [host[key]]; let hit = null;
  while (stack.length && !hit) {
    const f = stack.pop(); if (!f) continue;
    if (typeof f.type === 'function' && f.memoizedState) { const hs = []; for (let s = f.memoizedState; s && hs.length < names.length; s = s.next) if (s.queue && s.queue.dispatch) hs.push(s);
      const at = (n) => hs[names.indexOf(n)].memoizedState;
      if (hs.length === names.length && ['loading', 'ready', 'offline'].includes(at('boot')) && typeof at('connectTries') === 'number' && typeof at('config') === 'object' && typeof at('authNotice') === 'string') hit = hs; }
    if (f.sibling) stack.push(f.sibling); if (f.child) stack.push(f.child);
  }
  if (!hit) return 'App 의 앞 상태를 찾지 못했어요(APP_STATE 를 고쳐 주세요)';
  for (const [k, v] of Object.entries(${JSON.stringify(patch)})) { const i = names.indexOf(k); if (i < 0) return 'unknown ' + k; hit[i].queue.dispatch(typeof v === 'object' && v && v.__merge ? (old) => ({ ...old, ...v.__merge }) : v); }
  return 'ok';
})()`;
const stepsRun = async (ui, list) => {
  for (const step of list) {
    if (step.click) await ui.click(step.click, step.scope);
    else if (step.clickCss) await ui.clickCss(step.clickCss);
    else if (step.fill) await ui.fill(step.fill[0], step.fill[1]);
    else if (step.key) await ui.key(step.key, step.key.length === 1 ? 'Key' + step.key.toUpperCase() : step.key, { Escape: 27, Enter: 13, Tab: 9 }[step.key] || 0);
    else if (step.eval) await ui.read(step.eval);
    else if (step.has) await ui.has(step.has);
    else if (step.wait) await delay(step.wait);
    else if (step.auth) { const r = await ui.read(SET_AUTH(localize(step.auth, opt.lang || 'ko'))); if (r !== 'ok') throw new Error('auth 상태 지정 실패: ' + r); }
    else if (step.app) { const r = await ui.read(SET_APP(localize(step.app, opt.lang || 'ko'))); if (r !== 'ok') throw new Error('App 상태 지정 실패: ' + r); }
    else if (step.rec) { const r = await ui.read(SET_REC(localize(step.rec, opt.lang || 'ko'))); if (r !== 'ok') throw new Error('재설정 상태 지정 실패: ' + r); }
    else if (step.savedAccounts) { const r = await ui.read(SET_SAVED(localize(step.savedAccounts, opt.lang || 'ko'))); if (r !== 'ok') throw new Error('저장된 계정 지정 실패: ' + r); }
    else if (step.stopServer) await h.stopServer();
    else throw new Error('알 수 없는 단계: ' + JSON.stringify(step));
    await delay(step.settle ?? SETTLE);
  }
};
const reload = async (ui) => { await ui.call('Page.reload'); await delay(1200); await ui.has('.auth', 20000).catch(() => {}); await delay(SETTLE); };

try {
  await h.writeFakes();
  await h.startServer();
  const ui = await h.openClient('main', { fillMode: 'replace', firstLine: true, cdpTimeout: 60000 });
  await ui.has('.auth', 30000);
  const targets = await (await fetch(`http://127.0.0.1:${ui.port}/json`)).json();
  const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const audit = {};
  for (const scene of picked) {
    const [width, height] = scene.size || [1176, 744];
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scene.theme === 'dark' ? 'dark' : 'light' }] });
    if (!h.server) { await h.startServer(); }
    await reload(ui);
    await stepsRun(ui, scene.steps || []);
    if (!scene.quick) await delay(SETTLE); // quick: 마지막 단계가 곧 바뀌는 상태(승인 기다림 확인은 1초 뒤)라 바로 찍음
    const file = join(resolve(opt.out), `${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}.png`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(file, Buffer.from(shot.result.data, 'base64'));
    console.log('저장:', file);
    if (opt.audit && scene.audit !== false) audit[`${scene.name}.${scene.theme === 'dark' ? 'dark' : 'light'}`] = await ui.read(auditExpr({ lang: opt.lang || 'ko' })).catch((e) => ({ error: String(e.message || e) }));
  }
  if (opt.audit) await writeFile(join(resolve(opt.out), 'audit.json'), JSON.stringify({ ...(await readFile(join(resolve(opt.out), 'audit.json'), 'utf8').then(JSON.parse, () => ({}))), ...audit }, null, 1));
} finally {
  await h.cleanup();
}
