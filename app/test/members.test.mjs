// 구성원 목록과 프로필 창: 표시·정렬·프로필에 보일 줄(순수 로직)과 여는 곳
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { memberRows, memberSub, mentionTarget, onlineCount, presenceText, profileAction, profileLines, profilePerson, sortMembers } from '../src/lib/members.js';
import { closeProfile, openProfile, profileTarget } from '../src/lib/profileCard.js';
import { dupNameSet } from '../src/lib/format.js';
import { readKoSource } from './koSource.mjs';

const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
const M = (userId, name, extra = {}) => ({ userId, name, email: `${name}@example.com`, title: '', statusText: '', role: '', ai: 'none', aiStatus: 'offline', disabled: false, ...extra });
const members = [M(1, '하윤'), M(2, '가람', { role: '백엔드', title: '개발자' }), M(3, '다온', { disabled: true }), M(4, '나래', { ai: 'claude', aiStatus: 'online', aiMentionStatus:'busy' })];

test('정렬: 접속 중인 사람이 위, 그다음 이름순. 접속 정보를 모르면 이름순만', () => {
  assert.deepEqual(sortMembers(members, new Set([1, 4])).map((m) => m.name), ['나래', '하윤', '가람', '다온']);
  assert.deepEqual(sortMembers(members, null).map((m) => m.name), ['가람', '나래', '다온', '하윤']);
  assert.deepEqual(sortMembers([M(9, '가람'), M(2, '가람')], null).map((m) => m.userId), [2, 9]); // 같은 이름은 번호순
  assert.deepEqual(sortMembers(null), []);
  assert.equal(members[0].name, '하윤'); // 받은 목록은 바꾸지 않음
});

test('목록의 한 줄: 접속 점·"나"·사용 중지·역할/직무(같은 이름이면 메일 앞부분)', () => {
  const rows = memberRows(members, { online: new Set([2]), meId: 1 });
  assert.deepEqual(rows[0], { userId: 2, name: '가람', me: false, online: true, disabled: false, sub: '백엔드 · 개발자' });
  assert.deepEqual(rows.find((r) => r.userId === 1), { userId: 1, name: '하윤', me: true, online: false, disabled: false, sub: '' });
  assert.equal(rows.find((r) => r.userId === 3).disabled, true);
  assert.equal(memberRows(members, { online: null, meId: 1 }).some((r) => r.online), false); // 접속 정보를 모르면 점 없음
  const twins = [M(1, '가람', { role: '기획' }), M(2, '가람', { email: 'garam2@example.com' })];
  assert.equal(memberSub(twins[0], dupNameSet(twins)), '기획 · 가람');
  assert.equal(memberSub(twins[1], dupNameSet(twins)), 'garam2');
  assert.equal(memberSub(M(1, '가람', { role: '개발', title: '개발' })), '개발'); // 같은 글은 한 번만
  assert.equal(onlineCount(members, new Set([1, 4, 99])), 2);
  assert.equal(onlineCount(members, null), null);
});

test('프로필에 띄울 사람: 방 구성원이면 그 줄, 아니면 가진 필드만(글쓴이 이름·접속 목록·기억해 둔 프로필·내 계정)', () => {
  const p = profilePerson({ userId: 2, members, profile: { statusText: '회의 중' } });
  assert.deepEqual(p, { userId: 2, name: '가람', email: '가람@example.com', title: '개발자', statusText: '', inRoom: true, role: '백엔드', ai: 'none', botAlias: '', aiMentionStatus: 'offline', disabled: false, me: false });
  // 방을 나간 글쓴이: 이름만 알고, 상태 메시지는 기억해 둔 프로필에서
  assert.deepEqual(profilePerson({ userId: 9, person: { name: '옛사람' }, members, profile: { statusText: '휴가 중' } }),
    { userId: 9, name: '옛사람', email: '', title: '', statusText: '휴가 중', inRoom: false, role: '', ai: '', botAlias: '', aiMentionStatus: '', disabled: false, me: false });
  // 접속 목록의 줄
  const o = profilePerson({ userId: 7, person: { name: '접속', email: 'on@example.com', title: '디자이너' }, members: [] });
  assert.equal(o.email, 'on@example.com');
  assert.equal(o.title, '디자이너');
  assert.equal(o.inRoom, false);
  // 나 자신(방 맥락 없음): 내 계정의 값
  const me = profilePerson({ userId: 1, members: [], me: { id: 1, name: '하윤', email: 'me@example.com', title: 'PM', statusText: '집중' } });
  assert.deepEqual([me.name, me.email, me.title, me.statusText, me.me], ['하윤', 'me@example.com', 'PM', '집중', true]);
});

test('프로필의 줄: 빈 필드는 빼고, 방 맥락이 있을 때만 역할과 쓰는 AI. 메일은 복사할 수 있음', () => {
  const inRoom = profileLines(profilePerson({ userId: 4, members: [M(4, '나래', { title: '기획자', statusText: '회의 중', role: '기획', ai: 'claude', aiStatus: 'online', aiMentionStatus:'busy' })] }));
  assert.deepEqual(inRoom, [
    { key: 'title', label: '직함', value: '기획자' },
    { key: 'status', label: '상태 메시지', value: '회의 중' },
    { key: 'email', label: '이메일', value: '나래@example.com', copy: true },
    { key: 'role', label: '이 채널에서의 역할', value: '기획' },
    // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
    { key: 'ai', label: '봇', value: '나래님의 봇 · Claude · 부를 수 있음 · 작업 중' },
  ]);
  const plain = profileLines(profilePerson({ userId: 1, members }));
  // 말씨 기준(docs/glossary.md): '안 씀' → '사용 안 함'
  assert.deepEqual(plain.map((l) => [l.key, l.value]), [['email', '하윤@example.com'], ['role', '아직 정하지 않았어요.'], ['ai', '이 채널에서 쉬는 중']]);
  assert.equal(profileLines(profilePerson({ userId: 1, members }), { dm: true }).find((l) => l.key === 'role').label, '이 다이렉트 메시지에서의 역할');
  assert.equal(profileLines(profilePerson({ userId: 1, members }), { dm: false }).find((l) => l.key === 'role').label, '이 채널에서의 역할');
  // 방 구성원이 아닌 사람: 가진 것만
  assert.deepEqual(profileLines(profilePerson({ userId: 9, person: { name: '옛사람' } })), []);
  assert.deepEqual(profileLines(profilePerson({ userId: 7, person: { name: '접속', email: 'on@example.com' } })).map((l) => l.key), ['email']);
  // 사용 중지된 계정: 역할·AI 줄 없이
  assert.deepEqual(profileLines(profilePerson({ userId: 3, members })).map((l) => l.key), ['email']);
});

test('프로필의 단추: 나는 프로필 고치기, 다른 사람은 1:1 대화. 사용 중지된 계정·이미 그 사람과의 1:1 대화에서는 없음', () => {
  const me = { id: 1, name: '하윤' };
  assert.equal(profileAction(profilePerson({ userId: 1, members, me })), 'edit');
  assert.equal(profileAction(profilePerson({ userId: 2, members, me })), 'dm');
  assert.equal(profileAction(profilePerson({ userId: 3, members, me })), null);
  assert.equal(profileAction(profilePerson({ userId: 2, members, me }), { dmHere: true }), null);
  assert.equal(profileAction(profilePerson({ userId: 1, members, me }), { dmHere: true }), 'edit');
  assert.equal(presenceText(new Set([2]), 2), '접속 중');
  assert.equal(presenceText(new Set([2]), 1), '오프라인');
  assert.equal(presenceText(null, 1), '');
});

test('@이름: 그 이름이 방에 한 명일 때만 그 사람의 프로필', () => {
  assert.equal(mentionTarget('가람', members).userId, 2);
  assert.equal(mentionTarget('없음', members), null);
  assert.equal(mentionTarget('가람', [M(1, '가람'), M(2, '가람')]), null);
});

test('프로필 창 저장소: 어디서든 열고 닫음(사람 번호가 없으면 열지 않음)', () => {
  closeProfile();
  openProfile({ userId: 0 });
  assert.equal(profileTarget(), null);
  openProfile({ userId: 5, roomId: 3, person: { name: '가람' } });
  assert.deepEqual(profileTarget(), { userId: 5, roomId: 3, person: { name: '가람' } });
  openProfile({ userId: 6 });
  assert.deepEqual(profileTarget(), { userId: 6, roomId: null, person: null });
  closeProfile();
  assert.equal(profileTarget(), null);
});

test('화면: 아바타 묶음은 구성원 목록을 열고(좁으면 ⋯ 메뉴의 "구성원"), 같은 프로필 창을 메시지·안내 줄·방 정보·접속 목록·@이름에서 엶', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /className="avatar-stack" aria-haspopup="menu" aria-expanded=\{!!people\}[^\n]*onClick=\{\(e\) => setPeople\(people \? null : e\.currentTarget\)\}/);
  assert.match(room, /!fit\.people && \{ label: '구성원', icon: <Icon\.People size=\{16\} \/>, run: \(\) => setPeople\(menu\) \}/);
  assert.match(room, /<MembersMenu anchor=\{people\} members=\{members\} online=\{online\} meId=\{user\.id\} roomId=\{room\.id\}/);
  const list = read('components/Members.jsx');
  assert.match(list, /role="menuitem" className="menu-item member-item"/); // 메뉴 항목이라 ↑↓ 로 옮김
  assert.match(list, /onClick=\{\(\) => \{ onClose\(\); openProfile\(\{ userId: r\.userId, roomId \}\); \}\}/);
  // 방은 초대받은 사람만 들어오므로 목록 맨 아래에 [사람 초대](초대할 수 있는 방에서만: 구성원이고, 1:1 대화·보관된 방이 아님)
  assert.match(list, /\{onInvite && <MenuItem icon=\{<Icon\.PersonAdd size=\{16\} \/>\} onClick=\{\(\) => \{ onClose\(\); onInvite\(\); \}\}>사람 초대<\/MenuItem>\}\n\s*<\/Menu>/);
  assert.match(room, /onInvite=\{me && !room\.dm && !room\.archived \? \(\) => onRoomAction\(room\.id, 'invite'\) : undefined\}/);
  const msg = read('components/Message.jsx');
  assert.match(msg, /className="msg-name who-btn name"[^\n]*onClick=\{\(\) => showProfile\(m, ctx\)\}/);
  assert.match(msg, /className="who-btn avatar-btn" tabIndex=\{-1\}/);
  assert.equal((msg.match(/<Who m=\{m\} ctx=\{ctx\} \/>/g) || []).length, 3); // 판정·다시 조사·안내 줄(들어옴·나감·설정 바뀜, core/systemText.mjs)
  // 고르기 모드에서는 글 고르기가 먼저 받아(캡처 단계에서 멈춤) 프로필이 열리지 않음
  assert.match(msg, /onClickCapture: \(e\) => \{\n\s*e\.preventDefault\(\);\n\s*e\.stopPropagation\(\);/);
  assert.match(read('components/InfoPanel.jsx'), /className="who-btn row"[^\n]*onClick=\{\(\) => openProfile\(\{ userId: m\.userId, roomId: room\.id \}\)\}/);
  assert.match(read('lib/markdown.jsx'), /ctx\.onMention && !everyone\s*\? <button[^>]*onClick=\{\(\) => ctx\.onMention\(name\)\}/);
  const dialog = read('dialogs/ProfileDialog.jsx');
  assert.match(dialog, /action === 'dm' && <button[^\n]*>.*메시지 보내기<\/button>/);
  assert.match(dialog, /action === 'edit' && <button[^\n]*>.*프로필 수정<\/button>/);
  assert.match(dialog, /useCopy\(\)/); // 메일 복사는 공통 복사 함수
  assert.doesNotMatch(dialog + list, /참여자/); // 용어표: 구성원
  assert.match(read('App.jsx'), /<ProfileHost snap=\{snap\} user=\{user\} online=\{online\} connected=\{connected\}/);
});
