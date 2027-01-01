// 사람 고르기(다이렉트 메시지 보내기·그룹 대화 만들기)와 이름 누르기 규칙: 한 번/두 번 누르기 시간, 정렬, 거르기, 창의 동작
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLICK_GAP, createClickGate, filterPeople, groupDefaultName, moveActive, peopleSub, sortPeople, splitFavorites, toggleFavorite } from '../src/lib/people.js';
import { cleanPrefs, favoritePeopleOf } from '../electron/ipcGuard.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

// 시계를 직접 돌리는 가짜 타이머
function clock() {
  let now = 0; let next = 1; const timers = new Map();
  return {
    setT: (fn, ms) => { const id = next++; timers.set(id, { at: now + ms, fn }); return id; },
    clearT: (id) => { timers.delete(id); },
    tick(ms) { now += ms; for (const [id, t] of [...timers]) if (t.at <= now) { timers.delete(id); t.fn(); } },
    pending: () => timers.size,
  };
}

test('한 번 누르기: 220ms 뒤에 한 번만 알림', () => {
  assert.equal(CLICK_GAP, 220);
  const c = clock(); const log = [];
  const gate = createClickGate({ onSingle: (k) => log.push(['one', k]), onDouble: (k) => log.push(['two', k]), setT: c.setT, clearT: c.clearT });
  gate.click(7);
  c.tick(219);
  assert.deepEqual(log, []);
  c.tick(1);
  assert.deepEqual(log, [['one', 7]]);
});

test('두 번 누르기: 220ms 안에 또 누르면 한 번 누르기는 취소하고 두 번 누르기만 알림', () => {
  const c = clock(); const log = [];
  const gate = createClickGate({ onSingle: (k) => log.push(['one', k]), onDouble: (k) => log.push(['two', k]), setT: c.setT, clearT: c.clearT });
  gate.click(7);
  c.tick(150);
  gate.click(7);
  c.tick(1000);
  assert.deepEqual(log, [['two', 7]]);
  assert.equal(c.pending(), 0);
});

test('다른 사람을 연달아 누르면 각각 한 번 누르기, 세 번째는 새로 시작, cancel 은 기다리는 것을 버림', () => {
  const c = clock(); const log = [];
  const gate = createClickGate({ onSingle: (k) => log.push(['one', k]), onDouble: (k) => log.push(['two', k]), setT: c.setT, clearT: c.clearT });
  gate.click(1); gate.click(2);
  c.tick(300);
  assert.deepEqual(log, [['one', 1], ['one', 2]]);
  log.length = 0;
  gate.click(3); gate.click(3); gate.click(3);
  c.tick(300);
  assert.deepEqual(log, [['two', 3], ['one', 3]]);
  log.length = 0;
  gate.click(4); gate.cancel();
  c.tick(300);
  assert.deepEqual(log, []);
});

const people = [
  { id: 3, name: '다은', title: '디자이너', email: 'da@x.kr' },
  { id: 1, name: '나', title: '개발자', statusText: '회의 중' },
  { id: 2, name: '가람', title: '기획자' },
  { id: 4, name: '라온', email: 'raon@x.kr' },
];

test('정렬: 나 먼저, 나머지는 가나다순', () => {
  assert.deepEqual(sortPeople(people, 3).map((u) => u.name), ['다은', '가람', '나', '라온']);
  assert.deepEqual(sortPeople(people, 99).map((u) => u.name), ['가람', '나', '다은', '라온']);
  assert.deepEqual(people.map((u) => u.id), [3, 1, 2, 4]); // 원래 배열은 그대로
});

test('거르기: 이름·직함·메일 검색(대소문자 무시, 앞뒤 공백 무시)', () => {
  const names = (q) => filterPeople(people, q).map((u) => u.name);
  assert.deepEqual(names(''), ['다은', '나', '가람', '라온']);
  assert.deepEqual(names('디자'), ['다은']);
  assert.deepEqual(names(' 가람 '), ['가람']);
  assert.deepEqual(names('RAON'), ['라온']);
  assert.deepEqual(filterPeople(undefined, 'x'), []);
});

test('고르는 창의 순서: 즐겨찾기(가나다) 먼저, 나머지 가나다, 나는 뺌', () => {
  const r = splitFavorites(people, [4, 3, 1], 1);
  assert.deepEqual(r.favorites.map((u) => u.name), ['다은', '라온']);
  assert.deepEqual(r.others.map((u) => u.name), ['가람']);
  assert.deepEqual(splitFavorites(people, [], 1).others.map((u) => u.name), ['가람', '다은', '라온']);
});

test('↑↓ 로 옮기기: 끝에서 멈추고, 고른 것이 없으면 아래는 첫 줄·위는 마지막 줄', () => {
  const ids = [5, 6, 7];
  assert.equal(moveActive(ids, null, 1), 5);
  assert.equal(moveActive(ids, null, -1), 7);
  assert.equal(moveActive(ids, 5, 1), 6);
  assert.equal(moveActive(ids, 7, 1), 7);
  assert.equal(moveActive(ids, 5, -1), 5);
  assert.equal(moveActive(ids, 99, 1), 5); // 걸러져 사라진 줄이면 처음부터
  assert.equal(moveActive([], 5, 1), null);
});

test('그룹 대화 기본 이름: 고른 사람 이름을 ", " 로 잇고 길면 …로 줄임, 아무도 없으면 빈 글자', () => {
  assert.equal(groupDefaultName(['가람', '다은']), '가람, 다은');
  assert.equal(groupDefaultName([]), '');
  const long = groupDefaultName(['김아무개', '이아무개', '박아무개', '최아무개', '정아무개', '강아무개', '조아무개', '윤아무개', '장아무개']);
  assert.ok(long.length <= 40 && long.endsWith('…'));
  assert.equal(groupDefaultName(['가', '나'], 3), '가,…');
});

test('둘째 줄: 직함 · 상태 메시지, 없으면 접속 중/자리 비움 / 즐겨찾기 켜고 끄기', () => {
  assert.equal(peopleSub({ title: '개발자', statusText: '회의 중' }, true), '개발자 · 접속 중'); // 시안: 직함 · (사용 중지 / 접속 중 / 이메일)
  assert.equal(peopleSub({ title: '개발자', email: 'a@x.com' }, false), '개발자 · a@x.com');
  assert.equal(peopleSub({ title: '개발자', email: 'a@x.com', disabled: true }, true), '개발자 · 사용 중지');
  assert.equal(peopleSub({ email: 'a@x.com' }, false), 'a@x.com');
  assert.equal(peopleSub({ title: '기획자' }, false), '기획자');
  assert.equal(peopleSub({}, true), '접속 중');
  assert.equal(peopleSub({}, false), '자리 비움');
  assert.deepEqual(toggleFavorite([1, 2], 3), [1, 2, 3]);
  assert.deepEqual(toggleFavorite([1, 2, 3], 2), [1, 3]);
});

test('설정: favoritePeople 은 양의 정수만 중복 없이 받고, sideView 는 더 받지 않음', () => {
  assert.deepEqual(cleanPrefs({ favoritePeople: [3, 3, 'a', -1, 2.5, 7] }), { favoritePeople: [3, 7] });
  assert.deepEqual(favoritePeopleOf(undefined), []);
  assert.deepEqual(cleanPrefs({ sideView: 'people' }), {});
});

test('사람 칸은 없음: 막대에 사람 단추·PeoplePanel·PeopleDialog 가 없고 둘째 칸은 늘 대화 목록', () => {
  const app = read('src/App.jsx');
  assert.ok(!/PeoplePanel|PeopleDialog|showSideView|sideView/.test(app));
  assert.throws(() => read('src/components/PeoplePanel.jsx'));
  assert.ok(!/label="사람"/.test(read('src/components/Rail.jsx')));
});

test('다이렉트 메시지 보내기 창: 한 번 누르면 고르기만, 두 번 누르거나 Enter 면 열기, 확인 단추는 고르기 전엔 꺼짐', () => {
  const dialogs = read('src/dialogs/RoomDialogs.jsx');
  assert.match(dialogs, /title=\{t\(admins \? 'room\.dlg\.dmAdmin' : 'room\.dlg\.dmTitle'\)\}/); // 관리자에게 부탁할 때는 관리자만 고르는 같은 창(MA6b-05)
  assert.match(dialogs, /placeholder="이름 · 직함 · 이메일 검색" onSelect=\{setChosen\} onOpen=\{open\}/);
  assert.match(dialogs, /<BusyButton className="btn primary" disabled=\{!chosen\} why=(?:\{'|")사람을 선택해 주세요\.(?:'\}|") onClick=\{\(\) => \{ open\(chosen\); \}\}>[^]*?대화하기<\/BusyButton>/);
  // 고르기 전에 늘 보이던 안내 문구는 없어요: 창 제목과 검색 칸이 이미 말해요(D-24)
  assert.doesNotMatch(dialogs, /메시지를 보낼 사람을 선택해 주세요/);
  assert.match(dialogs, />취소<\/button>/);
  const picker = read('src/components/PeoplePicker.jsx');
  assert.match(picker, /onClick=\{\(\) => pick\(u\)\} onDoubleClick=\{mode === 'single' \? \(\) => onOpen\?\.\(u\) : undefined\}/);
  assert.match(picker, /pick = \(u\) => \(mode === 'single' \? onSelect\?\.\(u\)/); // 한 번 누르기는 열지 않고 고르기만
  assert.match(picker, /e\.key === 'Enter'[^]*?if \(mode === 'single'\) onOpen\?\.\(u\)/); // Enter: 고른 줄, 없으면 첫 줄
  assert.match(picker, /e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/);
  assert.match(picker, /limit=\$\{PEOPLE_LIST_MAX\}/); // 서버 상한까지 한 번에
  assert.match(picker, /splitFavorites\(filterPeople\(pool, q, hits\), favorites, user\.id\)/);
  assert.match(picker, /full = \(users\?\.length \|\| 0\) >= PEOPLE_LIST_MAX/); // 상한까지 찼으면 검색어로 서버에서 더 찾음
  assert.match(picker, /<i className="presence" \/>/);
  assert.match(read('src/App.jsx'), /<DmDialog user=\{user\} online=\{connected \? online : null\} favorites=\{favoritePeople\}/);
});

test('그룹 대화 만들기 창: 고른 사람 칩(N명 선택·빼기), 0명이어도 만들기(이름이 있으면), 이름 비우면 이름 이어 쓰기, 목표·링크·역할은 기본 입력, 단계 편집과 추가 설정은 접어 둠', () => {
  const d = read('src/dialogs/RoomDialogs.jsx');
  assert.match(d, /title="새 채널"/);
  assert.match(d, /\{n\}명 선택/);
  assert.match(d, /aria-label="\{name\} 빼기"/);
  assert.ok(!/invite\.length < 1/.test(d), '사람 0명이어도 만들 수 있음');
  assert.match(d, /label="함께할 사람" optional /, '나중에 초대해도 되는 것은 (선택)이 말함(D-24)');
  assert.match(d, /const finalTitle = title\.trim\(\) \|\| autoTitle;/);
  assert.match(d, /placeholder=\{autoTitle \|\| '예: 주문 취소 기능 개선'\}/);
  assert.match(d, /mode="multi"/);
  assert.match(d, /<summary>설정 더 보기<\/summary>/);
  // 워크스페이스와 설명은 추가 설정, 공동 작업의 기준 자료는 기본 화면에 둬요.
  const more = d.slice(d.indexOf('<summary>설정 더 보기</summary>'), d.indexOf('export function InviteDialog'));
  for (const f of ['워크스페이스', '설명']) assert.ok(more.includes(`label="${f}"`), f);
  // 진행 단계를 고치는 칸은 독립적으로 펼칠 수 있어요.
  const head = d.slice(d.indexOf('label="함께할 사람"'), d.indexOf('<summary>설정 더 보기</summary>'));
  assert.match(head, /<details className="more-settings">\s*<summary>진행 단계<\/summary>\s*<StageEditor/);
  for (const f of ['진행 방식', '봇 지침', '링크', '내 담당 역할', '함께할 사람의 담당 역할']) { assert.ok(head.includes(`label="${f}"`), f); assert.ok(!more.includes(`label="${f}"`), f); }
  // 한 명만 골라도 다이렉트 메시지로 바꾸지 않고 그룹으로 만든다: 방 만들기 요청에 invite 를 그대로 실음
  assert.match(d, /kind, visibility, spaceId: space\?\.id, role: roleText\(myRole\), ai: startAi\(defaultAi\), invite: invite\.map/);
  assert.ok(!/api\('POST', '\/api\/dm'/.test(d));
});

test('채널·다이렉트 메시지 목록: 새로 만들기 + 는 목록 머리(정렬 왼쪽)에, 빈 목록 안에는 두지 않음', () => {
  const side = read('src/components/Sidebar.jsx');
  assert.match(side, /label="새 채널" shortcut="⌘N"[^\n]*onClick=\{onNew\}><Icon\.Plus size=\{15\} \/>/);
  assert.match(side, /label="새 다이렉트 메시지" onClick=\{onNewDm\}><Icon\.Plus size=\{15\} \/>/);
  // 비었을 때 만들기는 목록 머리 + 와 오른쪽 칸 하나(U-018·U-038). 빈 목록 안에는 새로 만들기 단추를 두지 않아요
  assert.doesNotMatch(side, /onClick=\{onNewDm\}><Icon\.Plus size=\{14\} \/>새 다이렉트 메시지<\/button>/);
  assert.doesNotMatch(side, /onAdd=\{onNewDm\}/);
  assert.ok(!side.includes('SidebarLeft')); // 접기 단추는 App 의 .list-toggle 하나
});

test('이름 규칙: 화면 글에 1:1 대화 대신 다이렉트 메시지를 씀', () => {
  for (const f of ['src/components/Sidebar.jsx', 'src/dialogs/RoomDialogs.jsx', 'src/dialogs/ChatGroupDialog.jsx', 'src/lib/soloShare.js']) assert.ok(!/1:1 대화/.test(read(f).replace(/\/\/[^\n]*/g, '')), f);
  assert.match(read('src/components/Sidebar.jsx'), /label="다이렉트 메시지" n=\{roomsMore \? null : plain\.length\}/);
  assert.match(read('src/dialogs/ChatGroupDialog.jsx'), /nav\.group\.\$\{k\}\.addTitle/);
  assert.match(read('core/i18n/ko/nav.mjs'), /addTitle: '‘\{name\}’에 넣을 다이렉트 메시지'/);
});

test('화면 연결: 글쓴이 이름·아바타 누르기는 220ms 규칙을 쓰고 프로필 창에 즐겨찾는 사람 단추가 있음', () => {
  const msg = read('src/components/Message.jsx');
  assert.match(msg, /createClickGate\(\{/);
  assert.match(msg, /m\.authorIsAi \|\| m\.authorId === ctx\.user\?\.id\) return profileOf/);
  assert.match(read('src/dialogs/ProfileDialog.jsx'), /즐겨찾는 사람에서 빼기/);
  assert.match(read('src/App.jsx'), /<Room key=\{snap\.room\.id\} onDm=\{openPerson\}/);
});

test('두 창 모두 가운데 뜨는 팝업(Modal)이고, 사람은 모두 받아 목록 안에서만 스크롤함', () => {
  const d = read('src/dialogs/RoomDialogs.jsx');
  // 두 창은 같은 너비(lg)·같은 "함께할 사람" 칸이라 머리·찾기 칸·사람 줄 자리가 같음
  assert.match(d, /<Modal size="pick-dialog" title=\{t\(admins \? 'room\.dlg\.dmAdmin' : 'room\.dlg\.dmTitle'\)\}/);
  assert.match(d, /<Field label="함께할 사람">\s*<PeoplePicker autoFocus mode="single"/);
  assert.match(read('src/components/PeoplePicker.jsx'), /<input type="radio" tabIndex=\{-1\} aria-hidden="true"/); // 한 명 고르기도 같은 칸에 고름 표시
  assert.match(d, /<Modal lockOutside lockEscape=\{edited\} size="pick-dialog" title="새 채널"/);
  assert.match(read('src/shell.css'), /\.modal\.pick-dialog \{ width: 560px; \}\n\.modal\.pick-dialog \.modal-body \{ scrollbar-gutter: stable; \}/); // 두 창 같은 너비, 스크롤 자리도 같게
  assert.match(d, /<PeoplePicker compact mode="multi"[^\n]*\n[^\n]*\n\s*\{invite\.length > 0 && \(\n\s*<ul className="pick-chips"/); // compact: 이름 칸이 목록에 묻히지 않게(U-036) // 칩 줄은 목록 아래(찾기 칸이 밀리지 않게)
  assert.match(read('src/components/PeoplePicker.jsx'), /<\/span>\n\s*\{\/\*[^\n]*\*\/\}\n\s*\{mode === 'multi' \? <input type="checkbox"/); // 고름 표시는 이름 뒤(줄 오른쪽 끝)
  const picker = read('src/components/PeoplePicker.jsx');
  assert.match(picker, /api\('GET', `\/api\/users\?q=&limit=\$\{PEOPLE_LIST_MAX\}/); // 50명 상한 없이(서버 상한까지)
  const css = read('src/styles.css');
  assert.match(css, /\.pick-list \{[^}]*max-height: 300px;[^}]*overflow-y: auto;/);
  assert.match(css, /\.pick-row \{ content-visibility: auto;/); // 천 명이어도 보이는 줄만 그림
});

test('아바타는 따로 누르는 단추("<이름> 프로필 보기"): 프로필 창만 열고 줄을 고르거나 켜거나 열지 않음', () => {
  const picker = read('src/components/PeoplePicker.jsx');
  assert.match(picker, /aria-label="\{name\} 프로필 보기"/);
  assert.match(picker, /onClick=\{\(e\) => \{ e\.stopPropagation\(\); showProfile\(u\); \}\} onDoubleClick=\{\(e\) => e\.stopPropagation\(\)\}/);
  assert.match(picker, /const showProfile = \(u\) => openProfile\(\{ userId: u\.id, person: \{ name: u\.name, email: u\.email, title: u\.title, statusText: u\.statusText \} \}\)/);
  assert.match(picker, /if \(e\.shiftKey\) \{ showProfile\(u\); return; \}/); // 키보드: Shift+Enter
});

test('프로필 창은 다른 팝업보다 뒤에 그려 그 위에 뜨고, 닫으면 포커스가 누른 아바타 단추(고르는 창 안)로 돌아감', () => {
  const app = read('src/App.jsx');
  const host = app.indexOf('<ProfileHost ');
  for (const later of ["overlay?.type === 'dm'", "overlay?.type === 'new'", "overlay?.type === 'chatGroup'"]) assert.ok(app.indexOf(later) < host, `${later} 보다 뒤`);
  assert.ok(host < app.indexOf('className="list-toggle"'));
  // 창은 연 단추(지금 포커스)를 기억했다가 닫을 때 되돌려 줌 / Esc·바깥 누르기는 맨 위 창만 닫음
  const ui = read('src/ui.jsx');
  assert.match(ui, /const opener = takeOpener\(document\.activeElement/);
  assert.match(ui, /focusOrWait\(\[waitingFor\(box\), opener\]\.find\(\(el\) => el && document\.contains\(el\)\)/); // 움직임은 dockFocus.test.mjs
  assert.match(ui, /topBox\(trapStack\) !== box/);
});

test('고르는 창 Enter: 고른 줄이 없고 검색어도 비었으면 첫 줄을 열지 않음(검색어가 있을 때만 첫 줄)', () => {
  const picker = read('src/components/PeoplePicker.jsx');
  assert.match(picker, /const u = rows\.find\(\(r\) => r\.id === picked\) \|\| \(q\.trim\(\) \? rows\[0\] : null\);/);
  assert.ok(!/\|\| rows\[0\];/.test(picker));
});

test('이름 누르기 타이머: 방을 떠나거나 로그아웃·계정 전환(resetSession) 때 버림', () => {
  assert.match(read('src/components/Message.jsx'), /export function cancelAuthorClicks\(\) \{ authorGate\.cancel\(\); authorClicks\.clear\(\); \}/);
  assert.match(read('src/components/Room.jsx'), /useEffect\(\(\) => cancelAuthorClicks, \[room\.id\]\)/);
  assert.match(read('src/App.jsx'), /cancelAuthorClicks\(\);\n\s*setMainView\('chat'\);/);
});

test('다른 기기에서 지운 그룹을 고치던 창은 닫음', () => {
  const app = read('src/App.jsx');
  assert.match(app, /o\?\.type === 'chatGroup' && o\.fields !== 'both' && gone\(o\.groupId\)\) \|\| \(o\?\.type === 'chatGroupDelete' && gone\(o\.groupId\)\) \? null : o/);
  assert.match(app, /\}, \[prefs\.chatGroups\]\);/);
});

test('새 다이렉트 메시지: 줄을 눌러도 찾기 칸의 초점을 옮기지 않아 바로 Enter 로 열리고, 고르기만 한 창은 묻지 않고 닫힘', () => {
  assert.match(read('src/components/PeoplePicker.jsx'), /onMouseDown=\{mode === 'single' \? \(e\) => \{ if \(!e\.target\.closest\('button'\)\) e\.preventDefault\(\); \} : undefined/);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /'room\.dlg\.dmTitle'\)\} dirty=\{false\}/);
});
