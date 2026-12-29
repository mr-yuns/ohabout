import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTerminal, terminalLaunch, terminalSize } from '../electron/terminal.mjs';

test('터미널은 공식 실행 파일과 대화 번호를 별도 인자로 넘기고, 없는 작업 폴더에서는 시작하지 않음', () => {
  const cwd = tmpdir();
  const sid = '3f7b2c1a-4dd5-4e91-8f40-1234567890ab';
  assert.deepEqual(terminalLaunch(cwd, 'resume', 'claude', sid, '/tools/claude').args, ['--resume', sid]);
  assert.deepEqual(terminalLaunch(cwd, 'resume', 'codex', sid, '/tools/codex').args, ['resume', sid]);
  assert.deepEqual(terminalLaunch(cwd, 'codex', 'codex', undefined, '/tools/codex').args, []);
  assert.throws(() => terminalLaunch(cwd, 'resume', 'claude', '', '/tools/claude'), /이어 갈 작업이 없어요/);
  assert.throws(() => terminalLaunch(join(cwd, 'missing-ohabout-folder'), 'shell'), /폴더/);
  assert.throws(() => terminalSize({ cols: -1, rows: 10 }), /크기/);
});

test('실제 PTY가 처음 크기와 변경된 크기를 셸에 알리고 한글 입력·출력과 종료를 전달', { timeout: 12000 }, async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ohabout-terminal-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  await new Promise((resolve, reject) => {
    let output = '';
    let resized = false;
    const child = createTerminal({ cwd, file: '/bin/sh', args: ['-c', 'stty size; read line; stty size; printf "입력=%s\\n" "$line"'] },
      { cols: 90, rows: 24 }, data => {
        output += data;
        if (!resized && output.includes('24 90')) {
          resized = true;
          child.resize(110, 30);
          child.write('한국어 입력\r');
        }
      }, ({ exitCode }) => {
        clearTimeout(timer);
        try {
          assert.equal(exitCode, 0);
          assert.match(output, /30 110/);
          assert.match(output, /입력=한국어 입력/);
          resolve();
        } catch (err) { reject(err); }
      });
    const timer = setTimeout(() => { child.kill(); reject(new Error('PTY 응답 시간 초과')); }, 10000);
  });
});

// 터미널로 여는 에이전트(Orca 처럼 그 폴더에서 CLI 를 띄움): 로그인 셸을 거쳐 실행 파일과 인자를 "$0" "$@" 로 넘깁니다.
test('터미널로 여는 에이전트: 로그인 셸로 띄우고, 플랫폼의 실행 인자를 붙이며, Claude·Codex 는 받지 않음', async () => {
  const { agentLaunch } = await import('../electron/terminal.mjs');
  const cwd = process.cwd();
  const a = agentLaunch(cwd, 'aider', '/opt/tools/aider', '/bin/zsh');
  assert.deepEqual([a.file, ...a.args], ['/bin/zsh', '-ilc', 'exec "$0" "$@"', '/opt/tools/aider']);
  assert.equal(a.label, 'Aider');
  assert.equal(a.pathFirst, '/opt/tools');
  assert.deepEqual(agentLaunch(cwd, 'rovo', '/x/acli', '/bin/zsh').args.slice(2), ['/x/acli', 'rovodev', 'run']);
  assert.throws(() => agentLaunch(cwd, 'claude', '/x/claude'), /열 수 없는/);
  assert.throws(() => agentLaunch(cwd, 'aider', ''), /찾지 못했어요/);
  assert.equal(terminalLaunch(cwd, 'agent', 'amp', undefined, '/x/amp').label, 'Amp');
});
