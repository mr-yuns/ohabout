// 현재 접속자: "전체 워크스페이스" 보기는 내가 속한 모든 워크스페이스의 채널을 함께 보여 주므로, 접속자 수·목록·접속 점도 모든 워크스페이스에서 셉니다.
// 예전에는 시작 워크스페이스 한 곳만 세서 다른 워크스페이스에만 있는 사람과 대화 중이어도 "1명(나)"만 보였어요(2026-12-16 소유자).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Mac: 접속 점은 내 모든 워크스페이스에서 받고, 전체 보기의 접속자 목록·수는 내 모든 워크스페이스 구성원(all=1)', () => {
  const app = src('src/App.jsx');
  assert.match(app, /api\('GET', '\/api\/online\?presence=1&all=1'\)/);
  // 수·목록은 공용 lib/onlineCount.js(폰 홈과 같음): 전체 보기는 all=1, 팀 워크스페이스는 spaceId(숨긴 계정은 서버가 뺌, test/onlineCount.test.mjs)
  assert.match(app, /useSpaceOnline\(\{ api, space: spaces\.find\(\(x\) => x\.id === spaceId\) \|\| spaces\.find\(\(x\) => x\.isDefault\) \|\| null/);
  const lib = src('src/lib/onlineCount.js');
  assert.match(lib, /space\?\.isDefault \? '\/api\/online\?all=1&members=1' : space\?\.id \? `\/api\/online\?spaceId=\$\{space\.id\}&members=1`/, '목록도 전체 보기에서는 모든 워크스페이스');
});

test('서버: all=1 이면 내가 속한 모든 워크스페이스 구성원 가운데 접속한 사람', () => {
  const server = src('../server/src/server.js');
  assert.match(server, /const all = url\.searchParams\.get\('all'\) === '1';/);
  assert.match(server, /new Set\(q\.mySpaces\.all\(user\.id\)\.flatMap\(\(s\) => \[\.\.\.spaceIds\(s\.id\)\]\)\)/);
});
