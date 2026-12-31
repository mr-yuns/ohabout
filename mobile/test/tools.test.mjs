// 폰의 도구 화면(ui/Tools.jsx·tools.js): Mac 에 무엇을 묻고 시키는지, 상태마다 단추, 상세, 로그인 안내, Mac 이 꺼졌을 때, 목록 이어 받기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';
import { toolsApi } from '../src/ui/tools.js';

const { default: Tools, ToolDetail } = await load('ui/Tools.jsx');
const { forgetTools } = await load('ui/tools.js');

const item = (key, title, extra = {}) => ({ key, name: key, title, desc: `${title} 설명`, kind: 'plugin', category: 'dev', markets: ['claude'], hasLogo: true, addedId: '', ...extra });
const mine = (id, key, title, extra = {}) => ({ id, key, title, kind: 'plugin', desc: '', hasLogo: false, on: true, state: 'ready', error: '', update: '', version: '1.0.0', skills: 1, commands: 0, mcps: 1, tools: 0, origin: '', account: false, needs: [], ...extra });
const ITEMS = [item('figma', 'Figma', { category: 'design' }), item('github', 'GitHub'), item('notion', 'Notion'), item('pg', 'Postgres', { kind: 'mcp', category: 'data' })];

/** Mac 하나가 답하는 화면. online: Mac 이 켜져 있음 */
async function open(t, Screen, props = {}, { tools = [], online = true, answers = {} } = {}) {
  forgetTools();
  const s = await phone(t);
  const asked = [], went = [], notes = [], fns = {};
  let list = tools;
  const all = {
    catalog: () => ({ at: 1, markets: [{ id: 'claude', kind: 'claude', name: 'Claude', count: 4 }], items: ITEMS, cursor: '' }), logos: ({ keys }) => Object.fromEntries(keys.map((k) => [k, ''])), mine: () => ({ tools: list, share: [] }),
    detail: ({ key }) => ({ ...ITEMS.find((i) => i.key === key), long: '', version: '1.0.0', prompts: [], parts: [{ kind: 'mcp', name: key, desc: '', host: 'mcp.example.com', command: '' }], needs: [] }),
    add: ({ key }) => { const tool = mine('9', key, key, { state: key === 'notion' ? 'login' : 'ready' }); list = [...list, tool]; return { tool, next: key === 'notion' ? 'login' : '' }; },
    setOn: ({ id, on }) => { list = list.map((x) => (x.id === id ? { ...x, on } : x)); return { tools: list, share: [] }; }, login: () => ({ tools: list, share: [] }), setFields: () => ({ tools: list, share: [] }), ...answers,
  };
  const m = { sid: 'm1', device: 'MacBook', online };
  const remote = { mac: online ? m : null, macs: [m], listed: true, macGen: 1, on: (e, f) => { (fns[e] ||= []).push(f); }, off() {},
    request: async (op, args, sid) => { asked.push([op.slice(6), args, sid]); const f = all[op.slice(6)]; if (!f) throw Object.assign(new Error('모르는 요청'), { code: 'bad_op' }); return f(args); } };
  const room = quietRoom({ remote, epoch: 0, user: { id: 7 }, prefs: memoryPrefs() });
  const c = { room, toast: (x) => notes.push(x), back() {}, go: (...x) => went.push(x), newTask: () => went.push(['newTask']) };
  await s.open(Screen, { c, active: true, ...props });
  const settle = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); await s.run(() => new Promise((r) => { setTimeout(r, 30); })); };
  await settle();
  return { s, asked, went, notes, settle, did: (op) => asked.filter((a) => a[0] === op).map((a) => a[1]), say: async (ev, d) => { await s.run(() => { for (const f of fns[ev] || []) f(d); }); await settle(); } };
}
const press = async (v, name) => { await v.s.press(name); await v.settle(); };
const byText = (v, text) => v.s.all('button').filter((b) => b.textContent === text);

test('둘러보기: 이어진 Mac 에 묻고, 누르면 그 자리에서 추가, 줄을 누르면 상세로', async (t) => {
  const v = await open(t, Tools);
  assert.ok(v.asked.every((a) => a[2] === 'm1'), '보낼 Mac 을 정해서 물어요');
  await press(v, ko('tools.addName', { name: 'GitHub' }));
  assert.deepEqual(v.did('add'), [{ key: 'github', market: '' }]);
  await v.s.press(ko('tools.openName', { name: 'Notion' }));
  assert.deepEqual(v.went, [['tool', { key: 'notion' }]]);
});

test('로그인이 필요한 도구: 추가하면 연결 시트, [로그인]은 Mac 에 시키고 짧게 알려요. 끝나면 소식으로 바뀌어요', async (t) => {
  const v = await open(t, Tools);
  await press(v, ko('tools.addName', { name: 'Notion' }));
  assert.match(v.s.text(), new RegExp(ko('tools.connect.sub')));
  await v.s.run(() => v.s.propsOf(byText(v, ko('tools.login')).at(-1)).onClick()); await v.settle();
  assert.deepEqual([v.did('login'), v.notes], [[{ id: '9' }], [ko('tools.connect.phone')]]);
  await press(v, ko('tools.mine'));
  assert.equal(v.s.all('[role="switch"]').length, 0);
  await v.say('tools', { mac: 'm1', mine: { tools: [mine('9', 'notion', 'Notion', { account: true })], share: [] } });
  assert.equal(v.s.all('[role="switch"]').length, 1);
});

test('내 도구: 상태에 맞는 단추, 켜고 끄기', async (t) => {
  const v = await open(t, Tools, {}, { tools: [mine('1', 'figma', 'Figma'), mine('2', 'github', 'GitHub', { state: 'login' }), mine('3', 'pg', 'Postgres', { kind: 'mcp', state: 'fields', needs: [{ key: 'TOKEN', label: '접속 토큰', secret: true, value: '', required: true }] })] });
  await press(v, ko('tools.mine'));
  assert.deepEqual([byText(v, ko('tools.login')).length, byText(v, ko('tools.fields')).length, v.s.all('[role="switch"]').length], [1, 1, 1]);
  await v.s.run(() => v.s.propsOf(v.s.all('[role="switch"]')[0]).onChange({ target: { checked: false } })); await v.settle();
  assert.deepEqual(v.did('setOn'), [{ id: '1', on: false }]);
  await v.s.run(() => v.s.propsOf(byText(v, ko('tools.fields'))[0]).onClick()); await v.settle();
  assert.equal(v.s.propsOf(byText(v, ko('common.save')).at(-1)).disabled, true, '꼭 넣을 값이 비었으면 저장할 수 없어요');
  await v.s.type(v.s.all('input').at(-1), 'abc'); await v.settle();
  await v.s.run(() => v.s.propsOf(byText(v, ko('common.save')).at(-1)).onClick({ preventDefault() {}, stopPropagation() {} })); await v.settle();
  assert.deepEqual(v.did('setFields'), [{ id: '3', values: { TOKEN: 'abc' } }]);
});

test('상세: 부탁 글은 새 작업으로, 아래 [추가], 추가한 뒤에는 켜고 끄기', async (t) => {
  const v = await open(t, ToolDetail, { itemKey: 'github' });
  assert.match(v.s.text(), /mcp\.example\.com/);
  await v.s.run(() => v.s.propsOf(v.s.all('.pt-try')[0]).onClick());
  assert.deepEqual(v.went, [['newTask']]);
  await v.s.run(() => v.s.propsOf(byText(v, ko('tools.add')).at(-1)).onClick()); await v.settle();
  assert.deepEqual([v.did('add'), v.s.all('.pt-cta').length, v.s.all('[role="switch"]').length], [[{ key: 'github', market: '' }], 0, 1]);
});

test('Mac 이 꺼져 있으면 묻지 않고, 추가를 누르면 까닭만 알려요. 옛 Mac 이면 업데이트하라고 해요', async (t) => {
  const v = await open(t, Tools, {}, { online: false });
  assert.deepEqual([v.asked, v.s.all('.mac-banner').length], [[], 1]);
  await press(v, ko('tools.addName', { name: 'GitHub' }));
  assert.deepEqual([v.asked, v.notes], [[], [ko('mobile.bridge.macOffline')]]);
  await t.test('옛 Mac', async (t2) => {
    const old = () => { throw Object.assign(new Error('옛 Mac'), { code: 'bad_op' }); };
    const w = await open(t2, Tools, {}, { answers: { catalog: old, mine: old } });
    await press(w, ko('tools.mine'));
    assert.match(w.s.text(), new RegExp(ko('mobile.mac.needsUpdate').slice(0, 10)));
  });
});

test('목록이 나뉘어 오면 이어서 받고, 그사이 바뀌었으면 처음부터 다시', async () => {
  const pages = [{ at: 1, items: ['a'], cursor: '1' }, { at: 2, items: ['x'], cursor: '' }, { at: 2, items: ['a2'], cursor: '1' }, { at: 2, items: ['b2'], cursor: '' }], args = [];
  const api = toolsApi({ request: async (op, a) => { args.push(a); return pages.shift(); }, on() {} }, 'm1');
  assert.deepEqual(await api.catalog({ force: true }), { at: 2, items: ['a2', 'b2'], cursor: '' });
  assert.deepEqual(args, [{ force: true }, { cursor: '1' }, { force: false }, { cursor: '1' }]);
});

test('찾은 도구 가져오기: Mac 이 끝낼 때까지 이어서 묻고, 그동안 다른 화면의 단추도 바쁨. 일부 실패는 끝난 뒤에 알려요', async (t) => {
  let left = [{ id: 'a'.repeat(16), key: 'x', kind: 'mcp', title: 'X', desc: '', hasLogo: false, from: ['claude'] }];
  let end = null, tries = 0;
  const v = await open(t, Tools, {}, { answers: { found: () => left, import: ({ job }) => { if (!job) return { job: 'j1' }; tries += 1; if (tries === 1) throw Object.assign(new Error('잠깐'), { code: 'timeout' }); return new Promise((ok) => { end = () => { left = []; ok({ tools: [mine('1', 'x', 'X')], share: [], notice: '하나는 추가하지 못했어요' }); }; }); } } });
  const pill = () => byText(v, ko('tools.add')).at(-1);
  await v.settle();
  await v.s.run(() => { v.s.propsOf(pill()).onClick({}); }); await v.settle();
  await press(v, ko('tools.mine'));
  assert.equal(v.s.propsOf(pill()).disabled, true, '옮겨 간 화면에서도 바쁨');
  await v.s.run(() => new Promise((ok) => { setTimeout(ok, 1200); }));
  assert.deepEqual([v.notes, tries, v.s.propsOf(pill()).disabled], [[], 2, true]);
  await v.s.run(() => end()); await v.settle();
  assert.deepEqual([v.did('import'), v.notes, v.s.all('.pt-found').length], [[{ ids: ['a'.repeat(16)] }, { job: 'j1' }, { job: 'j1' }], ['하나는 추가하지 못했어요'], 0]);
});

test('다시 연결하는 동안 누른 삭제와 저장: 바로 시키고, 되지 않으면 시트가 남고 까닭을 알려요', async (t) => {
  const pg = mine('3', 'pg', 'Postgres', { kind: 'mcp', state: 'failed', needs: [{ key: 'URL', label: '주소', secret: false, value: 'a', required: true, filled: true }] });
  let no = true;
  const v = await open(t, ToolDetail, { itemKey: 'pg' }, { tools: [pg], answers: { retry: () => new Promise(() => {}), remove: () => { if (no) { no = false; throw new Error('지우지 못했어요'); } return { tools: [], share: [] }; }, setFields: () => { if (no) throw new Error('저장하지 못했어요'); return { tools: [pg], share: [] }; } } });
  await v.s.run(() => { v.s.propsOf(byText(v, ko('tools.reconnect')).at(-1)).onClick(); }); await v.settle();
  const menu = async (name) => { await press(v, ko('chat.room.more')); const row = v.s.all('button').find((b) => b.textContent === name); assert.ok(row, name); await v.s.run(() => { v.s.propsOf(row).onClick({}); }); await v.settle(); };
  const go = async (text) => { await v.s.run(() => { v.s.propsOf(byText(v, text).at(-1)).onClick({ preventDefault() {}, stopPropagation() {} }); }); await v.s.run(() => new Promise((ok) => { setTimeout(ok, 700); })); };
  await menu(ko('tools.menu.values'));
  await v.s.type(v.s.all('input').at(-1), 'b'); await v.settle();
  await go(ko('common.save'));
  assert.deepEqual([v.did('setFields').length, v.notes], [1, ['저장하지 못했어요']]);
  assert.ok(byText(v, ko('common.save')).length, '시트가 그대로');
  no = false;
  await go(ko('common.save'));
  assert.deepEqual(v.did('setFields'), [{ id: '3', values: { URL: 'b' } }, { id: '3', values: { URL: 'b' } }]);
  no = true;
  await menu(ko('tools.menu.remove'));
  await go(ko('tools.menu.remove'));
  assert.deepEqual([v.did('remove').length, v.notes.at(-1)], [1, '지우지 못했어요']);
  await go(ko('tools.menu.remove'));
  assert.equal(v.did('remove').length, 2);
});

test('정보 수정: 이 Mac 의 경로처럼 폰에 오지 않은 값은 비워 저장하지 않고, 바뀐 값만 보내요', async (t) => {
  const need = (key, value, more = {}) => ({ key, label: key, secret: false, value, required: true, filled: true, ...more });
  const pg = mine('3', 'pg', 'Postgres', { kind: 'mcp', state: 'fields', needs: [need('DIR', ''), need('PEM', 'a\nb'), need('REGION', 'kr')] });
  const v = await open(t, ToolDetail, { itemKey: 'pg' }, { tools: [pg] });
  await v.s.run(() => v.s.propsOf(byText(v, ko('tools.fields')).at(-1)).onClick()); await v.settle();
  assert.equal(v.s.all('.pt-fields').flatMap((b) => b.querySelectorAll('textarea')).length, 1);
  assert.equal(v.s.all('.pt-fields').flatMap((b) => b.querySelectorAll('input'))[0].getAttribute('placeholder'), '••••••••');
  await v.s.type(v.s.all('.pt-fields').flatMap((b) => b.querySelectorAll('input'))[1], 'us'); await v.settle();
  await v.s.run(() => v.s.propsOf(byText(v, ko('common.save')).at(-1)).onClick({ preventDefault() {}, stopPropagation() {} })); await v.settle();
  assert.deepEqual(v.did('setFields'), [{ id: '3', values: { REGION: 'us' } }]);
});

test('도구 화면을 켜 두면 소식이 끊기지 않게 이따금 다시 물어요', async (t) => {
  const every = [];
  const real = globalThis.setInterval;
  globalThis.setInterval = (f, ms, ...a) => { if (ms >= 60e3) { every.push([f, ms]); return 0; } return real(f, ms, ...a); };
  t.after(() => { globalThis.setInterval = real; });
  const v = await open(t, Tools);
  const [f, ms] = every.at(-1) || [];
  assert.ok(ms < 30 * 60e3, String(ms));
  const before = v.did('mine').length;
  await v.s.run(() => f()); await v.settle();
  assert.equal(v.did('mine').length, before + 1);
});
