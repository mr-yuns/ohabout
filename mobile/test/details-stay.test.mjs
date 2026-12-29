// 채널 정보 위에 프로필·스레드가 떴다가 돌아오면 보던 목록 그대로예요(PA4-07). 위에 떠 있는 동안에는 읽기와 알림만 쉬어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('정보 화면은 덮여도 닫히지 않고(open 은 켜 둔 값 그대로), 읽기·구독·못 읽음 알림만 맨 위일 때 해요', () => {
  assert.match(read('ui/RoomScreen.jsx'), /open=\{detailsOpen\} active=\{active\}/);
  const src = read('ui/RoomDetails.jsx');
  assert.match(src, /if \(!open \|\| !active\) return undefined;/);
  assert.match(src, /const wantLatest = open && active && !!data/, '덮여 있는 동안에는 지난 글도 받지 않음');
  assert.match(src, /\[open, active, room, roomId, userId, load, clearAccess\]/);
  assert.match(src, /\{info && readError \? <div className="room-details-prefs"><FailRow above later error=\{readError\}/, '읽지 못한 것은 그 화면 안의 줄로만 말함');
});

test('물음이 떠 있는 시트의 내용은 어떤 시트의 배치 규칙이 있어도 숨겨요(PA4-08: 초대 시트의 단추가 그대로 눌렸음)', () => {
  assert.match(read('mobile.css'), /\.sheet-items\[hidden\], \.sheet-footer\[hidden\] \{ display: none !important; \}/);
});
