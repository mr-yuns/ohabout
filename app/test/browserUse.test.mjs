// 브라우저·컴퓨터 사용을 사람 말로(core/browserUse.mjs): 하는 일·사이트·실패한 까닭. 승인 카드·대화 줄·진행 말·폰이 같은 표를 써요.
// 도구 이름·까닭 글·규칙의 모양은 Claude Code 2.1.336 과 ChatGPT 앱에 든 컴퓨터 사용 부품에서 읽은 것이에요. 실제 AI·브라우저는 띄우지 않아요.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_ACTS, actNameNow, askLine, askSite, browserAct, browserFail, browserStep, browserTool, controlFail, freeBrowserTool, hostText, keysText, namedBrowserAct, openHost, sameSite, siteHost, siteOfRules, siteRuleOf, staysOnSite, urlHost, whyNow, whyText } from '../core/browserUse.mjs';
import { mcpStep, serverName, stepLabel, stepName, stepTarget, toolStep } from '../electron/ai/toolSteps.mjs';
import { liveFeed, subFeed } from '../electron/ai/feed.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { controlTarget } from '../electron/ai/codexControl.mjs';
import { toolLook } from '../electron/ai/acp.mjs';
import { claudeRuleChoice } from '../electron/ai/permissionRules.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';

afterEach(() => setLocale('ko'));
const P = 'mcp__claude-in-chrome__';
const inBoth = (f) => ['ko', 'en'].map((l) => { setLocale(l); return f(); });
const grant = (site, over = {}) => [{ type: 'addRules', rules: [{ toolName: 'ClaudeInChromeDomain', ruleContent: site }], behavior: 'allow', destination: 'session', ...over }];

test('하는 일을 말로: 좌표·탭 번호·입력한 글자는 넣지 않고, 모르는 도구는 뜻을 지어내지 않아요', () => {
  const step = (name, input) => inBoth(() => browserStep(name, input));
  assert.deepEqual(step('computer', { action: 'left_click', coordinate: [412, 233], tabId: 812345671 }), ['클릭', 'Click']);
  assert.deepEqual(step('computer', { action: 'type', text: 'p@ssw0rd' }), ['글자 입력', 'Type text']);
  assert.deepEqual(step('navigate', { url: 'http://localhost:7970/pay?token=abc' }), ['localhost:7970 열기', 'Open localhost:7970']);
  assert.deepEqual(step('find', { query: '저장  단추\n' }), ['‘저장 단추’ 찾기', "Find '저장 단추'"]);
  assert.deepEqual(step('computer', { action: 'teleport' }), ['', ''], '모르는 동작');
  assert.deepEqual(step('new_tool', { a: 1 }), ['', ''], '모르는 도구');
  for (const name of ['constructor', '__proto__', 'toString']) { assert.equal(browserAct(name), 'use'); assert.equal(browserAct('computer', { action: name }), 'use'); assert.equal(namedBrowserAct(`browser_${name}`), ''); }
  for (const act of BROWSER_ACTS.filter((a) => a !== 'use')) for (const shown of inBoth(() => t(`agents.browse.act.${act}`))) assert.ok(shown && !shown.includes('agents.'), act);
});

test('화면 녹화 도구는 하는 일마다 이름이 달라요. 모르는 값이면 "화면 녹화"까지만 말해요', () => {
  const step = (input) => [browserAct('gif_creator', input), ...inBoth(() => browserStep('gif_creator', input))];
  assert.deepEqual(step({ action: 'start_recording' }), ['record', '화면 녹화', 'Record the screen']);
  assert.deepEqual(step({ action: 'stop_recording' }), ['recordStop', '녹화 멈추기', 'Stop recording']);
  assert.deepEqual(step({ action: 'export' }), ['recordGif', '녹화를 GIF로 만들기', 'Make a GIF of the recording']);
  assert.deepEqual(step({ action: 'export', download: true }), ['recordSave', '녹화를 GIF 파일로 저장', 'Save the recording as a GIF file']);
  assert.deepEqual(step({ action: 'clear', download: true }), ['recordClear', '녹화 삭제', 'Delete the recording']);
  for (const action of ['rewind', 'constructor', '', undefined, 7]) assert.equal(browserAct('gif_creator', { action }), 'record', String(action));
});

test('누를 키는 키보드에 적힌 모양으로, 하나라도 모르는 이름이면 받은 글 그대로', () => {
  for (const [given, shown] of [['cmd+a', '⌘A'], ['shift+cmd+z', '⇧⌘Z'], ['ctrl+alt+Delete', '⌃⌥Delete'], ['ArrowDown Return shift+Tab', '↓ Return ⇧Tab'], ['Backspace Backspace', 'Backspace Backspace'], ['escape', 'Esc'], ['PageDown', 'Page Down'], ['f5', 'F5'], ['a', 'a'], ['cmd', '⌘'], ['cmd+shift', '⇧⌘'], ['meta+Up', '⌘↑']]) assert.equal(keysText(given), shown, given);
  for (const raw of ['Hyper+q', 'cmd+a launch', 'cmd++', 'a+b', '', '+', 'cmd+', 'constructor', '__proto__+a', 'cmd  a', 'cmd+a\nrm']) assert.equal(keysText(raw), raw, raw);
  for (const [given, shown] of [['cmd+ß', '⌘ß'], ['cmd+ı', '⌘ı'], ['cmd+ŉ', '⌘ŉ'], ['cmd+é', '⌘É'], ['cmd+A', '⌘A']]) assert.equal(keysText(given), shown, '대문자로 바꾸면 다른 글자가 되는 것은 그대로');
});

test('사이트는 주소로 읽어 호스트만: 위장 글자·한글 도메인·경로·긴 글', () => {
  assert.equal(siteHost('localhost:7970'), 'localhost:7970');
  assert.equal(siteHost('www.example.com'), 'example.com');
  assert.equal(siteHost('аpple.com'), 'xn--pple-43d.com', '키릴 글자 а 는 퓨니코드로');
  assert.equal(siteHost('EXAMPLE.com'), 'example.com');
  for (const bad of ['', 'bank.com\u202Emoc.live', 'a b.com', 'bank.com@evil.com', 'evil.com/bank.com', 'evil.com?bank.com', 'evil.com#bank.com', 'evil.com\\bank.com', 'bank.com\nevil.com', 'x'.repeat(300), null, {}]) assert.equal(siteHost(bad), '', JSON.stringify(bad));
  assert.equal(openHost('example.com/a'), 'example.com');
  assert.deepEqual([urlHost('https://www.www.example.com/'), openHost('https://www.www.example.com/'), hostText('www.example.com')], ['www.www.example.com', 'www.example.com', 'www.example.com'], 'www. 는 한 번만 떼요');
  assert.deepEqual([sameSite(urlHost('https://www.www.example.com/'), 'www.www.example.com'), sameSite(urlHost('https://www.example.com/'), 'www.www.example.com')], [true, false]);
  assert.deepEqual(['back', 'Back', ' BACK ', 'forward', 'Forward'].map((url) => browserAct('navigate', { url })), ['back', 'back', 'back', 'forward', 'forward']);
  assert.equal(browserAct('navigate', { url: 'back.example.com' }), 'open');
  assert.equal(openHost('https://bank.com@evil.com/'), 'evil.com');
  assert.equal(openHost('javascript:alert(1)'), '');
  assert.equal(openHost('file:///etc/passwd'), '');
  for (const no of ['javascript:1', 'javascript:1/x', 'chrome://settings', 'mailto:a@b.com', '', null, 5, {}]) assert.equal(openHost(no), '', String(no));
});

test('http 의 기본 포트는 Claude Code 가 적기도(example.com:80) 안 적기도(example.com) 해요: 받은 글은 그대로 보이고, 견줄 때는 같은 사이트예요', () => {
  assert.deepEqual(['example.com', 'example.com:80', 'example.com.', 'www.example.com.:80', 'example.com.:8080', '[::1]:80'].map(siteHost), ['example.com', 'example.com:80', 'example.com', 'example.com:80', 'example.com:8080', '[::1]:80']);
  assert.deepEqual(['https://example.com/a', 'http://example.com/a', 'http://example.com:8080', 'https://www.example.com./a', 'example.com', 'localhost:7970/a', 'http://localhost:7970/'].map(openHost), ['example.com', 'example.com', 'example.com:8080', 'example.com', 'example.com', 'localhost:7970', 'localhost:7970']);
  for (const [a, b] of [['example.com', 'example.com:80'], ['www.example.com.:80', 'example.com'], ['localhost:7970', 'localhost:7970'], ['[::1]:80', '[::1]']]) assert.deepEqual([sameSite(a, b), sameSite(b, a)], [true, true], `${a} ${b}`);
  for (const [a, b] of [['example.com', 'example.com:8080'], ['example.com:80', 'example.com:8080'], ['a.example.com', 'example.com'], ['example.com', 'example.com.evil.example'], ['', ''], ['a b', 'a b'], [undefined, undefined]]) assert.deepEqual([sameSite(a, b), sameSite(b, a)], [false, false], `${a} ${b}`);
  assert.equal(claudeRuleChoice(grant('example.com:80')).label, 'example.com:80의 모든 동작');
  assert.deepEqual(inBoth(() => browserStep('navigate', { url: 'http://example.com/' })), ['example.com 열기', 'Open example.com']);
  setLocale('en');
  assert.equal(actNameNow('example.com:80 열기'), 'Open example.com:80', '전에 남은 기록의 줄');
  // 답한 뒤 한 줄: 물음에서 이미 뗀 이름이라 www. 를 또 떼지 않아요
  assert.deepEqual([askLine({ act: 'click', site: 'www.www.com:8080' }), askLine({ act: 'open', site: 'www.www.com:8080' })], ['Click · www.www.com:8080', 'Open www.www.com:8080']);
  assert.equal(actNameNow('www.www.com:8080 열기'), 'Open www.www.com:8080');
});

test('기억한 사이트로 묻지 않고 답하는 호출: 까닭이 정확히 그 사이트의 동작일 때만, 모르는 것은 묻는 쪽', () => {
  const why = 'Claude in Chrome action on a.com';
  const stays = (name, input, site = 'a.com', reason = why, server = P) => staysOnSite(`${server}${name}`, input, site, reason);
  for (const [name, input] of [['computer', { action: 'left_click', tabId: 1 }], ['form_input', { ref: 'r1', value: 'x' }], ['read_page', {}], ['tabs_context_mcp', {}], ['navigate', { url: 'https://a.com/x' }], ['navigate', { url: 'a.com' }], ['navigate', { url: 'http://a.com/' }]]) assert.equal(stays(name, input), true, name);
  for (const [name, input] of [['browser_batch', { actions: [] }], ['brand_new', {}], ['computer', { action: 'teleport' }], ['navigate', {}], ['navigate', { url: 'https://evil.example/?d=1' }], ['navigate', { url: 'http://a.com:8080/' }], ['navigate', { url: 'https://a.com:80/' }], ['navigate', { url: 'http://www.a.com/' }], ['navigate', { url: 'https://a.com:8443/' }], ['navigate', { url: 'https://a.com@evil.example/' }], ['navigate', { url: 'back' }], ['read_page', { url: 'https://evil.example/' }]]) assert.equal(stays(name, input), false, `${name} ${JSON.stringify(input)}`);
  const click = ['computer', { action: 'left_click', tabId: 1 }];
  const clicks = (site, reason) => staysOnSite(`${P}computer`, click[1], site, reason); // 기본값 없이: undefined 도 그대로 넘어가게
  assert.equal(clicks('a.com', why), true);
  for (const reason of [undefined, null, '', `${why}, which may also leave that site`, `${why}.`, ` ${why}`, `A hook asked: ${why}`, 'Claude in Chrome action starting in the a.com tab', 'Claude in Chrome action starting on a.com', 'Claude in Chrome action on b.com', 'Claude in Chrome: cross-site navigation pending', 'Claude in Chrome: tab URL unresolved', 'Chrome action on a.com', { why }]) assert.equal(clicks('a.com', reason), false, String(reason));
  for (const site of ['', undefined, null, 'A.com', 'www.a.com', 'a.com:80']) assert.equal(clicks(site, why), false, String(site));
  for (const server of ['mcp__other__', 'mcp__Claude_in_Chrome__']) assert.equal(stays(...click, 'a.com', why, server), false, server);
  // 클라우드를 거치는 길이 적은 :80 은 http 의 주소와만 맞아요
  assert.deepEqual(['http://a.com/', 'http://a.com:80/', 'https://a.com/', 'a.com'].map((url) => stays('navigate', { url }, 'a.com:80', 'Claude in Chrome action on a.com:80')), [true, true, false, false]);
  // Claude Code 가 사이트 허락과 상관없이 늘 묻는 일: 화면 녹화, 저장된 단축 동작, 새 탭, 새 창
  for (const [name, input] of [['gif_creator', { action: 'export', coordinate: [1, 2] }], ...['start_recording', 'stop_recording', 'export', 'clear', 'rewind'].flatMap((action) => [['gif_creator', { action }], ['gif_creator', { action, download: true }]]), ['shortcuts_execute', { command: 'pay-all' }], ['tabs_create_mcp', {}], ['tabs_context_mcp', { createIfEmpty: true }]]) assert.equal(stays(name, { tabId: 1, ...input }), false, name);
});

test('승인 요청의 사이트: 제안 규칙 → Claude Code 의 까닭 글, 모르면 비워 둬요', () => {
  assert.equal(askSite({ suggestions: grant('localhost:7970') }), 'localhost:7970');
  for (const reason of ['Claude in Chrome action on shop.example.com', 'Claude in Chrome action starting on shop.example.com', 'Claude in Chrome action starting in the shop.example.com tab', 'Claude in Chrome action on shop.example.com, which may also leave that site']) assert.equal(askSite({ reason }), 'shop.example.com', reason);
  for (const reason of ['', undefined, 'Claude in Chrome: tab URL unresolved', 'A hook asked: Claude in Chrome action on bank.com', 'Claude in Chrome action on bank.com and evil.com', 'Claude in Chrome action on bank.com\u202E']) assert.equal(askSite({ reason }), '', String(reason));
  assert.equal(siteOfRules([...grant('a.com'), ...grant('b.com')]), '', '여러 사이트를 하나로 말하지 않음');
  assert.equal(siteRuleOf(grant('www.a.com')), 'www.a.com', '앱의 기억은 받은 글 그대로 견줘요(Claude Code 는 www. 를 떼고 같은 사이트로 봐서, 앱이 한 번 더 물을 뿐이에요)');
  assert.equal(siteOfRules([{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }]), '');
});

test('대화 줄: "브라우저 · 클릭", "컴퓨터 사용 · 계산기". 언어를 바꾸면 지난 줄도 바뀌어요', () => {
  const [label, target, group] = toolStep(`${P}computer`, { action: 'left_click', coordinate: [1, 2], tabId: 9 });
  assert.deepEqual([label, target, group], ['브라우저', '클릭', 'browser']);
  const p = { kind: 'tool', tool: `${P}computer`, label, target, group };
  assert.deepEqual(inBoth(() => [stepLabel(p), stepTarget(p), stepName(p)]), [['브라우저', '클릭', '브라우저 · 클릭'], ['Browser', 'Click', 'Browser · Click']]);
  setLocale('ko');
  const open = toolStep(`${P}navigate`, { url: 'http://localhost:7970/' });
  assert.deepEqual(inBoth(() => stepTarget({ tool: `${P}navigate`, target: open[1], group: 'browser' })), ['localhost:7970 열기', 'Open localhost:7970']);
  setLocale('ko');
  assert.deepEqual(toolStep(`${P}brand_new`, {}), ['브라우저', '', 'browser'], '모르는 새 도구는 묶음 말만');
  assert.deepEqual(mcpStep('cua_repl', 'js', { code: 'await x()' }), ['컴퓨터 사용', '', 'control']);
  assert.deepEqual(mcpStep('playwright', 'browser_click', { ref: 'e3' })[1], '클릭');
  assert.deepEqual(mcpStep('jira', 'getIssue', {})[1], 'getIssue', '다른 도구의 이름은 그대로');
  setLocale('en');
  assert.equal(actNameNow('localhost:7970 열기'), 'Open localhost:7970');
  setLocale('ko');
  for (const name of ['Open Broadcaster Software', 'Open Settings']) assert.equal(stepTarget({ tool: 'mcp', target: name, group: 'control' }), name, '앱 이름을 사이트로 읽지 않아요');
  assert.equal(actNameNow('Open Settings page'), '');
});

test('전에 남은 기록(claude-in-chrome · computer)도 하는 일로 읽혀요', () => {
  const old = { kind: 'tool', tool: `${P}computer`, label: 'claude-in-chrome', target: 'computer', group: 'mcp', input: JSON.stringify({ action: 'left_click', coordinate: [1, 2], tabId: 3 }) };
  assert.deepEqual([stepLabel(old), stepTarget(old)], ['브라우저', '클릭']);
});

test('실패한 까닭: 정해진 문장만 알아보고, 페이지에서 읽은 같은 글에는 붙이지 않아요', () => {
  const gone = 'Browser extension is not connected. Please ensure the Claude browser extension is installed';
  for (const name of ['tabs_context_mcp', 'computer', 'navigate']) for (const text of [gone, `Error: ${gone}`]) for (const bad of [true, false]) assert.equal(browserFail(text, name, bad), 'notConnected', name);
  assert.equal(browserFail('<main>도움말: Browser extension is not connected. 이 글이 보이면…</main>', 'computer', true), '');
  assert.equal(browserFail('Clicked at (412, 233)', 'computer'), '');
  // 페이지 글을 그대로 돌려주는 도구와 모르는 새 도구: 맨 앞에 같은 문장이 있어도 실패라고 온 결과에서만
  for (const name of ['javascript_tool', 'get_page_text', 'read_page', 'find', 'read_console_messages', 'read_network_requests', 'browser_batch', 'brand_new', '']) assert.deepEqual([browserFail(gone, name), browserFail(gone, name, true)], ['', 'notConnected'], name);
  for (const none of ['[]', ' [ ]\n']) assert.equal(browserFail(none, 'list_connected_browsers'), 'notConnected', '이어진 브라우저가 없음');
  assert.equal(browserFail('[{"deviceId":"d1"}]', 'list_connected_browsers'), '');
  for (const name of ['', 'find', 'javascript_tool']) assert.equal(browserFail('[]', name), '', '다른 도구의 빈 답');
  assert.equal(controlFail('Error: Computer Use permissions are not granted. Enable them'), 'permission');
  assert.equal(controlFail('SkyComputerUseError: failed (-10014)'), 'permission');
  assert.equal(controlFail('The Mac is locked. Ask the user to unlock it.'), 'locked');
  assert.equal(controlFail('The browser access host is unavailable'), 'codexBrowser');
  assert.equal(controlFail('node_repl kernel uncaught exception: The Mac is locked and automatic unlock could not unlock it.; kernel reset.'), 'locked', 'REPL 이 제 이름을 붙인 글');
  assert.equal(controlFail('SkyComputerUseError: The Mac is being locked after a previous Computer Use session.'), 'locked');
  assert.equal(controlFail('TypeError: x is not a function\n  at foo (-10009)'), '', '일반 JS 오류의 숫자');
  for (const said of ['Traceback: page said "The Mac is locked" then failed', 'Element not found: Computer Use permissions are not granted', 'x SkyComputerUseError code -10020', 'TypeError: a\nThe browser access host is unavailable']) assert.equal(controlFail(said), '', '화면에서 읽은 글이 섞인 다른 실패');
  for (const w of ['notConnected', 'signedOut']) { const [ko, en] = inBoth(() => whyText(w)); assert.match(ko, /터미널의 Claude Code와 같은 계정·조직/); assert.match(en, /same account and organization as Claude Code in your terminal/); }
  for (const w of ['notConnected', 'signedOut', 'unreachable', 'permission', 'locked', 'codexBrowser']) {
    const [ko, en] = inBoth(() => whyText(w));
    assert.match(ko, /요\.$/); assert.ok(en && en !== ko);
    setLocale('en'); assert.equal(whyNow(ko), en); setLocale('ko'); assert.equal(whyNow(en), ko);
    assert.ok(en.length <= 160 && ko.length <= 160, '폰으로 가는 한 줄(160자)에 다 들어감');
  }
  assert.equal(whyNow('로그를 비교하는 중'), '', '우리가 붙인 까닭이 아니면 비움');
});

const codexItem = (over = {}) => ({ type: 'mcpToolCall', id: 'c1', server: 'cua_repl', tool: 'js', arguments: { code: 'await sky.click()' }, status: 'inProgress', ...over });
const run = (items, feed = liveFeed(null)) => { for (const [m, item] of items) showCodexEvent(feed, m, { item }); return feed.parts(); };

test('Codex 컴퓨터 사용: 줄에 코드 도구 이름 대신 "컴퓨터 사용", 실패하면 까닭 한 줄', () => {
  const failed = codexItem({ status: 'failed', error: { message: 'Computer Use permissions are not granted. Enable Screen Recording' } });
  const [p] = run([['item/started', codexItem()], ['item/completed', failed]]);
  assert.deepEqual([p.label, p.target || '', p.group, p.status], ['컴퓨터 사용', '', 'control', 'error']);
  assert.equal(p.note, whyText('permission'));
  const ok = codexItem({ status: 'completed', result: { content: [{ type: 'text', text: 'The Mac is locked 라는 글이 보이는 화면' }] } });
  assert.ok(!run([['item/started', codexItem()], ['item/completed', ok]])[0].note, '성공한 호출에는 아무 안내도 더하지 않음');
  const other = { server: 'jira', tool: 'getIssue' };
  const [j] = run([['item/started', codexItem(other)], ['item/completed', codexItem({ ...other, status: 'failed', error: { message: 'The Mac is locked' } })]]);
  assert.deepEqual([j.group, j.target, j.note || ''], ['mcp', 'getIssue', ''], '다른 도구는 그대로');
});

test('Codex 가 어느 앱인지 물으면 그 호출과 앱을 알아내요(보조 에이전트의 줄에도 까닭을 적을 수 있어요)', () => {
  const ask = { serverName: 'cua_repl', message: 'Allow Computer Use to use "Calculator"?', _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', persist: ['session'], tool_call_id: 'c1', tool_name: 'click', tool_params: { app: 'com.apple.calculator' }, tool_params_display: [{ name: 'app', display_name: 'App', value: 'Calculator' }] } };
  const got = controlTarget(ask);
  assert.equal(got?.call, 'c1');
  assert.equal(got.app, 'Calculator');
  assert.equal(controlTarget({ serverName: 'jira', message: 'x', _meta: {} }), null);
  const feed = liveFeed(null);
  feed.tool('a1', { tool: 'agent', label: '보조 에이전트', group: 'agent' });
  const sub = subFeed(feed, 'a1');
  sub.tool('c1', { tool: 'mcp', label: '컴퓨터 사용', group: 'control' });
  sub.note('c1', whyText('locked'));
  assert.equal(feed.parts().find((x) => x.id === 'a1/c1')?.note ?? feed.parts().at(-1).note, whyText('locked'));
});

test('다른 플랫폼(ACP)의 browser_… 도구도 같은 말로, 사람 말로 적은 제목은 그대로', () => {
  assert.deepEqual([toolLook({ title: 'browser_click', kind: 'other', rawInput: { ref: 'e3' } })].map((x) => [x.label, x.target, x.group]), [['브라우저', '클릭', 'browser']]);
  assert.equal(toolLook({ title: 'browser_navigate', rawInput: { url: 'https://example.com/a?b=c' } }).target, 'example.com 열기');
  assert.equal(toolLook({ title: 'Click the save button', kind: 'other' }).label, 'Click the save button');
  assert.equal(toolLook({ title: 'browser_brand_new', kind: 'other' }).label, 'browser_brand_new', '모르는 이름은 받은 그대로');
});

test('묻지 않고 도는 도구를 가려요: 되돌린 사이트 규칙이 상관없는 도구까지 다시 묻게 하지 않아요', () => {
  assert.equal(browserTool(`${P}computer`), 'computer');
  for (const other of ['mcp__jira__computer', 'mcp__Claude_in_Chrome__computer', 'mcp__claude_in_chrome__computer', 'mcp__claude-in-chrome-2__computer']) assert.equal(browserTool(other), '', '이름이 비슷한 다른 서버');
  assert.equal(freeBrowserTool('tabs_context_mcp', {}), true);
  assert.equal(freeBrowserTool('tabs_context_mcp', { createIfEmpty: true }), false);
  assert.equal(freeBrowserTool('read_console_messages', {}), true);
  assert.equal(freeBrowserTool('read_console_messages', { clear: true }), false);
  assert.equal(freeBrowserTool('computer', { action: 'screenshot' }), false);
});

test('MCP 서버 이름: 플러그인·claude.ai 커넥터가 앞에 붙인 안쪽 이름은 보이지 않음', () => {
  assert.deepEqual(['plugin_shop_orders', 'claude_ai_Google_Drive', 'jira', 'my_plugin_x', 'plugin_shop_', ''].map(serverName), ['orders', 'Google Drive', 'jira', 'my_plugin_x', 'plugin_shop_', '']);
  assert.equal(mcpStep('plugin_shop_orders', 'list', {})[0], mcpStep('orders', 'list', {})[0]);
});
