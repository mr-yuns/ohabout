// 현재 접속자: "전체 워크스페이스" 보기는 내가 속한 모든 워크스페이스의 채널을 함께 보여 주므로, 접속자 수·목록·접속 점도 모든 워크스페이스에서 셉니다.
// 예전에는 시작 워크스페이스 한 곳만 세서 다른 워크스페이스에만 있는 사람과 대화 중이어도 "1명(나)"만 보였어요(2026-12-16 소유자).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Mac: 접속 점·수는 내 모든 워크스페이스에서 받고, 전체 보기는 어느 워크스페이스에서라도 숨기지 않은 사람을 셈', () => {
  const app = src('src/App.jsx');
  assert.match(app, /api\('GET', '\/api\/online\?presence=1&all=1'\)/);
  assert.match(app, /space\.isDefault \? new Set\(\[\.\.\.online\]\.filter\(\(id\) => \(spaces\.length \? spaces : \[space\]\)\.some\(\(s\) => \(s\.memberIds \|\| \[\]\)\.includes\(id\) && !\(s\.hiddenIds \|\| \[\]\)\.includes\(id\)\)\)\)/);
  const rail = src('src/components/Rail.jsx');
  assert.match(rail, /\/api\/online\$\{allSpaces \? '\?all=1' : spaceId \? `\?spaceId=\$\{spaceId\}` : ''\}/, '목록도 전체 보기에서는 모든 워크스페이스');
  assert.match(rail, /allSpaces=\{!!space\?\.isDefault\}/);
});

test('서버: all=1 이면 내가 속한 모든 워크스페이스 구성원 가운데 접속한 사람', () => {
  const server = src('../server/src/server.js');
  assert.match(server, /const all = url\.searchParams\.get\('all'\) === '1';/);
  assert.match(server, /new Set\(q\.mySpaces\.all\(user\.id\)\.flatMap\(\(s\) => \[\.\.\.spaceIds\(s\.id\)\]\)\)/);
});
