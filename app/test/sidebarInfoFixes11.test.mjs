// 채널 정보·사이드바 결함 수정 11차: 답글 고침의 파일·링크, 배지 포커스, 연결 끊김 점, 채널 순서, NFD 검색, 요약, 구성원 줄, 링크 포커스,
// 다이렉트 메시지 수, 숨긴 사이드바의 키보드 이동, 공간 타일 색, 바로 가기 줄바꿈, 알림 끔 문구
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyRoomEvent } from '../src/lib/roomCache.js';
import { shelfLists } from '../src/lib/roomShelf.js';
import { readKoSource } from './koSource.mjs';

const src = (path) => readKoSource(new URL(`../${path}`, import.meta.url), 'utf8');
const css = src('src/styles.css');
const sidebar = src('src/components/Sidebar.jsx');
const info = src('src/components/InfoPanel.jsx');
const app = src('src/App.jsx');

test('1. 스레드 답글을 고치거나 지우면 파일·링크를 다시 모으는 신호(shelfNonce)가 오름', () => {
  const s = { room: { id: 1 }, messages: [{ id: 10, body: '원글', thread: { count: 1 } }] };
  const edited = applyRoomEvent(s, 'message.updated', { id: 11, threadId: 10, body: '고친 답글', editedAt: 't' });
  assert.equal(edited.shelfNonce, 1);
  const deleted = applyRoomEvent(edited, 'message.updated', { id: 11, threadId: 10, deleted: true });
  assert.equal(deleted.shelfNonce, 2);
  // 본문 메시지는 메시지 목록 자체가 바뀌므로 신호를 올리지 않습니다.
  assert.equal(applyRoomEvent(s, 'message.updated', { id: 10, body: '고친 원글', editedAt: 't' }).shelfNonce, undefined);
  assert.match(info, /const shelfVersion = `\$\{snap\.shelfNonce \|\| 0\}:\$\{messages\.map/);
});

test('2. 대화 줄에 포커스만 있으면 배지를 그대로 두고, ⋯ 에 포커스가 있을 때만 opacity 로 숨김', () => {
  assert.doesNotMatch(css, /\.room-row-wrap:focus-within \.room-badges/);
  assert.match(css, /\.room-row-wrap:hover \.room-badges, \.room-row-wrap\.menu-open \.room-badges, \.room-row-wrap:has\(\.room-more:focus-visible\) \.room-badges \{ opacity: 0; pointer-events: none; \}/);
});

test('3. 연결이 끊긴 동안 사이드바 다이렉트 메시지 점을 숨기고, 구성원 title 을 "오프라인"이라 하지 않음', () => {
  assert.match(sidebar, /online=\{connected && r\.dm \? online : null\}/); // 접속 점은 다이렉트 메시지 줄만(채널 줄은 접속 변화로 다시 그리지 않음)
  assert.match(info, /title=\{connected \? \(online\?\.has\(m\.userId\) \? '접속 중' : '오프라인'\) : undefined\}/);
});

test('4. rooms.changed 로 온 updatedAt 은 대화 순서에 쓰지 않음(링크·지침·설정·단계 변경으로 위로 올라가지 않게)', () => {
  assert.match(app, /\{ \.\.\.r, \.\.\.msg\.room, updatedAt: r\.updatedAt \}/);
});

test('5. Mac 에서 올린 NFD 한글 파일 이름·작성자도 NFC 검색어로 찾음', () => {
  const nfd = '회의록.pdf'.normalize('NFD');
  const rows = [{ id: 1, authorName: '김철수'.normalize('NFD'), createdAt: 't', files: [{ id: 5, name: nfd }], links: ['https://example.com/a'] }];
  assert.equal(shelfLists(rows, '회의록').files.length, 1);
  assert.equal(shelfLists(rows, '철수').files.length, 1);
  assert.equal(shelfLists(rows, '철수').links.length, 1);
});

test('6. 파일·링크의 수: 못 읽었으면 비우고("없음"이라고도 하지 않음), 받는 중이면 "3+"처럼 다 세지 못했다고 보이고(없으면 받는 동안 "없음"이라고 하지 않음), 접혀 있어도 다시 모음', () => {
  // 제목 옆 수 하나(확정 시안 06). 접혀 있어도 메시지가 바뀌면 다시 모으므로 낡은 수가 남지 않아요
  assert.match(info, /summary=\{!data \|\| data\.failed \? '' : total \? /);
  assert.match(info, /setData\(\(was\) => \(\{ rows: was\?\.rows \|\| \[\], more: was\?\.more, failed: e \|\| true, version \}\)\)/, '다시 읽다 실패해도 보이던 것은 그대로');
  const collect = info.slice(info.indexOf('window.room.roomShelf(room.id).then('), info.indexOf('const all = useMemo(() => shelfLists(data?.rows)'));
  assert.match(collect, /loaded && !again\.again\.current \? \(open \? 300 : 1500\) : 0\);/);
  assert.match(collect, /\[open, room\.id, version, poll, again\.tick\]/);
});

test('7. 좁은 대화 정보에서 이름은 그대로, 봇 줄(봇 · 플랫폼 · 상태)은 이름 아래 제 줄에 잘리지 않고 보임', () => {
  assert.doesNotMatch(css, /\.member-ai \{[^}]*flex: none/);
  // 예전 오른쪽 45% 칸은 좁으면 플랫폼·상태를 "Claud…"로 잘랐어요. 이제 줄 전체 폭(이름과 같은 세로선)에서 줄바꿈해요.
  assert.match(css, /\.member-list li \{ flex-wrap: wrap;/);
  assert.match(css, /\.member-ai \{ order: 3;[^}]*flex: 1 0 100%; min-width: 0;[^}]*padding-left: 42px;/);
  assert.doesNotMatch(css, /\.member-ai \{[^}]*max-width: 45%/);
  assert.match(css, /\.member-ai-text \{ min-width: 0; overflow-wrap: anywhere;/);
  assert.match(info, /<span className="member-ai-text">\{botNameOf\(m, t\)\} · <span className="member-ai-plat"><PlatformIcon id=\{m\.ai\}[^>]*\/>\{aiLabelOf\(m\.ai\) \|\| m\.ai\}<\/span> · \{aiMentionStatusLabel\(m\)\}<\/span>/);
});

test('8. 대화 링크를 저장하거나 취소하면 연필 단추로 포커스를 돌려줌', () => {
  const link = src('src/components/RoomLink.jsx');
  assert.match(link, /const finish = \(cleared = false\) => \{[\s\S]*?refocus\.current = Date\.now\(\) \+ \(clearing\.current \? 60000 : 3000\);[\s\S]*?setEditing\(false\);\n\s*\};/);
  assert.match(link, /if \(editBtn\.current\?\.isConnected\) \{\n\s*editBtn\.current\.focus\(\);\n\s*if \(!clearing\.current\) refocus\.current = 0;/);
  assert.match(link, /await window\.room\.api\('PATCH', `\/api\/rooms\/\$\{room\.id\}`, \{ link: value \}\);\n\s+finish\(!value\);/);
  assert.match(link, /className="btn text sm" onClick=\{finish\}>취소/);
  assert.equal((link.match(/<button ref=\{editBtn\} type="button" className="room-link-edit"/g) || []).length, 2);
  // 훅은 일찍 돌아가는 줄(예전 방 서버)보다 앞에 있어야 합니다.
  assert.ok(link.indexOf('const editBtn = useRef(null);') < link.indexOf('if (room.link === undefined) return null;'));
});

test('9. 채널·다이렉트 메시지 묶음 수는 즐겨찾기를 빼고 세고, 빈 상태 판정은 그 종류 전체 수로', () => {
  assert.match(sidebar, /const plain = ofKind\.filter\(\(r\) => !r\.favorite\);/);
  // 쪽으로 받는 중(roomsMore)이면 아직 받지 않은 방이 있을 수 있어 '없어요'를 보이지 않음(설계 H4c)
  assert.match(sidebar, /\{roomsLoad === 'ready' && ofKind\.length === 0 && !roomsMore && \(/);
  // 덜 받은 동안은 받은 줄 수라 실제보다 적어 머리 수를 그리지 않음(설계 8.6)
  assert.match(sidebar, /label="다이렉트 메시지" n=\{roomsMore \? null : plain\.length\}/);
});

test('10. 사이드바가 내려가면(숨김) 키보드 대화 이동이 쓰는 검색어·고정 순서를 비움', () => {
  assert.match(sidebar, /useEffect\(\(\) => \(\) => \{ if \(navRef\) navRef\.current = \{ frozen: null, key: '' \}; \}, \[navRef\]\);/);
});

test('11. 사이드바 묶음 제목의 금색은 즐겨찾기 별(바로 아래 svg)에만', () => {
  assert.doesNotMatch(css, /\.side-label svg \{ color: var\(--star\)/);
  assert.match(css, /\.side-label > svg \{ color: var\(--star\); margin-right: 1px; \}/);
  assert.match(sidebar, /<SecLabel star label="즐겨찾기"/);
});

test('12. 구역 바로 가기 단추가 많으면 다음 줄로 넘기고 알약 글자는 한 줄로', () => {
  assert.match(css, /\.info-jump \{ flex: none; display: flex; flex-wrap: wrap;/);
  assert.match(css, /\.info-jump button \{ flex: none; white-space: nowrap;/);
});

test('13. 알림 끔 표시 문구가 다이렉트 메시지에는 그에 맞게', () => {
  assert.match(sidebar, /title=\{r\.dm \? '알림을 끈 다이렉트 메시지예요\.' : '알림을 끈 채널이에요\.'\}/);
});
