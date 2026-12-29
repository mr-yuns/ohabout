// 승인 요청에 든 값이 화면에 하나도 빠지지 않는지(사람이 보지 않은 내용이 승인되지 않게).
// 플랫폼마다 요청의 모든 칸에 서로 다른 표식을 넣고, 실제로 요청을 만드는 함수 → 메인이 싣는 모양 → 승인 카드까지 거친 글에 표식이 모두 있는지 봐요.
// 요청 안의 모든 묶음에 앱이 모르는 칸(zz_new…)도 하나씩 끼워 넣어, 나중에 칸이 늘어도 말없이 사라지지 않는지 함께 봐요.
// 화면에 내지 않는 칸은 아래 HIDDEN 에 까닭과 함께 적은 것뿐이에요. 여기 없는 칸이 사라지거나, 적힌 칸이 이제 보이면 실패해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { askShown } from '../electron/approvalParts.mjs';
import { approvalView, onceState } from '../src/lib/approvalView.js';
import { describePermission } from '../electron/ai/acp.mjs';
import { describeApproval } from '../electron/ai/codex.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { askPartial, askSaid, askTarget } from '../electron/serviceBots/extGuard.mjs';
import { setLocale as setCore, t } from '../core/i18n/index.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-approval-cover-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
fs.writeFileSync(path.join(dir, 'entry.jsx'), [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as AskBody, AskView } from ${JSON.stringify(src('components/AskBody.jsx'))};`,
  `export { default as ApprovalAsk } from ${JSON.stringify(src('components/ApprovalAsk.jsx'))};`,
  `export { default as ApprovalDialog } from ${JSON.stringify(src('dialogs/ApprovalDialog.jsx'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
await build({ entryPoints: [path.join(dir, 'entry.jsx')], outfile: path.join(dir, 'bundle.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(path.join(dir, 'bundle.mjs')).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const setLocale = (l) => { setCore(l); m.setLocale(l); }; // 묶음 안의 사전은 따로 있어요
const plain = (html) => html.replace(/<\/(?:p|div|dt|dd|button|h2|em)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const draw = (node, locale = 'ko') => plain(renderToStaticMarkup(h(m.I18nProvider, { locale }, node)));

const CWD = '/w';
/** main.mjs askApproval 이 싣는 모양과 같게(칸을 만드는 부분은 같은 함수) */
export const itemOf = (req) => ({ id: 1, roomId: 'solo:x:y', ai: req.ai || 'claude', tool: req.tool, server: req.server, kind: req.kind, change: req.change, request: req.request, cwd: req.cwd || CWD, reason: req.reason || undefined, onceMissing: req.onceMissing, noRemember: req.noRemember, rule: req.rule, ...askShown(req).shown });
const card = (item) => draw(h(m.ApprovalAsk, { req: item, onAnswer() {} }));
const phone = (item) => { const a = RemoteAi.prototype.approvalView.call({ respondable: () => '' }, item); const v = approvalView(JSON.parse(JSON.stringify(a))); return [v.title, v.why, draw(h(m.AskView.Provider, { value: { full: true } }, h(m.AskBody, { v })))].join('\n'); };

// ---------- 표식

let seq = 0;
const S = (hint = '') => `mk${String(++seq).padStart(3, '0')}${hint}`; // 글
const N = () => 700000 + ++seq; // 숫자
/** 모든 묶음에 모르는 칸을 하나씩 */
function grow(v) {
  if (Array.isArray(v)) return v.map(grow);
  if (!v || typeof v !== 'object') return v;
  return { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, grow(x)])), [`zz_new${++seq}`]: S('n') };
}
/** 안쪽 끝의 값 [길, 값]. 참거짓은 값으로 알아볼 수 없어 이름이 보이는지 봐요 */
function ends(v, at = '') {
  if (v === null || v === undefined) return [];
  if (typeof v !== 'object') return [[at, v]];
  return Object.entries(v).flatMap(([k, x]) => ends(x, Array.isArray(v) ? at : at ? `${at}.${k}` : k));
}
const marks = (v) => String(v).match(/mk\d{3}\S*?(?=["'\s.*/]|$)|\b7\d{5}\b/g) || [String(v)]; // 표식이 든 값은 표식이 모두 있는지, 없는 값은 통째로
const marked = (given, k) => ends(given).some(([x, v]) => x === k && /mk\d{3}|\b7\d{5}\b/.test(String(v)));
/** 덧붙임은 안쪽까지 하나로 셈(모두 [자세히]에 있는지는 아래에서) */
const TURN = '_meta.x-codex-turn-metadata';
const whole = (name, k) => (name.startsWith('ACP') && /^(?:_meta|outerMeta)\b/.test(k) ? '_meta' : k.startsWith(`${TURN}.`) ? TURN : k);
/** 빠진 칸이 적어 둔 것과 같은지. 표식이 없는 값(kind: 'command')은 다른 글에 우연히 있을 수 있어 "이제 보임"은 따지지 않아요 */
const check = (name, given, text, stale = false) => {
  const known = HIDDEN[name] || {};
  const gone = missing(given, text).map((k) => whole(name, k));
  assert.deepEqual([...new Set(gone.filter((k) => !(k in known)))], [], `${name}: 화면에 없는 값\n${text}`);
  if (stale) assert.deepEqual(Object.keys(known).filter((k) => !gone.includes(k) && marked(given, k)), [], `${name}: 이제 보이는데 HIDDEN 에 남은 칸`);
};
const missing = (given, text) => ends(given).filter(([k, v]) => !(typeof v === 'boolean' ? text.includes(k.split('.').pop()) : marks(v).every((x) => text.includes(x)))).map(([k]) => k);

// 화면에 내지 않는 칸과 그 까닭
const ACP = { kind: '물음으로 보임', 'content.type': '내용의 종류' };
const HIDDEN = {
  'Claude Bash': { run_in_background: '"뒤에서 계속 실행해요"로 보임', timeout: '"지나면 멈춰요"로 보임', dangerouslyDisableSandbox: '"안전 실행 밖에서"로 보임' },
  'Claude Edit': { replace_all: '"같은 곳 모두 바꾸기"로 보임' },
  'Claude MultiEdit': { 'edits.replace_all': '"같은 곳 모두 바꾸기"로 보임' },
  'Claude 브라우저': { action: '물음으로 보임', coordinate: '[자세히]', tabId: '[자세히]', ref: '[자세히]' },
  'Claude 브라우저(여러 동작)': { 'actions.name': '하는 일로 보임', 'actions.input.action': '하는 일로 보임', 'actions.input.tabId': '[자세히]' },
  'Codex 명령': { threadId: '요청 번호', turnId: '요청 번호', itemId: '요청 번호', approvalId: '요청 번호', startedAtMs: '물은 때', kind: '물음으로 보임', commandActions: '명령을 풀어 본 것(원문이 보임)', proposedExecpolicyAmendment: '[항상 승인]의 줄로 보임', 'additionalPermissions.network.enabled': '"연결을 허용해요"로 보임' },
  'Codex 접속': { threadId: '요청 번호', itemId: '요청 번호' },
  'Codex 터미널 입력': { cwd: '이 작업의 폴더([자세히]에)', itemId: '요청 번호', kind: '물음으로 보임' },
  'Codex 파일': { itemId: '요청 번호', 'changes.kind.type': '파일 머리와 물음으로 보임' },
  'Codex 옛 파일': { callId: '요청 번호', 'fileChanges./w/a.b.type': '파일 머리로 보임', 'fileChanges./w/n.type': '파일 머리로 보임' },
  'Codex 권한': { itemId: '요청 번호', 'permissions.network.enabled': '"연결을 허용해요"로 보임', 'permissions.fileSystem.entries.path.type': '경로의 종류', 'permissions.fileSystem.entries.access': '쓸 폴더·읽을 폴더로 보임' },
  'Codex MCP': { threadId: '요청 번호', serverName: '물음과 [자세히]의 서버', mode: '승인 카드로 묻는 꼴', 'requestedSchema.type': '빈 폼', '_meta.codex_approval_kind': '요청의 종류', '_meta.persist': '[항상 승인]의 줄로 보임', '_meta.tool_params_display.name': '이름은 줄의 이름으로', '_meta.tool_description': '도구를 소개하는 글은 [자세히]에', message: '정해진 물음이라 카드의 제목이 말함' },
  'Codex MCP(다른 물음)': { serverName: '물음에 첫 글자를 크게 써서 보임', mode: '승인 카드로 묻는 꼴', '_meta.codex_approval_kind': '요청의 종류' },
  'Codex 컴퓨터 사용': { environmentId: '이 Mac 이라는 표시(local)라 [자세히]에', [TURN]: 'Codex 가 붙인 차례 정보라 [자세히]에(하는 일이 아님)', threadId: '요청 번호', serverName: '물음으로 보임', mode: '승인 카드로 묻는 꼴', 'requestedSchema.type': '빈 폼', '_meta.codex_approval_kind': '요청의 종류', '_meta.connector_id': '물음으로 보임', '_meta.connector_name': '물음으로 보임', '_meta.persist': '[항상 승인]의 줄로 보임', '_meta.riskLevel': '까닭 줄로 보임', '_meta.subtitle': '까닭 줄이 두 언어로 말하고 원문은 [자세히]에', '_meta.tool_params.app': '앱 번호는 [자세히]에', '_meta.tool_call_id': '요청 번호', '_meta.tool_name': '동작 줄에 사람 말로', '_meta.tool_params_display.name': '물음으로 보임', '_meta.tool_params_display.display_name': '물음으로 보임' },
  'Codex MCP 확인': { mode: '승인 카드로 묻는 꼴' },
  'ACP 명령': { ...ACP, toolCallId: '요청 번호', status: '진행 상태' },
  'ACP 명령(낱말 목록)': { ...ACP, title: '"Run" 은 물음이 말함' },
  'ACP 편집': { ...ACP, toolCallId: '요청 번호', 'locations.line': '보던 줄 번호' },
  'ACP 삭제': { ...ACP, title: '"Delete files" 는 물음이 말함' },
  'ACP 옮기기': { ...ACP, title: '"Move" 는 물음이 말함' },
  'ACP 그 밖': { ...ACP, toolCallId: '요청 번호', 'content.content.type': '내용의 종류' },
  'ACP 이름만': { ...ACP },
  'ACP 덧붙임(_meta)': { ...ACP, toolCallId: '요청 번호', _meta: '규약이 뜻을 정하지 않은 덧붙임이라 [자세히]에(하는 일이 아님)' },
  'ACP 종류와 제목이 다름': { ...ACP },
  'Codex 터미널 입력(이어 붙인 글)': { cwd: '이 작업의 폴더([자세히]에)', itemId: '요청 번호', kind: '물음으로 보임' },
};

const claude = (tool, input, more = {}) => ({ given: input, req: { ai: 'claude', tool, input, ...more } });
const codex = (method, params, changes) => ({ given: changes ? { ...params, changes } : params, req: { ai: 'codex', ...describeApproval(method, params, changes ? new Map([[params.itemId, changes]]) : null, CWD) } });
/** once: 승인하면 보내는 선택지의 이름, meta: 요청 바깥의 _meta(toolCall._meta 와 따로) */
const acp = (toolCall, { once, meta } = {}) => ({ given: { ...toolCall, ...(once ? { onceName: once } : {}), ...(meta ? { outerMeta: meta } : {}) }, req: describePermission('kiro', { toolCall, options: [{ optionId: 'o', kind: 'allow_once', name: once || 'Yes' }], ...(meta ? { _meta: meta } : {}) }, CWD) });

const CASES = {
  'Claude Bash': () => claude('Bash', grow({ command: `npm run ${S()}`, description: S('d'), timeout: 120000, run_in_background: true, dangerouslyDisableSandbox: true, cwd: S(), env: { A: S(), B: N() } })),
  'Claude Bash(모양이 다른 조건)': () => claude('Bash', { command: 'ls', run_in_background: S('$(x)'), timeout: S('t'), dangerouslyDisableSandbox: S('s') }),
  'Claude Write': () => claude('Write', grow({ file_path: `/w/${S()}.js`, content: `${S()}\n${S()}` })),
  'Claude Edit': () => claude('Edit', grow({ file_path: `/w/${S()}.js`, old_string: `${S()}\nsame`, new_string: `${S()}\nsame`, replace_all: true })),
  'Claude MultiEdit': () => claude('MultiEdit', grow({ file_path: `/w/${S()}.js`, edits: [{ old_string: S(), new_string: S(), replace_all: true }, { old_string: S(), new_string: S() }] })),
  'Claude NotebookEdit': () => claude('NotebookEdit', grow({ notebook_path: `/w/${S()}.ipynb`, new_source: S(), cell_id: S(), cell_type: S(), edit_mode: S() })),
  'Claude MCP': () => claude('mcp__linear__create_issue', grow({ title: S(), body: S(), labels: [S(), S()], extra: { deep: { er: S() } }, count: N(), flagged: true, off: false }), { server: 'linear' }),
  'Claude 브라우저': () => claude('mcp__claude-in-chrome__computer', grow({ action: 'left_click', coordinate: [N(), N()], tabId: N(), ref: S(), text: S(), modifiers: S() }), { server: 'claude-in-chrome' }),
  'Claude 브라우저(모르는 동작)': () => claude('mcp__claude-in-chrome__computer', grow({ action: S(), coordinate: S(), tabId: S('a b') }), { server: 'claude-in-chrome' }),
  'Claude 브라우저(여러 동작)': () => claude('mcp__claude-in-chrome__browser_batch', { ...grow({}), actions: [{ name: 'computer', input: { action: 'type', text: S(), tabId: N() } }, { name: 'navigate', input: { url: `https://${S()}.com/${S()}` } }, { name: S(), input: { danger: S() } }] }, { server: 'claude-in-chrome' }),
  'Claude 브라우저(모르는 칸이 든 여러 동작)': () => claude('mcp__claude-in-chrome__browser_batch', grow({ actions: [{ name: 'computer', input: { action: 'type', text: S(), tabId: N() } }, { name: 'navigate', input: { url: `https://${S()}.com/${S()}` } }, { name: S(), input: { danger: S() } }] }), { server: 'claude-in-chrome' }),
  'Codex 명령': () => codex('item/commandExecution/requestApproval', grow({ threadId: S(), turnId: S(), itemId: S(), approvalId: S(), startedAtMs: N(), kind: 'command', environmentId: S(), reason: S(), command: `/bin/zsh -lc "npm run ${S()}"`, cwd: `/other/${S()}`, commandActions: S(), proposedExecpolicyAmendment: [S(), S()],
    additionalPermissions: { network: { enabled: true }, fileSystem: { read: [`/r/${S()}`], write: [`/x/${S()}`], globScanMaxDepth: N() } } })),
  'Codex 옛 명령': () => codex('execCommandApproval', { command: ['node', `${S()} a.js`, S()], cwd: `/other/${S()}`, reason: S(), zz_new: S() }),
  'Codex 접속': () => codex('item/commandExecution/requestApproval', grow({ threadId: S(), itemId: S(), command: null, reason: S(), networkApprovalContext: { host: `${S()}.example.com`, protocol: S() } })),
  'Codex 터미널 입력': () => codex('item/commandExecution/requestApproval', grow({ itemId: S(), kind: 'writeStdin', command: S(), cwd: CWD })),
  'Codex 파일': () => codex('item/fileChange/requestApproval', { ...grow({ itemId: 'i1', reason: S(), grantRoot: `/g/${S()}` }) },
    grow([{ path: `/w/${S()}.md`, kind: { type: 'add' }, diff: `@@ -1 +1 @@ ${S()}\n- ${S()}\n${S()}\n` }, { path: `/w/${S()}`, kind: { type: 'delete' }, diff: `- ${S()}\n` }, { path: `/w/${S()}`, kind: { type: 'update', move_path: `/w/${S()}` }, diff: `@@ -1 +1 @@ ${S()}\n-${S()}\n+${S()}\n` }, { path: `/w/${S()}`, kind: { type: 'update' }, diff: `@@ ${S()}\n+${S()}\n` }])),
  'Codex 옛 파일': () => codex('applyPatchApproval', grow({ callId: S(), reason: S(), grantRoot: `/g/${S()}`, fileChanges: { '/w/a.b': { type: 'update', unified_diff: `@@ -1 +1 @@\n-${S()}\n+${S()}\n`, move_path: `/w/${S()}` }, '/w/n': { type: 'add', content: `- ${S()}\n` } } })),
  'Codex 권한': () => codex('item/permissions/requestApproval', grow({ itemId: S(), reason: S(), cwd: `/other/${S()}`, environmentId: S(), permissions: { network: { enabled: true }, fileSystem: { write: [`/a/${S()}`], read: [`/b/${S()}`], entries: [{ path: { type: 'path', path: `/c/${S()}` }, access: 'write' }, { path: { type: 'glob_pattern', pattern: S('*') }, access: 'read' }, { path: { type: 'special', value: { kind: S() } }, access: 'write' }] }, macos: { automation: S() } } })),
  'Codex MCP': () => codex('mcpServer/elicitation/request', grow({ threadId: S(), serverName: 'linear', mode: 'form', message: 'Allow the linear MCP server to run tool "create_issue"?', requestedSchema: { type: 'object', properties: {} },
    _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'], tool_description: S(), tool_params: { title: S(), teamId: S(), nested: { a: S(), b: N() }, dry: false }, tool_params_display: [{ name: 'teamId', value: S(), display_name: S() }] } })),
  'Codex MCP(다른 물음)': () => codex('mcpServer/elicitation/request', { serverName: S(), mode: 'form', message: `Allow the x MCP server to run tool "${S()}"? ${S()}`, _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: S(), tool_params: { a: S() } } }),
  'Codex 컴퓨터 사용': () => { const app = S(); return codex('mcpServer/elicitation/request', { requestedSchema: { type: 'object', properties: {} }, ...grow({ threadId: S(), serverName: 'cua_repl', environmentId: 'local', mode: 'form', message: `Allow Computer Use to use "${app}"?`,
    _meta: { 'x-codex-turn-metadata': { turn_id: S(), workspaces: { [`/w/${S()}`]: { has_changes: true } } }, codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', connector_name: 'Computer Use', persist: ['session', 'always'], riskLevel: 'high', subtitle: S(), tool_call_id: S(), tool_name: 'click', tool_params: { app: S() }, tool_params_display: [{ name: 'app', display_name: 'App', value: app }] } }) }); },
  'Codex MCP 확인': () => codex('mcpServer/elicitation/request', grow({ serverName: S(), mode: 'form', message: S(), _meta: { amount: N(), to: S() } })),
  'Codex 모르는 요청': () => codex('item/new/requestApproval', grow({ what: S(), deep: { er: [S(), { x: N() }] } })),
  'ACP 명령': () => acp(grow({ toolCallId: S(), kind: 'execute', status: 'pending', title: S(), rawInput: { command: `make ${S()}`, description: S(), cwd: `/other/${S()}`, env: { A: S() }, timeout: N() }, locations: [{ path: `/w/${S()}`, line: N() }], content: [{ type: 'diff', path: `/w/${S()}`, oldText: S(), newText: S() }] })),
  'ACP 명령(낱말 목록)': () => acp({ kind: 'execute', title: 'Run', rawInput: { command: ['node', `${S()} x`, S()], commands: [S(), S()] } }),
  'ACP 편집': () => acp(grow({ toolCallId: S(), kind: 'edit', title: S(), rawInput: { path: `/w/${S()}`, oldStr: S(), newStr: S(), replace_all: S(), run_after: S('sh') }, locations: [{ path: `/w/${S()}`, line: N() }], content: [{ type: 'diff', path: `/w/${S()}`, oldText: S(), newText: S() }] })),
  'ACP 삭제': () => acp({ kind: 'delete', title: 'Delete files', rawInput: { recursive: S(), path: `/w/${S()}` }, locations: [{ path: `/w/${S()}` }, { path: `/w/${S()}` }] }),
  'ACP 옮기기': () => acp({ kind: 'move', title: 'Move', rawInput: { from: `/w/${S()}`, to: `/w/${S()}`, overwrite: S() } }),
  'ACP 그 밖': () => acp(grow({ toolCallId: S(), kind: 'fetch', title: S(), rawInput: { url: `https://${S()}.com`, headers: { A: S() }, empty: '', n: N() }, content: [{ type: 'content', content: { type: 'text', text: S() } }] })),
  'ACP 이름만': () => acp({ title: S(), kind: 'other' }),
  'ACP 덧붙임(_meta)': () => acp(grow({ toolCallId: S(), kind: 'execute', title: S(), rawInput: { command: `make ${S()}` }, _meta: { sudo: S(), deep: { er: N() } } }), { once: `Yes, and ${S()}`, meta: { from: S() } }),
  'ACP 종류와 제목이 다름': () => acp(grow({ kind: 'edit', title: `Delete ${S()}`, rawInput: { path: `/w/${S()}`, content: S() }, name: S('delete_file') }), { once: `Allow ${S()}` }),
  'Codex 터미널 입력(이어 붙인 글)': () => { const [a, b, c] = [S(), S(), N()]; const made = codex('item/commandExecution/requestApproval', { itemId: S(), kind: 'writeStdin', command: `write_stdin --session-id ${c} '${a} ${b}\n'`, cwd: CWD }); return { ...made, given: { ...made.given, typed: `${a} ${b}`, terminal: c } }; },
};

test('승인 카드: 플랫폼마다 받은 값이 모두 보이고, 보이지 않는 칸은 적어 둔 것뿐이에요', () => {
  setLocale('ko');
  for (const [name, make] of Object.entries(CASES)) {
    const { given, req } = make();
    const item = itemOf(req);
    check(name, given, card(item), true);
    check(name, given, phone(item));
    // 칸을 모르는 옛 폰·봇 확인 창·파일로 열기가 쓰는 글에도 모두 있어요(명령 설명과 까닭은 따로 보냄)
    const lost = missing(given, `${JSON.stringify(item.detail).replace(/\\\\"/g, '"').replace(/\\"/g, '"')}\n${item.detail}\n${item.reason || ''}\n${item.summary || ''}\n${item.parts?.why || ''}\n${item.tool}`).filter((k) => !(whole(name, k) in (HIDDEN[name] || {})));
    assert.deepEqual(lost, [], `${name} · 글\n${item.detail}`);
  }
});

test('요청의 덧붙임(_meta)은 안팎의 것 모두 [자세히]에 있고, 폰에도 그대로 가요', () => {
  const { given, req } = CASES['ACP 덧붙임(_meta)']();
  const item = itemOf(req);
  for (const a of [item, JSON.parse(JSON.stringify(RemoteAi.prototype.approvalView.call({ respondable: () => '' }, item)))]) {
    const about = approvalView(a).about.map((x) => x.join(' ')).join('\n');
    assert.deepEqual(missing({ _meta: given._meta, outerMeta: given.outerMeta }, about), []);
  }
  const bot = { ...item, svcBot: { botId: 1, runId: 2, askId: 3 }, noRemember: true, target: '', why: '', agentReason: '' };
  assert.deepEqual(missing({ _meta: given._meta, outerMeta: given.outerMeta }, draw(h(m.ApprovalDialog, { req: bot, more: 0, onAnswer() {} })).replace(/\\"/g, '"')), [], '봇 확인 창');
});

test('Codex 가 붙인 두 칸은 값 그대로 [자세히]와 글에 있고, 폰에도 그대로 가요', () => {
  const { given, req } = CASES['Codex 컴퓨터 사용']();
  const item = itemOf(req);
  const two = { environmentId: given.environmentId, _meta: { 'x-codex-turn-metadata': given._meta['x-codex-turn-metadata'] } };
  for (const a of [item, JSON.parse(JSON.stringify(RemoteAi.prototype.approvalView.call({ respondable: () => '' }, item)))]) {
    assert.deepEqual(missing(two, approvalView(a).about.map((x) => x.join(' ')).join('\n')), []);
    assert.deepEqual(missing(two, a.detail), []);
  }
});

// 빈 값은 표식을 넣을 수 없어 따로 봐요: 비우는 것도 하는 일이라 화면·글·폰에 그렇다고 적혀 있어야 해요
const EMPTY = {
  'Claude Write': [() => claude('Write', { file_path: '/w/a.js', content: '' }), 'ai.permit.say.empty'],
  'Claude NotebookEdit': [() => claude('NotebookEdit', { notebook_path: '/w/a.ipynb', cell_id: 'c', new_source: '' }), 'ai.permit.empty', false],
  'Claude MCP': [() => claude('mcp__linear__update_page', { id: 'p', body: '' }, { server: 'linear' }), 'ai.permit.empty', false, false], // 봇 줄의 대상이 입력 전체("body":"")라 줄에서도 보여요
  'ACP 빈 내용': [() => acp({ kind: 'edit', title: 'Write a.js', rawInput: { file_path: '/w/a.js', content: '' } }), 'ai.permit.say.empty'],
  'ACP 빈 비교': [() => acp({ kind: 'edit', title: 'Write a.js', content: [{ type: 'diff', path: '/w/a.js', oldText: null, newText: '' }] }), 'ai.permit.say.empty'],
  'ACP 비교와 다른 파일': [() => acp({ kind: 'edit', title: 'Write', rawInput: { path: '/w/.env', content: '' }, content: [{ type: 'diff', path: '/w/a.js', oldText: 'a', newText: 'b' }] }), 'ai.permit.say.empty'],
  'ACP 줄 끝만': [() => acp({ kind: 'edit', title: 'Edit', content: [{ type: 'diff', path: '/w/a', oldText: 'a\r\nb', newText: 'a\nb' }] }), 'ai.permit.say.ends'],
  'ACP 자리만': [() => acp({ kind: 'edit', title: 'Edit', locations: [{ path: '/w/a' }] }), 'ai.permit.say.unsure'],
  'Codex 빈 새 파일': [() => codex('item/fileChange/requestApproval', { itemId: 'i' }, [{ path: '/w/a', kind: { type: 'add' }, diff: '' }]), 'ai.permit.say.empty'],
  'Codex 터미널 [Return]': [() => codex('item/commandExecution/requestApproval', { itemId: 'i', kind: 'writeStdin', command: "write_stdin --session-id 1 '\n'" }), 'ai.permit.field.stdin'],
};
test('비우는 요청은 비운다고, 모르는 것은 모른다고 카드·폰·글에 적혀 있고, 봇 줄에서는 창을 열어요', () => {
  for (const lang of ['ko', 'en']) {
    setLocale(lang);
    try {
      for (const [name, [make, key, inText = true, partial = true]] of Object.entries(EMPTY)) {
        const { req } = make();
        const item = itemOf(req);
        const want = t(key);
        assert.ok(draw(h(m.ApprovalAsk, { req: item, onAnswer() {} }), lang).includes(want), `${lang} ${name}: 카드`);
        if (lang === 'ko') assert.ok(phone(item).includes(want), `${name}: 폰`);
        if (inText) assert.ok(item.detail.includes(want), `${lang} ${name}: 글\n${item.detail}`);
        assert.equal(askPartial(req), partial, name);
      }
    } finally { setLocale('ko'); }
  }
});

test('영어 화면에서도 같은 값이 모두 보여요', () => {
  setLocale('en');
  try {
    for (const [name, make] of Object.entries(CASES)) {
      const { given, req } = make();
      const text = draw(h(m.ApprovalAsk, { req: itemOf(req), onAnswer() {} }), 'en');
      check(name, given, text);
    }
  } finally { setLocale('ko'); }
});

test('서비스 봇 줄: 받은 값이 대상에 모두 있거나, 줄에서 바로 승인하지 않고 확인 창을 열어요. 확인 창에는 모두 보여요', () => {
  setLocale('ko');
  for (const [name, make] of Object.entries(CASES)) {
    const { given, req } = make();
    const row = `${askTarget(req)}\n${askSaid(req)}\n${req.reason || ''}`;
    const gone = missing(given, row.replace(/\\"/g, '"')).filter((k) => !(k in (HIDDEN[name] || {})) && !(name.startsWith('ACP') && /^(?:_meta|outerMeta)\b/.test(k)));
    assert.ok(!gone.length || askPartial(req), `${name}: ${gone}\n${row}`);
    const item = { ...itemOf(req), svcBot: { botId: 1, runId: 2, askId: 3 }, noRemember: true, target: askTarget(req), why: '', agentReason: req.reason || '' };
    const text = draw(h(m.ApprovalDialog, { req: item, more: 0, onAnswer() {} }));
    check(name, given, text);
  }
});

test('무엇을 하는지 알려 주지 않은 요청은 거절만 할 수 있어요', () => {
  setLocale('ko');
  for (const req of [
    { ai: 'codex', ...describeApproval('item/commandExecution/requestApproval', { itemId: 'i', command: null }, null, CWD) },
    { ai: 'codex', ...describeApproval('mcpServer/elicitation/request', { serverName: 'x', mode: 'form', message: '' }, null, CWD) },
    { ai: 'codex', ...describeApproval('item/permissions/requestApproval', { permissions: {} }, null, CWD) },
    { ai: 'codex', ...describeApproval('item/new/requestApproval', { itemId: 'i' }, null, CWD) },
    describePermission('kiro', { toolCall: { kind: 'execute' }, options: [{ optionId: 'o', kind: 'allow_once' }] }, CWD),
  ]) {
    const item = itemOf(req);
    assert.equal(item.blank, true, JSON.stringify(req));
    assert.equal(onceState(item), 'none');
    assert.equal(askPartial(req), true);
    assert.doesNotMatch(card(item), /이번만 승인/);
  }
  assert.equal(describeApproval('item/fileChange/requestApproval', { itemId: 'none' }, new Map(), CWD), null);
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const final = \(item\.truncated \|\| item\.blank\) && fixed !== 'deny' \? 'deny' : fixed;/, '화면을 거치지 않은 답도 승인이 되지 않음');
});
