// 2026-12-14 소유자 지적: 나간 다이렉트 메시지가 목록에 남음, 혼자 남은 채널에 나가기(삭제)가 없음,
// 예전 서버에서 채널 둘러보기가 "없는 경로예요"로 보임, 작업 정보 시트의 사실 줄이 동작 줄 밑에 구분 없이 붙음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dmShown, withShownDms } from '../../app/src/lib/dmList.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('나간 다이렉트 메시지(글 없음)는 DM 탭과 홈 묶음에서 빠지고, 새 글·안 읽은 글이 오면 다시 보여요(Mac 과 같은 규칙)', () => {
  const left = { id: 1, dm: { userId: 2 }, last: null, unread: 0 };
  assert.equal(dmShown(left), false);
  assert.equal(dmShown({ ...left, last: { id: 9 } }), true);
  assert.equal(dmShown({ ...left, unread: 1 }), true);
  assert.deepEqual(withShownDms([left, { id: 3, dm: null }]).map((r) => r.id), [3]);
  assert.match(read('src/ui/Chats.jsx'), /r\.joined && !r\.archived && dmShown\(r\)/);
  assert.match(read('src/ui/Home.jsx'), /withShownDms\(roomsInSpace\(c\.rooms, c\.space\)\)/);
});

test('혼자 남은 채널은 방 정보 맨 아래에 채널 삭제가 있고, 나가기가 last_member 로 거절되면 삭제 확인으로 다시 물어요', () => {
  const src = read('src/ui/RoomDetails.jsx');
  assert.match(src, /exit === 'deleteRoom' \? <div className="room-details-prefs room-details-leave"><NavRow danger chevron=\{false\} title=\{t\('chat\.roomMenu\.deleteRoom'\)\}/);
  assert.match(src, /room\.api\('DELETE', `\/api\/rooms\/\$\{roomId\}`\)/);
  assert.match(src, /e\?\.code !== 'last_member'[\s\S]{0,80}setDelAsk\(\{ last: true \}\)/);
  assert.match(src, /e\?\.code !== 'has_members'[\s\S]{0,80}deleteHasMembers\(\)/);
});

test('채널 둘러보기: 경로가 없는 예전 서버면 오류 대신 서버가 올라가면 쓸 수 있다고 알려요(폰·Mac)', () => {
  assert.match(read('src/ui/BrowseChannels.jsx'), /e\?\.code === 'not_found' \? \{ old: true \}/);
  assert.match(read('src/ui/BrowseChannels.jsx'), /result\?\.old \? <Empty icon="Globe" title=\{t\('room\.browse\.serverOld'\)\}/);
  assert.match(read('../app/src/dialogs/RoomDialogs.jsx'), /result\?\.old && <li className="user-empty" role="status">\{t\('room\.browse\.serverOld'\)\}/);
});

test('작업 정보 시트: 사실 카드가 위, 변경 사항 검토(문서 아이콘)와 작업 동작이 아래', () => {
  const src = read('src/ui/AiParts.jsx');
  const facts = src.indexOf('<dl className="ai-facts ai-facts-card">');
  const review = src.indexOf('<SheetAction icon="Doc" onClick={() => openReview');
  const actions = src.indexOf("infoActions ? <><hr className=\"sheet-sep\" />");
  assert.ok(facts > 0 && facts < review && review < actions);
});
