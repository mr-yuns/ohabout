// 앱 기록(appLog.mjs): 파일에 남고, 크기가 넘으면 밀어 내며(3개까지), 비밀값·토큰은 가린 채로만 남는지 봅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as appLog from '../electron/appLog.mjs';
import { maskSecrets } from '../electron/secrets.mjs';

const SECRETS = [
  'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
  'sk-ant-api03-Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz',
  'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  'S3cr3tPw!x',
  'hunter2xyz',
  'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY',
];

test('기록 한 줄: 시각·수준·문맥과 오류 이름·코드·메시지를 한 줄로 남기고, 비밀값은 가림', () => {
  const at = new Date(2026, 10, 15, 9, 5, 7, 12);
  const err = Object.assign(new Error(`요청 실패 Authorization: Bearer ${SECRETS[5]}`), { code: 'EPIPE' });
  const line = appLog.formatLine('warn', 'codex', `토큰 ${SECRETS[0]} 으로 접속\n다음 줄 DB_PASSWORD=${SECRETS[4]}`, err, at);
  assert.match(line, /^2026-11-15T09:05:07\.012[+-]\d\d:\d\d WARN  \[codex\] /);
  assert.match(line, /Error\(EPIPE\): 요청 실패/);
  assert.ok(!line.includes('\n'));
  for (const s of SECRETS) assert.ok(!line.includes(s), s);
});

test('가리기: 접속 주소의 비밀번호·인증 헤더·이름=값·형식이 분명한 토큰·긴 무작위 글자. 평범한 오류 문구와 경로·커밋 해시는 그대로', () => {
  const text = [
    `postgres://u:${SECRETS[3]}@db:5432/x`,
    `curl -H "Authorization: Bearer ${SECRETS[5]}"`,
    `api_key="${SECRETS[1]}"`,
    `jwt ${SECRETS[2]}`,
    'spawn ENOENT /opt/homebrew/bin/codex',
    'commit 3c295d9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e',
  ].join('\n');
  const out = maskSecrets(text);
  for (const s of SECRETS) assert.ok(!out.includes(s), s);
  assert.ok(out.includes('spawn ENOENT /opt/homebrew/bin/codex'));
  assert.ok(out.includes('3c295d9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e'));
});

test('파일: 폴더를 정하기 전의 줄도 모았다가 쓰고, 크기를 넘으면 main.log.1·.2 로 밀어 3개까지만 둠(0600)', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ohabout-log-')), 'logs');
  appLog.configure({ dir: '' });
  appLog.error('boot', '폴더를 정하기 전');
  appLog.configure({ dir, maxBytes: 600, keep: 3 });
  assert.match(readFileSync(join(dir, 'main.log'), 'utf8'), /\[boot\] 폴더를 정하기 전/);
  for (let i = 0; i < 40; i += 1) appLog.info('test', `줄 ${i} ${'가'.repeat(30)}`);
  const files = readdirSync(dir).sort();
  assert.deepEqual(files, ['main.log', 'main.log.1', 'main.log.2']);
  for (const f of files) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  // 최근 기록: 줄 가운데에서 자르지 않고, 가장 새 줄로 끝남
  const tail = appLog.recent(300);
  assert.ok(tail.length <= 300);
  assert.match(tail.split('\n')[0], /^\d{4}-\d\d-\d\dT/);
  assert.match(tail, /줄 39 /);
  assert.ok(!existsSync(join(dir, 'main.log.3')));
  appLog.configure({ dir: '' });
});
