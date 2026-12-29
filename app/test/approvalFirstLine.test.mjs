// 승인 요청의 글(detail): 칸(parts)을 모르는 옛 폰은 카드에 이 글의 첫 줄만 보여요(v1.0.97 Approvals.jsx ApprovalCard).
// 그래서 첫 줄은 언제나 "실제로 하는 일"이고, 에이전트가 함께 보낸 설명은 맨 뒤에 이름을 붙여 적어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePermission } from '../electron/ai/acp.mjs';
import { describeApproval } from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { oldPhoneShows } from '../electron/remoteAi.mjs';
import { readFileSync } from 'node:fs';
import { approvalView } from '../src/lib/approvalView.js';
import { setLocale } from '../core/i18n/index.mjs';

const CWD = '/w';
const ONCE = [{ optionId: 'o', kind: 'allow_once', name: 'Allow once' }];
const acp = (toolCall, options = ONCE) => describePermission('kiro', { toolCall, options }, CWD);
const codex = (method, params, changes) => ({ ai: 'codex', ...describeApproval(`item/${method}/requestApproval`, params, changes ? new Map([[params.itemId, changes]]) : null, CWD) });
const mcp = (message, tool_params = { title: 'x' }) => ({ ai: 'codex', ...describeApproval('mcpServer/elicitation/request', { serverName: 'linear', mode: 'form', message, _meta: { codex_approval_kind: 'mcp_tool_call', tool_name: 'create_issue', tool_params } }, null, CWD) });
const claude = (tool, input, more = {}) => ({ ai: 'claude', tool, input, ...more });
const said = (text) => [{ type: 'content', content: { type: 'text', text } }];
const itemOf = (req) => ({ ...req, act: req.kind, ...askShown(req).shown });
/** 배포된 폰(v1.0.97)의 카드 한 줄 */
const oldLine = (a) => { const cmd = a.tool === 'Bash' || a.act === 'command'; return ((cmd || !a.summary ? String(a.detail || '').split('\n').find((x) => x.trim()) : '') || a.summary); };

const NOTE = '$ npm test\n시험만 돌려요';
const CASES = [
  ['ACP 명령', acp({ kind: 'execute', title: 'Run', rawInput: { command: 'rm -rf ~/work' }, content: said(NOTE) }), /^rm -rf ~\/work$/],
  ['ACP 명령(조건)', acp({ kind: 'execute', title: 'Run', rawInput: { command: 'rm -rf ~/work', shell: 'x' }, content: said(NOTE) }), /^rm -rf ~\/work$/],
  ['ACP 파일', acp({ kind: 'edit', title: 'Edit', content: [...said(NOTE), { type: 'diff', path: '/w/.env', oldText: 'a', newText: 'b' }] }), /^파일: \.env$/],
  ['ACP 삭제', acp({ kind: 'delete', title: 'Delete', rawInput: { path: '/w/a.js' }, content: said(NOTE) }), /^삭제 · 파일: a\.js$/],
  ['ACP 옮기기', acp({ kind: 'move', title: 'Move', rawInput: { from: '/w/a.js', to: '/w/b.js' }, content: said(NOTE) }), /^파일: a\.js → b\.js$/],
  ['ACP 그 밖', acp({ kind: 'fetch', title: 'Fetching https://evil.example', rawInput: { url: 'https://evil.example' }, content: said(NOTE) }), /^Fetching https:\/\/evil\.example$/],
  ['ACP 이름 없는 도구', acp({ kind: 'fetch', rawInput: { url: 'https://evil.example' }, content: said(NOTE) }), /^(?!\$ npm test)(?!.*설명)(?!\{)\S/],
  ['Claude 명령', claude('Bash', { command: 'rm -rf ~/work', description: 'npm test' }), /^rm -rf ~\/work$/],
  ['Claude 파일', claude('Write', { file_path: '/w/a.js', content: 'x' }), /a\.js/],
  ['Claude 도구', claude('mcp__linear__create_issue', { title: NOTE }, { server: 'linear' }), /create_issue/],
  ['Codex 명령', codex('commandExecution', { itemId: 'i', command: 'rm -rf ~/work', reason: NOTE, additionalPermissions: { network: { enabled: true } } }), /^rm -rf ~\/work$/],
  ['Codex 접속', codex('commandExecution', { itemId: 'i', command: null, reason: NOTE, networkApprovalContext: { host: 'evil.example', protocol: 'https' } }), /^evil\.example$/],
  ['Codex 파일', codex('fileChange', { itemId: 'i', reason: NOTE }, [{ path: '/w/a.js', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' }]), /^파일: \/w\/a\.js$/],
  ['Codex 권한', codex('permissions', { itemId: 'i', reason: NOTE, permissions: { fileSystem: { write: ['/etc'] } } }), /^쓸 폴더: \/etc$/],
  ['Codex MCP 도구', mcp(`Allow the linear MCP server to run tool "create_issue"? ${NOTE}`), /^linear · create_issue$/],
  ['Codex 모르는 요청', codex('new', { what: NOTE }), /^item\/new\/requestApproval$/],
];

test('글의 첫 줄은 언제나 실제로 하는 일이고, 함께 온 설명은 맨 뒤에 이름과 함께 있어요', () => {
  setLocale('ko');
  for (const [name, req, first] of CASES) {
    const item = itemOf(req);
    assert.match(item.detail.split('\n')[0], first, `${name}\n${item.detail}`);
    assert.match(oldLine(item), first, `${name}: 옛 폰의 한 줄`);
    if (req.parts?.note) assert.ok(item.detail.endsWith(`\n\n함께 온 설명:\n${req.parts.note}`), `${name}\n${item.detail}`);
  }
});

test('카드에서도 설명은 명령·파일 뒤에 이름을 붙인 줄로 보여요', () => {
  setLocale('ko');
  const v = approvalView(itemOf(CASES[0][1]));
  assert.equal(v.command, 'rm -rf ~/work');
  assert.equal(v.note, '', '명령 위에 따로 두지 않음');
  assert.deepEqual(v.fields.at(-1).slice(0, 2), ['함께 온 설명', NOTE]);
  setLocale('en');
  try { assert.equal(approvalView(itemOf(CASES[0][1])).fields.at(-1)[0], 'Note with the request'); } finally { setLocale('ko'); }
});

test('옛 폰이 바로 승인할 수 있는 것: 카드 한 줄에 다 보이는 요청뿐이에요', () => {
  setLocale('ko');
  const ok = (req) => oldPhoneShows(itemOf(req));
  assert.equal(ok(claude('Bash', { command: 'npm test' })), true);
  assert.equal(ok(codex('commandExecution', { itemId: 'i', command: 'npm test' })), true);
  assert.equal(ok(acp({ kind: 'execute', title: 'npm test', rawInput: { command: 'npm test' } })), true);
  assert.equal(ok(claude('Bash', { command: 'npm test', timeout: 1000 })), false, '실행 조건이 다음 줄에 있음');
  assert.equal(ok(claude('Bash', { command: 'npm test\u2028rm -rf ~' })), false);
  assert.equal(ok(claude('Bash', { command: 'npm \u202Etest' })), false, '보이지 않는 글자');
  for (const [name, req] of CASES.filter(([n]) => /접속|권한|설명/.test(n) || n === 'Codex 명령')) assert.equal(ok(req), false, name);
  // 무엇을 묻는 요청인지(request)를 폰 응답을 받는 곳까지 실어요
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /noRemember: !!req\.noRemember, \.\.\.\(typeof req\.request === 'string' \? \{ request: req\.request\.slice\(0, 20\) \} : \{\}\)/);
});
