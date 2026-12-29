// 승인 요청이 하는 일에 맞게 묻고(MA5b-03), 고른 범위만큼만 허락하고(MA5b-05), 시스템 알림도 같은 말로 묻는지(MA5b-08)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describePermission } from '../electron/ai/acp.mjs';
import { describeApproval } from '../electron/ai/codex.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { approvalNotice, approvalQuestion } from '../src/lib/aiParts.js';
import { approvalNote } from '../electron/approvalNote.mjs';
import { approvalScopes, approvalView } from '../src/lib/approvalView.js';
import { setLocale } from '../core/i18n/index.mjs';

const ONCE = [{ optionId: 'o', kind: 'allow_once', name: 'Yes' }];
const shown = (req) => ({ ...req, ...askShown(req).shown }); // 메인이 카드에 싣는 모양
const acp = (toolCall, options = ONCE) => shown(describePermission('kiro', { toolCall, options }, '/w'));
const both = (fn, ko, en) => { try { setLocale('ko'); assert.equal(fn(), ko); setLocale('en'); assert.equal(fn(), en); } finally { setLocale('ko'); } };

test('ACP 모드 바꾸기: 도구 이름 대신 "모드를 바꿀까요?"로 묻고, 에이전트가 적은 제목과 계획은 내용에 그대로', () => {
  const plain = { toolCallId: 'm', kind: 'switch_mode', title: 'Exit plan mode' };
  both(() => approvalQuestion(acp(plain)), '모드를 바꿀까요?', 'Switch modes?');
  assert.equal(approvalView(acp(plain)).note, 'Exit plan mode');
  const plan = '1. 고치기\n2. 시험';
  const v = approvalView(acp({ ...plain, title: 'Ready to code?', rawInput: { plan }, content: [{ type: 'content', content: { type: 'text', text: plan } }] }));
  assert.equal(v.title, '모드를 바꿀까요?');
  assert.equal(v.note, `Ready to code?\n\n${plan}`);
  assert.ok(!v.blank);
  assert.equal(approvalView(acp({ kind: 'switch_mode' })).blank, true, '무엇으로 바꾸는지 알려 주지 않으면 승인할 수 없음');
  // 폰은 Mac 이 나눈 칸(parts)만 받아도 같은 제목
  const { ai, kind, tool, detail, parts } = acp(plain);
  assert.equal(approvalQuestion({ ai, act: kind, kind: 'tool', tool, detail, parts }), '모드를 바꿀까요?');
});

test('ACP 지우기·옮기기: 기록에 남는 이름도 "파일 수정"이 아님', () => {
  const at = { locations: [{ path: '/w/a.js' }] };
  assert.equal(acp({ kind: 'delete', title: 'Delete', ...at }).tool, '파일 삭제');
  assert.equal(acp({ kind: 'move', title: 'Move', rawInput: { from: '/w/a.js', to: '/w/b.js' } }).tool, '파일 이동');
  assert.equal(acp({ kind: 'edit', title: 'Edit', ...at }).tool, '파일 수정');
});

test('시스템 알림: 카드와 같은 물음, 명령은 첫 줄까지. 도구 이름은 없음', () => {
  const bash = (command) => approvalNotice(shown({ tool: 'Bash', input: { command } }));
  both(() => bash('npm test'), '이 명령을 실행할까요? · npm test', 'Run this command? · npm test');
  assert.equal(bash('\nnpm test\nrm -rf dist'), '이 명령을 실행할까요? · npm test…', '더 있으면 …');
  assert.equal(bash('x'.repeat(200)), `이 명령을 실행할까요? · ${'x'.repeat(80)}…`);
  assert.equal(approvalNotice(shown({ tool: 'Edit', input: { file_path: '/w/cart.js', old_string: 'a', new_string: 'b' } })), 'cart.js를 고칠까요?');
  assert.equal(approvalNotice({ kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획' }), approvalQuestion({ kind: 'plan' }));
  assert.equal(approvalNotice({ kind: 'mentionReply', tool: '채널 답변 공유', detail: 'x' }), '채널 답변 공유', '무슨 확인인지 이미 적혀 오는 것은 그대로');
  const flow = { kind: 'flowForeign', tool: '진행 단계의 할 일', detail: '로그인 버그 고치기', flow: { title: '로그인 버그 고치기', platform: 'kiro' } };
  both(() => approvalNotice(flow), '다른 사람의 글이 들어 있어요', "Includes other people's writing");
  assert.match(bash('echo a\u202Eb'), /⟨U\+202E⟩/, '보이지 않는 글자는 표시로');
});

test('시스템 알림: 명령에 든 비밀값은 자르기 전에 가리고, 제목에 든 것도 가림. 카드는 그대로', () => {
  const token = `ghp_${'aB3dE5fG7h'.repeat(4)}`;
  const note = (command) => approvalNote(shown({ tool: 'Bash', input: { command } }));
  const cases = [
    [`git clone https://me:hunter2xyz@github.com/a/b`, 'hunter2xyz'], [`curl -H "Authorization: Bearer ${token}" https://x.example`, 'ghp_'],
    ['DB_PASSWORD=hunter2xyz npm run migrate', 'hunter2xyz'], ['mysql -uroot -phunter2xyz shop', 'hunter2xyz'], [`echo ${'x '.repeat(30)}${token}`, 'ghp_'],
  ];
  try {
    for (const lang of ['ko', 'en']) {
      setLocale(lang);
      for (const [command, secret] of cases) { const out = note(command); assert.ok(!out.includes(secret) && !out.includes('aB3dE5'), out); assert.match(out, /•••/); assert.doesNotMatch(out, /가림/); }
    }
  } finally { setLocale('ko'); }
  assert.equal(note('npm test'), '이 명령을 실행할까요? · npm test', '비밀값이 없으면 그대로');
  assert.ok(!approvalNote({ kind: 'svcReply', tool: `답장 ${token}` }).includes('ghp_'));
  assert.ok(approvalView(shown({ tool: 'Bash', input: { command: `echo ${token}` } })).command.includes(token), '승인 카드에서는 다 보여야 승인할 수 있음');
});

test('시스템 알림: 내 에이전트와 서비스 봇·남의 글이 같은 본문 함수를 쓰고, 알림 끄기·방해 금지면 어느 쪽도 띄우지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /botTitle \? `\$\{item\.roomTitle\} · \$\{approvalNote\(item\)\}` : notifyBody\(item, approvalNote\(item\)\)\);/);
  assert.doesNotMatch(main, /approvalNotice\(/, '가리지 않은 본문을 바로 쓰지 않음');
  assert.match(main, /const botTitle = item\.svcBot \? t\('desktop\.notify\.svcAskTitle'/, '남의 글 확인도 다른 승인처럼 "확인을 기다리고 있어요" 제목');
  const wait = main.slice(main.indexOf('function waitForApproval('), main.indexOf('const approvalDm ='));
  assert.match(wait, /notifySupported\(\) && !osNotifyOff\(\{ approval: true \}\)\) \{\n      const n = new Notification\(\{ title, body \}\);/);
  assert.equal(wait.match(/new Notification\(/g).length, 1, '두 길이 한곳에서 알림');
});

test('Codex 파일 수정: 새 방식도 옛 방식도 "똑같은 요청" 줄이 없음(기억하지 않는 것을 고를 수 없게)', () => {
  const file = shown({ ai: 'codex', ...describeApproval('applyPatchApproval', { callId: 'c', fileChanges: { '/w/a.js': { type: 'update', unified_diff: '@@ -1 +1 @@\n-a\n+b\n' } } }, null, '/w') });
  assert.equal(file.noRemember, true);
  assert.deepEqual(approvalScopes(file).items, []);
  const cmd = shown({ ai: 'codex', ...describeApproval('execCommandApproval', { command: ['npm', 'test'], cwd: '/w' }, null, '/w') });
  assert.deepEqual(approvalScopes(cmd).items.map((x) => x.value), ['room']);
});

/** 가짜 Codex 가 차례 도중에 asks 를 차례로 물을 때 앱이 돌려준 답들. answer: 승인 카드의 답 */
function codexAnswers(asks, { answer = 'once', mode = 'chat' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'codex-asks-'));
  try {
    const fake = join(home, 'codex');
    const logFile = join(home, 'log');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    mkdirSync(join(home, 'work'));
    writeFileSync(logFile, '');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      await runCodex({ mode: ${JSON.stringify(mode)}, cwd: ${JSON.stringify(join(home, 'work'))}, prompt: 'x', system: '', askApproval: async () => ${JSON.stringify(answer)} });
      stopCodex();
      process.exit(0);`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: join(home, 'work'), FAKE_CODEX_LOG: logFile, FAKE_CODEX_ASKS: JSON.stringify(asks) }, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(logFile, 'utf8').split('\n').filter((l) => l.startsWith('answer:')).map((l) => JSON.parse(l.slice(7)));
  } finally { rmSync(home, { recursive: true, force: true }); }
}

test('Codex 옛 승인 요청: "똑같은 명령"은 이 세션 동안 기억하게 답하고, 파일 수정은 이번 한 번만', () => {
  const asks = [
    { method: 'execCommandApproval', params: { callId: 'c1', command: ['npm', 'test'], cwd: '/w' } },
    { method: 'applyPatchApproval', params: { callId: 'c2', fileChanges: { '/w/a.js': { type: 'add', content: 'x\n' } } } },
  ];
  assert.deepEqual(codexAnswers(asks, { answer: 'room' }), [{ decision: 'approved_for_session' }, { decision: 'approved' }]);
  assert.deepEqual(codexAnswers(asks, { answer: 'once' }), [{ decision: 'approved' }, { decision: 'approved' }]);
  assert.deepEqual(codexAnswers(asks, { answer: 'deny' }), [{ decision: 'denied' }, { decision: 'denied' }]);
});
