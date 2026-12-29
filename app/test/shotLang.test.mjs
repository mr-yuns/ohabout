import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HANGUL, localize } from '../scripts/shotLang.mjs';

const scenes = JSON.parse(readFileSync(new URL('../scripts/shots/i18n-app-scenes.json', import.meta.url), 'utf8'));
const phoneScenes = JSON.parse(readFileSync(new URL('../../mobile/scripts/shots/i18n-phone-scenes.json', import.meta.url), 'utf8'));

test('localize: key, keys and ko/en pairs follow the shot language (including ko)', () => {
  const state = { a: { key: 'auth.login.pwMin', params: { n: 10 } }, b: { keys: ['alerts.notice.expired', 'alerts.notice.locked'] }, c: { ko: '가', en: 'A' } };
  const ko = localize(state, 'ko');
  const en = localize(state, 'en');
  assert.match(ko.a, /10/);
  assert.ok(HANGUL.test(ko.a) && HANGUL.test(ko.b) && ko.c === '가');
  assert.match(en.a, /10/);
  assert.ok(!HANGUL.test(en.a) && !HANGUL.test(en.b) && en.c === 'A');
});

test('localize: plain Korean text equal to a dictionary value still turns English, other values stay', () => {
  assert.equal(localize('x', 'en'), 'x');
  assert.notEqual(localize('이메일 또는 비밀번호가 맞지 않아요.', 'en'), '이메일 또는 비밀번호가 맞지 않아요.');
  assert.equal(localize('이메일 또는 비밀번호가 맞지 않아요.', 'ko'), '이메일 또는 비밀번호가 맞지 않아요.');
  assert.deepEqual(localize({ __merge: { email: 'me@example.com' }, pwMin: 10 }, 'en'), { __merge: { email: 'me@example.com' }, pwMin: 10 });
});

test('auth scenes: no Hangul is injected into the English auth state', () => {
  const bad = [];
  const walk = (v, where) => {
    if (typeof v === 'string') { if (HANGUL.test(v)) bad.push(`${where}: ${v}`); }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, where);
  };
  for (const sc of scenes.filter((s) => s.runner === 'auth')) {
    for (const st of sc.steps || []) for (const f of ['auth', 'app', 'rec', 'savedAccounts']) if (st[f]) walk(localize(st[f], 'en'), sc.name);
  }
  assert.deepEqual(bad, []);
});

test('phone room-search scene clicks the real button label from the dictionary', () => {
  const sc = phoneScenes.find((s) => s.name === 'm.room.find');
  const click = sc.steps.find((s) => s.scope === '.sheet-item' && s.click);
  assert.deepEqual(click.click, { key: 'mobile.search.inRoom' });
});

test('촬영 도구가 이름으로 채우는 로그인·재설정·앱 상태의 차례가 소스의 useState 차례와 같아요', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const tool = read('../scripts/ui-shot-auth.mjs');
  const listed = (name) => [...tool.match(new RegExp(`const ${name} = \\[([^\\]]*)\\]`))[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  const states = (src, start) => {
    const at = src.indexOf(start); assert.ok(at >= 0, start);
    const end = src.indexOf('\n}\n', at);
    return [...src.slice(at, end).matchAll(/^ {2}const \[(\w+), \w+\] = useState\(/gm)].map((m) => m[1]);
  };
  const auth = read('../src/components/Auth.jsx');
  assert.deepEqual(listed('AUTH_STATE'), states(auth, 'export default function Auth('));
  const steps = (path, start) => states(read(path), start).map((n) => (n === 'state' ? 'device' : n)); // useDeviceRecovery 의 첫 상태는 장면에서 device 로 불러요
  assert.deepEqual(listed('REC_STATE'), [
    ...states(auth, 'function PasswordRecovery('),
    ...steps('../src/lib/useRecovery.js', 'export function useRecovery('),
    ...steps('../src/lib/useDeviceRecovery.js', 'export function useDeviceRecovery('),
  ]);
  const app = listed('APP_STATE');
  assert.deepEqual(app, states(read('../src/App.jsx'), 'export default function App(').slice(0, app.length));
});

test('촬영 도구가 앱의 앞 상태를 찾아 이름으로 채워요(상태가 하나 늘어 자리가 밀려도)', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const tool = read('../scripts/ui-shot-auth.mjs'), app = read('../src/App.jsx');
  const at = tool.indexOf('const APP_STATE = '), build = new Function(`${tool.slice(at, tool.indexOf('})()`;', at) + 6)}\nreturn SET_APP;`)();
  const set = {}, first = app.slice(app.indexOf("  const [boot, setBoot] = useState('loading')"));
  const hooks = [...first.matchAll(/^ {2}const \[(\w+), \w+\] = useState\(([^\n]*?)\);/gm)].slice(0, 12).map(([, name, init]) => ({ memoizedState: new Function(`return (${init || 'undefined'})`)(), queue: { dispatch: (v) => { set[name] = v; } } }));
  hooks.forEach((h, i) => { h.next = hooks[i + 1] || null; });
  const host = { __reactContainer$x: { type: null, child: { type: function App() {}, memoizedState: hooks[0] } } };
  assert.equal(new Function('document', `return ${build({ boot: 'offline', connectTries: 4, authNotice: '안내' })}`)({ getElementById: () => host }), 'ok');
  assert.deepEqual(set, { boot: 'offline', connectTries: 4, authNotice: '안내' });
});
