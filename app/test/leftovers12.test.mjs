// 12회차: 1.0.42 검토에서 '낮음'으로 남겨 둔 항목 정리(소스 확인 + 순수 함수)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyRoomEvent } from '../src/lib/roomCache.js';
import { turnLists } from '../src/lib/myTurn.js';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');

test('서버: 바뀌는 값이 없는 방 변경은 갱신 시각을 그대로 두고, 목록 순서에는 받을 수 있는 글만 셈, 내 차례 단계 줄은 단계 시작 시각', () => {
  assert.match(server, /roomChanged \? now\(\) : room\.updated_at, roomId\);/);
  assert.match(server, /x\.kind != 'system' AND \$\{linkedOk\('x', 'm\.from_id'\)\} ORDER BY x\.id DESC LIMIT 1\), r\.created_at\) AS active_at/);
  assert.equal((server.match(/updatedAt: r\.stage_at \|\| r\.updated_at \}\);/g) || []).length, 3);
  assert.match(server, /stageAt: r\.stage_at \|\| null, createdBy: r\.created_by,/);
});

test('내 차례 확인 줄은 방의 단계 시작 시각을 씀(링크·지침 변경으로 바뀌지 않게)', () => {
  const rooms = [{ id: 7, title: '방', spaceId: 1, joined: true, updatedAt: '2026-11-22T09:00:00.000Z', stageAt: '2026-11-20T09:00:00.000Z' }];
  const { mine } = turnLists({ stages: [] }, { 7: { plans: 1 } }, rooms, []);
  assert.equal(mine[0].updatedAt, '2026-11-20T09:00:00.000Z');
});

test('답글: 새로 받은 답글은 고치지 않은 것으로 기억하고, 메타만 바뀐 갱신으로는 파일·링크를 다시 모으지 않음', () => {
  let s = { room: { id: 1 }, messages: [{ id: 1 }], shelfNonce: 0 };
  s = applyRoomEvent(s, 'message.created', { id: 9, threadId: 1, kind: 'chat', createdAt: new Date().toISOString() }, {});
  assert.equal(s.replyMarks[9], '');
  const meta = applyRoomEvent(s, 'message.updated', { id: 9, threadId: 1, kind: 'chat', meta: { aiMentionStates: {} } });
  assert.equal(meta.shelfNonce || 0, 0);
  const edited = applyRoomEvent(s, 'message.updated', { id: 9, threadId: 1, kind: 'chat', editedAt: new Date().toISOString() });
  assert.equal(edited.shelfNonce, 1);
  const old = applyRoomEvent(s, 'message.updated', { id: 5, threadId: 1, kind: 'chat', editedAt: '2020-01-01T00:00:00.000Z' });
  assert.equal(old.shelfNonce || 0, 0); // 화면을 연 뒤 처음 보는, 오래전에 고친 답글의 메타 갱신
  const gone = applyRoomEvent(s, 'message.updated', { id: 5, threadId: 1, kind: 'chat', deleted: true });
  assert.equal(gone.shelfNonce, 1);
});

test('화면: 나란히 놓인 잠깐 연 대화 정보는 다른 칸을 골라도 유지, 링크 삭제는 알림이 늦어도 기다림, 설정 AI 탭은 마지막 확인만 받음', () => {
  assert.match(src('src/components/SessionInfo.jsx'), /if \(!active && overlay\) setPeek\(false\);/);
  const link = src('src/components/RoomLink.jsx');
  assert.match(link, /refocus\.current = Date\.now\(\) \+ \(clearing\.current \? 60000 : 3000\);/);
  assert.match(link, /now !== editBtn\.current\) \{ refocus\.current = 0; return; \}/);
  const settings = src('src/dialogs/Settings.jsx');
  assert.match(settings, /const latest = \(\) => seq === loadSeq\.current;/);
  assert.match(settings, /\.then\(\(c\) => latest\(\) && setCheck\(c\)\)/);
});

test('터미널은 같은 범위의 앞 터미널만 이어받고, 범위로 지운 대화의 탭은 메인이 알려 준 목록으로 닫음', () => {
  const main = src('electron/main.mjs');
  assert.match(main, /const previous = from && String\(from\.scope \?\? ''\) === String\(input\.scope \?\? ''\) \? from : null;/);
  assert.match(src('electron/soloRunner.mjs'), /else \{ out\.ok \+= 1; out\.keys\.push\(key\); \}/);
  assert.match(src('src/components/Home.jsx'), /if \(Array\.isArray\(res\.keys\)\) res\.keys\.forEach\(key => desk\.closeChat\(key\)\);/);
});

test('켤 때 문서·데스크탑·다운로드 아래 폴더는 미리 읽지 않음(macOS 허용 창)', async () => {
  const { askingDir, existsQuietly } = await import('../electron/protectedDirs.mjs');
  const home = '/Users/me';
  assert.equal(askingDir('/Users/me/Documents/GitHub/app', home), true);
  assert.equal(askingDir('/Users/me/Desktop', home), true);
  assert.equal(askingDir('/Users/me/Downloads/x', home), true);
  assert.equal(askingDir('/Users/me/work/app', home), false);
  assert.equal(askingDir('/Users/me/DocumentsOld', home), false);
  let asked = 0;
  assert.equal(existsQuietly('/Users/me/Documents/a', () => { asked += 1; return false; }, home), true);
  assert.equal(asked, 0);
  assert.equal(existsQuietly('/Users/me/work/a', () => { asked += 1; return false; }, home), false);
  assert.equal(asked, 1);
  assert.match(src('electron/soloRunner.mjs'), /recentFolders\(\)\.filter\(\(f\) => existsQuietly\(f, this\.exists, this\.home\)\)/);
  assert.match(src('electron/main.mjs'), /recentFolders\(\)\.filter\(\(f\) => existsQuietly\(f, existsSync\)\)/);
});

test('배포는 늘 같은 코드 서명 인증서로 다시 서명함(업데이트마다 허용을 다시 묻지 않게)', () => {
  const sign = src('scripts/code-sign.mjs');
  assert.match(sign, /export const SIGN_CERT_SHA1 = '[0-9A-F]{40}';/);
  assert.match(sign, /certificate root = h"\$\{SIGN_CERT_SHA1\.toLowerCase\(\)\}"/);
  const release = src('scripts/release.mjs');
  assert.ok(release.indexOf('signBundle(bundle);') > 0 && release.indexOf('signBundle(bundle);') < release.indexOf("'--verify', '--deep', '--strict'"));
});

test('검토 보강: 보고 있는 방의 답글도 기억하고 서버 시계로 판단, 잠긴 링크를 비울 때도 포커스, 대기 상한', () => {
  assert.match(src('src/App.jsx'), /setSnap\(\(s\) => \(s && s\.room\.id === roomId \? applyRoomEvent\(s, event, data, \{ counts \}\) : s\)\);/);
  assert.match(src('src/App.jsx'), /setRoomClockSkew\(clockSkew\.current\);/);
  assert.match(src('src/lib/roomCache.js'), /Math\.abs\(Date\.now\(\) \+ clockSkew - Date\.parse\(mark\)\)/);
  assert.match(src('src/components/RoomLink.jsx'), /\}, \[editing, room\.link, room\.linkLocked\]\);/);
});
