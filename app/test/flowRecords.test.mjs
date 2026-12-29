// 판정 대기 목록·다른 공간 점·진행 단계 응답 반영·쓰던 할 일: 확인용 앱에서 재현한 결함을 다시 들이지 않게 지킵니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { elsewhereBadge } from '../src/lib/spaces.js';
import { applyRoomEvent } from '../src/lib/roomCache.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('판정 대기 목록은 불러온 범위 밖의 요청(openRequests)도 더함', () => {
  const info = read('src/components/InfoPanel.jsx');
  assert.match(info, /const more = \(snap\.openRequests \|\| \[\]\)\.filter\(\(r\) => !seen\.has\(r\.id\) && !r\.locked && r\.title\)/);
  assert.match(info, /return \[\.\.\.more, \.\.\.here\]\.sort\(\(x, y\) => x\.id - y\.id\);/);
});

test('새 판정 요청은 예전 범위를 보는 중이어도 방 전체 대기 목록에 들어감', () => {
  const s = { room: { id: 1 }, messages: [{ id: 5 }], hasNewer: true, openRequests: [] };
  const next = applyRoomEvent(s, 'message.created', { id: 9, roomId: 1, kind: 'decision_request', authorId: 2, targetUserId: 2, meta: { title: '판정해 주세요' } });
  assert.deepEqual(next.openRequests.map((r) => [r.id, r.title]), [[9, '판정해 주세요']]);
  assert.equal(next.messages.length, 1); // 예전 범위에는 붙이지 않음
});

test('다른 공간 점은 지금 공간에서 보이지 않는 방만 셈', () => {
  const home = { id: 1, isDefault: true }, team = { id: 2, memberIds: [5] };
  const rooms = [
    { id: 10, joined: true, spaceId: 2, unread: 3 },
    { id: 11, joined: true, spaceId: 1, unread: 1 },
    { id: 12, joined: true, dm: { userId: 5 }, unread: 2 },
    { id: 13, joined: true, dm: { userId: 9 }, unread: 4, openRequests: 1 },
    { id: 14, joined: true, spaceId: 1, unread: 7, muted: true },
  ];
  assert.deepEqual(elsewhereBadge(rooms, home), { count: 0, waiting: false }); // 전체 공간은 모든 방을 보임
  assert.deepEqual(elsewhereBadge(rooms, team), { count: 6, waiting: true }); // 다른 공간 방 1 + 팀 밖 사람과의 다이렉트 메시지 4+1, 알림 끈 방은 뺌
  assert.match(read('src/components/SpaceSwitcher.jsx'), /const elsewhere = elsewhereMark \? elsewhereMark\.count :/);
});

test('넘기기·할 일 없음 응답을 이벤트 전에 바로 반영', () => {
  const flow = read('src/components/FlowPanel.jsx');
  assert.match(flow, /const passes = await window\.room\.flowPass\(roomId, stage\.id, on, ''\); if \(Array\.isArray\(passes\)\) onRoomPatch\?\.\(\{ passes \}\);/);
  assert.match(flow, /const next = await window\.room\.flowAdvance\(roomId, info\.stage\.id, force, nominee\);\n      if \(next\?\.id === roomId\) onRoomPatch\?\.\(\{ room: next \}\);/);
  assert.match(read('src/App.jsx'), /window\.room\.flowAdvance\(a\.roomId, a\.stage\.id, a\.open > 0, nominee\)\.then\(\(next\) => \{ if \(next\?\.id === a\.roomId\) patchRoom\(a\.roomId, \{ room: next \}\); \}/);
});

test('할 일을 쓰는 중에 단계가 넘어가도 새 지금 단계에서 이어 쓰고, 그때만 어느 단계에 더하는지 입력칸 위에 보임(D-24)', () => {
  const flow = read('src/components/FlowPanel.jsx');
  assert.match(flow, /export const hasTaskDraft = \(roomId\) => keptTexts\.has\(addKey\(roomId\)\);/);
  assert.match(flow, /const \[adding, setAdding\] = useState\(\(\) => !!now && hasTaskDraft\(roomId\)\);/);
  assert.match(flow, /const next = \{ at: stageId, \.\.\.d, \.\.\.more \};/, '쓰기 시작한 단계를 함께 적어 둠');
  assert.match(flow, /\{draft && draft\.at !== stageId && <span className="mini-label flow-add-to"/);
});
