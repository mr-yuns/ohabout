// 이어 갈 수 없는 작업에는 그 자리에서 할 일이 있어요(전체 QA MA5a-08·20·24·26): 폴더 없음 → 다른 폴더에서, 지워짐 → 새 작업, 로그인 → 로그인.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource } from './koSource.mjs';
import { aiErrorL10n } from '../electron/aiError.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/solo.mjs';
import en from '../core/i18n/en/solo.mjs';
import { askSide, clearSideNotes, moveSideNotes, readSide, typeSide } from '../src/lib/sideNotes.js';

const read = (path) => readKoSource(new URL(path, import.meta.url), 'utf8');
const home = read('../src/components/Home.jsx');
const chat = read('../src/components/AiChat.jsx');

test('까닭마다 다음 할 일 단추가 하나', () => {
  const top = home.slice(home.indexOf('top={((blocked && !info?.locked)'), home.indexOf('{reviewReq && <ReviewPane'));
  assert.match(top, /info\?\.lost \? [^\n]*onNewAt\(ai, skey, false\)/);
  assert.match(top, /info\?\.gone \? [^\n]*onNewAt\(ai, skey\)/);
  assert.match(top, /usable\.login \? <AiLoginButton ai=\{ai\} onChecked=\{onRecheck\}/);
  assert.match(top, /onSettings\?\.\(\)/);
  assert.match(top, /<RetryButton onClick=\{onRecheck\}>/);
  assert.match(home, /carry: carryFrom\(from\)/, '적어 둔 글·첨부는 새 작업으로 따라감');
});

// newChat 만 떼어 실제로 돌려요(화면의 나머지는 흉내)
async function startFrom(opts, { key = 'new', tabs = ['gone', 'x'] } = {}) {
  const at = home.indexOf('async function newChat(');
  const body = home.slice(at, home.indexOf('\n  }\n', at) + 4);
  const did = [];
  const run = new Function('quickStartPlan', 'stripOrder', 'agentChoices', 'readStripHidden', 'check', 'memo', 'data', 'onToast', 'onSettings', 'quickStarting', 'platformRequest', 'quickStartFolder', 'window', 'startTerminal', 'startPlatform', 'carryFrom', 'liveDesk', 'desk', 'setAiPick', 'moveSideNotes', 'takeBackAsks', 'draftKeyOf', `return ${body}`)(
    () => ({ start: 'chat', ai: 'claude' }), () => [], () => [], () => [], {}, {}, null, () => {}, () => {}, { current: false }, { current: 0 }, () => ({}), { room: { defaultWorkFolder: async () => '' } }, () => {},
    async (ai, o) => { did.push(['open', o.carry]); return key; }, (from) => from, { current: { tabs: tabs.map((id) => ({ id })) } }, { closeChat: (id) => did.push(['close', id]) }, () => {}, moveSideNotes, () => {}, (k) => k);
  await run(null, 'claude', opts);
  return did;
}
test('지워진 작업에서 [새 작업]을 누르면 새 작업이 열린 뒤 그 탭을 닫고, 폴더만 없어진 작업과 열지 못한 때는 남겨요', async () => {
  assert.deepEqual(await startFrom({ from: 'gone', closeFrom: true }), [['open', 'gone'], ['close', 'gone']]);
  assert.deepEqual(await startFrom({ from: 'gone', chooseFolder: true }), [['open', 'gone']]);
  assert.deepEqual(await startFrom({ from: 'gone', closeFrom: true }, { key: null }), [['open', 'gone']]);
  assert.deepEqual(await startFrom({ from: 'gone', closeFrom: true }, { tabs: ['x'] }), [['open', 'gone']], '그사이 사람이 닫음');
});

test('지워진 작업의 탭을 닫기 전에 곁 질문도 새 작업으로 옮겨요: 입력칸이 비어 있어도, 답을 받는 중이어도', async () => {
  const ask = () => { let ok; const done = askSide({ key: 'gone', side: () => new Promise((r) => { ok = r; }) }, '왜 느려?'); return { ok, done }; };
  const q = ask();
  typeSide('gone', '다음 글');
  typeSide('new', '쓰다 지운 글');
  typeSide('new', ''); // 옮길 자리에 빈 기록만 있어도 막히지 않음
  await startFrom({ from: 'gone', closeFrom: true });
  assert.deepEqual([readSide('new').text, readSide('new').items.map((x) => x.q), readSide('gone').items], ['다음 글', ['왜 느려?'], []]);
  q.ok({ text: '늦은 답' });
  await q.done;
  assert.equal(readSide('new').items[0].a, '늦은 답', '옮긴 뒤에 온 답도 그 자리에');
  clearSideNotes();
  const kept = ask();
  await startFrom({ from: 'gone', chooseFolder: true });
  await startFrom({ from: 'gone', closeFrom: true }, { key: null });
  assert.equal(readSide('gone').items.length, 1, '탭이 남으면 곁 질문도 남음');
  kept.ok({ text: '' });
  await kept.done;
  clearSideNotes();
  assert.match(home, /if \(keepsWork\(tab\.id\) \|\| !liveDesk/, '곁 질문이 있는 새 작업은 빈 작업으로 다시 쓰지 않음');
  const sw = home.slice(home.indexOf('async function switchStartAi'), home.indexOf('// 새 작업(목록 위 주 단추'));
  assert.match(sw, /moveSideNotes\(fromKey, key\); desk\.closeChat\(fromKey\);/, '시작 화면에서 에이전트를 바꿀 때도');
});

test('이어 갈 수 없는 작업은 맡겨 보라고 권하지 않고, 시작 전이면 "이어 갈 수 없어요"라고 하지 않음', () => {
  assert.match(home, /: blocked \? null/);
  assert.match(home, /const offText = !info \? [^\n]*started \|\| info\.lost \?/);
});

test('보낼 수 없어도 적어 둔 글은 고르고 복사할 수 있게 읽기만', () => {
  assert.match(chat, /disabled=\{!ready && !text\} readOnly=\{!ready\}/);
  assert.match(chat, /if \(!ready \|\| e\.nativeEvent\.isComposing/);
});

test('단추는 가는 곳 이름으로: [‘점심방’으로 이동]', () => {
  assert.equal(ko.ui.goTo({ title: '점심방', where: '그 채널로' }), '‘점심방’으로 이동');
  assert.equal(ko.ui.goTo({ title: '회의', where: '그 채널로' }), '‘회의’로 이동');
  assert.equal(ko.ui.goTo({ title: '', where: '그 채널로' }), '그 채널로 이동');
  assert.equal(en.ui.goTo({ title: 'Lunch', where: '' }), 'Go to "Lunch"');
});

test('로그인이 풀려 난 오류는 표시를 남겨 대화 줄에 [로그인]을 둠: Claude·Codex 의 글, ACP 의 코드 모두', () => {
  setLocale('ko');
  assert.equal(aiErrorL10n(new Error('Invalid API key · Please run /login'), 'claude').login, true);
  assert.equal(aiErrorL10n(new Error('401 Unauthorized'), 'codex').login, true);
  assert.equal(aiErrorL10n(Object.assign(new Error('Kiro에 로그인이 필요해요.'), { friendly: true, code: 'login' }), 'kiro').login, true);
  assert.equal(aiErrorL10n(new Error('ECONNREFUSED'), 'claude').login, undefined);
  assert.match(chat, /e\.login && lastAi && <AiLoginButton ai=\{e\.login\}/);
  assert.match(read('../electron/orchestrator.mjs'), /e\?\.login && errAi \? \{ login: errAi \}/);
});

test('쓸 수 있는 에이전트가 없다는 띠는 본문 흐름 속에 두고, 작업을 열어 둔 칸에는 또 두지 않음', () => {
  const css = read('../src/home.css');
  assert.doesNotMatch(css.match(/\.home-ai-need \{[^}]*\}/)[0], /position: absolute/);
  assert.match(home, /!desk\.panes\.some\([^\n]*kind === 'chat'/);
  assert.match(home, /<div className="home-strips"><div className="ai-need home-ai-need"/);
});
