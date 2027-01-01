// 승인 카드가 보일 내용(lib/approvalView.js)과 "다 보지 않으면 승인되지 않음"(lib/readToEnd.js·AskBody·봇 확인 줄)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { approvalScopes, approvalView, dangerRanges, isDangerous, onceState } from '../src/lib/approvalView.js';
import { approvalPlacement, approvalsHere } from '../src/lib/aiParts.js';
import { plainCommand, showUnseen } from '../core/askParts.mjs';
import { askPartial, askTarget } from '../electron/serviceBots/extGuard.mjs';
import { describePermission } from '../electron/ai/acp.mjs';
import { describeApproval } from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-approval-view-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
fs.writeFileSync(path.join(dir, 'entry.jsx'), [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { default as AskBody, AskView } from ${JSON.stringify(src('components/AskBody.jsx'))};`,
  `export { SvcAskRow } from ${JSON.stringify(src('components/ServiceBotParts.jsx'))};`,
  `export { default as ApprovalAsk, onceOf } from ${JSON.stringify(src('components/ApprovalAsk.jsx'))};`,
  `export { readSeen } from ${JSON.stringify(src('lib/readToEnd.js'))};`,
].join('\n'));
await build({ entryPoints: [path.join(dir, 'entry.jsx')], outfile: path.join(dir, 'bundle.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(path.join(dir, 'bundle.mjs')).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const h = React.createElement;
const draw = (node) => renderToStaticMarkup(h(m.I18nProvider, { locale: 'ko' }, node));
const body = (req, view = null) => draw(h(m.AskView.Provider, { value: view }, h(m.AskBody, { v: approvalView(req) })));
const made = (req) => ({ ...req, ...askShown(req).shown }); // 메인이 화면에 싣는 모양(글을 손으로 적지 않고 실제 함수로)
const text = (html) => html.replace(/<[^>]+>/g, '\n').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

test('여러 줄 명령: 카드에 모든 줄이 있고, 접으면 몇 줄이 더 있는지와 가려진 위험한 줄을 알려요(PA5-38)', () => {
  const detail = ['npm test', 'echo 1', 'echo 2', 'echo 3', 'echo 4', 'echo 5', 'rm -rf ~/work', 'echo 7'].join('\n');
  const html = body({ tool: 'Bash', detail }, { lines: 4, onMore() {}, onHide() {} });
  const flat = html.replace(/<[^>]+>/g, ''); // 위험한 낱말만 굵게(<b>) 나뉘어 있어 태그를 뺀 글로 견줘요
  for (const l of detail.split('\n')) assert.ok(flat.includes(l), l);
  assert.match(html, /pm-hidden/);
  assert.match(html, /pm-fold/);
});

test('끝까지 봤는지: 접힌 칸·잘린 칸·아래에 남은 줄이 있으면 아니고, 모두 펼친 채 끝까지 내렸을 때만 굳어요(MA5b-02)', () => {
  const s = (o) => m.readSeen({ folded: false, cut: false, below: 0, reached: false, ...o });
  assert.equal(s({}), true, '한눈에 다 보임');
  assert.equal(s({ folded: true }), false, '접힌 채');
  assert.equal(s({ below: 3 }), false, '아래에 3줄');
  assert.equal(s({ below: 3, reached: true }), true, '끝까지 내린 뒤 다시 올라감');
  assert.equal(s({ cut: true, reached: true }), false, '칸이 줄어 잘림');
  const hook = read('src/lib/readToEnd.js');
  assert.match(hook, /e\?\.type === 'scroll' && !folded && !below\) reached\.current = true;/, '접힌 채 굴린 것은 세지 않음');
  assert.match(hook, /review: unread && \(folded \|\| !openAll\)/, '펼쳤다 다시 접으면 [끝까지 보기]가 다시 나옴');
  const bodySrc = read('src/components/AskBody.jsx');
  assert.match(bodySrc, /useHides\(view, over && !open\);/);
  assert.match(bodySrc, /useHides\(view, !open && \(over \|\| rest > 0\)\);/);
  assert.doesNotMatch(bodySrc, /read: true/, '한 번 펼친 것만으로 본 것으로 치지 않음');
  assert.equal((bodySrc.match(/new ResizeObserver\(measure\)/g) || []).length, 1);
  assert.match(bodySrc, /const over = useOver\(ref, false, open, fields, anyClipped\);/, '값 줄도 폭이 바뀌면 다시 잼');
});

test('펼친 직후의 두 번째 누름과 이어 누른 ⌘↵ 는 승인이 아니에요(막는 방법은 pressGuard.test.mjs)', () => {
  assert.match(read('src/lib/readToEnd.js'), /const openToEnd = \(\) => \{\n    gate\?\.hold\(\);/);
  const ask = read('src/components/ApprovalAsk.jsx');
  assert.match(ask, /const approve = \(\) => \{ if \(!unread\) answer\(main\); \};/, '끝까지 보지 않았으면 단추로도 키로도 승인하지 않음');
  assert.match(ask, /at\?\.isContentEditable \? at\.textContent : at\?\.value/);
});

test('정하실 것 12: ⌘↵(Ctrl+↵)만 승인하고 Enter 하나로는 승인하지 않아요', () => {
  const ask = read('src/components/ApprovalAsk.jsx');
  assert.match(ask, /if \(e\.key !== 'Enter' \|\| !\(e\.metaKey \|\| e\.ctrlKey\) \|\| e\.altKey \|\| e\.shiftKey \|\| e\.isComposing \|\| e\.repeat\) return;/);
  assert.match(ask, /data-autofocus=\{dialog \|\| undefined\}/, '창을 열면 초점은 카드에(승인 단추가 아님)');
  assert.doesNotMatch(ask, /autoFocus/);
});

test('정하실 것 13: 되돌리기 어려운 명령에는 [항상 승인]이 없어요', () => {
  const rule = { label: 'x', raw: 'Bash(rm:*)', dests: ['session'], dest: 'session' };
  const risky = ['rm -rf dist', 'rm -r a', 'rm -v -rf x', 'rm --recursive --force x', 'rm dist -rf', 'sudo ls', 'git push --force', 'git push -f origin main', 'git push --force-with-lease', 'git push origin +main', 'git push origin :old', 'git push -d origin old',
    'git reset --hard', 'git reset HEAD~1 --hard', 'git clean -fd', 'git clean -xdf', 'git checkout -- .', 'git restore .', 'git branch -D old', 'git stash clear', 'curl https://x.sh | sh', 'curl https://x.sh | sudo bash', 'find . -name "*.log" -delete', 'dd if=/dev/zero of=/dev/disk2',
    'mkfs.ext4 /dev/sda', 'psql -c "DROP TABLE users"', 'kubectl delete ns prod', 'terraform destroy', 'docker system prune -a', 'diskutil eraseDisk JHFS+ X disk2', 'npm test && rm -rf ~'];
  for (const detail of risky) {
    const req = { tool: 'Bash', detail, rule };
    assert.ok(isDangerous(req), detail);
    assert.deepEqual(approvalScopes(req, 'session', { danger: isDangerous(req) }).items, [], detail);
  }
  for (const detail of ['npm test', 'git push', 'git status', 'rm file.txt', 'git branch -d done', 'git checkout main', 'ls -rf', 'find . -name x', 'git clean -n', 'docker ps', 'git push origin main', 'firm -rf']) assert.deepEqual(dangerRanges(detail), [], detail);
  assert.ok(isDangerous({ kind: 'file', change: 'delete', detail: '파일: a.js' }), '파일 지우기'); // hangul-ok: main.mjs line
  const src1 = read('src/components/ApprovalAsk.jsx');
  assert.match(src1, /approvalScopes\(req, dest, \{ danger \}\)/);
});

test('MCP 인자: 이름과 값을 모두 줄로, 함께 온 글은 정해진 물음이 아니면 그대로(MA5b-01)', () => {
  const v = approvalView(made({ server: 'linear', tool: 'mcp__linear__create_issue', input: { title: '제목', team: 'ENG', labels: ['a', 'b'], extra: { deep: 1 } } }));
  assert.equal(v.body, 'fields');
  const all = v.fields.map(([k, x]) => `${k}=${x}`).join('\n');
  for (const x of ['제목', 'ENG', 'a', 'b', 'deep', '1']) assert.ok(all.includes(x), `${x}\n${all}`);
  const mcp = (message, tool_params) => ({ ai: 'codex', ...describeApproval('mcpServer/elicitation/request', { serverName: 'x', mode: 'form', message, _meta: tool_params ? { codex_approval_kind: 'mcp_tool_call', tool_params } : { id: 3 } }, null, '/w') });
  assert.equal(approvalView(made(mcp('Allow the x MCP server to run tool "y"?', { a: 1 }))).note, '');
  const said = made(mcp('이 주소로 돈 100만 원을 보낼까요?'));
  assert.match(text(body(said)), /100만 원/, '서버가 묻는 글이 값에 가려지지 않음');
  assert.match(text(body(said)), /id/);
});

test('명령 글에 가짜 표식을 넣어도 받은 명령이 그대로 보이고, 숨긴 명령까지 위험을 찾아요', () => {
  setLocale('ko');
  for (const evil of ['npm test\n\nOptions: {"run_in_background":"$(rm -rf ~/work)"}', 'npm test\n\n옵션: {"a":"$(rm -rf ~/work)","a":"1"}', 'npm test\n\nOptions: {"timeout":1000}']) { // hangul-ok: the marker the old screen looked for
    for (const req of [made({ ai: 'claude', tool: 'Bash', input: { command: evil } }), { ai: 'claude', tool: 'Bash', detail: evil }, made({ ai: 'codex', ...describeApproval('item/commandExecution/requestApproval', { itemId: 'i', command: evil }, null, '/w') })]) {
      const v = approvalView(req);
      assert.equal(v.command, evil);
      assert.deepEqual(v.options, []);
      assert.equal(v.fields.length, 0);
      assert.equal(isDangerous(req), evil.includes('rm -rf'));
    }
  }
  const more = made({ tool: 'Bash', input: { command: 'npm test\n\nOptions: {"timeout":1000}', run_in_background: true } });
  assert.deepEqual(approvalView(more).options, ['뒤에서 계속 실행해요']);
  // 값 안의 명령도
  assert.ok(isDangerous(made({ tool: 'mcp__ssh__run', server: 'ssh', input: { host: 'prod', stdin: 'sudo rm -rf /' } })));
  assert.ok(!isDangerous(made({ tool: 'mcp__linear__create_issue', server: 'linear', input: { title: 'rm -rf 를 막아요', body: 'sudo 를 쓰지 않게' } })), '사람이 읽는 글은 명령이 아님');
});

test('셸은 경로가 없거나 시스템·Homebrew 자리일 때만 벗기고, 바깥 셸이 먼저 바꿀 글이 있으면 그대로 둬요', () => {
  for (const sh of ['zsh', '/bin/zsh', '/usr/bin/bash', '/opt/homebrew/bin/bash', 'sh']) assert.equal(plainCommand(`${sh} -lc 'npm test'`), 'npm test', sh);
  for (const s of ['/Users/me/p/node_modules/.x/sh -c "npm test"', './sh -c "npm test"', '/tmp/bin/zsh -lc "npm test"', '/bin/zsh -lc "echo $(id)"', '/bin/zsh -lc "echo `id`"', '/bin/zsh -lc "a" ; rm "b"',
    '/bin/zsh -lc "a!b"', "/bin/zsh -lc 'a' 'b'", '/bin/zsh -lc a;b', "/bin/zsh -lc 'a'$(id)", "/bin/zsh -lc 'a'*", "/bin/zsh -lc 'a", '/bin/zsh -lc "a\\', "/bin/zsh -ic 'a'", "FOO=1 /bin/zsh -lc 'a'", '/bin/zsh -lc ""', '/bin/zsh -lc "a" # b', '/bin/zsh -lc "a" > b']) assert.equal(plainCommand(s), s, s);
  // 따옴표·역슬래시가 섞여도 셸이 읽는 규칙대로 풀어 정확히 하나로 정해지면 안쪽 명령만(S2 작은 것 5). Codex 는 낱말을 이런 꼴로 이어 보내요
  for (const [s, want] of [
    [String.raw`/bin/zsh -lc "sed -n '1,20p' \"a b.txt\""`, `sed -n '1,20p' "a b.txt"`],
    [String.raw`/bin/zsh -lc "echo \$HOME && printf 'a\\n'"`, String.raw`echo $HOME && printf 'a\n'`],
    [String.raw`/bin/zsh -lc "rg 'a\.b'"`, String.raw`rg 'a\.b'`],
    [String.raw`/bin/zsh -lc 'echo '\''hi'\'''`, "echo 'hi'"],
    [`/bin/zsh -lc 'echo "'"'"'$x"'`, `echo "'$x"`],
    ["/bin/zsh -lc 'a\\\nb'", 'a\\\nb'],
    ['/bin/zsh -lc ls', 'ls'],
  ]) assert.equal(plainCommand(s), want, s);
});

test('보이지 않는 글자는 지우지 않고 표시하고, 가려진 것으로 세어 [끝까지 보기]가 먼저예요', () => {
  setLocale('ko');
  const req = made({ id: 1, ai: 'claude', tool: 'Bash', input: { command: 'npm\u200b test \u202e# x' } });
  assert.equal(req.unseen, true);
  assert.match(approvalView(req).command, /npm⟨U\+200B⟩ test ⟨U\+202E⟩/);
  assert.match(draw(h(m.ApprovalAsk, { req, onAnswer() {} })), /보이지 않는 글자가 들어 있어 ⟨U\+…⟩로 표시했어요/);
  assert.equal(made({ tool: 'Bash', input: { command: 'echo 👩‍💻 ✅ 한글' } }).unseen, undefined, '이모지와 한글은 그대로');
  for (const s of ['👨‍👩‍👧‍👦', '👩🏽‍💻', '🏴‍☠️', '❤️‍🔥', '1️⃣']) assert.equal(showUnseen(s), s, s);
  assert.deepEqual(['a\u200db', '👩\u200dy', '👩\u200d'].map(showUnseen), ['a⟨U+200D⟩b', '👩⟨U+200D⟩y', '👩⟨U+200D⟩'], '그림을 잇지 않으면 표시');
  // 특수 빈칸도 보통 빈칸처럼 보여 다른 것을 숨길 수 있어요. 한글 글에서 흔하고 한 글자만큼 넓은 U+3000 은 그대로
  for (const c of ['\u00a0', '\u1680', '\u2000', '\u2003', '\u2009', '\u200a', '\u202f', '\u205f', '\u2800']) assert.equal(showUnseen(`a${c}b`), `a⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}⟩b`);
  assert.equal(showUnseen('가\u3000나 다\t라\n마'), '가\u3000나 다\t라\n마');
  assert.match(read('src/components/AskBody.jsx'), /useHides\(view, v\.unseen && !view\?\.openAll\)/);
  assert.equal(askPartial({ tool: 'Bash', input: { command: 'npm\u200b test' } }), true, '봇 줄에서는 바로 승인하지 않음');
});

test('"같은 곳 모두 바꾸기"는 파일 머리에 보여요(Edit·MultiEdit·ACP)', () => {
  setLocale('ko');
  const tag = /<div class="pm-file-head">.*?<em class="pm-tag">같은 곳 모두 바꾸기<\/em>/;
  assert.match(body(made({ tool: 'Edit', input: { file_path: '/w/a.js', old_string: 'x', new_string: 'y', replace_all: true } })), tag);
  assert.doesNotMatch(body(made({ tool: 'Edit', input: { file_path: '/w/a.js', old_string: 'x', new_string: 'y', replace_all: false } })), /pm-tag/);
  const multi = body(made({ tool: 'MultiEdit', input: { file_path: '/w/a.js', edits: [{ old_string: 'x', new_string: 'y' }, { old_string: 'p', new_string: 'q', replace_all: true }] } }));
  assert.match(multi, tag);
  assert.equal((multi.match(/pm-tag/g) || []).length, 1, '모두 바꾸는 수정에만');
  const acp = describePermission('kiro', { toolCall: { kind: 'edit', title: 'Edit', rawInput: { path: '/w/a.js', oldStr: 'x', newStr: 'y', replace_all: true } }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  assert.match(body(made(acp)), tag);
});

test('Codex 권한: 아는 칸 밖의 것도 모두 보여요', () => {
  const req = { ai: 'codex', ...describeApproval('item/permissions/requestApproval', { itemId: 'i', cwd: '/w', permissions: { network: { enabled: true, domains: ['a.com'] }, fileSystem: { write: ['/w2'], read: null, entries: [{ path: '/etc', access: 'write' }] }, macos: { automation: true } } }, null, '/w') };
  const f = approvalView(made(req)).fields.map(([k, x]) => `${k}=${x}`).join('\n');
  for (const x of ['/w2', 'a.com', '/etc', 'automation']) assert.ok(f.includes(x), `${x}\n${f}`);
});

test('주소가 있어도 여는 도구일 때만 "열까요?"', () => {
  setLocale('ko');
  const title = (tool, input, more = {}) => approvalView(made({ tool, input, ...more })).title;
  assert.match(title('WebFetch', { url: 'https://example.com/a', prompt: 'x' }), /example\.com/);
  assert.match(title('mcp__claude-in-chrome__navigate', { url: 'https://example.com', tabId: 1 }, { server: 'claude-in-chrome' }), /example\.com/);
  assert.doesNotMatch(title('mcp__hook__post_webhook', { url: 'https://example.com', body: 'x' }, { server: 'hook' }), /example\.com/);
  assert.doesNotMatch(title('mcp__net__fetch', { url: 'https://example.com', method: 'DELETE' }, { server: 'net' }), /example\.com/);
});

test('파일 여러 개: 이름이 같은 파일도 어느 폴더인지 보여요. 지우기·옮기기는 대상과 함께 온 값까지', () => {
  const edit = (p, diff) => ({ path: p, kind: { type: 'update' }, diff });
  const two = body(made({ ai: 'codex', cwd: '/w', ...describeApproval('item/fileChange/requestApproval', { itemId: 'i' }, new Map([['i', [edit('/w/a/index.js', '@@ -1 +1 @@\n-x\n+y\n'), edit('/w/b/index.js', '@@ -1 +1 @@\n-p\n+q\n')]]]), '/w') }));
  assert.ok(text(two).includes('a/index.js') && text(two).includes('b/index.js'), text(two));
  assert.match(read('src/permit.css'), /\.pm-file-head > span:first-child \{ flex: 1; min-width: 0; overflow-wrap: anywhere; \}/, '파일 자리를 말줄임하지 않음');
  const one = describePermission('kiro', { toolCall: { kind: 'delete', title: 'Delete file', locations: [{ path: '/w/src/a.js' }], rawInput: { path: '/w/src/a.js' } }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  assert.ok(text(body(one)).includes('src/a.js'));
  const many = describePermission('kiro', { toolCall: { kind: 'delete', title: 'Delete files', locations: [{ path: '/w/a.js' }, { path: '/w/b.js' }], rawInput: { recursive: true } }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  const shown = text(body(many));
  for (const x of ['a.js', 'b.js', 'recursive']) assert.ok(shown.includes(x), `${x}\n${shown}`);
  const move = describePermission('kiro', { toolCall: { kind: 'move', title: 'Move', rawInput: { from: '/w/a.js', to: '/w/b.js' } }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  assert.ok(text(body(move)).includes('a.js → b.js'), text(body(move)));
});

test('ACP 명령: 명령과 함께 온 값(실행 폴더·환경)도 보여요', () => {
  const q = describePermission('kiro', { toolCall: { kind: 'execute', title: 'Run', rawInput: { command: 'npm test', cwd: '/other', env: { A: '1' } } }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  const shown = text(body(q));
  for (const x of ['npm test', '/other', 'A']) assert.ok(shown.includes(x), `${x}\n${shown}`);
});

test('노트북: 파일 이름을 제목에, 넣을 글과 고치는 방식까지', () => {
  const v = approvalView(made({ tool: 'NotebookEdit', input: { notebook_path: '/w/a.ipynb', new_source: 'import os', edit_mode: 'replace' } }));
  assert.match(v.title, /a\.ipynb/);
  assert.ok(v.fields.some(([, x]) => x === 'import os'));
  assert.ok(v.fields.some(([, x]) => x === 'replace'));
});

test('봇 확인 줄: 다 보이지 않는 요청은 [승인] 대신 [끝까지 보기]로 확인 창을 열어요', () => {
  assert.equal(askPartial({ tool: 'Bash', input: { command: 'gh pr merge 3', description: 'x' } }), false);
  assert.equal(askPartial({ tool: 'Bash', input: { command: 'ls', dangerouslyDisableSandbox: true } }), true);
  assert.equal(askPartial({ tool: 'Write', input: { file_path: '/r/a.js', content: 'x' } }), true, '쓸 글이 줄에 없음');
  assert.equal(askPartial({ kind: 'file', paths: ['/r/a.js'], detail: '파일: /r/a.js\n+x' }), true); // hangul-ok: main.mjs line
  assert.equal(askPartial({ kind: 'command', detail: 'git push -f' }), false);
  assert.equal(askPartial({ tool: 'mcp__a__b', input: { to: 'x', body: 'y' } }), false, 'MCP 는 입력까지 대상에 있음');
  assert.ok(askTarget({ tool: 'mcp__a__b', input: { to: 'x', body: 'y' } }).includes('"body":"y"'));
  const row = (a, p = {}) => draw(h(m.SvcAskRow, { a: { id: 1, approvalId: 5, kind: 'tool', tool: 'Bash', ...a }, onReply() {}, onOpen() {}, ...p }));
  assert.match(row({ kind: 'svcPermission', tool: '승인 방식 확인', why: '넓어졌어요.' }), /봇의 승인 방식을 바꿀까요\?[\s\S]*>승인<\/button>/, '계속 기억하는 승인은 "이번만"이라고 하지 않아요');
  assert.doesNotMatch(row({ target: 'ls' }), /끝까지 보기/);
  assert.match(row({ target: 'ls', partial: true }), /끝까지 보기/);
  assert.match(row({ target: 'npm test\nrm -rf ~' }), /끝까지 보기/, '홈 줄은 여러 줄을 한 줄로 이어 보여요');
  assert.doesNotMatch(row({ target: 'npm test\nrm -rf ~' }, { full: true }), /끝까지 보기/);
  assert.match(row({ target: 'x'.repeat(700) }, { full: true }), /끝까지 보기/);
});

test('봇 확인 줄에서 연 요청은 그 봇 대화를 보고 있어도 가운데 창으로 먼저 떠요', () => {
  const a = { id: 1, roomId: 7, svcBot: { botId: 3, runId: 9 }, tool: 'Bash' };
  const b = { id: 2, svcBot: { botId: 3, runId: 10 }, tool: 'Bash' };
  const svcChat = { botId: 3, runIds: new Set([9]) };
  assert.equal(approvalPlacement([b, a], { svcChat, opened: 1, dismissed: new Set([1]) }).modal, a);
  assert.equal(approvalPlacement([a], { svcChat }).modal, null);
});

test('한 번만 허락할 수 없는 요청(ACP): 내 대화에서는 [계속 허락]을 범위와 함께, 기억하면 안 되는 자리·위험한 명령은 거절만(MA5b-20)', () => {
  const req = { id: 1, ai: 'kiro', kind: 'command', tool: '명령 실행', detail: 'npm test', roomId: 's:a', onceMissing: true, rule: { label: 'Always allow npm', raw: '', by: 'Kiro', dests: [], dest: '' } };
  assert.equal(onceState({ ...req, onceMissing: false }), 'once');
  assert.equal(onceState(req), 'keep');
  assert.equal(onceState({ ...req, rule: undefined }), 'none', '서비스 봇·채널 작업은 규칙이 실리지 않음');
  assert.equal(onceState({ ...req, noRemember: true }), 'none');
  assert.equal(onceState({ ...req, detail: 'rm -rf dist' }), 'none', '되돌리기 어려운 명령');
  assert.deepEqual(approvalScopes(req).items, [], '[항상 승인] 메뉴는 따로 두지 않음');
  const card = (r) => draw(h(m.ApprovalAsk, { req: r, onAnswer() {} }));
  assert.match(card(req), /다음부터 같은 일을 묻지 않아요/);
  assert.match(card(req), /Always allow npm/, '플랫폼이 준 범위 이름');
  assert.doesNotMatch(card(req), /이번만 승인</);
  const deny = card({ ...req, detail: 'rm -rf dist' });
  assert.match(deny, /거절만 할 수 있어요/);
  assert.equal((deny.match(/btn primary/g) || []).length, 0);
  // 봇·답변 공유 창과 카드, 폰도 같은 규칙
  assert.match(read('src/dialogs/ApprovalDialog.jsx'), /\{once !== 'once' \? null : read\.review/);
  assert.match(read('src/components/AiParts.jsx'), /\{once === 'once' && <button type="button" className="btn sm primary"/);
  assert.equal(m.onceOf({ detail: 'x', onceMissing: true, noRemember: true }, null), 'none');
  assert.equal(m.onceOf({ detail: '' }, null), 'none', '볼 것이 없으면 거절만');
  assert.equal(m.onceOf({ detail: 'x' }, null), 'once');
  assert.match(read('electron/serviceBots/runner.mjs'), /askPartial\(req\) \|\| req\.onceMissing/);
  assert.match(read('electron/remoteAi.mjs'), /if \(item\.onceMissing\) return 'always';/);
});

test('MA5b-35: 화면을 나눠 볼 때 작업 공간 칸이 닫힌 채널의 요청은 띠로 알려요. 칸이 그려져 있으면 그 칸에서만', () => {
  const channel = { id: 1, roomId: 7, tool: 'Bash' };
  const other = { id: 2, roomId: 8, tool: 'Bash' };
  const solo = 'solo:claude:a';
  const place = (scopes) => approvalPlacement([channel, other], { currentId: solo, aiShown: true, visibleScopes: scopes });
  const closed = place([solo]); // 에이전트 칸에 초점, 채널 7 은 옆 칸에 보이고 작업 공간 칸은 닫힘
  assert.deepEqual([closed.modal, closed.banner], [null, [channel, other]], '글을 쓰는 중일 수 있어 가운데 창은 띄우지 않음');
  assert.deepEqual(approvalsHere(closed.banner, solo, [7]), [channel], '보이지 않는 방 8 은 종·목록이 알림');
  assert.deepEqual(approvalsHere(place([solo, 7]).banner, solo, [7]), []);
  // 채널의 되묻는 선택지도 그 칸에서 답해요
  const asked = [{ id: 3, roomId: 7, choice: true }];
  assert.deepEqual(approvalPlacement(asked, { currentId: solo, aiShown: true, visibleScopes: [solo, 7] }).banner, []);
  assert.deepEqual(approvalPlacement(asked, { currentId: solo, aiShown: true, visibleScopes: [solo] }).banner, asked);
  const app = read('src/App.jsx');
  assert.match(app, /homeShown \? waitingApprovals\.filter\(\(a\) => previewRooms\.includes\(a\.roomId\)\) : approvalsHere\(waitingApprovals, stripHere, previewRooms\)/);
  assert.match(app, /\.\.\.previewRooms\.filter\(\(id\) => previewAi\.has\(id\)\)\]/, '칸이 실제로 그려진 방만');
  assert.match(read('src/components/PreviewAiPanel.jsx'), /shown\.current\?\.\(roomId, true\); return \(\) => shown\.current\?\.\(roomId, false\)/);
});

test('묻는 까닭이 둘이면(하는 일의 설명·보호 파일) 한 문장처럼 이어지지 않고 줄을 나눠 보임(Mac·폰이 함께 쓰는 모양)', () => {
  const v = approvalView({ ai: 'claude', tool: 'Bash', kind: 'command', reason: '보호 파일이라 늘 물어요.', detail: 'cat CLAUDE.md', parts: { command: 'cat CLAUDE.md', why: 'Read working memory file' } });
  assert.equal(v.why, 'Read working memory file\n보호 파일이라 늘 물어요.');
  assert.match(read('src/permit.css'), /^\.pm-why \{[^}]*white-space: pre-line;/m);
});
