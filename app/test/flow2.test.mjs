// 2차 점검(흐름)에서 고친 것의 시험(순수 함수들).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { attachNotice } from '../src/lib/attachNotice.js';
import { deletedLine } from '../src/lib/format.js';
import { emptyRoomText } from '../src/lib/roomItems.js';
import { nextMenuIndex } from '../src/lib/menuNav.js';
import { readKoSource } from './koSource.mjs';

const MB = 1024 * 1024;

test('첨부 안내: 서로 다른 이유가 덮어쓰지 않고 함께 나옴', () => {
  assert.equal(attachNotice({ maxBytes: 20 * MB, maxFiles: 5 }), '');
  const text = attachNotice({ maxBytes: 20 * MB, maxFiles: 5, big: ['큰파일.bin'], over: ['a.sh'], problems: ['run.exe 는 붙일 수 없어요.', 'run.exe 는 붙일 수 없어요.'] });
  assert.equal(text, '큰파일.bin 파일은 20MB를 넘어 첨부하지 못했어요. 한 번에 5개까지라 a.sh 파일은 첨부하지 못했어요. run.exe 는 붙일 수 없어요.');
  assert.equal(attachNotice({ maxBytes: 100 * MB, maxFiles: 5, big: ['a.mov', 'b.mov'] }), 'a.mov, b.mov 파일은 100MB를 넘어 첨부하지 못했어요.');
  // 실제로 빠진 파일만 말합니다: 개수 초과가 없으면 개수 문구가 없음
  assert.ok(!attachNotice({ maxBytes: 20 * MB, maxFiles: 5, big: ['x'] }).includes('개까지'));
});

test('지운 메시지 줄: 누가 지웠든 "삭제된 메시지예요.", 시각 병기', () => {
  // 누가 지웠든 같은 한 줄(지운 사람에 따라 바뀌지 않음)
  assert.equal(deletedLine('오후 3:20'), '삭제된 메시지예요. · 오후 3:20');
  assert.equal(deletedLine(''), '삭제된 메시지예요.');
  // 대화 칸 가운데 한 줄(휴지통·글쓴이 없이), 흐린 글자
  const msg = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  assert.match(msg, /<div className=\{`deleted-line\$\{flash \? ' flash' : ''\}`\} data-mid=\{m\.id\}><span>\{deletedLine\(clock\(m\.createdAt\)\)\}<\/span><\/div>/);
  assert.match(readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'), /\.deleted-line \{ display: flex; justify-content: center;[^}]*color: var\(--muted\)/);
});

test('빈 방 안내: 들어가지 않은 방은 들어가면 보인다고, 빈 채널은 [사람 초대] 하나(첫 메시지는 바로 아래 입력칸, r3)', () => {
  assert.equal(emptyRoomText({ me: null }).title, '채널에 들어가면 메시지를 볼 수 있어요');
  assert.equal(emptyRoomText({ me: {} }).title, '아직 메시지가 없어요');
  for (const me of [null, {}]) assert.equal(emptyRoomText({ me }).body, undefined);
  // 빈 채널의 단추 하나(사람 초대, 채널만)
  const room = readKoSource(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(room, /첫 메시지 쓰기|chat\.room\.firstMessage/);
  assert.match(room, /action=\{me && !room\.archived && !room\.dm && \(/);
  assert.match(room, /<button type="button" className="btn" onClick=\{\(\) => onRoomAction\(room\.id, 'invite'\)\}><Icon\.PersonAdd size=\{14\} \/>사람 초대<\/button>/);
});

test('메뉴 Tab 순환은 방향키와 같은 순환 규칙을 씀', () => {
  assert.equal(nextMenuIndex(3, 2, 'ArrowDown'), 0);
  assert.equal(nextMenuIndex(3, 0, 'ArrowUp'), 2);
});
