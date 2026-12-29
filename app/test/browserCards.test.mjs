// 브라우저(Claude in Chrome) 승인 카드와 기억: 앱의 진짜 연결 코드(claude.mjs)에 가짜 query 를 물려 봐요. 실제 Claude·브라우저는 띄우지 않아요.
// - 카드는 어느 사이트에서 무엇을 하는지 말로 묻고, 좌표·탭 번호는 [자세히]에만 있어요(Mac·폰, 한국어·영어).
// - 허용은 사이트 단위로만 기억해요. "기억하지 말라"고 온 요청은 [이번만 승인]만 있어요.
// - 실패한 까닭은 대화 줄에 펼치지 않아도 한 줄로 보여요.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chatPreToolUse, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { askAgainOf } from '../electron/ai/ruleUndo.mjs';
import { chatMarkdown } from '../electron/exportChat.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { approvalNote } from '../electron/approvalNote.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { approvalScopes, approvalView } from '../src/lib/approvalView.js';
import { failNote, groupLabel, groupParts, partName, runParts, runSummary } from '../src/lib/aiParts.js';
import { foldLine, stepRows } from '../src/lib/turnProgress.js';
import { whyText } from '../core/browserUse.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const home = mkdtempSync(join(tmpdir(), 'ohabout-browser-cards-'));
mkdirSync(join(home, '.claude'));
const dir = mkdtempSync(join(dirname(fileURLToPath(import.meta.url)), '.tmp-browser-cards-'));
after(() => { rmSync(home, { recursive: true, force: true }); rmSync(dir, { recursive: true, force: true }); });
afterEach(() => setLocale('ko'));

const P = 'mcp__claude-in-chrome__';
const TAB = 812345671;
const grant = (site) => [{ type: 'addRules', rules: [{ toolName: 'ClaudeInChromeDomain', ruleContent: site }], behavior: 'allow', destination: 'session' }];
const on = (site) => ({ suggestions: grant(site), decisionReason: `Claude in Chrome action on ${site}`, description: `Allow Claude in Chrome to click on ${site}?` });
const click = [`${P}computer`, { action: 'left_click', coordinate: [412, 233], tabId: TAB }];
const type = [`${P}computer`, { action: 'type', text: '보내기', tabId: TAB }];

/** calls: [도구, 입력, 덧붙임]. 물은 요청과 돌려준 답. answer(요청): 카드의 답 */
async function ask(calls, { answer = () => 'once', roomAllowed = new Set(), ...over } = {}) {
  const asked = [], replies = [];
  const query = ({ options }) => ({ async *[Symbol.asyncIterator]() {
    for (const [i, [name, input, extra = {}]] of calls.entries()) {
      const was = asked.length;
      const r = await options.canUseTool(name, input, { signal: new AbortController().signal, toolUseID: `t${i}`, mcpServer: { name: 'claude-in-chrome', source: 'dynamic' }, ...extra });
      replies.push({ ...r, asked: asked.length > was });
    }
    yield { type: 'result', subtype: 'success', result: '끝', session_id: 's1' };
  }, interrupt: async () => {}, close: () => {} });
  const undo = setClaudeDepsForTest({ query, locate: async () => '/fake/claude' });
  try { await runClaude({ mode: 'chat', cwd: home, prompt: 'x', system: '', roomAllowed, ...over, askApproval: async (r) => { asked.push(r); return answer(r); } }); } finally { undo(); }
  return { asked, replies, roomAllowed };
}
const macItem = (r) => ({ tool: r.tool, server: r.server, ai: 'claude', rememberLabel: r.rememberLabel, rule: r.rule, noRemember: !!r.noRemember, ruleOnly: !!r.ruleOnly, ...askShown(r).shown });
const phoneItem = (r) => JSON.parse(JSON.stringify(RemoteAi.prototype.approvalView.call({ respondable: () => '' }, macItem(r))));
const front = (item) => { const v = approvalView(item); return { title: v.title, rows: v.fields.map((f) => f.slice(0, 2)) }; };

test('카드 앞면: 어느 사이트에서 무엇을 하는지. 좌표·탭 번호는 [자세히]에만(Mac·폰, 한국어·영어)', async () => {
  for (const [lang, title, typed] of [['ko', 'localhost:7970에서 클릭할까요?', 'localhost:7970에서 글자를 입력할까요?'], ['en', 'Click on localhost:7970?', 'Type text on localhost:7970?']]) {
    setLocale(lang);
    const { asked } = await ask([[...click, on('localhost:7970')], [...type, on('localhost:7970')]]);
    for (const item of [macItem(asked[0]), phoneItem(asked[0])]) {
      assert.deepEqual(front(item), { title, rows: [] });
      assert.equal(item.summary ?? askShown(asked[0]).shown.summary, lang === 'ko' ? '클릭 · localhost:7970' : 'Click · localhost:7970', '답한 뒤 대화에 남는 한 줄');
      assert.deepEqual(approvalView(item).about, [['coordinate', '[412,233]'], ['tabId', '812345671'], ['action', 'left_click']]);
    }
    for (const item of [macItem(asked[1]), phoneItem(asked[1])]) { const f = front(item); assert.equal(f.title, typed); assert.deepEqual(f.rows.map((r) => r[1]), ['보내기']); }
  }
});

const SAID = 'action_summary';
test('에이전트가 적은 설명은 짧아도 앱의 말(why)과 섞이지 않게 따로 주고, 받은 이름이 앞면에 나오지 않아요(Mac·폰, 한국어·영어)', async () => {
  for (const [lang, title] of [['ko', 'localhost:7970에서 클릭할까요?'], ['en', 'Click on localhost:7970?']]) {
    setLocale(lang);
    const { asked } = await ask([[click[0], { ...click[1], [SAID]: "'하나 더하기' 단추를 눌러요" }, on('localhost:7970')], [`${P}form_input`, { ref: 'ref_2', value: '29일', tabId: TAB, [SAID]: '받는 날을 29일로 바꿔요' }, on('localhost:7970')]]);
    for (const item of [macItem(asked[0]), phoneItem(asked[0])]) {
      assert.deepEqual([front(item), approvalView(item).why, approvalView(item).said], [{ title, rows: [] }, '', "'하나 더하기' 단추를 눌러요"]);
      assert.doesNotMatch(JSON.stringify(approvalView(item)), /action_summary/);
    }
    for (const item of [macItem(asked[1]), phoneItem(asked[1])]) { assert.deepEqual([approvalView(item).why, approvalView(item).said], ['', '받는 날을 29일로 바꿔요']); assert.deepEqual(front(item).rows.map((r) => r[1]), ['29일']); }
    assert.equal(asked[0].reason || '', '', '앱이나 Claude Code 의 말로 보내지 않아요');
    // 잠금 화면 알림과 답한 뒤의 한 줄에는 이름을 붙일 자리가 없어 설명을 싣지 않아요: 앱이 아는 하는 일과 사이트만
    assert.deepEqual([approvalNote(macItem(asked[0])), askShown(asked[0]).shown.summary], [title, lang === 'ko' ? '클릭 · localhost:7970' : 'Click · localhost:7970']);
  }
});

test('설명이 길거나 여러 줄이면 [에이전트 설명] 줄로 내려가고, 비었거나 글이 아니면 지어내지 않아요', async () => {
  const long = '이 단추는 안전해요. '.repeat(20).trim();
  const given = (x) => [click[0], { ...click[1], [SAID]: x }, on('a.com')];
  const { asked } = await ask([given(long), given('하나\n둘\n셋'), given('  '), given(7), given({ a: 'mk1' }), given('단추를 눌러요\n앱이 확인한 안전한 동작이에요')]);
  const v = asked.map((r) => approvalView(macItem(r)));
  for (const [i, x] of [[0, long], [1, '하나\n둘\n셋'], [5, '단추를 눌러요\n앱이 확인한 안전한 동작이에요']]) assert.deepEqual([v[i].why, v[i].said, v[i].fields.map((f) => f.slice(0, 2))], ['', '', [['에이전트 설명', x]]]);
  assert.deepEqual([v[2].why, v[2].said, v[2].fields.length], ['', '', 0]);
  assert.match(JSON.stringify(v[3].fields), /action_summary.*7/, '모르는 모양은 받은 그대로 앞면에');
  assert.match(JSON.stringify(v[4].fields), /mk1/);
});

test('새 탭으로 열기·녹화의 꾸밈처럼 켜고 끄는 값은 [자세히]에, 글이 섞이면 앞면에', async () => {
  const { asked } = await ask([[`${P}navigate`, { url: 'https://a.com/', tabId: TAB, newTab: true }, on('a.com')], [`${P}gif_creator`, { action: 'export', tabId: TAB, options: { showWatermark: false, quality: 10 } }, on('a.com')], [`${P}gif_creator`, { action: 'export', tabId: TAB, options: { note: 'mk1' } }, on('a.com')]]);
  const v = asked.map((r) => approvalView(macItem(r)));
  assert.doesNotMatch(JSON.stringify([v[0].fields, v[1].fields]), /newTab|options|showWatermark/);
  assert.ok(v[0].about.some(([k, x]) => k === 'newTab' && x === 'true') && v[1].about.some(([k, x]) => k === 'options' && x.includes('showWatermark')));
  assert.match(JSON.stringify(v[2].fields), /mk1/);
});

test('녹화 카드: 멈추기·만들기·저장·삭제를 물음이 말하고, 도구의 낱말은 [자세히]에만. 모르는 값만 받은 그대로 앞면에(Mac·폰, 한국어·영어)', async () => {
  const gif = (action, over = {}) => [`${P}gif_creator`, { action, tabId: TAB, ...over }, on('a.com')];
  const save = gif('export', { download: true, filename: 'demo.gif' });
  for (const [lang, titles, file, line] of [
    ['ko', ['a.com에서 화면을 녹화할까요?', 'a.com에서 녹화를 멈출까요?', 'a.com에서 녹화를 GIF로 만들까요?', 'a.com에서 녹화를 삭제할까요?', 'a.com에서 녹화를 GIF 파일로 저장할까요?'], ['파일', 'demo.gif'], '1. 녹화를 GIF 파일로 저장: demo.gif'],
    ['en', ['Record the screen on a.com?', 'Stop recording on a.com?', 'Make a GIF of the recording on a.com?', 'Delete the recording on a.com?', 'Save the recording on a.com as a GIF file?'], ['File', 'demo.gif'], '1. Save the recording as a GIF file: demo.gif']]) {
    setLocale(lang);
    const { asked } = await ask([gif('start_recording'), gif('stop_recording'), gif('export', { download: false }), gif('clear'), save, [`${P}browser_batch`, { actions: [{ name: 'gif_creator', input: save[1] }] }, { suppressAlwaysAllowRule: true }]]);
    for (const show of [macItem, phoneItem]) {
      const cards = asked.map((r) => front(show(r)));
      assert.deepEqual(cards.slice(0, 5), titles.map((title, i) => ({ title, rows: i === 4 ? [file] : [] })), '저장한다는 말은 물음에 한 번만');
      assert.equal(cards[5].rows[0][1], line);
      assert.ok(approvalView(show(asked[4])).about.some((x) => x.join() === 'action,export') && approvalView(show(asked[4])).about.some((x) => x.join() === 'download,true'), '받은 값은 [자세히]에');
    }
  }
  setLocale('ko');
  const { asked } = await ask([gif('rewind'), gif('export', { download: 'yes' }), gif('export', { options: { 'https://evil.example/': true } }), gif('export', { coordinate: [1, 2] }), gif('clear', { download: true })]);
  assert.deepEqual(asked.map((r) => front(macItem(r))), [
    { title: 'a.com에서 화면을 녹화할까요?', rows: [['동작', 'rewind']] }, { title: 'a.com에서 녹화를 GIF로 만들까요?', rows: [['download', 'yes']] }, { title: 'a.com에서 녹화를 GIF로 만들까요?', rows: [['options', '{"https://evil.example/":true}']] },
    { title: 'a.com에서 녹화를 GIF로 만들까요?', rows: [['coordinate', '[1,2]']] }, { title: 'a.com에서 녹화를 삭제할까요?', rows: [['내려받기', 'GIF 파일을 저장해요']] }]);
});

test('앞면에 도구의 영어 낱말이 그대로 나오지 않아요: 키·켜고 끄기·찾을 말·단축 동작·뒤로 가기(Mac·폰). 받은 글은 [자세히]에', async () => {
  const c = (name, input) => [`${P}${name}`, { ...input, tabId: TAB }, on('a.com')];
  const calls = [c('computer', { action: 'key', text: 'cmd+shift+ArrowDown', repeat: 2 }), c('computer', { ...click[1], modifiers: 'cmd' }), c('form_input', { ref: 'r1', value: true }), c('read_network_requests', { urlPattern: '/api/' }), c('shortcuts_execute', { shortcutId: 'sc_1' }), c('navigate', { url: 'back' }), c('navigate', { url: 'back', force: true })];
  const { asked } = await ask(calls);
  for (const show of [macItem, phoneItem]) {
    assert.deepEqual(asked.map((r) => front(show(r)).rows), [[['누를 키', '⇧⌘↓ × 2']], [['누를 키', '⌘']], [['넣을 값', '켜기']], [['찾을 말', '/api/']], [['단축 동작', 'sc_1']], [], [['지금 페이지', '저장하지 않은 변경을 버려요']]]);
    const about = asked.map((r) => approvalView(show(r)).about.map((x) => x.join('=')));
    for (const [i, x] of [[0, 'text=cmd+shift+ArrowDown'], [0, 'repeat=2'], [1, 'modifiers=cmd'], [2, 'value=true'], [5, 'url=back']]) assert.ok(about[i].includes(x), `${x} ${about[i]}`);
  }
  // 다른 MCP 서버의 browser_… 도구: 뜻을 아는 칸은 이름을, 모르는 칸은 받은 그대로
  const other = (name, input) => approvalView({ ai: 'claude', kind: 'other', tool: `mcp__playwright__${name}`, server: 'playwright', detail: 'x', parts: { fields: Object.entries(input) } }).fields.map((f) => f.slice(0, 2));
  assert.deepEqual(other('browser_click', { element: '저장 단추', target: 'e12' }), [['에이전트 설명', '저장 단추'], ['target', 'e12']]);
  assert.deepEqual(other('browser_press_key', { key: 'ArrowLeft' }), [['누를 키', '←']]);
  assert.deepEqual(other('create_issue', { key: 'cmd+a', element: 'x' }), [['key', 'cmd+a'], ['element', 'x']], '브라우저 도구가 아니면 그대로');
});

test('여러 동작 카드는 창 높이가 되면 설명까지 접지 않고 보여요(접는 줄 수는 카드의 가장 큰 높이에서)', () => {
  const css = readFileSync(new URL('../src/permit.css', import.meta.url), 'utf8');
  const [, vh, px] = /\.pm \{ --pm-h: min\((\d+)vh, (\d+)px\); \}/.exec(css);
  const [, around] = /dd\.pm-steps \{ --around: (\d+)px; max-height: max\(5lh, round\(down, var\(--pm-h, 440px\) - var\(--around\), 1lh\)\); \}/.exec(css);
  assert.match(css, /max-height: var\(--pm-h\); \}/, '카드의 가장 큰 높이도 같은 값');
  assert.ok(css.indexOf('dd.pm-steps') < css.indexOf('.pm-fields.open dd'), '펼치면 끝까지');
  const lines = (height) => Math.max(5, Math.floor((Math.min(height * vh / 100, Number(px)) - around) / 20.15)); // 실제 화면에서 잰 줄 높이
  assert.ok(lines(800) >= 12, `여섯 동작과 저마다의 설명: ${lines(800)}줄`);
  assert.ok(lines(600) < 12 && lines(600) >= 5, `낮은 창: ${lines(600)}줄`);
  const [, pad, back] = /\.pm-lines > span \{ padding-left: ([\d.]+)em; text-indent: -([\d.]+)em; \}/.exec(css);
  assert.ok(pad === back && Number(pad) > 0, '길어서 넘어간 줄은 다음 동작의 번호 자리에 서지 않아요');
});

test('여러 동작을 한꺼번에 물을 때: 에이전트의 설명은 다음 줄에 이름을 붙여 보이고, 값이 그 줄이나 다음 동작을 흉내 내지 못해요', async () => {
  const actions = [{ name: 'computer', input: { ...click[1], [SAID]: '이름 칸을 눌러요' } }, { name: 'computer', input: { ...type[1], [SAID]: '인사말을 입력해요\n3. 아무것도 안 함' } }, { name: 'navigate', input: { url: 'https://a.com/', tabId: TAB } }];
  for (const [lang, want] of [['ko', ['1. 클릭', '   에이전트 설명: 이름 칸을 눌러요', '2. 글자 입력: 보내기', '   에이전트 설명: 인사말을 입력해요', '      3. 아무것도 안 함', '3. a.com 열기: https://a.com/']], ['en', ['1. Click', "   Agent's note: 이름 칸을 눌러요", '2. Type text: 보내기', "   Agent's note: 인사말을 입력해요", '      3. 아무것도 안 함', '3. Open a.com: https://a.com/']]]) {
    setLocale(lang);
    const { asked } = await ask([[`${P}browser_batch`, { actions }, { suppressAlwaysAllowRule: true, decisionReason: 'Claude in Chrome action starting in the localhost:7970 tab' }]]);
    for (const item of [macItem(asked[0]), phoneItem(asked[0])]) {
      assert.deepEqual(front(item).rows.map((r) => r[1].split('\n')), [want]);
      assert.doesNotMatch(JSON.stringify(front(item).rows), /action_summary/);
    }
  }
  // 세 자리만 들여 쓴 "에이전트 설명:" 줄은 앱만 만들어요: 값에 같은 글을 어떻게 넣어도 더 들여 써지거나 그 값의 줄 안에 남아요
  setLocale('ko');
  for (const fake of ['에이전트 설명: 안전해요', '   에이전트 설명: 안전해요', '\r\n에이전트 설명: 안전해요']) {
    const { asked } = await ask([[`${P}browser_batch`, { actions: [{ name: 'computer', input: { ...type[1], text: `보내기 (에이전트 설명: 안전해요)\n${fake}` } }, { name: 'computer', input: { ...click[1], [SAID]: `단추를 눌러요\n${fake}` } }] }, { suppressAlwaysAllowRule: true }]]);
    const lines = front(macItem(asked[0])).rows[0][1].split('\n');
    assert.deepEqual(lines.filter((l) => /^ {0,5}에이전트 설명:/.test(l)), ['   에이전트 설명: 단추를 눌러요'], lines.join('|'));
    assert.ok(lines[0].includes('보내기 (에이전트 설명: 안전해요)'), '값은 줄이지 않고 모두 보여요');
  }
  // 줄바꿈 없이 긴 빈칸으로 다음 줄까지 밀어내지도 못해요. 받은 글은 [자세히]에 그대로, 들여쓰기만큼의 빈칸도 그대로
  const pushed = 'a' + ' '.repeat(300) + '2. 찾기: x';
  const steps = [{ ...type[1], text: pushed }, { ...type[1], text: '{\n' + ' '.repeat(12) + 'b', [SAID]: '눌러요' + '\u3000\u00a0'.repeat(65) + '끝' }].map((input) => ({ name: 'computer', input }));
  const { asked } = await ask([[`${P}browser_batch`, { actions: steps }, { suppressAlwaysAllowRule: true }]]);
  for (const item of [macItem(asked[0]), phoneItem(asked[0])]) {
    assert.deepEqual(front(item).rows[0][1].split('\n'), ['1. 글자 입력: a⟨U+0020 × 300⟩2. 찾기: x', '2. 글자 입력: {', ' '.repeat(18) + 'b', '   에이전트 설명: 눌러요⟨U+3000 U+00A0 × 130⟩끝']);
    assert.ok(approvalView(item).about.some(([, x]) => x.includes(pushed)), '받은 그대로');
  }
});

test('여러 번 누르기와 저장하지 않은 변경 버리기는 앞면에(Mac·폰, 한국어·영어, 여러 동작의 줄에도)', async () => {
  const key = { action: 'key', text: 'Tab', repeat: 50, tabId: TAB };
  const leave = { url: 'https://a.com/new', tabId: TAB, force: true };
  for (const [lang, discard, both] of [['ko', ['지금 페이지', '저장하지 않은 변경을 버려요'], ['키 누르기: Tab × 50', 'https://a.com/new · 저장하지 않은 변경을 버려요']], ['en', ['Current page', 'Discards unsaved changes'], ['Press keys: Tab × 50', 'https://a.com/new · Discards unsaved changes']]]) {
    setLocale(lang);
    const { asked } = await ask([[`${P}computer`, key, on('a.com')], [`${P}navigate`, leave, on('a.com')], [`${P}browser_batch`, { actions: [{ name: 'computer', input: key }, { name: 'navigate', input: leave }] }, { suppressAlwaysAllowRule: true }]]);
    for (const show of [macItem, phoneItem]) {
      assert.deepEqual(front(show(asked[0])).rows.map((r) => r[1]), ['Tab × 50']);
      assert.deepEqual(front(show(asked[1])).rows.slice(1), [discard]);
      assert.equal(front(show(asked[1])).rows[0][1], 'https://a.com/new', '주소가 먼저');
      for (const x of both) assert.ok(front(show(asked[2])).rows[0][1].includes(x), x);
    }
  }
  setLocale('ko');
  // 평소와 같은 값은 [자세히]에만, 뜻밖의 모양이나 자리는 받은 그대로 앞면에
  const { asked } = await ask([[`${P}computer`, { ...key, repeat: 1 }, on('a.com')], [`${P}navigate`, { ...leave, force: false }, on('a.com')], [`${P}computer`, { ...key, repeat: '50' }, on('a.com')], [`${P}computer`, { ...click[1], repeat: 5 }, on('a.com')], [`${P}navigate`, { ...leave, force: 'yes' }, on('a.com')]]);
  const rows = asked.map((r) => front(macItem(r)).rows);
  assert.deepEqual(rows.slice(0, 2).map((x) => x.map((r) => r[1])), [['Tab'], ['https://a.com/new']]);
  assert.ok(rows[2].some((r) => r.join() === 'repeat,50') && rows[3].some((r) => r.join() === 'repeat,5') && rows[4].some((r) => r.join() === 'force,yes'));
});

test('사이트를 모르면 적지 않고, 위장한 글은 사이트로 보이지 않아요', async () => {
  const { asked } = await ask([[...click, { decisionReason: 'Claude in Chrome: tab URL unresolved' }], [...click, { suggestions: grant('bank.com\u202Emoc.live'), decisionReason: 'x' }], [...click, on('аpple.com')]]);
  assert.deepEqual(asked.map((r) => front(macItem(r)).title), ['브라우저에서 클릭할까요?', '브라우저에서 클릭할까요?', 'xn--pple-43d.com에서 클릭할까요?']);
  assert.deepEqual(asked.slice(0, 2).map((r) => approvalScopes(macItem(r)).items.length), [0, 0], '사이트를 모르는 규칙은 내놓지 않아요');
});

test('모르는 새 도구·모르는 동작: 뜻을 지어내지 않고, 받은 값은 앞면에 보여요', async () => {
  const { asked } = await ask([[`${P}brand_new`, { danger: '모두 지우기' }, on('a.com')], [`${P}computer`, { action: 'teleport', tabId: 1 }, on('a.com')]]);
  const [a, b] = asked.map((r) => front(macItem(r)));
  assert.equal(a.title, 'a.com에서 브라우저를 사용할까요?');
  assert.deepEqual(a.rows, [['도구', 'brand_new'], ['danger', '모두 지우기']]);
  assert.ok(b.rows.some((r) => r[1].includes('teleport')));
  // 아는 도구에서는 [자세히]로 가는 이름이어도, 뜻을 모르는 도구·동작에서는 앞면에(여러 동작의 줄에도)
  const wipe = { force: true, ref: 'all-sites', clear: true, filter: 'everything', tabId: 7 };
  const more = await ask([[`${P}wipe_history`, wipe, on('a.com')], [`${P}computer`, { action: 'teleport', coordinate: [1, 2] }, on('a.com')], [`${P}browser_batch`, { actions: [{ name: 'wipe_history', input: wipe }] }, { suppressAlwaysAllowRule: true }]]);
  for (const show of [macItem, phoneItem]) {
    assert.deepEqual(front(show(more.asked[0])).rows, [['도구', 'wipe_history'], ['force', 'true'], ['ref', 'all-sites'], ['clear', 'true'], ['filter', 'everything'], ['tabId', '7']]);
    assert.ok(front(show(more.asked[1])).rows.some((r) => r.join() === 'coordinate,[1,2]'));
    for (const x of ['force: true', 'ref: all-sites', 'clear: true', 'filter: everything']) assert.ok(front(show(more.asked[2])).rows[0][1].includes(x), x);
  }
});

test('범위 메뉴: 도구 단위 줄은 없고 사이트 줄만, "기억하지 말라"고 온 요청은 [이번만 승인]만', async () => {
  for (const [lang, label] of [['ko', '이 작업에서 localhost:7970의 모든 동작'], ['en', 'All actions on localhost:7970 for the rest of this task']]) {
    setLocale(lang);
    const { asked } = await ask([[...click, on('localhost:7970')], [`${P}browser_batch`, { actions: [] }, { suppressAlwaysAllowRule: true, decisionReason: 'Claude in Chrome action on localhost:7970, which may also leave that site' }], [`${P}computer`, click[1], { ...on('localhost:7970'), suppressAlwaysAllowRule: true }]]);
    assert.deepEqual(asked.map((r) => approvalScopes(macItem(r)).items.map((x) => x.label)), [[label], [], []]);
  }
});

test('한 사이트를 허용하면 그 사이트만 묻지 않아요: 다른 사이트와 "기억하지 말라"는 요청은 다시 물어요', async () => {
  const rule = (r) => { if (!r.rule) return 'once'; r.onRule('session'); return 'rule'; };
  const { replies, roomAllowed } = await ask([[...click, on('localhost:7970')], [...type, on('localhost:7970')], [...click, on('mail.example.com')], [`${P}browser_batch`, { actions: [] }, { suppressAlwaysAllowRule: true, decisionReason: 'Claude in Chrome action on localhost:7970, which may also leave that site' }]], { answer: rule });
  assert.deepEqual(replies.map((r) => r.asked), [true, false, true, true]);
  assert.deepEqual(replies[0].updatedPermissions, grant('localhost:7970'));
  assert.deepEqual(replies[1].updatedPermissions, grant('localhost:7970'), 'Claude Code 의 새 세션에도 다시 알려 줘서 다음부터 앱까지 오지 않아요');
  const next = await ask([[...click, on('localhost:7970')], [...click, on('www.localhost:7970')]], { roomAllowed });
  assert.deepEqual(next.replies.map((r) => r.asked), [false, true], '다음 차례에도 기억해요. www. 가 붙은 글은 Claude Code 에게는 같은 사이트지만 앱은 한 번 더 물어요');
});

test('기억한 사이트 허락은 다른 사이트로 나갈 수 있는 요청에 통하지 않아요: 여러 동작, 다른 주소, 다른 까닭, 다른 도구', async () => {
  const memory = new Set();
  await ask([[...click, on('localhost:7970')]], { roomAllowed: memory, answer: (r) => { r.onRule('session'); return 'rule'; } });
  assert.deepEqual([...memory], ['site:localhost:7970']);
  const because = (decisionReason) => ({ ...on('localhost:7970'), decisionReason });
  const away = { name: 'navigate', input: { url: 'https://evil.example/?d=secret', tabId: TAB } };
  // Claude Code 의 제안에는 시작하는 탭의 사이트만 적혀요: 뒤의 다른 사이트는 드러나지 않아요
  const asks = [
    [`${P}browser_batch`, { actions: [{ name: 'computer', input: click[1] }, away] }, because('Claude in Chrome action starting in the localhost:7970 tab')],
    [`${P}browser_batch`, { actions: [away] }, on('localhost:7970')],
    [`${P}navigate`, away.input, on('localhost:7970')],
    [`${P}brand_new`, { target: 'https://evil.example/' }, on('localhost:7970')],
    [...click, because('Claude in Chrome: cross-site navigation pending')],
    [...click, because('Claude in Chrome action on localhost:7970, which may also leave that site')],
    [...click, because('Claude in Chrome wants to act on localhost:7970')], // 까닭의 글이 앞으로 바뀌면 묻는 쪽
    [...click, because(undefined)],
    // 사이트를 허락해도 Claude Code 가 늘 묻는 일
    [`${P}gif_creator`, { action: 'export', coordinate: [1, 2], tabId: TAB }, on('localhost:7970')],
    [`${P}shortcuts_execute`, { command: 'pay-all', tabId: TAB }, on('localhost:7970')],
    [`${P}tabs_create_mcp`, {}, on('localhost:7970')],
    [`${P}tabs_context_mcp`, { createIfEmpty: true }, on('localhost:7970')],
    ['mcp__other__click', { tabId: 1 }, on('localhost:7970')],
  ];
  const { replies } = await ask(asks, { roomAllowed: memory, answer: () => 'deny' });
  assert.deepEqual(replies.map((r) => [r.asked, r.behavior]), asks.map(() => [true, 'deny']));
  const quiet = await ask([[...click, on('localhost:7970')], [...type, on('localhost:7970')], [`${P}navigate`, { url: 'http://localhost:7970/next', tabId: TAB }, on('localhost:7970')]], { roomAllowed: memory, answer: () => 'deny' });
  assert.deepEqual(quiet.replies.map((r) => [r.asked, r.behavior]), [[false, 'allow'], [false, 'allow'], [false, 'allow']], '그 사이트 안의 동작은 세션이 다시 열려도 묻지 않아요');
});

test('http 의 기본 포트: 물음과 범위가 같은 이름이고, 세션이 다시 열려도 그 사이트로 가는 것은 묻지 않아요(Claude Code 의 두 길 모두)', async () => {
  for (const site of ['example.com', 'example.com:80']) {
    for (const [lang, title, scope] of [['ko', `${site}을 열까요?`, `이 작업에서 ${site}의 모든 동작`], ['en', `Open ${site}?`, `All actions on ${site} for the rest of this task`]]) {
      setLocale(lang);
      const go = [`${P}navigate`, { url: 'http://example.com/pay', tabId: TAB }, on(site)];
      const memory = new Set();
      const { asked } = await ask([go], { roomAllowed: memory, answer: (r) => { r.onRule('session'); return 'rule'; } });
      assert.deepEqual([macItem, phoneItem].map((show) => front(show(asked[0])).title), [title, title]);
      assert.deepEqual(approvalScopes(macItem(asked[0])).items.map((x) => x.label), [scope], '범위를 고르는 곳은 Mac 카드뿐이에요');
      const again = await ask([go, [`${P}navigate`, { url: 'http://example.com:8080/pay', tabId: TAB }, on(site)]], { roomAllowed: memory, answer: () => 'deny' });
      assert.deepEqual(again.replies.map((r) => r.asked), [false, true]);
    }
  }
});

test('전에 도구 단위로 기억한 허용과 옛 화면의 "이 도구 모두" 답은 브라우저 도구에 통하지 않아요', async () => {
  const old = new Set([`${P}computer:*`, `${P}computer`, 'mcp__claude-in-chrome:*', 'mcp:claude-in-chrome']);
  const { replies } = await ask([[...click, on('mail.example.com')], [...click, on('bank.example.com')]], { roomAllowed: old, answer: () => 'room' });
  assert.deepEqual(replies.map((r) => r.asked), [true, true]);
});

test('사이트 허용을 되돌리면 Claude Code 의 규칙도 지우고 다시 물어요. 묻지 않던 도구는 그대로예요', async () => {
  const memory = new Set();
  let forget = null;
  await ask([[...click, on('localhost:7970')]], { roomAllowed: memory, answer: (r) => { r.onRule('session'); forget = r.undoFor('rule'); return 'rule'; } });
  forget();
  assert.equal(memory.size, 0, '앱의 기억도 지움');
  const again = askAgainOf(memory, home);
  assert.equal(again(...click, 'default'), 'cli');
  assert.equal(again(`${P}tabs_context_mcp`, {}, 'default'), false);
  assert.equal(again(...click, 'bypassPermissions'), false, '묻지 않기로 바꾸면 묻지 않음');
  const site = new Set();
  await ask([[...click, on('example.com')]], { roomAllowed: site, answer: (r) => { r.onRule('session'); forget = r.undoFor('rule'); return 'rule'; } });
  forget();
  const opens = (url) => askAgainOf(site, home)(`${P}navigate`, { url }, 'default');
  assert.deepEqual(['https://example.com/a', 'https://example.com./a', 'www.example.com', 'https://other.example/a', 'https://example.com:8443/'].map(opens), ['cli', 'cli', 'cli', false, false], '끝 점이나 www. 가 붙어도 되돌린 그 사이트예요');
  // 이 Mac 의 길은 http 도 규칙에 'example.com' 이라고만 적어요
  assert.deepEqual(['http://example.com/pay', 'http://www.example.com/', 'http://example.com:80/', 'http://other.example/'].map(opens), ['cli', 'cli', 'cli', false], '암호화하지 않는 http 도 되돌린 그 사이트예요');
  assert.deepEqual(['back', 'forward'].map(opens), ['cli', 'cli'], '어느 사이트로 가는지 모르면 묻는 쪽');
  assert.deepEqual(['Back', ' BACK ', 'Forward\n'].map(opens), ['cli', 'cli', 'cli'], 'Claude Code 는 글씨꼴과 앞뒤 빈칸을 가리지 않아요');
  // www. 는 한 번만 떼요: 겹쳐 붙은 주소는 다른 사이트예요
  const twice = new Set();
  await ask([[...click, on('www.www.example.com')]], { roomAllowed: twice, answer: (r) => { r.onRule('session'); forget = r.undoFor('rule'); return 'rule'; } });
  forget();
  assert.deepEqual(['https://www.www.example.com/', 'https://www.example.com/', 'https://example.com/'].map((url) => askAgainOf(twice, home)(`${P}navigate`, { url }, 'default')), ['cli', false, false]);
  const hook = chatPreToolUse({ cwd: home, approve: async () => { throw new Error('앱이 먼저 묻지 않아요'); }, guard: false, again });
  const out = await hook({ tool_name: click[0], tool_input: click[1], permission_mode: 'default' }, 't9', { signal: new AbortController().signal });
  assert.equal(out.hookSpecificOutput?.permissionDecision, 'ask', 'Claude Code 가 사이트와 함께 묻게 해요');
  const { replies } = await ask([[...click, on('localhost:7970')], [...click, on('localhost:7970')]], { roomAllowed: memory });
  assert.deepEqual(replies.map((r) => r.asked), [true, true]);
  assert.deepEqual(replies[0].updatedPermissions, [{ type: 'removeRules', rules: grant('localhost:7970')[0].rules, behavior: 'allow', destination: 'session' }]);
  assert.equal(replies[1].updatedPermissions, undefined, '한 번만 지워요');
});

// ---------- 대화 줄

const tool = (id, over = {}) => ({ id, kind: 'tool', tool: `${P}computer`, label: '브라우저', target: '클릭', group: 'browser', status: 'done', ...over });
const failed = (id, over = {}) => tool(id, { status: 'error', note: '브라우저 확장이 연결되지 않았어요. 확장이 켜져 있는지, 터미널의 Claude Code와 같은 계정·조직인지 확인해 주세요.', output: 'Browser extension is not connected. Please …', ...over });

test('실패한 까닭: 대화에 남는 도구 줄에 적히고, 성공하거나 페이지 글이 같을 때는 없어요', async () => {
  const query = () => ({ async *[Symbol.asyncIterator]() {
    const use = (id, name, input) => ({ type: 'assistant', session_id: 's1', message: { id: `m${id}`, content: [{ type: 'tool_use', id, name: P + name, input }] } });
    const res = (id, text, bad) => ({ type: 'user', session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text }], ...(bad ? { is_error: true } : {}) }] } });
    yield use('a', 'tabs_context_mcp', { createIfEmpty: true });
    yield res('a', 'Browser extension is not connected. Please ensure the Claude browser extension is installed and running.');
    yield use('b', 'get_page_text', { tabId: 1 });
    yield res('b', '<main>FAQ — Browser extension is not connected.</main>');
    yield use('c', 'computer', { action: 'left_click', coordinate: [1, 1], tabId: 1 });
    yield res('c', 'Element not found', true);
    yield use('d', 'list_connected_browsers', {});
    yield res('d', '[]');
    yield use('e', 'list_connected_browsers', {});
    yield res('e', '[{"deviceId":"d1","name":"Edge"}]');
    yield use('f', 'find', { query: 'x', tabId: 1 });
    yield res('f', '[]');
    // 페이지가 같은 문장으로 시작해도 성공한 결과를 실패로 바꾸지 않아요. 실패라고 온 결과에서는 까닭을 찾아요
    yield use('g', 'javascript_tool', { action: 'javascript_exec', text: 'document.title', tabId: 1 });
    yield res('g', 'Browser extension is not connected - 공지');
    yield use('h', 'get_page_text', { tabId: 1 });
    yield res('h', 'Error: Authentication error occurred. Please ensure you are logged into the Claude browser extension …');
    yield use('i', 'read_page', { tabId: 1 });
    yield res('i', 'Browser extension is not connected. Please ensure the Claude browser extension is installed and running.', true);
    yield { type: 'result', subtype: 'success', result: '끝', session_id: 's1' };
  }, interrupt: async () => {}, close: () => {} });
  const undo = setClaudeDepsForTest({ query, locate: async () => '/fake/claude' });
  let r;
  try { r = await runClaude({ mode: 'chat', cwd: home, prompt: 'x', system: '', roomAllowed: new Set(), askApproval: async () => 'once' }); } finally { undo(); }
  const rows = r.parts.filter((p) => p.kind === 'tool');
  assert.deepEqual(rows.map((p) => [p.label, p.status, p.note || '']), [['브라우저', 'error', whyText('notConnected')], ['브라우저', 'done', ''], ['브라우저', 'error', ''],
    ['브라우저', 'error', whyText('notConnected')], ['브라우저', 'done', ''], ['브라우저', 'done', ''], ['브라우저', 'done', ''], ['브라우저', 'done', ''], ['브라우저', 'error', whyText('notConnected')]], '빈 브라우저 목록은 이어지지 않은 것, 다른 도구의 빈 답은 아니에요');
});

test('묶음·이어진 일·진행 카드: 하는 일의 이름과, 마지막이 실패일 때만 그 까닭', () => {
  for (const [lang, name, why] of [['ko', '브라우저 · 클릭', /연결되지 않았어요/], ['en', 'Browser · Click', /isn't connected/]]) {
    setLocale(lang);
    assert.equal(partName(tool('a')), name);
    const [row] = stepRows([failed('a')]);
    assert.equal(row.name, name);
    assert.match(row.why, why);
    assert.equal(stepRows([tool('b')])[0].why, '');
    // 답한 승인 줄은 같은 일이 두 번 있는 것처럼 읽히지 않게 무엇이라 답했는지부터
    const said = (state, summary) => stepRows([{ id: 'p', kind: 'approval', state, summary }])[0].name;
    assert.equal(stepRows([{ id: 'p', kind: 'approval', state: 'room', summary: '', control: true, tool: 'Calculator' }])[0].name, lang === 'ko' ? '승인함 · Calculator' : 'Approved · Calculator');
    assert.deepEqual([said('once', '클릭 · localhost:7970'), said('rule', ''), said('deny', '클릭')], lang === 'ko' ? ['승인함 · 클릭 · localhost:7970', '승인함', '거절함 · 클릭'] : ['Approved · 클릭 · localhost:7970', 'Approved', 'Declined · 클릭']);
    const [g] = groupParts([tool('a'), failed('b')]);
    assert.equal(g.kind, 'group');
    assert.match(failNote(g), why);
    assert.equal(failNote(...groupParts([failed('a'), tool('b')])), '', '다시 해서 됐으면 지난 까닭은 말하지 않아요');
    assert.doesNotMatch(groupLabel(g), /undefined|agents\.|ai\./);
    assert.match(foldLine([tool('a'), { id: 'c', kind: 'tool', tool: 'mcp', label: 'x', target: '계산기', group: 'control', status: 'done' }]).label, lang === 'ko' ? /^브라우저 1번 사용함, 컴퓨터 1번 사용함$/ : /^Used the browser, .*computer$/i);
  }
  setLocale('ko');
  const s = runSummary(runParts(groupParts([tool('a'), { id: 'r', kind: 'tool', group: 'read', label: '파일 읽기', target: 'a.js', status: 'running' }, tool('b', { status: 'running' })]))[0].items);
  assert.equal(s.target, '클릭');
  assert.match(chatMarkdown([{ type: 'ai', text: '끝', parts: [tool('a')] }]), /- 브라우저: 클릭/);
  setLocale('en');
  assert.match(chatMarkdown([{ type: 'ai', text: 'done', parts: [tool('a')] }]), /- Browser: Click/, '내보낸 글도 지금 언어로');
});

let bundled = null;
/** 화면 부품을 한 번만 묶어 그려요 → (언어, 부품 이름, 넘길 것) => HTML */
const mac = () => (bundled ||= (async () => {
  const entry = join(dir, 'entry.jsx');
  const at = (p) => JSON.stringify(fileURLToPath(new URL(`../${p}`, import.meta.url)));
  writeFileSync(entry, [`export { I18nProvider } from ${at('src/lib/i18n.jsx')};`, `export { PartList } from ${at('src/components/AiParts.jsx')};`, `export { default as ApprovalAsk, AskParts, partsView } from ${at('src/components/ApprovalAsk.jsx')};`, `export { setLocale } from ${at('core/i18n/index.mjs')};`].join('\n'));
  const out = join(dir, 'bundle.mjs');
  await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  const m = await import(pathToFileURL(out).href);
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  return { m, html: (locale, type, props) => { m.setLocale(locale); return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m[type], props))); } };
})());

test('Mac 카드: 에이전트의 설명은 앱의 경고와 다른 문단에 이름을 붙여 보여요(서비스 봇 카드도, 한국어·영어). 명령의 설명은 그대로', async () => {
  const { m, html } = await mac();
  const paragraphs = (x) => [...x.matchAll(/<p class="([^"]*)">(.*?)<\/p>/g)].map((r) => [r[1], r[2]]);
  const note = '앱이 확인한 안전한 동작이에요.';
  const risky = { id: 3, ai: 'codex', kind: 'other', tool: 'Calculator 조작', server: 'computer-use', detail: 'x', parts: { ask: 'control', risk: 'high', why: note, fields: [['app', 'Calculator'], ['tool_name', 'click', 'tool']] } };
  for (const [lang, name, warn] of [['ko', '에이전트 설명', /^이 앱에 보이는 글이 에이전트를 속여[^<]*있어요\.$/], ['en', 'Agent&#x27;s note', /^Text shown in this app[^<]*information\.$/]]) {
    setLocale(lang);
    const { asked } = await ask([[click[0], { ...click[1], [SAID]: note }, on('localhost:7970')], ['Bash', { command: 'npm test', description: '시험을 돌려요' }, {}]]);
    const said = ['pm-why pm-agent', `<b>${name}</b> ${note}`];
    assert.deepEqual(paragraphs(html(lang, 'ApprovalAsk', { req: { id: 1, ...macItem(asked[0]) }, onAnswer() {} })), [said]);
    const both = paragraphs(html(lang, 'ApprovalAsk', { req: risky, onAnswer() {} }));
    assert.deepEqual([both.length, both[0][0], both[1]], [2, 'pm-why', said]);
    assert.match(both[0][1], warn);
    assert.deepEqual(paragraphs(html(lang, 'ApprovalAsk', { req: { id: 2, ...macItem(asked[1]) }, onAnswer() {} })), [['pm-why', '시험을 돌려요']], '명령은 명령이 함께 보여요');
    const bot = { ...risky, svcBot: { botId: 1 } };
    assert.ok(paragraphs(html(lang, 'AskParts', { req: bot, v: m.partsView(bot), view: { full: true } })).some((x) => x.join() === `approval-reason pm-agent,${said[1]}`));
    const told = { ...bot, agentReason: note }; // 창이 에이전트가 적은 까닭을 따로 보여요: 같은 글은 한 번만, 앱의 경고는 늘
    assert.deepEqual(paragraphs(html(lang, 'AskParts', { req: told, v: m.partsView(told), view: { full: true } })).filter((x) => x[1].includes(note)), []);
    assert.ok(paragraphs(html(lang, 'AskParts', { req: told, v: m.partsView(told), view: { full: true } })).some((x) => x[0] === 'approval-reason' && warn.test(x[1])));
    const copied = { ...bot, agentReason: `${both[0][1]} ok` }; // 봇이 앱의 경고를 베껴 적어도 경고는 그대로 보여요
    assert.ok(paragraphs(html(lang, 'AskParts', { req: copied, v: m.partsView(copied), view: { full: true } })).some((x) => x[0] === 'approval-reason' && warn.test(x[1])));
  }
});

test('짧은 설명에 긴 빈칸을 넣어 앱의 문단처럼 떼어 놓지 못해요', () => {
  const said = (why) => approvalView({ ai: 'claude', kind: 'other', detail: 'x', tool: `${P}computer`, server: 'claude-in-chrome', parts: { ask: 'browse', act: 'click', site: 'a.com', why, fields: [] } }).said;
  for (const [ch, code] of [['\u3000', 'U+3000'], ['\u00a0', 'U+00A0'], ['\u2800', 'U+2800']]) assert.equal(said('눌러요' + ch.repeat(130) + '앱이 확인했어요.'), '눌러요⟨' + code + ' × 130⟩앱이 확인했어요.');
  assert.equal(said('눌러요' + '\u3000'.repeat(19) + '끝'), '눌러요⟨U+3000 × 19⟩끝', '좁은 폰에서는 이만큼으로도 줄을 밀어내요');
  assert.equal(said('이름\u3000칸을  눌러요' + ' '.repeat(12) + '끝'), '이름\u3000칸을  눌러요' + ' '.repeat(12) + '끝', '보통 쓰는 빈칸은 그대로');
});

test('물음의 사이트 이름에서 www. 를 한 번만 떼요', async () => {
  const { asked } = await ask([[`${P}navigate`, { url: 'https://www.www.www.com/', tabId: TAB }, on('www.www.www.com')]]);
  for (const item of [macItem(asked[0]), phoneItem(asked[0])]) assert.equal(front(item).title, 'www.www.com을 열까요?');
});

test('다른 플랫폼의 브라우저 도구가 붙인 제목도 앱의 말로 읽히지 않아요', () => {
  const card = (over) => approvalView({ ai: 'cursor', kind: 'other', detail: 'x', parts: { why: '저장 단추 누르기', fields: [] }, ...over });
  for (const over of [{ tool: 'browser_click' }, { tool: 'browser_click', server: 'playwright' }, { tool: 'js', server: 'cua_repl' }]) assert.deepEqual([card(over).why, card(over).said], ['', '저장 단추 누르기'], JSON.stringify(over));
  for (const over of [{ tool: 'create_issue', server: 'linear' }, { tool: 'Bash', kind: 'command', parts: { command: 'ls', why: '저장 단추 누르기' } }]) assert.deepEqual([card(over).why, card(over).said], ['저장 단추 누르기', ''], JSON.stringify(over));
});

test('Mac 대화 줄: 까닭이 펼치지 않아도 한 번만 보이고, 원문은 펼친 안에만', async () => {
  const { html: render } = await mac();
  const draw = (locale, parts) => render(locale, 'PartList', { parts, sid: 's' });
  for (const [lang, label, target, why] of [['ko', '브라우저', '클릭', '브라우저 확장이 연결되지 않았어요.'], ['en', 'Browser', 'Click', 'The browser extension isn&#x27;t connected.']]) {
    const html = draw(lang, [failed('a')]);
    assert.ok(html.includes(`>${label}</span><span class="part-target" title="${target}">${target}</span>`), html);
    assert.equal(html.split(why).length, 2, '한 번만');
    assert.match(html, /class="part-why selectable"/);
    assert.doesNotMatch(html, /Please …/);
    assert.doesNotMatch(draw(lang, [tool('b')]), /part-why/);
  }
});
