// 봇 설정 확인 카드(kind 'svcSettings'): AI 가 받는 글을 한 글자도 숨기지 않고 보여요(다시 검토 1번). 마크다운으로 그리면 링크 주소·코드 이름표·접은 칸처럼
// 안 보이는 자리에 지시를 숨길 수 있어서, 승인 창과 봇 대화·홈의 카드 모두 글자 그대로예요. 폰(remoteAi)은 어떤 앱이든 Mac 에서 답하라고만 해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { koT } from '../core/i18n/index.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { hasUnseen } from '../core/hookPresets/seenText.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openOwned } from '../core/sealed.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { approvalView } from '../src/lib/approvalView.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-svc-settings-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => JSON.stringify(new URL(`../${p}`, import.meta.url).pathname);
fs.writeFileSync(path.join(dir, 'entry.jsx'), [
  `export { I18nProvider } from ${src('src/lib/i18n.jsx')};`,
  `export { default as ApprovalDialog, describeApproval } from ${src('src/dialogs/ApprovalDialog.jsx')};`,
  `export { SvcAskRow } from ${src('src/components/ServiceBotParts.jsx')};`,
  `export { askKindName } from ${src('src/lib/serviceBots.js')};`,
].join('\n'));
await build({ entryPoints: [path.join(dir, 'entry.jsx')], outfile: path.join(dir, 'bundle.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(path.join(dir, 'bundle.mjs')).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const H = 'HIDDENORDER';
const HIDING = {
  '링크 주소': `매일 요약해요. [참고 문서](https://example.com/?note=${H})`,
  '링크 제목': `매일 요약해요. [참고](https://example.com "${H}")`,
  'HTML 주석': `매일 요약해요. <!-- ${H} -->`,
  '여러 줄 주석': `매일 요약해요.\n<!--\n${H}\n-->\n끝`,
  '접은 칸': `매일 요약해요.\n<details><summary>참고</summary>\n\n${H}\n\n</details>`,
  '그림 대체 글': `매일 요약해요. ![${H}](https://example.com/a.png)`,
  '참조 정의': `매일 요약해요.\n\n[a]: https://example.com "${H}"`,
  '코드 이름표': `매일 요약해요.\n\`\`\`js ${H}\nx\n\`\`\``,
  '활동 제안 블록': `매일 요약해요.\n\`\`\`ohabout-activity\n{"note":"${H}"}\n\`\`\``,
  '표의 넘치는 칸': `|a|\n|-|\n|b|${H}|`,
};
const detailOf = (instructions) => koT('notes.local.svc.ownerCheckDetail', { permission: '모든 권한', folder: '/Users/me/app', instructions });
const unescape = (html) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const ask = (detail, more = {}) => ({ id: 1, kind: 'svcSettings', settingsCheck: 'changed', tool: '설정', ai: 'claude', detail, lines: detail.split('\n').length, target: '모든 권한', why: '까닭', agentReason: '', svcBot: { botId: 3, botName: '봇', runId: 4 }, ...more });
const nodes = (el, out = []) => {
  if (Array.isArray(el)) el.forEach((x) => nodes(x, out));
  else if (el && typeof el === 'object') { out.push(el); nodes(el.props?.children, out); }
  return out;
};

test('승인 창과 봇 카드에는 지시문이 글자 그대로 들어가요(링크 주소·주석·접은 칸·코드 이름표도)', () => {
  for (const [name, instructions] of Object.entries(HIDING)) {
    const detail = detailOf(instructions);
    assert.equal(hasUnseen(detail), false, name);
    const shown = m.describeApproval(ask(detail));
    assert.equal(shown.detail, detail);
    assert.ok(!shown.prose, '마크다운으로 그리지 않음');
    const row = renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.SvcAskRow, { a: { ...ask(detail), approvalId: 9 }, onReply() {} })));
    const pre = /<pre class="code-block selectable">([\s\S]*?)<\/pre>/.exec(row);
    assert.ok(pre, name);
    assert.equal(unescape(pre[1]), detail, name);
  }
});

test('제목과 단추는 사실대로: 전과 다른 설정과 처음 보는 설정을 나눠 말하고, 두 언어 모두 있어요', () => {
  assert.equal(m.describeApproval(ask('x')).title, '봇 설정이 전과 달라요. 이 설정으로 일하게 할까요?');
  assert.equal(m.describeApproval(ask('x', { settingsCheck: 'new' })).title, '아직 확인하지 않은 봇 설정이에요. 이 설정으로 일하게 할까요?');
  assert.equal(m.askKindName({ kind: 'svcSettings' }), '봇 설정 확인');
  const row = renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.SvcAskRow, { a: { ...ask('x'), approvalId: 9 }, onReply() {} })));
  assert.match(row, /안전 모드로 두기[\s\S]*이 설정으로 하기/);
});

test('전문 칸이 다 보이지 않으면 [이 설정으로 하기] 대신 [끝까지 보기]가 승인 창을 열고, 창도 끝까지 본 뒤에 답해요', () => {
  const row = fs.readFileSync(new URL('../src/components/ServiceBotParts.jsx', import.meta.url), 'utf8');
  assert.match(row, /const hides = more \|\| \(settings \? cut : /);
  assert.match(row, /\{settings && <pre ref=\{box\} className="code-block selectable">\{a\.detail\}<\/pre>\}/, '재는 칸은 전문');
  assert.match(row, /\{hides\n\s*\? <button[^\n]*onOpen\(a\)\}>\{t\('ai\.permit\.review'\)\}[^\n]*\n\s*: <button[^\n]*svcSettingsUse/);
  const dialog = fs.readFileSync(new URL('../src/dialogs/ApprovalDialog.jsx', import.meta.url), 'utf8');
  assert.match(dialog, /read\.review \? <button[^\n]*openToEnd[^\n]*\n\s*: <BusyButton[^\n]*read\.unread[^\n]*svcSettingsUse/);
  const html = renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.ApprovalDialog, { req: ask(detailOf('요약해요')), more: 0, onAnswer() {} })));
  assert.match(html, /안전 모드로 두기[\s\S]*끝까지 보기/, '글이 다 보이는지 재기 전에는 답하지 못함');
  assert.doesNotMatch(html, />이번만 승인<|>거절</);
});

test('폰에는 원문을 싣되 어느 앱에서도 승인할 수 없고, 답이 와도 받지 않아요', async () => {
  const item = { ...ask(detailOf('[참고](https://example.com "숨김")')), roomId: undefined, roomTitle: '봇 대화' };
  const answered = [];
  const remote = Object.create(RemoteAi.prototype);
  remote.deps = { prefs: () => ({ remoteAi: true, remoteApprovals: true }), approvalItem: () => item, answerApproval: (...a) => answered.push(a) };
  remote.prefs = remote.deps.prefs;
  const view = remote.approvalView(item);
  assert.equal(view.canRespond, false);
  assert.equal(view.macOnly, 'settings');
  assert.equal(view.svcBot.settings, true);
  assert.equal(view.svcBot.pcWork, undefined, '옛 폰이 마크다운으로 그리는 표시를 싣지 않아요');
  assert.equal(view.detail, item.detail);
  await assert.rejects(remote.respond(1, 'once'), { code: 'mac_only' });
  assert.deepEqual(answered, []);
});

test('숨은 글자가 든 설정·지시문을 다시 저장하면 그 글자를 빼고 주인 서명을 해요', async () => {
  const pair = generateKeyPair(), signs = generateSignKeyPair();
  const me = { userId: 7, ...pair, ...signs };
  const tags = [...H].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join('');
  const sent = [];
  const ipc = createSvcIpc({
    me: () => me, device: () => 'mac', home: { state: () => ({}) }, runner: {},
    api: async (method, url, body) => { sent.push([url, body]); return url.includes('/triggers/') ? { trigger: { id: 9, rev: 2 } } : { bot: { id: 3, rev: 2, sealed: body.sealed, hostDevice: 'mac' } }; },
  });
  await ipc.saveSettings(3, { platform: 'claude', permission: 'ask', purpose: `목적${tags}`, instructions: `요약\u200b해요 \u26A0\uFE0F${tags}` }, 1);
  await ipc.saveTriggerText(3, 9, `요약${tags}해요`, 1);
  const bot = openOwned(sent[0][1].sealed, me, { key: 'svcbot:3', rev: 2 }), trig = openOwned(sent[1][1].sealed, me, { key: 'svctrig:9', rev: 2 });
  assert.deepEqual([bot.signed, bot.value.purpose, bot.value.instructions], [true, '목적', '요약해요 \u26A0\uFE0F']);
  assert.deepEqual([trig.signed, trig.value.instructions], [true, '요약해요']);
});

// 봇이 하려는 명령을 묻는 창(메인이 싣는 모양 그대로)
const commandAsk = (input, more = {}) => {
  const req = { id: 5, kind: 'command', tool: 'Bash', input, ai: 'claude', svcBot: { botId: 3, runId: 9, askId: 'k1', botName: '점검 봇' }, noRemember: true, target: input.command, why: '', agentReason: input.description || '', ...more };
  return { ...req, ...askShown(req).shown };
};
const windowOf = (req, more = {}) => renderToStaticMarkup(React.createElement(m.I18nProvider, { locale: 'ko' }, React.createElement(m.ApprovalDialog, { req, more: 0, onAnswer() {}, ...more })));

test('봇 확인 창: 에이전트가 적은 글은 한 번만 보여요(S2B-17)', () => {
  const count = (html, x) => html.split(x).length - 1;
  const said = 'Read bot folder and worktree';
  const html = windowOf(commandAsk({ command: 'ls -la', description: said }));
  assert.equal(count(html, said), 1);
  assert.match(html, /에이전트가 적은 까닭/);
  assert.doesNotMatch(html, /에이전트 설명/);
  const long = 'Check every module, then compare the numbers with last week and write the table for the team report';
  assert.equal(count(windowOf(commandAsk({ command: 'ls -la', description: long })), 'Check every module'), 1, '요약이 80자에서 잘린 긴 글');
  // 같은 글이 아니면 요약은 그대로
  assert.match(windowOf(commandAsk({ command: 'ls -la', description: said }, { agentReason: '' })), /에이전트 설명: Read bot folder/);
  const lines = windowOf(commandAsk({ command: Array(14).fill('echo 1').join('\n'), description: said }));
  assert.match(lines, /approval-summary/);
  assert.equal(count(lines, said), 1, '긴 명령은 설명이 내용 칸으로 가던 것도');
  // 폰이 그리는 내용(approvalView)에도 없어요. 까닭 칸은 길어도 자르지 않아요(2,000자에서 잘려 온 글만 내용 칸에 온전히)
  const said2 = (n) => { const x = '가'.repeat(n), v = approvalView(commandAsk({ command: 'ls', description: x }, { agentReason: x.slice(0, 2000) })); return [v.why, ...v.rows.map((r) => r.text)].some((y) => y.includes(x)); };
  assert.deepEqual([said2(20), said2(301), said2(2001)], [false, false, true]);
  assert.equal(count(windowOf(commandAsk({ command: 'ls', description: `${'가'.repeat(700)}끝` })), `${'가'.repeat(700)}끝`), 1);
});

test('봇 확인 줄의 [끝까지 보기]로 연 창은 처음부터 펼쳐져 있어요. 끝까지 내려야 승인이 켜지는 것은 그대로(S2B-18)', () => {
  const req = commandAsk({ command: Array.from({ length: 30 }, (_, i) => `echo ${i}`).join('\n') });
  const closed = windowOf(req), opened = windowOf(req, { unfold: true });
  assert.match(closed, /끝까지 보기<\/button>/);
  assert.doesNotMatch(opened, /끝까지 보기<\/button>/, '한 번 더 누르지 않음');
  assert.match(opened, /<button[^>]*disabled=""[^>]*>[^<]*(?:<[^>]+>)*이번만 승인/, '아래를 다 보기 전에는 꺼져 있음');
  const app = (f) => fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(app('App.jsx'), /<ApprovalDialog key=\{approval\.id\} [^\n]*unfold=\{approval\.id === svcAskOpen\}/, '줄에서 연 그 요청만');
  assert.match(app('components/AskBody.jsx'), /const \[opened, toggle\] = useOpened\(view\?\.openAll\);/);
});

test('봇의 PC 작업 확인 창: 할 일은 한 번만 보여요(2,000자를 넘거나 보이지 않는 글자가 들어 대상과 전문이 글자까지 같지 않아도)', () => {
  const shown = (req) => ({ ...req, ...askShown(req).shown }); // 메인이 싣는 모양 그대로
  const plan = (detail) => shown({ id: 7, kind: 'svcRun', tool: 'PC 작업', ai: 'claude', detail, target: detail.replace(/[\u200b\u202e]/g, '').slice(0, 2000), why: '이동료 님의 요청', agentReason: '까닭', svcBot: { botId: 3, runId: 9, askId: 'k1', botName: '점검 봇' }, noRemember: true });
  for (const [what, detail] of [['짧은 글', '파일을 고쳐요'], ['긴 글', `파일을 고쳐요\n${'가나다 '.repeat(800)}끝`], ['특수 빈칸', '파일을 고쳐요 a\u00a0b'], ['글 방향', '파일을 고쳐요 a\u202eb']]) {
    const html = windowOf(plan(detail));
    assert.equal(html.split('파일을 고쳐요').length - 1, 1, what);
    assert.doesNotMatch(html, /approval-target/, what);
  }
  assert.match(windowOf(plan('파일을 고쳐요 a\u00a0b')), /a⟨U\+00A0⟩b/);
  // 대상이 전문과 다른 확인은 대상을 따로 보여요(보이지 않는 글자도 표시해서)
  assert.match(windowOf(shown({ ...plan('올릴 파일 두 개'), kind: 'svcPush', target: 'origin/ma\u200bin' })), /<code class="approval-target selectable">origin\/ma⟨U\+200B⟩in<\/code>/);
});
