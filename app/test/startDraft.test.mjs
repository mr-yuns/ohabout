// 새 작업에 쓰던 글·첨부(MA5a-01·02): 플랫폼·폴더를 바꾸면 새 작업의 입력칸으로 따라가고, 다른 작업을 열 때는 시작 탭이 남아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiFiles } from '../electron/aiFiles.mjs';
import { createSendLine } from '../src/lib/sendLine.js';
import { createHeldAsks } from '../src/lib/heldAsks.js';
import { createReturned } from '../src/lib/returnedText.js';
import { mergeAiLog, returnTexts } from '../src/lib/unsent.js';
import { readRecovered, recoveredQueueKey } from '../src/lib/outbox.js';
import { blankTask } from '../src/lib/soloList.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('붙여 둔 첨부의 자리 옮기기: 새 자리에서 보낼 수 있고, 다른 자리의 것·이미 보낸 것은 그대로', () => {
  const files = new AiFiles(mkdtempSync(join(tmpdir(), 'start-draft-')));
  files.setScope('http://a.test', 1);
  const a = files.stage(1, { name: '요구사항.txt', bytes: Buffer.from('가') });
  const b = files.stage(1, { name: '로그.txt', bytes: Buffer.from('나') });
  const other = files.stage(3, { name: '다른 작업.txt', bytes: Buffer.from('다') });
  assert.deepEqual(files.move(1, 2, [a.id, b.id, b.id, other.id, '없는 번호']), [a.id, b.id]);
  assert.throws(() => files.resolve(1, { id: a.id }), '앞 자리에서는 더 열리지 않음');
  assert.ok(existsSync(files.resolve(2, { id: a.id }).path));
  assert.equal(files.commit(1, [a.id, b.id]), null);
  const sent = files.commit(2, [a.id, b.id]);
  assert.deepEqual(sent.saved.map((f) => [f.name, readFileSync(f.path, 'utf8')]), [['요구사항.txt', '가'], ['로그.txt', '나']]);
  assert.deepEqual(files.move(2, 4, [a.id]), [], '보낸 것은 옮기지 않음');
  assert.ok(files.resolve(3, { id: other.id }));
});

// 입력칸 초안을 두고 옮기고 비우는 함수들(AiChat.jsx)을 그대로 떼어 돌려요
function drafts(room = {}) {
  const src = read('src/components/AiChat.jsx');
  const from = src.indexOf('const draftFiles = new Map()');
  const body = src.slice(from, src.indexOf('\n// 셸 모드 입력칸의 자리 글', from)).replaceAll('export ', '');
  const store = new Map();
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const names = 'returnAiAsks, takeBackAsks, draftFiles, draftQuotes, readDraft, writeDraft, seedAiDraft, seedText, hasAiDraft, moveAiDraft, carryAiDraft, clearAiDrafts, readUnsent, seedInputs, heldAsks, returned, shellDraft';
  const noted = new Map(); // 초안 키 → 적어 둔 파일 번호(lib/keptFiles.js noteFiles)
  return { store, noted, ...new Function('localStorage', 'window', 'clearReviewNotes', 'noteFiles', 'createHeldAsks', 'createReturned', 'mergeAiLog', 'returnTexts', 'readRecovered', 'recoveredQueueKey', 'moveSideNotes', 'clearSideNotes', 'clearStyleDrafts', 'sendLine', `${body}\nreturn { ${names} };`)(localStorage, { room }, () => {}, (key, ids) => noted.set(key, ids), createHeldAsks, createReturned, mergeAiLog, returnTexts, readRecovered, recoveredQueueKey, () => {}, () => {}, () => {}, createSendLine()) }; // 곁 질문은 agentKeepText, 방식 물음은 agentSmallKeep.test.mjs
}

test('글과 첨부를 함께 옮김: 첨부를 옮기지 못하면 글도 그대로 둠', async () => {
  const calls = [];
  let fail = true;
  const d = drafts({ soloFileMove: async (...x) => { calls.push(x); if (fail) throw new Error('못 옮김'); return x[2]; } });
  d.store.set('a', '쓰던 글');
  d.draftFiles.set('a', [{ id: 'f1' }, { id: 'f2' }]);
  d.draftQuotes.set('a', [{ id: 9 }]);
  await assert.rejects(d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b'));
  assert.deepEqual([d.store.get('a'), d.store.has('b'), d.draftFiles.has('a')], ['쓰던 글', false, true]);
  fail = false;
  await d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b');
  assert.deepEqual(calls.at(-1), ['solo:claude:a', 'solo:codex:b', ['f1', 'f2']]);
  assert.deepEqual([d.store.has('a'), d.store.get('b'), d.draftFiles.get('b').length, d.draftQuotes.get('b').length], [false, '쓰던 글', 2, 1]);
  assert.deepEqual([d.noted.get('a'), d.noted.get('b')], [[], ['f1', 'f2']], '껐다 켜도 옮긴 자리에서 되살아나게 번호도 따라감');
  await d.carryAiDraft('b', 'c', 'solo:codex:b', 'solo:kiro:c');
  d.store.set('x', '글만'); const n = calls.length;
  await d.carryAiDraft('x', 'y', 'solo:claude:x', 'solo:codex:y');
  assert.equal(calls.length, n, '첨부가 없으면 메인에 묻지 않음');
  assert.equal(d.store.get('y'), '글만');
});

test('저장을 기다리다 플랫폼·폴더를 바꿈: 요청을 거둬 글·파일·고른 글이 모두 새 자리의 입력칸으로 가고, 옮기지 못하면 앞 자리의 입력칸에 있음', async () => {
  let fail = true; const calls = [];
  const d = drafts({ soloFileMove: async (...x) => { calls.push(x); if (fail) throw new Error('못 옮김'); return x[2]; } });
  const shown = []; d.seedInputs.add((key) => shown.push([key, d.readDraft(key)]));
  d.draftFiles.set('a', [{ id: 'f2' }]);
  d.heldAsks.add('a', { text: '보낸 글', files: [{ id: 'f1' }], quotes: [{ id: 9 }] }, { draft: '쓰던 글' });
  assert.deepEqual([d.readDraft('a'), d.hasAiDraft('a')], ['쓰던 글', true]);
  await assert.rejects(d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b'));
  assert.deepEqual([d.heldAsks.all(), d.readDraft('a'), d.draftFiles.get('a').map((f) => f.id), d.store.has('b')], [[], '보낸 글\n쓰던 글', ['f1', 'f2'], false]);
  assert.deepEqual(shown, [['a', '보낸 글\n쓰던 글']], '열려 있는 입력칸에 바로 보임');
  fail = false; await d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b');
  assert.deepEqual([calls.at(-1)[2], d.store.has('a'), d.readDraft('b'), d.draftFiles.get('b').length, d.draftQuotes.get('b').length, d.hasAiDraft('a')], [['f1', 'f2'], false, '보낸 글\n쓰던 글', 2, 1, false]);
  // 바꾸기 직전에 이미 넘긴 요청은 그 자리에 두고, 새로 쓴 글만 옮김. 앞 작업의 탭도 닫지 않음
  const ask = d.heldAsks.add('b', { text: '넘긴 글' }, { draft: '새 글' }); d.heldAsks.go(ask);
  await d.carryAiDraft('b', 'c', 'solo:codex:b', 'solo:kiro:c');
  assert.deepEqual([d.readDraft('c'), d.store.get('b'), d.hasAiDraft('b')], ['새 글', '넘긴 글', true]);
  d.heldAsks.done(ask); assert.deepEqual([d.hasAiDraft('b'), d.store.has('b')], [false, false]);
  const home = read('src/components/Home.jsx');
  assert.match(home, /takeBackAsks\(draftKeyOf\(fromKey\)\);[^\n]*\n[^\n]*\n\s+const carry = carryFrom\(fromKey\);\n\s+const key = await startPlatform\(/, '새 작업을 만들기 전에 거둠');
  assert.match(home, /if \(from\) takeBackAsks\(draftKeyOf\(from\)\);[^\n]*\n\s+try \{\n\s+const where = chooseFolder/, '막힌 작업에서 새 작업을 만들 때도 폴더를 고르기 전에 거둠');
  assert.match(home, /=== sessionFolder\) return;\n\s+takeBackAsks\(draftKey\);/);
  assert.match(home, /key !== fromKey && !hasAiDraft\(draftKeyOf\(fromKey\)\) && liveDesk/);
});

test('[작업으로 맡기기]로 넘어온 글: 고치거나 보낼 때까지 쓰던 글로 보고, 플랫폼을 바꾸면 따라가며, 디스크에는 쓰지 않음', async () => {
  const d = drafts();
  d.seedAiDraft('a', '질문과 답');
  assert.equal(d.hasAiDraft('a'), true, '있는 글로 봐서 시작 탭을 닫거나 다시 쓰지 않음');
  assert.equal(d.seedText('a'), '질문과 답');
  assert.equal(d.seedText('a'), '질문과 답', '화면에 그려도 남음(다른 탭에 다녀와도 그대로)');
  await d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b');
  assert.deepEqual([d.hasAiDraft('a'), d.seedText('b')], [false, '질문과 답']);
  assert.equal(d.store.size, 0, '옮겨도 디스크에는 쓰지 않음');
  d.writeDraft('b', '질문과 답, 고침');
  assert.deepEqual([d.seedText('b'), d.readDraft('b')], ['', '질문과 답, 고침'], '고친 뒤로는 여느 초안');
  d.writeDraft('b', '');
  assert.equal(d.hasAiDraft('b'), false, '보내거나 다 지우면 되살아나지 않음');
});

test('넘어온 글은 로그아웃·계정 전환·이 Mac 의 자료 지우기에서 비워짐', () => {
  const d = drafts();
  d.seedAiDraft('draft:a:1:x', '질문과 답');
  d.clearAiDrafts();
  assert.equal(d.hasAiDraft('draft:a:1:x'), false);
  const app = read('src/App.jsx');
  const reset = app.slice(app.indexOf('const resetSession = useCallback('), app.indexOf('answerReviewEdits.current.clear();'));
  assert.match(reset, /\n    clearAiDrafts\(\{ keep: !!hold \}\);/, '로그아웃·서버 바꾸기·로그인 만료가 모두 지나는 자리(계정에 남기는 때만 keep)');
  assert.match(app, /onWiped=\{\(\) => \{[^]{0,120}clearAiDrafts\(\);/);
});

test('이미 열려 있던 빈 새 작업으로 글이 넘어와도 입력칸에 바로 보임', () => {
  const d = drafts();
  const seen = [];
  d.seedInputs.add((key) => seen.push([key, d.seedText(key)]));
  d.seedAiDraft('a', '질문과 답');
  d.seedAiDraft('a', '');
  assert.deepEqual(seen, [['a', '질문과 답']]);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /const onSeed = \(key\) => \{ if \(key === draftKey\) \{ show\(\);[^\n]* \} \};\n    seedInputs\.add\(onSeed\);\n    return \(\) => seedInputs\.delete\(onSeed\);/);
});

test('시작 화면: 플랫폼을 바꾸면 새 탭을 그리기 전에 옮기고, 다른 작업을 열 때 쓰던 글이 있으면 시작 탭을 닫지 않음', () => {
  const home = read('src/components/Home.jsx');
  const sw = home.slice(home.indexOf('async function switchStartAi'), home.indexOf('// 새 작업(목록 위 주 단추'));
  assert.match(sw, /const carry = carryFrom\(fromKey\);/);
  assert.match(home, /const carryFrom = \(from\) => \(from && hasAiDraft\(draftKeyOf\(from\)\) \?/);
  assert.match(sw, /startPlatform\(ai, \{ selectedFolder: folder, quick: true, carry \}\)/);
  assert.match(home, /await carry\?\.\(key\);\n      seedAiDraft\([^\n]+\n      show\(\);\n      desk\.openChat\(key\);/);
  assert.match(home, /desk\.openChat\(key\); if \(!keepsWork\(tab\.id\)\) desk\.closeChat\(tab\.id\);/);
  const line = home.split('\n').find((x) => x.includes('const keepsWork = '));
  const keeps = (draft, side) => new Function('hasAiDraft', 'hasSideNotes', 'draftKeyOf', `${line}\nreturn keepsWork;`)((k) => k === 'draft:t' && draft, (k) => k === 't' && side, (k) => `draft:${k}`)('t');
  assert.deepEqual([keeps(false, false), keeps(true, false), keeps(false, true)], [false, true, true], '곁 질문만 있어도 남김');
});

test('기본 폴더를 쓸 수 없어 폴더 선택 창으로 다시 시작해도 쓰던 글이 새 작업으로 따라가고, 폴더 고르기를 그만두면 그대로 남음', async () => {
  const home = read('src/components/Home.jsx');
  const from = home.indexOf('async function startPlatform(');
  const body = home.slice(from, home.indexOf('// 터미널로 여는 에이전트', from));
  const start = async (picked) => {
    const log = [];
    const desk = { visible: true, activePane: 'main', panes: { main: 'old' }, tabs: [], openChat: (k) => log.push(`open ${k}`), openNew: (ai) => log.push(`new ${ai}`) };
    const env = {
      platformRequest: { current: 0 }, desk, liveDesk: { current: desk }, startStillCurrent: () => true, document: {}, focusDeskInput() {}, narrow: false, setListOpen() {},
      check: {}, aiCheckLabel: () => ({ ok: true }), aiLabelOf: (x) => x, window: { room: {} }, activity: {}, data: null, parseSolo: () => null,
      homeStartFolder: async (_room, { chooseFolder }) => { if (!chooseFolder) return '/gone'; log.push('pick'); if (!picked) throw Object.assign(new Error('그만둠'), { code: 'cancelled' }); return picked; },
      opening: { current: new Map() }, createSoloSession: async (_room, _ai, folder) => { if (folder !== picked) throw Object.assign(new Error('쓸 수 없는 폴더'), { code: 'folder_blocked' }); return 'solo:codex:new'; },
      root: { current: {} }, load() {}, onToast: (text) => log.push(text), t: (k) => k, hasAiDraft: () => false, keepsWork: () => false, draftKeyOf: (k) => k, seedAiDraft() {}, takeAskHandoff: () => '',
    };
    const run = new Function(...Object.keys(env), `${body}\nreturn startPlatform;`)(...Object.values(env));
    const key = await run('codex', { quick: true, carry: async (k) => { log.push(`carry ${k}`); } });
    return { key, log };
  };
  assert.deepEqual(await start('/ok'), { key: 'solo:codex:new', log: ['쓸 수 없는 폴더', 'pick', 'carry solo:codex:new', 'open solo:codex:new'] });
  assert.deepEqual(await start(null), { key: undefined, log: ['쓸 수 없는 폴더', 'pick'] });
});

test('새 작업은 정말 빈 탭만 다시 쓰고, 말이 메모리에서 밀려난 옛 작업·되풀이를 둔 작업은 열지 않아요(MR-21)', async () => {
  const home = read('src/components/Home.jsx');
  const from = home.indexOf('async function startPlatform(');
  const body = home.slice(from, home.indexOf('// 터미널로 여는 에이전트', from));
  const empty = { has: false, used: false, hasLocalTranscript: false, custom: false, busy: '', blocked: '', cwd: '/w' };
  const start = async (info) => {
    const opened = [];
    const desk = { visible: true, activePane: 'main', panes: { main: 'other', includes: () => false }, tabs: [{ kind: 'chat', id: 'old' }], openChat: (k) => opened.push(k), openNew() {} };
    const env = {
      platformRequest: { current: 0 }, desk, liveDesk: { current: desk }, startStillCurrent: () => true, document: {}, focusDeskInput() {}, narrow: false, setListOpen() {}, blankTask,
      check: {}, aiCheckLabel: () => ({ ok: true }), aiLabelOf: (x) => x, window: { room: { soloInfo: async () => info } }, activity: {}, data: null, parseSolo: () => ({ fresh: true, ai: 'claude' }),
      homeStartFolder: async () => '/w', opening: { current: new Map() }, createSoloSession: async () => 'new',
      root: { current: {} }, load() {}, onToast() {}, t: (k) => k, hasAiDraft: () => false, keepsWork: () => false, draftKeyOf: (k) => k, seedAiDraft() {}, takeAskHandoff: () => '',
    };
    await new Function(...Object.keys(env), `${body}\nreturn startPlatform;`)(...Object.values(env))('claude', { quick: true });
    return opened;
  };
  assert.deepEqual(await start(empty), ['old'], '빈 탭은 다시 씀');
  assert.deepEqual(await start({ ...empty, used: true }), ['new'], '기억에 없을 뿐 쓴 작업');
  assert.deepEqual(await start({ ...empty, routine: { on: true } }), ['new'], '되풀이를 둔 작업');
  assert.deepEqual(await start({ ...empty, has: true }), ['new']);
  assert.deepEqual(await start({ ...empty, cwd: '/else' }), ['new']);
  assert.deepEqual(await start(null), ['new'], '모르면 새로 만듦');
});

test('이미 쓴 작업은 기록이 메모리에서 밀려났어도 폴더를 바꿀 수 없어요(바꾸면 하던 대화가 빈 새 작업으로 갈림)', () => {
  const home = read('src/components/Home.jsx');
  const from = home.indexOf('const started = !!info?.has');
  const line = home.indexOf('const folderFree =', from);
  const body = home.slice(from, home.indexOf('\n', line));
  const free = (info, more = {}) => new Function('info', 'target', 'entries', 'working', 't', `${body}\nreturn folderFree;`)(info, { hasLocalTranscript: false }, more.entries || [], !!more.working, (k) => k);
  const blank = { has: false, used: false, channel: null, locked: false };
  assert.equal(free(blank), true, '아무것도 하지 않은 새 작업');
  assert.equal(free({ ...blank, used: true }), false, '실패했거나 셸만 쓴 작업');
  assert.equal(free({ ...blank, has: true }), false);
  assert.equal(free(blank, { entries: [{}] }), false);
  assert.equal(free(blank, { working: true }), false);
  assert.equal(free(null), false, '아직 모르면 바꾸지 못함');
});

test('대기 요청을 취소하면(MA5b-17) 쓰던 글·파일·고른 글을 지우지 않고 함께 두고, 셸 명령은 섞지 않고 보내지 못한 글 목록에 둠', () => {
  const d = drafts();
  const back = (text, more = {}) => d.returnAiAsks([{ text, ...more }], () => 'k');
  d.writeDraft('k', '쓰던 글');
  d.draftFiles.set('k', [{ id: 'f1' }]);
  d.draftQuotes.set('k', [{ id: 1 }]);
  back('취소한 글', { files: [{ id: 'f2' }], quotes: [{ id: 2 }] });
  assert.equal(d.readDraft('k'), '취소한 글\n\n쓰던 글');
  assert.deepEqual([d.draftFiles.get('k').map((f) => f.id), d.draftQuotes.get('k').map((q) => q.id)], [['f2', 'f1'], [2, 1]], '글처럼 돌려놓은 것이 앞에');
  d.returnAiAsks([{ scope: 1, text: '첫 말', files: [{ id: 'a' }] }, { scope: 1, text: '둘째 말', files: [{ id: 'b' }] }], () => 'k3');
  assert.deepEqual([d.readDraft('k3'), d.draftFiles.get('k3').map((f) => f.id)], ['첫 말\n\n둘째 말', ['a', 'b']], '보낸 차례대로');
  for (const [typed, text, want, left = []] of [['', '글', '글'], ['', '!ls', '!ls'], ['!', '글', '글'], ['!rm x', '글', '!rm x', ['글']], ['쓰던 글', '!ls', '쓰던 글', ['!ls']], ['!rm x', '!ls', '!rm x', ['!ls']]]) {
    d.writeDraft('k', typed);
    d.store.delete('k:unsent:drafts');
    back(text);
    back(text); // 같은 것을 다시 돌려놓아도 하나
    assert.deepEqual([d.readDraft('k'), d.readUnsent('k').map((x) => x.text)], [want, left], `${typed} + ${text}`);
  }
  d.writeDraft('k', '');
  assert.equal(d.hasAiDraft('k'), true, '목록에만 남아도 쓰던 것이 있는 자리');
  d.moveAiDraft('k', 'k2');
  assert.deepEqual([d.readUnsent('k'), d.readUnsent('k2').map((x) => x.text)], [[], ['!ls']], '자리를 옮기면 함께');
  const src = read('src/components/AiChat.jsx');
  assert.match(src, /if \(action === 'cancel' && \(r\?\.text \|\| r\?\.files\?\.length\)\) returnAiAsks\(/);
  assert.equal(read('electron/main.mjs').match(/text: out\.text, files: returnFiles\(\w+, out\), \.\.\.\(out\.quotes \? \{ quotes: out\.quotes \} : \{\}\)/g).length, 2, '채널과 작업 모두 고른 글도 돌려줌');
});

test('돌려놓은 답을 보내고 기다리다 플랫폼을 바꿈: 새 자리의 입력칸에 그대로 보이고 이 Mac 에는 적던 글만 남음(정함 197)', async () => {
  const d = drafts({});
  d.heldAsks.add('a', { text: '!Qwer12zz\n\n적던 글', own: '적던 글', said: ['!Qwer12zz'] });
  await d.carryAiDraft('a', 'b', 'solo:claude:a', 'solo:codex:b');
  assert.deepEqual([d.readDraft('b'), [...d.store]], ['!Qwer12zz\n\n적던 글', [['b', '적던 글']]]);
  // ! 로 시작하는 돌려놓은 답은 셸 명령이 아니고, 사람이 쓴 셸 명령에는 섞지 않음
  d.returned.add('c', '!Qwer12zz'); d.store.set('e', '!ls'); d.returned.add('e', '답');
  assert.deepEqual(['b', 'c', 'e'].map((k) => d.shellDraft(k)), [false, false, true]);
});
