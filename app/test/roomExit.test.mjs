import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { roomExitAction, deleteRoomAsk, memberCountAfter, deleteHasMembers } from '../src/lib/roomExit.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { readKoSource } from './koSource.mjs';

test('방 메뉴의 나가기 자리: 혼자면 방 삭제하기, 여럿이면 방 나가기, 1:1 대화는 대화 나가기', () => {
  assert.equal(roomExitAction({ joined: true, memberCount: 1 }), 'deleteRoom');
  assert.equal(roomExitAction({ joined: true, memberCount: 1, archived: true }), 'deleteRoom'); // 보관된 방도 지울 수 있음
  assert.equal(roomExitAction({ joined: true, memberCount: 2 }), 'leave');
  assert.equal(roomExitAction({ joined: true }), 'leave'); // 구성원 수를 모르면 나가기(서버가 마지막 구성원인지 다시 봄)
  assert.equal(roomExitAction({ joined: true, dm: { userId: 2 }, memberCount: 2 }), 'leaveDm');
  assert.equal(roomExitAction({ joined: true, dm: { userId: 2 }, memberCount: 1 }), 'leaveDm'); // 1:1 대화는 지울 수 없음
  assert.equal(roomExitAction({ joined: false, memberCount: 1 }), null); // 들어가지 않은 방
  assert.equal(roomExitAction(null), null);
});

test('방 삭제 확인 창: 질문 한 줄 + 보조 한 줄', () => {
  const { q, sub } = splitConfirmTitle(deleteRoomAsk('주간 회의'));
  assert.equal(q, '‘주간 회의’ 채널을 삭제할까요?');
  assert.equal(sub, '채널과 파일이 모두 삭제되고 되돌릴 수 없어요.');
});

test('나가기가 거절됐을 때(마지막 구성원) 다시 묻는 삭제 확인 창: 까닭과 삭제 경고를 보조 줄에', () => {
  const { q, sub } = splitConfirmTitle(deleteRoomAsk('주간 회의', { last: true }));
  assert.equal(q, '나가면 ‘주간 회의’ 채널이 삭제돼요. 삭제할까요?'); // 나가기를 눌렀는데 왜 삭제를 묻는지 제목에서(DM-132)
  assert.equal(sub, '마지막 구성원이에요. 파일도 모두 삭제되고 되돌릴 수 없어요.');
  assert.equal(deleteHasMembers(), '다른 구성원이 있어 삭제할 수 없어요.');
});

test('목록 줄의 구성원 수: 방 서버가 실어 준 수를 쓰고, 옛 서버면 나간 것만 줄이고 새 구성원이 확실할 때만 늘림', () => {
  assert.equal(memberCountAfter(1, { member: { userId: 3 }, memberCount: 2 }), 2); // 열어 두지 않은 방에 누가 들어옴
  assert.equal(memberCountAfter(2, { left: 3, memberCount: 1 }), 1);
  assert.equal(memberCountAfter(5, { member: { userId: 3 }, memberCount: 5 }, { known: false }), 5); // 서버 값이 먼저
  // 옛 서버
  assert.equal(memberCountAfter(2, { left: 3 }), 1);
  assert.equal(memberCountAfter(0, { left: 3 }), 0);
  assert.equal(memberCountAfter(2, { member: { userId: 3 } }), 2); // 새로 들어온 것인지 모름(역할·AI 만 바꿨을 수 있음)
  assert.equal(memberCountAfter(2, { member: { userId: 3 } }, { known: true }), 2);
  assert.equal(memberCountAfter(2, { renamed: { userId: 3, name: '졸린 수달' } }, { known: false }), 2); // 이미 나간 사람의 이름만 바뀜
  assert.equal(memberCountAfter(2, { member: { userId: 3 } }, { known: false }), 3);
  assert.equal(memberCountAfter(2, { member: { userId: 3 }, memberCount: -1 }, { known: false }), 3); // 이상한 값은 쓰지 않음
});

test('화면: 나가기가 last_member 로 거절되면 삭제 확인 창을 띄우고, 삭제가 has_members 로 거절되면 목록을 다시 읽고 알림', () => {
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(e\.code !== 'last_member'\) throw e;\n\s*setRooms\([^\n]+memberCount: 1[^\n]+\n\s*setOverlay\(\{ type: 'deleteRoom', roomId: leaving\.id, title: leaving\.title, last: true \}\);/);
  assert.match(app, /if \(e\.code !== 'has_members'\) throw e;\n\s*close\(\);\n\s*notify\(deleteHasMembers\(\), null, 'note'\);\n\s*await loadRooms\(\)/);
  assert.match(app, /title=\{deleteRoomAsk\(overlay\.title, \{ last: !!overlay\.last \}\)\}/);
  assert.ok(!app.includes('out?.deleted')); // 나가기는 더 이상 방을 삭제하지 않음
  assert.match(app, /memberCount: memberCountAfter\(r\.memberCount, data, \{ known \}\)/);
});
