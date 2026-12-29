// 시작한 작업의 승인 방식을 폰에서 바꿔요(D-34 16번): 새 작업 시트와 같은 목록, 위험한 방식은 Mac 과 같은 글로 묻고,
// Mac 의 답이 온 값만 보여요. 옛 Mac 이거나 Mac 이 폰 승인을 꺼 두었으면 보기만 해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko, en } from './support/dict.mjs';

const { TaskModeChip, StartModeChip, useTaskOptions, useChipFit } = await load('ui/AiTaskMeter.jsx');
const { useWsOptions, WorkspacePlatformChip } = await load('ui/WorkspaceScreen.jsx');
const A = 'a'.repeat(24), B = 'b'.repeat(24);
const fail = (code) => Object.assign(new Error(code), { code });

/** Mac 한 대를 흉내 낸 다리: value 가 그 작업의 실제 값. hold 면 답을 붙잡아 둠 */
function bridge(value, { old = false } = {}) {
  const calls = []; const subs = new Set(); const held = [];
  const r = {
    mac: { sid: A, online: true, device: 'MacBook Pro' }, macs: [], macGen: 1, value: { model: '', effort: '', setMode: !old, ...value }, calls, held, hold: false, lose: '',
    opt: new Set(), on: (ev, fn) => { if (ev === 'macs') subs.add(fn); if (ev === 'options') r.opt.add(fn); }, off: (ev, fn) => { subs.delete(fn); r.opt.delete(fn); }, emit: () => { for (const fn of [...subs]) fn(); },
    changed: (scope, mac = A) => { for (const fn of [...r.opt]) fn({ scope, mac }); },
    async answer(kind, id, patch, more = {}) {
      calls.push([kind, id, patch || null, more]);
      if (more.mac && more.mac !== r.mac?.sid) throw fail('mac_changed');
      if (r.hold && patch) await new Promise((ok) => held.push(ok));
      if (r.down) throw fail('offline');
      if (r.lose === 'before' && patch) { r.lose = ''; throw fail('timeout'); }
      if (patch) Object.assign(r.value, patch);
      if (r.lose === 'after' && patch) { r.lose = ''; throw fail('timeout'); }
      const { setMode, ...v } = r.value;
      return { ...v, ...(setMode ? { setMode } : {}) };
    },
    taskOptions: (key, patch, more) => r.answer('task', key, patch, more),
    wsOptions: (roomId, ai, patch, more) => r.answer('ws', roomId, patch, more),
  };
  return r;
}
const mount = async (t, r, { ai = 'claude', ws = false, locale } = {}) => {
  const s = await phone(t, locale); const toasts = []; const toast = (m, k) => toasts.push([m, k]); let task;
  const Host = ({ k = 'claude:k1' }) => { task = ws ? useWsOptions(r, 7, ai, true, toast) : useTaskOptions({ remote: r }, k, toast); return React.createElement(TaskModeChip, { ai, task }); };
  await s.open(Host, {}); await s.settle();
  const chip = () => s.all('button').find((b) => /ai-meter/.test(b.getAttribute('class') || ''));
  const rows = () => s.all('.switch-row').map((row) => { const x = row.querySelectorAll('input')[0]; const p = s.propsOf(x); return { name: row.querySelectorAll('.nav-title')[0].textContent, on: p.checked, off: !!p.disabled, danger: / danger/.test(row.getAttribute('class')), pick: () => s.run(() => p.onChange()) }; });
  return { s, r, toasts, chip, rows, name: () => chip()?.getAttribute('aria-label'), tap: () => s.run(() => s.propsOf(chip()).onClick({})), task: () => task, open: (p) => s.open(Host, p),
    saves: () => r.calls.filter((c) => c[2]) };
};
const label = (ai, m) => ko(`main.aiOptions.${ai}Mode.${m}.label`);

test('목록은 새 작업에서 고르는 것과 같고(Claude·Codex·ACP), 위험한 줄은 빨간 글이며 까닭 없이 막힌 줄이 없음', async (t) => {
  const all = { claude: ['ask', 'acceptEdits', 'auto', 'plan', 'bypass'], codex: ['readOnly', 'auto', 'fullAccess'], kiro: ['ask', 'acceptEdits', 'bypass'] };
  for (const [ai, modes] of Object.entries(all)) await t.test(ai, async (t) => {
    const p = await mount(t, bridge({ mode: { claude: 'default', codex: 'auto', kiro: '' }[ai] }), { ai });
    await p.tap();
    const names = modes.map((m) => label(ai === 'kiro' ? 'acp' : ai, m));
    assert.deepEqual(p.rows().map((x) => x.name), names, ai);
    assert.deepEqual(p.rows().map((x) => [x.off, x.danger]), modes.map((m, i) => [false, m === 'bypass' || m === 'fullAccess']), ai);
    assert.equal(p.rows().filter((x) => x.on).length, 1, ai);
  });
  for (const [ai, modes] of Object.entries(all)) await t.test(`새 작업 시트 ${ai}`, async (t) => {
    const names = modes.map((m) => label(ai === 'kiro' ? 'acp' : ai, m));
    const start = await phone(t); await start.open(StartModeChip, { ai, mode: 'x', onPick() {} }); await start.run(() => start.propsOf(start.all('button')[0]).onClick({}));
    assert.deepEqual(start.all('.nav-title').map((x) => x.textContent), names);
  });
});

test('고르면 그 작업의 Mac 에 보내고, Mac 이 답한 값만 보임. 답을 기다리는 동안은 앞의 값과 도는 표시', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' })); p.r.hold = true;
  await p.tap(); await p.rows()[1].pick();
  assert.deepEqual(p.saves(), [['task', 'claude:k1', { mode: 'acceptEdits' }, { mac: A }]]);
  assert.equal(p.chip().querySelectorAll('svg').length + p.chip().querySelectorAll('.spin').length, 2, '바꿀 수 있는 칩에는 ⌄');
  assert.match(p.name(), new RegExp(label('claude', 'ask')), '아직 바뀌었다고 하지 않음');
  assert.equal(p.task().saving, true);
  await p.s.run(() => p.r.held.shift()()); await p.s.settle();
  assert.match(p.name(), new RegExp(label('claude', 'acceptEdits')));
  assert.deepEqual([p.task().saving, p.toasts], [false, []]);
});

test('위험한 방식은 Mac 과 같은 글로 묻고, 취소하면 보내지 않으며, 바꾸면 확인을 실어 보냄(모든 플랫폼)', async (t) => {
  const { fullAccessQuestion } = await import('../../app/electron/aiOptions.mjs');
  const { confirmAction } = await import('../../app/src/lib/confirmText.js');
  for (const [ai, now, wide] of [['claude', 'default', 'bypassPermissions'], ['codex', 'auto', 'full-access'], ['kiro', '', 'bypassPermissions']]) await t.test(ai, async (t) => {
    const p = await mount(t, bridge({ mode: now }), { ai });
    await p.tap(); await p.rows().at(-1).pick();
    assert.deepEqual(p.saves(), [], '묻기 전에는 보내지 않음');
    const { ask } = fullAccessQuestion(ai, 'MacBook Pro');
    assert.ok(ask.split('\n').every((line) => p.s.text().includes(line)), ai);
    await p.s.press(ko('common.cancel')); assert.deepEqual(p.saves(), []);
    await new Promise((r) => setTimeout(r, 400)); await p.s.settle(); // 닫히는 움직임이 끝난 뒤
    await p.rows().at(-1).pick(); await p.s.press(confirmAction(ask).label); await p.s.settle();
    assert.deepEqual(p.saves().map((c) => c.slice(2)), [[{ mode: wide }, { confirm: true, mac: A }]], ai);
    assert.match(p.chip().getAttribute('class'), / danger/);
  });
});

test('새 작업 시트도 같은 부품·같은 글로 묻고, 취소하면 그대로, 바꾸면 확인과 함께 넘김. 확인을 다시 보지 않는 Mac 이면 "Mac에서만"', async (t) => {
  const { fullAccessQuestion } = await import('../../app/electron/aiOptions.mjs');
  const { confirmAction } = await import('../../app/src/lib/confirmText.js');
  for (const [ai, now, wide] of [['claude', 'default', 'bypassPermissions'], ['codex', 'auto', 'full-access'], ['kiro', '', 'bypassPermissions']]) await t.test(ai, async (t) => {
    const s = await phone(t); const picked = []; const { ask } = fullAccessQuestion(ai, 'MacBook Pro');
    const last = () => s.propsOf(s.all('.switch-row').at(-1).querySelectorAll('input')[0]);
    const show = (more) => s.open(StartModeChip, { ai, mode: now, mac: 'MacBook Pro', onPick: (...a) => picked.push(a), ...more });
    await show({ wide: true }); await s.run(() => s.propsOf(s.all('button')[0]).onClick({}));
    assert.ok(!last().disabled); assert.ok(!s.text().includes(ko('mobile.aiHome.modeWideMacOnly')));
    await s.run(() => last().onChange()); assert.deepEqual(picked, []); assert.ok(ask.split('\n').every((line) => s.text().includes(line)));
    await s.press(ko('common.cancel')); assert.deepEqual(picked, []); await new Promise((r) => setTimeout(r, 400)); await s.settle();
    await s.run(() => last().onChange()); await s.press(confirmAction(ask).label); await s.settle();
    assert.deepEqual(picked, [[wide, { confirm: true }]]);
    await show({ wide: false }); await s.run(() => s.propsOf(s.all('button')[0]).onClick({}));
    assert.ok(last().disabled); assert.ok(s.text().includes(ko('mobile.aiHome.modeWideMacOnly')));
  });
});

test('확인 글은 폰에서 어느 Mac 인지 이름으로 말하고(ko·en), 긴 이름은 줄이며, 이름을 모르면 Mac 과 같은 글이에요', async (t) => {
  const { fullAccessQuestion } = await import('../../app/electron/aiOptions.mjs');
  const last = (ai) => ({ claude: ['default', 'bypassPermissions'], codex: ['auto', 'full-access'] })[ai];
  const LONG = '회의실 옆 자리에서 함께 쓰는 아주 긴 이름의 MacBook Pro 16';
  for (const locale of ['ko', 'en']) for (const ai of ['claude', 'codex']) for (const [device, shown] of [['Studio', 'Studio'], [LONG, `${[...LONG].slice(0, 19).join('').trimEnd()}…`], ['', '']]) await t.test(`${locale} ${ai} ${device || '이름 없음'}`, async (t) => {
    const s = await phone(t, locale); await s.open(StartModeChip, { ai, mode: last(ai)[0], mac: device, wide: true, onPick() {} });
    await s.run(() => s.propsOf(s.all('button')[0]).onClick({}));
    await s.run(() => s.propsOf(s.all('.switch-row').at(-1).querySelectorAll('input')[0]).onChange());
    const note = s.all('.confirm-note')[0].textContent; const here = locale === 'ko' ? '이 Mac' : 'this whole Mac';
    assert.equal(note.includes(here), !shown, note); if (shown) assert.ok(note.includes(shown), note);
    assert.ok([...note].length < (locale === 'ko' ? 90 : 130), note);
    for (const word of locale === 'ko' ? ['파일 수정·삭제', '명령 실행', 'MCP 도구', ai === 'claude' ? '브라우저 조작' : '앱 조작'] : ['delete files', 'run commands', 'MCP tools', ai === 'claude' ? 'your browser' : 'control apps']) assert.ok(note.includes(word), `${word}: ${note}`);
    assert.ok(!note.includes(locale === 'ko' ? (ai === 'claude' ? '앱 조작' : '브라우저') : ai === 'claude' ? 'control apps' : 'browser'), '그 플랫폼이 하지 않는 일은 적지 않아요');
  });
  assert.match(fullAccessQuestion('claude').ask, /전체에서|whole Mac/, 'Mac 앱의 글은 그대로');
  assert.match(readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8'), /<StartModeChip [^\n]*mac=\{remote\.mac\?\.device\}/);
});

test('폭 320 의 새 작업 시트: 모델 칩의 글을 감추는 규칙(aiChip.css)보다 보이게 하는 규칙(tasks.css)이 먼저', () => {
  const css = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');
  const weight = (sel) => (sel.match(/\.[\w-]+/g) || []).length; // 두 규칙 모두 클래스만 써요(:not(.x) 의 클래스도 셈)
  const hide = /@media \(max-width: 359px\) \{ (\.ai-chip[^,{]*\.ai-chip-model[^,{]*)[,{][^}]*display: none/.exec(css('aiChip.css'))[1].trim();
  const show = /(\.sheet-footer \.task-start-tools [^,{]*\.ai-chip-model[^,{]*)\{ display: inline;/.exec(css('tasks.css'))[1].trim();
  assert.ok(weight(show) > weight(hide), `${show} (${weight(show)}) > ${hide} (${weight(hide)})`);
});

test('새 작업 시트는 물어서 받은 방식에만 확인을 실어 보내고, Mac 이 확인을 다시 보는지는 Mac 의 정보로 앎', async () => {
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(home, /mode\.send, mode\.send !== undefined && sure\[kind\] === mode\.send\)/);
  assert.match(home, /<StartModeChip [^\n]*wide=\{info\?\.startConfirm === true\}/);
  const { RemoteAi } = await import('../src/bridge/remote.js'); const r = new RemoteAi({ send() {}, me: () => null }); const sent = [];
  r.request = async (op, args) => { sent.push(args); return { key: 'k' }; };
  await r.solo.start('claude', '', 'opus', 'high', 'bypassPermissions', true); await r.solo.start('claude', '', 'opus', 'high', 'plan', false); await r.solo.start('claude', '', 'opus', 'high', undefined, true);
  assert.deepEqual(sent.map((a) => [a.mode, a.confirm]), [['bypassPermissions', true], ['plan', undefined], [undefined, undefined]]);
});

test('답이 끊기면 바뀌었다고 하지 않고 Mac 에 다시 물어 실제 값을 보임(갔던 때와 가지 않은 때)', async (t) => {
  for (const [lose, now] of [['before', 'ask'], ['after', 'acceptEdits']]) await t.test(lose, async (t) => {
    const p = await mount(t, bridge({ mode: 'default' })); p.r.lose = lose;
    await p.tap(); await p.rows()[1].pick(); await p.s.settle();
    assert.equal(p.toasts.length, 1, lose);
    assert.match(p.name(), new RegExp(label('claude', now)), lose);
    assert.deepEqual(p.r.calls.map((c) => !!c[2]).slice(-2), [true, false], '저장 뒤 다시 읽음');
  });
});

test('Mac 이 꺼져 바꾸지 못하면 값을 모른 채 새 값을 보이지 않고, 다시 이어지면 실제 값을 읽음', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' })); p.r.down = true;
  await p.tap(); await p.rows()[1].pick(); await p.s.settle();
  assert.ok(!p.name()?.includes(label('claude', 'acceptEdits')));
  p.r.down = false; p.r.macGen += 1; await p.s.run(() => p.r.emit()); await p.s.settle();
  assert.match(p.name(), new RegExp(label('claude', 'ask')));
});

test('시트를 연 사이 다른 Mac 을 보게 되면 그 Mac 의 같은 이름 작업은 바뀌지 않음', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' }));
  await p.tap(); const row = p.rows()[1];
  p.r.mac = { sid: B, online: true }; await row.pick(); await p.s.settle();
  assert.deepEqual([p.r.value.mode, p.saves()[0][3].mac], ['default', A]);
});

test('저장을 기다리는 사이 다른 작업으로 옮겼으면 앞 작업의 답이 새 작업에 보이지 않음', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' })); p.r.hold = true;
  await p.tap(); await p.rows()[1].pick();
  await p.open({ k: 'claude:k2' }); await p.s.settle();
  p.r.value = { ...p.r.value }; const before = p.name();
  await p.s.run(() => p.r.held.shift()()); await p.s.settle();
  assert.equal(p.name(), before);
  assert.deepEqual(p.toasts, []);
});

test('시트를 열 때 실제 값을 다시 읽음(그사이 Mac 에서 바꿨을 수 있음)', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' })); p.r.value.mode = 'plan';
  await p.tap(); await p.s.settle();
  assert.deepEqual(p.rows().filter((x) => x.on).map((x) => x.name), [label('claude', 'plan')]);
});

test('Codex 계획 모드가 켜져 있으면 그 줄이 보이고, 다른 방식을 고를 수 있음', async (t) => {
  const p = await mount(t, bridge({ mode: 'plan' }), { ai: 'codex' });
  await p.tap();
  assert.deepEqual(p.rows().map((x) => [x.name, x.on]), [[label('codex', 'readOnly'), false], [label('codex', 'auto'), false], [label('codex', 'fullAccess'), false], [label('codex', 'plan'), true]]);
});

test('옛 Mac 이거나 Mac 이 폰 승인을 꺼 두었으면 지금처럼 보기만: ⌄ 없는 칩, 시트에는 지금 방식 한 줄과 Mac 에서 바꾼다는 글', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' }, { old: true }));
  const downs = (chip) => chip.querySelectorAll('svg').length;
  assert.equal(downs(p.chip()), 1, '방패만');
  await p.tap();
  assert.deepEqual(p.s.all('.nav-title').map((x) => x.textContent), [label('claude', 'ask')], '고를 수 없는 목록은 두지 않음');
  assert.equal(p.s.all('.switch-row')[0].querySelectorAll('input').length, 0);
  assert.ok(p.s.text().includes(ko('mobile.aiHome.modeMacOnly')));
});

test('채널의 작업 공간도 같은 칩·같은 길. 승인 방식을 보내지 않는 옛 Mac 이면 칩이 없음', async (t) => {
  const p = await mount(t, bridge({ mode: 'default' }), { ws: true });
  await p.tap(); await p.rows()[1].pick(); await p.s.settle();
  assert.deepEqual(p.saves(), [['ws', 7, { mode: 'acceptEdits' }, { mac: A }]]);
  assert.match(p.name(), new RegExp(label('claude', 'acceptEdits')));
});

test('작업 공간의 승인 방식을 알려 주지 않는 옛 Mac 이면 칩을 그리지 않음', async (t) => {
  const p = await mount(t, bridge({}, { old: true }), { ws: true });
  assert.equal(p.chip(), undefined);
});

// 칩이 그릴 때마다 새로 만든 { remote } 로 목록을 읽어, 읽은 답이 다시 그리기를 부르며 끝없이 돌던 것(작업 공간 화면이 멈춤)
test('작업 공간의 두 칩은 플랫폼 목록을 끝없이 다시 읽지 않음', async (t) => {
  const r = bridge({ mode: 'default' }); let reads = 0; let drawn = 0;
  r.info = async () => { reads += 1; if (reads > 30) return new Promise(() => {}); return { ais: [{ id: 'claude', name: 'Claude Code', choices: [] }] }; };
  const room = quietRoom({ remote: r }); const ws = { has: true, platform: 'claude' };
  const s = await phone(t);
  const Host = () => { drawn += 1; const wsOpts = useWsOptions(r, 7, 'claude', true); const fit = useChipFit(room, 'claude', wsOpts); return React.createElement(WorkspacePlatformChip, { ws, remote: r, roomId: 7, wsOpts, fit }); };
  await s.open(Host, {}); await s.settle(); await s.settle();
  assert.ok(reads >= 1 && reads < 4, `읽은 횟수 ${reads}`);
  assert.ok(drawn < 20, `그린 횟수 ${drawn}`);
});

test('목록 딱지: 보내지 못한 첫 요청은 "보내지 못함"(Not sent), 일하다 실패한 작업은 "실패"', async (t) => {
  const { TaskRow } = await load('ui/HomeAi.jsx');
  const row = { key: 'claude:k1', ai: 'claude', name: '로그인', cwd: '/w', at: Date.now(), failed: true };
  for (const [locale, dict] of [['ko', ko], ['en', en]]) await t.test(locale, async (t) => {
    const s = await phone(t, locale);
    await s.open(TaskRow, { row: { ...row, failed: false, unsent: true, checking: true }, onOpen() {} });
    assert.equal(s.all('.task-tail').length, 0, '갔는지 확인하는 중이면 딱지 없음');
    for (const [r, word] of [[{ ...row, unsent: true }, { ko: '보내지 못함', en: 'Not sent' }[locale]], [row, dict('solo.tail.failed')]]) {
      await s.open(TaskRow, { row: r, onOpen() {} });
      assert.equal(s.all('.task-tail')[0].textContent, word);
      assert.ok(s.all('.task-line')[0].getAttribute('aria-label').includes(word));
    }
  });
});

test('작업 화면·작업 공간이 칩을 입력칸 왼쪽에 두고, 작업 정보의 승인 방식 줄도 같은 시트를 엶', () => {
  const home = readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8');
  assert.match(home, /composerFoot=\{<TaskModeChip ai=\{ai\} task=\{task\} fit=\{chipFit\} ask=\{askMode\} \/>\}/);
  assert.match(home, /task\.opts\?\.canMode \? \{ onClick: \(\) => \{ haptic\('tap'\); close\(\); setAskMode/);
  const ws = readFileSync(new URL('../src/ui/WorkspaceScreen.jsx', import.meta.url), 'utf8');
  assert.match(ws, /composerFoot=\{has \? <TaskModeChip ai=\{wsAi\} task=\{wsOpts\} fit=\{chipFit\} ask=\{askMode\} \/> : null\}/);
});

test('좁힌 방식이 다음 답부터 적용되면(Codex) 칩에 그 말이 붙고, 답이 끝나면 사라짐', async (t) => {
  const { extraOf } = await import('../src/ui/aiFeed.js');
  assert.deepEqual([extraOf({ tasks: [], modeLater: true }).extra.modeLater, 'modeLater' in extraOf({ tasks: [] }).extra], [true, false]);
  const p = await mount(t, bridge({ mode: 'read-only' }), { ai: 'codex' });
  assert.doesNotMatch(p.name(), new RegExp(ko('ai.chat.modeLater')), '바로 되는 때는 아무 말도 없음');
  await p.s.run(() => p.task().setLater(true));
  await p.s.settle();
  assert.match(p.name(), new RegExp(`${label('codex', 'readOnly')} · ${ko('ai.chat.modeLater')}`));
  assert.match(p.chip().textContent, new RegExp(ko('ai.chat.modeLater')));
  await p.s.run(() => p.task().setLater(false));
  assert.doesNotMatch(p.name(), new RegExp(ko('ai.chat.modeLater')));
});

test('Mac 에서 좁히면 폰 칩의 이름도 새 방식으로 바뀜(옛 이름 옆에 "다음 답부터"가 붙지 않음)', async (t) => {
  const p = await mount(t, bridge({ mode: 'full-access' }), { ai: 'codex' });
  p.r.value.mode = 'read-only';
  await p.s.run(() => p.task().setLater(true)); await p.s.settle();
  assert.match(p.name(), new RegExp(`${label('codex', 'readOnly')} · ${ko('ai.chat.modeLater')}`));
});

test('좁은 칩에서도 "다음 답부터"는 남김', async (t) => {
  const s = await phone(t); let fit;
  const task = { opts: { mode: 'read-only', agentModes: [], model: '', effort: '' }, later: true };
  const remote = new Proxy(bridge({}), { get: (o, k) => (k in o ? o[k] : async () => null) });
  await s.open(() => { fit = useChipFit({ remote: remote }, 'codex', task); return null; }, {}); await s.settle();
  assert.match(fit.mode, new RegExp(ko('ai.chat.modeLater')));
});

for (const ws of [false, true]) {
  test(`계획을 [진행하기]한 순간 ${ws ? '작업 공간' : '작업'} 화면의 칩도 고른 방식으로 바뀜(나갔다 오지 않아도). 다른 대화·다른 Mac 의 것은 읽지 않음`, async (t) => {
    const p = await mount(t, bridge({ mode: 'plan' }), { ws });
    assert.match(p.name(), new RegExp(label('claude', 'plan')));
    const here = ws ? { kind: 'room', roomId: 7 } : { kind: 'solo', key: 'claude:k1' };
    p.r.value.mode = 'acceptEdits';
    const reads = p.r.calls.length;
    await p.s.run(() => { p.r.changed(ws ? { kind: 'room', roomId: 77 } : { kind: 'solo', key: 'claude:k2' }); p.r.changed(here, B); }); await p.s.settle();
    assert.equal(p.r.calls.length, reads);
    await p.s.run(() => p.r.changed(here)); await p.s.settle();
    assert.equal(p.r.calls.length, reads + 1);
    assert.match(p.name(), new RegExp(label('claude', 'acceptEdits')));
  });
}
