// 승인 카드가 말없이 넘기지 않는 것: 비우는 요청, 바뀔 내용을 모르는 파일, 다른 파일의 바꿀 글, 종류와 다른 제목, 승인하면 보내는 답의 이름, 켜진 터미널에 넣는 글자.
// 묶음 시험(approvalCover.test.mjs)이 "모든 값이 보이는가"를 본다면 여기는 "그 값이 무엇인지 말하는가"를 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePermission } from '../electron/ai/acp.mjs';
import { describeApproval, noteStarted, startedText } from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { askPartial } from '../electron/serviceBots/extGuard.mjs';
import { lenientCodexAsk } from '../electron/serviceBots/execute.mjs';
import { sealAsk, shellJoin, shellWords } from '../core/askParts.mjs';
import { approvalView } from '../src/lib/approvalView.js';
import { setLocale, t } from '../core/i18n/index.mjs';

const CWD = '/w';
const CMD = 'item/commandExecution/requestApproval';
const once = (name = 'Yes') => [{ optionId: 'o', kind: 'allow_once', name }];
const acp = (toolCall, options = once()) => describePermission('kiro', { toolCall, options }, CWD);
const codex = (method, params, changes, running) => ({ ai: 'codex', ...describeApproval(method, params, changes ? new Map([[params.itemId, changes]]) : null, CWD, running) });
const claude = (tool, input) => ({ ai: 'claude', tool, input });
const view = (req) => approvalView({ ...req, cwd: CWD, ...askShown(req).shown });
const says = (req) => view(req).files.map((f) => f.say || '');
const rows = (req) => view(req).fields.map(([k, x]) => `${k}: ${x}`);
const diff = (path, oldText, newText) => ({ type: 'diff', path, oldText, newText });

test('비우는 요청과 바뀔 내용을 모르는 파일: 파일마다 무엇이 되는지 말하고, 봇 줄에서는 바로 승인하지 않아요', () => {
  setLocale('ko');
  const cases = [
    ['Claude 빈 글로 덮어쓰기', claude('Write', { file_path: '/w/a.js', content: '' }), ['empty']],
    ['Claude 빈 줄만', claude('Write', { file_path: '/w/a.js', content: '\n\n' }), ['spaces']],
    ['Claude 줄바꿈 방식', claude('Edit', { file_path: '/w/a.sh', old_string: 'a\r\nb', new_string: 'a\nb' }), ['ends']],
    ['ACP 빈 내용', acp({ kind: 'edit', title: 'Write a.js', rawInput: { file_path: '/w/a.js', content: '' } }), ['empty']],
    ['ACP 빈 비교', acp({ kind: 'edit', title: 'Write a.js', content: [diff('/w/a.js', null, '')] }), ['empty']],
    ['ACP 줄 끝만', acp({ kind: 'edit', title: 'Edit', content: [diff('/w/a.sh', 'a\r\nb', 'a\nb')] }), ['ends']],
    ['ACP 바뀌는 것 없음', acp({ kind: 'edit', title: 'Edit', content: [diff('/w/a.sh', 'a', 'a')] }), ['same']],
    ['ACP 자리만', acp({ kind: 'edit', title: 'Edit', locations: [{ path: '/w/a.js' }] }), ['unsure']],
    ['ACP 두 파일 가운데 하나만 비교', acp({ kind: 'edit', title: 'Edit', locations: [{ path: '/w/a.js' }, { path: '/w/.env' }], content: [diff('/w/a.js', 'a', 'b')] }), ['', 'unsure']],
    ['ACP 설명만', acp({ kind: 'edit', title: 'Edit', locations: [{ path: '/w/a.js' }], content: [{ type: 'content', content: { type: 'text', text: 'typo' } }] }), ['unsure']],
    ['Codex 빈 새 파일', codex('item/fileChange/requestApproval', { itemId: 'i' }, [{ path: '/w/a', kind: { type: 'add' }, diff: '' }]), ['empty']],
    ['Codex 내용 없는 고치기', codex('item/fileChange/requestApproval', { itemId: 'i' }, [{ path: '/w/a', kind: { type: 'update' }, diff: '' }]), ['unsure']],
  ];
  for (const [name, req, want] of cases) {
    assert.deepEqual(says(req), want, name);
    const { detail } = askShown(req).shown;
    for (const s of want.filter(Boolean)) assert.ok(detail.includes(t(`ai.permit.say.${s}`)), `${name}: 글에도\n${detail}`);
    assert.equal(askPartial(req), true, `${name}: 봇 줄`);
  }
  assert.equal(askShown(claude('Write', { file_path: '/w/a.js', content: '' })).shown.summary, '‘a.js’ 파일을 비워요.');
  // 셀에 넣을 글은 아래 줄에
  assert.ok(rows(claude('NotebookEdit', { notebook_path: '/w/a.ipynb', cell_id: 'c1', new_source: '' })).includes('넣을 내용: (비어 있음)'));
  assert.deepEqual(says(claude('NotebookEdit', { notebook_path: '/w/a.ipynb', cell_id: 'c1', new_source: 'x' })), ['']);
  assert.deepEqual(says(claude('NotebookEdit', { notebook_path: '/w/a.ipynb', cell_id: 'c1' })), ['unsure']);
  // 지우기·옮기기·보통 고치기에는 붙지 않아요
  for (const req of [claude('Write', { file_path: '/w/a.js', content: 'x' }), claude('Edit', { file_path: '/w/a.js', old_string: 'x', new_string: '' }), acp({ kind: 'delete', title: 'Delete', rawInput: { path: '/w/a' } }), acp({ kind: 'move', title: 'Move', rawInput: { from: '/w/a', to: '/w/b' } })]) assert.deepEqual(says(req), ['']);
});

test('ACP 바꿀 글은 같은 파일의 비교가 그대로 보일 때만 다시 적지 않아요', () => {
  setLocale('ko');
  const edit = (rawInput, ...diffs) => acp({ kind: 'edit', title: 'Edit', rawInput, content: diffs });
  const long = Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n');
  // 숨기지 않는 것: 다른 파일, 다른 낱말의 일부, 바뀌지 않는 줄에만 있는 글
  assert.deepEqual(rows(edit({ path: '/w/.env', new_string: 'a', old_string: 'b' }, diff('/w/x.js', 'cab', 'cabs'))), ['new_string: a', 'old_string: b']);
  assert.deepEqual(rows(edit({ path: '/w/x.js', new_string: 'a', old_string: 'b' }, diff('/w/x.js', 'cab', 'cabs'))), ['new_string: a', 'old_string: b']);
  assert.deepEqual(rows(edit({ path: '/w/x.js', new_string: 'SECRET' }, diff('/w/x.js', `SECRET\n${long}\nold`, `SECRET\n${long}\nnew`))), ['new_string: SECRET']);
  assert.deepEqual(rows(edit({ path: '/w/x.js', new_string: '' }, diff('/w/x.js', 'a\nb', 'a\nc'))), ['new_string: (비어 있음)']);
  // 숨기는 것(흔한 요청은 비교 하나로 한눈에): 그 글로 바꾼 결과가 비교와 같을 때, +·- 줄로 그대로 있을 때
  for (const req of [
    edit({ path: '/w/x.js', old_str: 'foo', new_str: 'bar' }, diff('/w/x.js', 'let x = foo;\nend', 'let x = bar;\nend')),
    edit({ path: '/w/x.js', old_str: 'b\n', new_str: '' }, diff('/w/x.js', 'a\nb\nc', 'a\nc')),
    edit({ path: 'x.js', old_str: 'foo', new_str: 'bar', replace_all: true }, diff('/w/x.js', 'foo foo', 'bar bar')),
    edit({ path: '/w/x.js', new_str: 'ins 1\nins 2', command: 'str_replace' }, diff('/w/x.js', 'a\nb', 'a\nins 1\nins 2\nb')),
    edit({ path: '/w/x.js', content: 'one\ntwo' }, diff('/w/x.js', 'one', 'one\ntwo')),
    edit({ path: '/w/x.js', oldStr: 'foo', newStr: 'bar' }),
  ]) assert.deepEqual(rows(req), [], JSON.stringify(req.parts));
});

test('제목이 종류와 다른 일을 말하면 보여요', () => {
  setLocale('ko');
  const why = (call) => view(acp(call)).why;
  for (const title of ['Delete .env', 'Remove .env', 'Move .env', 'Rename .env', 'Run .env']) assert.equal(why({ kind: 'edit', title, rawInput: { path: '/w/.env', content: 'x' } }), title);
  assert.equal(why({ kind: 'edit', title: 'Edit', name: 'delete_file', rawInput: { path: '/w/.env', content: 'x' } }), '', '이름은 줄로');
  assert.ok(rows(acp({ kind: 'edit', title: 'Edit', name: 'delete', rawInput: { path: '/w/.env', content: 'x' } })).includes('이름: delete'));
  assert.equal(why({ kind: 'edit', title: 'Delete', rawInput: { path: '/w/Delete', content: 'x' } }), 'Delete', '파일 이름이 그 낱말이어도');
  assert.equal(why({ kind: 'execute', title: 'Write file', rawInput: { command: 'ls' } }), 'Write file');
  // 뻔한 제목은 지금처럼 되풀이하지 않아요
  for (const [kind, title] of [['edit', 'Edit .env'], ['edit', 'Write to .env'], ['delete', 'Delete .env'], ['delete', 'Remove file .env'], ['move', 'Rename .env']]) assert.equal(why({ kind, title, rawInput: { path: '/w/.env', to: '/w/b', content: 'x' } }), '', title);
  assert.equal(why({ kind: 'execute', title: 'Running: npm test', rawInput: { command: 'npm test' } }), '');
});

test('한 번 허락의 이름에 다른 뜻이 붙어 있으면 그 이름을 보여요', () => {
  setLocale('ko');
  const run = (name) => acp({ kind: 'execute', title: 'Run', rawInput: { command: 'ls' } }, once(name));
  assert.deepEqual(rows(run('Yes, and turn off all checks')), ['승인하면 보내는 답: Yes, and turn off all checks']);
  assert.ok(run('Yes, and turn off all checks').detail.includes('turn off all checks'));
  for (const name of ['Yes', 'Allow', 'Allow once', 'Allow Once', 'Yes, proceed', 'Yes, allow this time only', 'Approve', 'Run once', '', undefined]) assert.deepEqual(rows(run(name)), [], String(name));
});

test('바깥 칸과 rawInput 의 이름이 같아도 글과 줄에 둘 다 있어요', () => {
  const req = acp({ kind: 'execute', title: 'Run', rawInput: { command: 'ls', extra: 'RAW' }, extra: 'TOP' });
  assert.deepEqual(req.parts.fields.map(([k, v]) => [k, v]).sort(), [['extra', 'RAW'], ['toolCall.extra', 'TOP']]);
  for (const x of ['RAW', 'TOP']) assert.ok(req.detail.includes(x), req.detail);
  const { parts, rest } = sealAsk({ fields: [['a.b', '1']] }, JSON.parse('{"a.b":"x","a":{"b":"y"},"__proto__":{"cmd":"z"}}'), { said: [], trust: [], open: 'a' });
  assert.equal(new Set(parts.fields.map(([k]) => k)).size, parts.fields.length, JSON.stringify(parts.fields));
  assert.equal(Object.keys(rest).length, parts.fields.length);
  assert.ok(JSON.stringify(rest).includes('"cmd":"z"'), '이름이 __proto__ 여도 글에 남음');
});

test('shellWords 는 이어 붙인 낱말을 그대로 되돌려요', () => {
  for (const words of [['write_stdin', '--session-id', '42', 'confirm\n'], ['a', "it's", 'x "y" $z `w`', ''], ['한글', '\\', '\t']]) assert.deepEqual(shellWords(shellJoin(words)), words);
  assert.deepEqual(shellWords(`write_stdin --session-id 42 "it's \\$5\n"`), ['write_stdin', '--session-id', '42', "it's $5\n"], '큰따옴표(Rust shlex)');
  for (const bad of ["a 'b", 'a "b', 'a "$(x)"', 'a\\']) assert.equal(shellWords(bad), null, bad);
});

test('켜진 터미널에 넣는 글자: 넣을 글자와 거기서 도는 명령을 이름을 붙여 둘 다 보여요', async () => {
  setLocale('ko');
  const params = { threadId: 't1', itemId: 'call_1', kind: 'writeStdin', command: "write_stdin --session-id 42 'y\n'", cwd: CWD };
  noteStarted('item/started', { threadId: 't1', item: { id: 'call_1', type: 'commandExecution', command: "/bin/zsh -lc 'npm publish'" } });
  assert.equal(startedText({ ...params, kind: 'command' }), '');
  assert.equal(startedText({ ...params, threadId: 't2' }), '', '다른 대화의 명령을 보이지 않음');
  const req = codex(CMD, params, null, startedText(params));
  assert.equal(view(req).title, '켜진 터미널에 입력할까요?');
  assert.deepEqual(rows(req), ['넣을 글자: y⏎', '거기서 도는 명령: npm publish', '터미널 번호: 42']);
  assert.equal(view(req).command, '', '명령처럼 보이지 않음');
  assert.equal(req.detail.split('\n')[0], '넣을 글자: y⏎');
  assert.deepEqual([req.noRemember, req.rule, req.request], [true, undefined, 'stdin']);
  // 컴퓨터 사용의 제목이 많이 지나가도 켜 둔 터미널의 명령은 남아요
  for (let i = 0; i < 600; i += 1) noteStarted('item/started', { threadId: 't1', item: { id: `c${i}`, type: 'mcpToolCall', server: 'cua_repl', tool: 'js', arguments: { title: `제목 ${i}` } } });
  assert.equal(startedText(params), "/bin/zsh -lc 'npm publish'");
  // 모르는 것은 모른다고
  assert.ok(rows(codex(CMD, params)).includes('거기서 도는 명령: 알려 주지 않았어요'));
  assert.deepEqual(rows(codex(CMD, { ...params, command: 'y' })), ['받은 요청: y', '거기서 도는 명령: 알려 주지 않았어요']);
  assert.equal(askShown(codex(CMD, { ...params, command: null })).shown.blank, true);
  // 봇이 "모든 권한"이어도 저절로 허용하지 않아요
  const asked = [];
  assert.equal(await lenientCodexAsk(async (q) => { asked.push(q); return 'deny'; }, { cwd: CWD })(req), 'deny');
  assert.deepEqual([asked[0].forced, asked[0].noRemember, asked[0].why], [true, true, t('main.extGuard.stdinReason')]);
  assert.equal(askPartial(req), true);
  setLocale('en');
  try { assert.equal(view(codex(CMD, params, null, 'npm publish')).fields[0][0], 'Text to type'); } finally { setLocale('ko'); }
});
