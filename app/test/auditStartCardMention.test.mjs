// 2026-12-18 전수 검사 P1: 새 작업 화면 [기존 작업 열기] 카드(MF-14, 고르면 시작 탭을 바꿔 끼움), 봇 설정 [채널에서 이름으로 부르기] 끄기(MF-15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import { sessionDesk, initialDesk } from '../src/lib/sessionDesk.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('MF-14 [기존 작업 열기] 카드는 부제의 ⌘P 와 같은 작업 찾기 창을 열어요(목록이 이미 열려 있어도 바뀜)', () => {
  const home = read('src/components/Home.jsx');
  const card = home.split('\n').find((l) => l.includes("t('solo.ui.openExisting')"));
  assert.ok(card, '카드 줄');
  assert.match(card, /onClick=\{\(\) => \(desk\?\.showSwitcher \? desk\.showSwitcher\(hasAiDraft\(draftKey\) \|\| hasSideNotes\(skey\) \? null : \{ replaceKey: skey \}\) : chatActions\.resume\(\)\)\}/);
  assert.doesNotMatch(card, /onClick=\{\(\) => onShowList\?\.\(\)\}/, '목록 열기만 하면 기본 배치에서 아무 변화가 없어요');
  // ⌘P(sessionKeys 'switch')와 작업 공간 [작업으로 이동 ⌘P] 메뉴가 같은 showSwitcher 를 불러요
  assert.match(read('src/lib/sessionKeys.js'), /KeyP:'switch'/);
  assert.match(read('src/components/TerminalWorkspace.jsx'), /if \(command === 'switch'\) \{ showSwitcher\(\); return true; \}/);
  assert.match(read('src/components/TerminalWorkspace.jsx'), /showKeys: \(\) => setHelp\(true\), showSwitcher,/);
  // 작업 찾기 창(받는 중 자리 포함)을 닫으면 closeSwitcher 로 바꿔 끼울 시작 탭을 잊어요
  assert.equal((read('src/components/TerminalWorkspace.jsx').match(/onClose=\{closeSwitcher\}/g) || []).length, 2);
  // 작업 공간 밖(desk 없음)에서는 /resume 과 같이 ⌘K 를 '에이전트 작업' 범위 칩을 단 채로 열어요(목록 위 찾기 칸 없음, 2026-12-21)
  assert.match(home, /resume: \(\) => onFindTask\?\.\(\),/);
  assert.match(card, /kbd="⌘P"/, '단축키는 말풍선에');
});

// 작업 찾기 창의 showSwitcher·chooseSession(JSX 없음)을 그대로 떼어 실제 sessionDesk 로 돌려 봐요.
const switcherOf = (start, fits = true) => {
  const src = read('src/components/TerminalWorkspace.jsx');
  const lineOf = (head) => src.slice(src.indexOf(head), src.indexOf('\n', src.indexOf(head)));
  const line = `${lineOf('const showSwitcher = ')}\n${lineOf('const closeSwitcher = ')}`;
  const choose = src.slice(src.indexOf('async function chooseSession('), src.indexOf('\n  return <TerminalContext.Provider'));
  const current = { current: start };
  const dispatch = (action) => { current.current = sessionDesk(current.current, action); };
  const openChat = (key) => dispatch({ type: 'open', tab: { id: key, kind: 'chat' } });
  const switchReplace = { current: null };
  const deps = { current, dispatch, openChat, switchOpener: { current: null }, switchReplace, available: { current: true },
    setSwitching: () => {}, deskActionFits: () => fits, onToast: (m) => { throw new Error(m); }, t: (k) => k, onHome: () => {}, focusDeskInput: () => {},
    document: { activeElement: null }, window: { room: { soloAllowHome: async () => {} } } };
  const [showSwitcher, closeSwitcher, chooseSession] = new Function(...Object.keys(deps), `${line}\n${choose}\nreturn [showSwitcher, closeSwitcher, chooseSession];`)(...Object.values(deps));
  return { showSwitcher, closeSwitcher, chooseSession, desk: () => current.current, dispatch, switchReplace };
};
// 앞에 열린 작업 a, 지금 칸에 새 작업 시작 화면(아직 보내지 않은 chat 탭 start)
const startDesk = () => [{ id: A, kind: 'chat' }, { id: START, kind: 'chat' }].reduce((d, tab) => sessionDesk(d, { type: 'open', tab }), initialDesk());
const [A, B, START] = ['solo:claude:a', 'solo:codex:b', 'solo:claude:start'];
const short = { [A]: 'a', [B]: 'b', [START]: 'start' };
const shape = (d) => ({ tabs: d.tabs.map((x) => short[x.id]), panes: d.panes.map((id) => short[id]) });

test('MF-14 후속: 카드로 연 작업 찾기 창에서 고르면 시작 탭을 바꿔 끼워요([최근 작업 이어서] 카드 onOpenKey 와 같은 결과)', async () => {
  // 처음 여는 작업: 시작 탭 대신 그 작업이 남아요
  let s = switcherOf(startDesk());
  s.showSwitcher({ replaceKey: START });
  await s.chooseSession({ id: B, row: {} });
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'b'], panes: ['b'] });
  // [최근 작업 이어서] 카드: desk.openChat(key); desk.closeChat(tab.id) 와 같은 상태
  const resume = switcherOf(startDesk());
  resume.dispatch({ type: 'open', tab: { id: B, kind: 'chat' } });
  resume.dispatch({ type: 'close', id: START, forget: true });
  assert.deepEqual(s.desk(), resume.desk());
  // 이미 열린 탭의 작업: 그 탭으로 옮기고 시작 탭은 닫혀요
  s = switcherOf(startDesk());
  s.showSwitcher({ replaceKey: START });
  await s.chooseSession({ id: A, tab: true, row: {} });
  assert.deepEqual(shape(s.desk()), { tabs: ['a'], panes: ['a'] });
});

test('MF-14 후속: ⌘P·메뉴로 연 창, 고르지 않고 닫은 창, 칸 나누기(⌘↵)는 지금 그대로', async () => {
  // ⌘P(인자 없음): 새 탭으로 열고 시작 탭은 남아요
  let s = switcherOf(startDesk());
  s.showSwitcher();
  await s.chooseSession({ id: B, row: {} });
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'start', 'b'], panes: ['b'] });
  // 카드로 열었다가 고르지 않고 닫음 → 아무것도 바뀌지 않고, 다음 ⌘P 는 바꿔 끼우지 않아요
  s = switcherOf(startDesk());
  s.showSwitcher({ replaceKey: START });
  s.closeSwitcher();
  assert.deepEqual(s.desk(), startDesk());
  // 닫으면 바꿔 끼울 시작 탭을 잊어요: 닫은 뒤 늦게 고른 것이 와도 시작 탭을 닫지 않아요
  assert.equal(s.switchReplace.current, null);
  await s.chooseSession({ id: B, row: {} });
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'start', 'b'], panes: ['b'] });
  s = switcherOf(startDesk());
  s.showSwitcher();
  await s.chooseSession({ id: B, row: {} });
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'start', 'b'], panes: ['b'] });
  // 카드로 열었어도 ⌘↵(오른쪽 칸)로 고르면 시작 탭은 그 칸에 남아요
  s = switcherOf(startDesk());
  s.showSwitcher({ replaceKey: START });
  await s.chooseSession({ id: B, row: {} }, 'right');
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'start', 'b'], panes: ['start', 'b'] });
  // 창이 좁아 옆에 나눌 자리가 없으면(MSP-05) 지금 칸에 여는 것과 같음: 칸이 화면 밖으로 밀리지 않게
  s = switcherOf(startDesk(), false);
  s.showSwitcher({ replaceKey: START });
  await s.chooseSession({ id: B, row: {} }, 'right');
  assert.deepEqual(shape(s.desk()), { tabs: ['a', 'b'], panes: ['b'] });
});

test('MF-15 멘션 트리거가 없는 봇도 [멘션으로 부르기]를 끌 수 있어요(멈춘 멘션 트리거를 만듦)', () => {
  const tabs = read('src/components/ServiceBotSettings.jsx');
  const fn = tabs.slice(tabs.indexOf('const setMention = (on) =>'), tabs.indexOf('const pickPhoto = async'));
  assert.match(fn, /if \(mention\) await patch\(mention\.id\);/);
  assert.match(fn, /await window\.room\.api\('POST', `\/api\/svc-bots\/\$\{bot\.id\}\/triggers`, \{ kind: 'mention', state \}\);/);
  assert.doesNotMatch(fn, /else if \(on\)/, '켤 때만 보내면 끄기가 아무 요청도 하지 않아요');
  // 다시 그릴 때: 멈춘 트리거가 있으면 꺼짐
  assert.match(tabs, /const mentionOn = !mention \|\| mention\.state === 'on';/);
  // 서버: POST 는 state 'paused' 를 받고(origin self 면 그대로), 멈춘 멘션 트리거면 그 봇을 부르는 글을 받지 않아요
  const trig = read('../server/src/svcTriggers.js');
  assert.match(trig, /const asked = b\.state \?\? 'on';\n\s+if \(!\['on', 'paused'\]\.includes\(asked\)\)/);
  assert.match(trig, /const state = origin === 'self' \? asked : 'paused';/);
  const bots = read('../server/src/svcBots.js');
  assert.match(bots, /const resting = \(bot\) => bot\.state !== 'on' \|\| trig\?\.mentionOf\(bot\.id\)\?\.state === 'paused';/);
  assert.match(bots, /if \(resting\(bot\)\) throw new HttpError\(409, 'ai_mention_unavailable'/, '멈춘 봇을 부르는 글은 받지 않아요(정함 176)');
});

// setMention 본문(JSX 없음)을 그대로 떼어 실제로 불러 봐요: 409 다시 읽기·한 번 더, 다른 오류는 알림 그대로
const setMentionOf = (deps) => {
  const tabs = read('src/components/ServiceBotSettings.jsx');
  const body = tabs.slice(tabs.indexOf('const setMention = (on) =>'), tabs.indexOf('const pickPhoto = async'));
  return new Function('run', 'mention', 'bot', 'svc', 'window', 'onToast', `${body}\nreturn setMention;`)(
    (_k, f) => f(), deps.mention, { id: 3 }, { loadBot: async (id) => deps.calls.push(['load', id]) }, { room: deps.room }, (msg) => deps.calls.push(['toast', msg]));
};
const fakeRoom = (calls, { postError = null, fresh = [] } = {}) => ({
  api: async (method, path, body) => {
    calls.push([method, path, body]);
    if (method === 'POST' && postError) throw Object.assign(new Error(postError.message), { code: postError.code });
    return {};
  },
  svcBotTriggers: async (id) => { calls.push(['triggers', id]); return fresh; },
});

test('MF-15 멘션 스위치: 그사이 다른 곳이 멘션 트리거를 만들었으면(409) 다시 읽어 그 트리거를 켜고 꺼요', async () => {
  for (const on of [false, true]) {
    const calls = [];
    const room = fakeRoom(calls, { postError: { code: 'svc_mention_exists', message: '멘션 트리거는 봇마다 하나예요.' }, fresh: [{ id: 5, kind: 'schedule' }, { id: 9, kind: 'mention', state: 'on' }] });
    await setMentionOf({ mention: undefined, room, calls })(on);
    const state = on ? 'on' : 'paused';
    assert.deepEqual(calls, [
      ['POST', '/api/svc-bots/3/triggers', { kind: 'mention', state }],
      ['triggers', 3],
      ['PATCH', '/api/svc-bots/3/triggers/9', { state }],
      ['load', 3],
    ], `on=${on}`);
  }
});

test('MF-15 멘션 스위치: 409 가 아닌 오류(트리거 50개 한도 등)와 다시 읽어도 없을 때는 지금처럼 알림, 있는 트리거는 바로 PATCH', async () => {
  let calls = [];
  await setMentionOf({ mention: undefined, room: fakeRoom(calls, { postError: { code: 'too_many', message: '트리거는 50개까지예요.' } }), calls })(false);
  assert.deepEqual(calls, [['POST', '/api/svc-bots/3/triggers', { kind: 'mention', state: 'paused' }], ['toast', '트리거는 50개까지예요.']]);
  calls = [];
  await setMentionOf({ mention: undefined, room: fakeRoom(calls, { postError: { code: 'svc_mention_exists', message: '봇마다 하나' }, fresh: [] }), calls })(false);
  assert.deepEqual(calls, [['POST', '/api/svc-bots/3/triggers', { kind: 'mention', state: 'paused' }], ['triggers', 3], ['toast', '봇마다 하나']]);
  calls = [];
  await setMentionOf({ mention: { id: 4, kind: 'mention', state: 'on' }, room: fakeRoom(calls), calls })(false);
  assert.deepEqual(calls, [['PATCH', '/api/svc-bots/3/triggers/4', { state: 'paused' }], ['load', 3]]);
});

test('MF-15 트리거 목록을 읽기 전·읽기 실패에도 멘션 스위치를 막지 않아요(409 뒤 다시 읽어 바꾸므로, 막으면 읽기 실패 때 영영 못 씀)', () => {
  const tabs = read('src/components/ServiceBotSettings.jsx');
  assert.doesNotMatch(tabs, /triggersLoaded/);
  assert.match(tabs, /<Toggle checked=\{mentionOn\} label=\{t\('bots\.st\.mention'\)\} disabled=\{!!busy\} onChange=\{setMention\} \/>/);
});
