// 공간 구성원 캐시(spaceIdCache, 함께 지워지는 userSpaceCache)를 바꾸는 쓰기마다 캐시 지우기가 짝으로 있는지 소스에서 봐요.
// spaceIds 는 "지우지 않은 공간의 쓸 수 있는 계정"이라 space_members·spaces.deleted_at·users.status 를 바꾸는 곳은 모두 캐시를 지워야 해요.
// 하나라도 빠뜨리면 지난 구성원으로 접속 알림·열쇠 알림이 가는 숨은 결함이 되므로, 새 쓰기 지점을 더할 때 이 시험이 알려 줘요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/server.js', import.meta.url), 'utf8');
const lines = source.split('\n');

// 캐시를 바꾸는 쓰기(준비된 질의 이름) 와 db.js 의 계정 지우기
const WRITES = /q\.(addSpaceMember|removeSpaceMember|setSpaceDeleted|setUserStatus)\.run\(|\beraseAccountData\(db,/;
const INVALIDATE = /\bspaceIdCache\.(delete|clear)\(/;
// 다른 함수·경로가 시작되면 짝을 더 찾지 않아요(같은 함수 안에서 지워야 해요).
const BOUNDARY = /^\s*(R\('|function |async function |const \w+ = (async )?\()/;
const WINDOW = 20;

test('공간 구성원·공간 지우기·계정 상태를 바꾸는 쓰기 뒤에는 같은 함수 안에서 spaceIdCache 를 지움', () => {
  const sites = [];
  lines.forEach((line, i) => { if (WRITES.test(line) && !/^\s*\/\//.test(line)) sites.push(i); });
  assert.ok(sites.length >= 12, `쓰기 지점을 찾음(${sites.length})`);
  const missing = [];
  for (const at of sites) {
    let ok = false;
    for (let i = at; i < Math.min(lines.length, at + WINDOW); i += 1) {
      if (i > at && BOUNDARY.test(lines[i])) break;
      if (INVALIDATE.test(lines[i])) { ok = true; break; }
    }
    if (!ok) missing.push(`server.js:${at + 1}: ${lines[at].trim()}`);
  }
  assert.deepEqual(missing, [], '캐시 지우기가 빠진 쓰기');
});

test('그 표·칸을 직접 바꾸는 SQL 은 위 준비된 질의에만 있음(새 쓰기 길이 생기면 위 목록에 더해야 함)', () => {
  const raw = [
    /INSERT[^`'"]*INTO space_members/i,
    /DELETE FROM space_members/i,
    /UPDATE spaces SET[^`'"]*deleted_at/i,
    /UPDATE users SET[^`'"]*\bstatus\s*=/i,
  ];
  const named = /^\s*(addSpaceMember|removeSpaceMember|setSpaceDeleted|setUserStatus):/;
  const odd = [];
  lines.forEach((line, i) => { if (raw.some((re) => re.test(line)) && !named.test(line)) odd.push(`server.js:${i + 1}: ${line.trim()}`); });
  assert.deepEqual(odd, []);
});
