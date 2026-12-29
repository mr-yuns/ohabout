// 채널 관리자가 구성원 내보내기(서버 DELETE /api/rooms/:id/members/:userId, server/test/channelKick.test.js)의 Mac 쪽.
//   · 채널 안내 줄(meta.event 'member_removed', by): 보는 사람의 언어로 "○○ 님이 △△ 님을 채널에서 내보냈어요".
//   · 정보 패널 구성원 줄의 [내보내기]: 서버가 준 canManageMembers 일 때만, 나와 만든 사람은 빼고, 위험 확인 창을 거쳐요.
//   · 내보내진 사람의 Mac: member.changed 의 removed 로 그 채널을 목록에서 빼고 "‘…’ 채널에서 내보내졌어요"를 알려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n, setLocale } from '../core/i18n/index.mjs';
import { systemLine, systemRef } from '../core/systemText.mjs';
import { confirmAction } from '../src/lib/confirmText.js';

const tKo = createI18n('ko').t;
const tEn = createI18n('en').t;
const inEnglish = (fn) => { setLocale('en'); try { return fn(); } finally { setLocale('ko'); } }; // 단추 이름은 화면 언어로 정해요
const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
const removed = (by) => ({ kind: 'system', body: '채널에서 내보내졌어요.', authorName: '라온', meta: { event: 'member_removed', ...(by === undefined ? {} : { by }) } });

test('안내 줄: 내보낸 사람과 빠진 사람을 보는 사람의 언어로(이름을 모르면 빼고)', () => {
  const m = removed({ id: 3, name: '다솜' });
  assert.deepEqual(systemRef(m, { hasName: true }), { key: 'system.memberRemoved.named', params: { by: '다솜' }, needsName: true, who: true });
  assert.equal(systemLine(m, tKo, { name: '라온' }), '다솜 님이 라온 님을 채널에서 내보냈어요.');
  assert.equal(systemLine(m, tKo), '다솜 님이 채널에서 내보냈어요.');
  assert.equal(systemLine(removed({ id: 3, name: 'Dasom' }), tEn, { name: 'Raon' }), 'Dasom removed Raon from the channel.');
  // 내보낸 사람의 이름이 없는 줄(옛 줄·지운 계정)도 깨지지 않아요
  assert.equal(systemLine(removed(), tKo, { name: '라온' }), '라온 님이 채널에서 내보내졌어요.');
  assert.equal(systemLine(removed(), tEn, { name: 'Raon' }), 'Raon was removed from the channel.');
  assert.equal(systemLine(removed(), tEn), 'Removed from the channel.');
  for (const line of [systemLine(removed({ name: 'Dasom' }), tEn), systemLine(removed({ name: 'Dasom' }), tEn, { name: 'Raon' })]) assert.doesNotMatch(line, /[가-힣{}]/);
});

test('확인 창: 질문의 동사로 빨간 [내보내기]/[Remove] 단추', () => {
  const ko = tKo('room.members.askKick', { name: '라온' });
  assert.match(ko, /^라온 님을 이 채널에서 내보낼까요\?\n/);
  assert.equal(confirmAction(ko).danger, true);
  const en = tEn('room.members.askKick', { name: 'Raon' });
  assert.match(en, /^Remove Raon from this channel\?\n/);
  assert.equal(inEnglish(() => confirmAction(en)).danger, true);
  // 확인 글은 한 문장, 내보낸 뒤에는 목록에서 바로 빠지므로 알림을 또 띄우지 않아요(D-24)
  for (const text of [ko, en]) assert.equal(text.split('\n')[1].match(/[.!?]/g).length, 1, text);
  assert.equal(tKo('nav.app.removedFrom', { title: '배포 준비' }), '‘배포 준비’ 채널에서 내보내졌어요.');
  assert.equal(tEn('nav.app.removedFrom', { title: '' }), 'You were removed from a channel.');
  for (const key of ['errors.dm_room_kick', 'errors.not_room_manager', 'errors.kick_self', 'errors.kick_creator', 'errors.not_room_member', 'server.audit.room_member_remove']) {
    assert.notEqual(tKo(key), key, key);
    assert.notEqual(tEn(key), key, key);
  }
});

test('정보 패널: 관리자에게만, 나와 만든 사람은 빼고, 확인 창을 거쳐 서버에 내보내기를 보내요', () => {
  const s = src('components/InfoPanel.jsx');
  assert.match(s, /const kickable = \(m\) => !!snap\.canManageMembers && !dm && !room\.archived && m\.userId !== user\.id && m\.userId !== room\.createdBy;/);
  assert.match(s, /\{kickable\(m\) && \(\s*<IconButton className="member-kick" label=\{t\('room\.members\.kickOf', \{ name: m\.name \}\)\} onClick=\{\(\) => setKickAsk/);
  assert.match(s, /window\.room\.api\('DELETE', `\/api\/rooms\/\$\{room\.id\}\/members\/\$\{target\.userId\}`\)/);
  // 단추 이름·위험색을 정해서 줘요
  assert.match(s, /<Confirm title=\{t\('room\.members\.askKick', \{ name: kickAsk\.name \}\)\} confirmLabel=\{t\('room\.members\.kick'\)\} danger /);
  assert.equal(inEnglish(() => confirmAction(tEn('room.members.askKick', { name: '이바다' }))).danger, true); // 정해 주지 않아도 영어 질문의 동사로 골라요(한글 이름이 들어도)
  assert.doesNotMatch(s, /room\.members\.kicked/);
  assert.match(src('styles.css'), /\.member-list li:hover \.member-kick, \.member-kick:focus-visible \{ opacity: 1; \}/);
});

test('내보내진 사람의 Mac: 목록에서 빼고 "내보내졌어요"를 알려요(보고 있지 않던 채널이어도)', () => {
  const s = src('App.jsx');
  assert.match(s, /revokeRoomAccess\(roomId, \{ removed: data\.removed === true, keep: data\.space === true \}\)/);
  assert.match(s, /if \(removed\) notify\(tNow\('nav\.app\.removedFrom', \{ title: gone\?\.title \|\| '' \}\), null, 'note'\);/);
  assert.match(s, /if \(!removed && leavingRoom\.current !== id && !leftSpaces\.current\.has\(gone\?\.spaceId\)\) \{\s+const text = tNow\('nav\.app\.notMember'/);
});
