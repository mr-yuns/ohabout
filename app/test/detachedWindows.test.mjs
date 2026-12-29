// 결함(별도 창·워크스페이스 삭제·쓰던 글 옮기기·마지막 워크스페이스 관리자·창 제목과 창 메뉴) 시험.
// 순수 함수(쓰던 글 옮기기, 구성원 수)는 실행해 확인하고, 화면·메인 코드는 그 자리의 소스를 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyDraftMoves, popoutDraftMoves, roomDraftKey } from '../src/lib/draftKey.js';
import { readRecovered, recoveredQueueKey, replyDraftKey, unsentKey, unsentRows } from '../src/lib/outbox.js';
import { draftRooms } from '../src/lib/aiRooms.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');
const main = read('electron/main.mjs');

// 가짜 localStorage(키 순서를 지킴)
function storage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    m,
    keys: () => [...m.keys()],
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}
const S = 'https://ohabout.test';
const U = 7;
const mainKey = (room) => roomDraftKey(S, U, room);
const popKey = (room) => roomDraftKey(S, U, room, true);
const move = (st, opts) => { const moves = popoutDraftMoves(st.keys(), st.getItem, S, U, opts); applyDraftMoves(st, moves); return moves; };

test('1 워크스페이스가 삭제되면 주 창이 보던 그 워크스페이스의 대화도 닫음', () => {
  // 메인: 접근 확인에 주 창이 보는 방(viewedRooms)도 넣음(워크스페이스가 삭제되면 spaces.changed removed 로 이 확인을 돌림)
  assert.match(main, /const ids = new Set\(\[\.\.\.roomWindows\.keys\(\), \.\.\.\[\.\.\.viewedRooms\.values\(\)\]\.filter\(Number\.isSafeInteger\),/);
  assert.match(main, /if \(raw\.type === 'spaces\.changed' && raw\.removed\) verifyOpenRoomAccess\(\);/);
  // 화면: 전체 워크스페이스는 모든 채널이 보여(visibleInSpace 가 늘 참) 닫히지 않던 것 → 열린 채널의 워크스페이스가 목록에 없으면 닫음
  assert.ok(!/if \(room && !visibleInSpace\(room, home\)\) setCurrentId\(null\);/.test(app), '전체 워크스페이스 기준으로 보던 옛 검사가 남아 있음');
  assert.match(app, /const lost = !!open && !open\.dm && !!open\.spaceId && !r\.spaces\.some\(s => s\.id === open\.spaceId\);/);
  assert.match(app, /if \(lost\) \{\n\s+closeRoomView\(open\.id\);[^\n]*\n\s+if \(!told && !leftSpaces\.current\.has\(open\.spaceId\)\) notify\('\{place\} 있던 워크스페이스를 더 볼 수 없어서 \{what\} 닫았어요\.', null, 'note'\);/);
});

test('2 별도 창은 자기 대화만 엶(보관한 대화여도 다른 대화로 대신하지 않음)', () => {
  assert.match(app, /if \(currentRef\.current \|\| !config\.windowRoomId\) return;\n\s+setCurrentId\(config\.windowRoomId\);/);
  assert.ok(!/mine\.find\(\(r\) => r\.id === config\.windowRoomId\) \|\| mine\.find\(\(r\) => r\.id === last\) \|\| mine\[0\]/.test(app), '목록의 다른 대화로 대신 여는 코드가 남아 있음');
});

test('2 별도 창은 켤 때 목록이나 워크스페이스를 읽지 못해도 자기 대화를 엶(못 열면 그 자리에 [다시 시도], 이어지면 스스로): 빈 뼈대로 남지 않고 알림도 겹치지 않음', () => {
  const start = app.slice(app.indexOf('const roomsRead = loadRooms(undefined, true);'), app.indexOf('const roomLoadFailed = useCallback'));
  assert.match(start, /\}\)\.catch\(\(e\) => \{\n\s+if \(!config\.windowRoomId\) return roomsRead\.then\(\(\) => notify\(e\.message, null, 'error'\), \(\) => \{\}\);/, '주 창은 그대로');
  assert.match(start, /if \(generation !== sessionGen\.current\) return undefined;\n\s+setPopoutMissed\(true\);\n\s+if \(!currentRef\.current\) setCurrentId\(config\.windowRoomId\);/);
  // 못 읽은 목록과 워크스페이스는 말없이 다시 읽고, 읽으면 그 채널의 워크스페이스로 맞춤
  assert.match(start, /useQuietRetry\(popoutMissed, \(\) => \{\n\s+const generation = sessionGen\.current;\n\s+return Promise\.all\(\[loadRooms\(undefined, true\), loadSpaces\(\)\]\)\.then\(\(\[list, mySpaces\]\) => enterSpace\(generation, list, mySpaces\)\)\.then\(\(ok\) => \{ if \(ok\) setPopoutMissed\(false\); \}, \(\) => \{\}\);/);
  assert.match(app, /setRoomsLoad\('loading'\);\n\s+setRoomsStale\(false\);\n\s+setPopoutMissed\(false\);/, '계정이 바뀌면 처음으로');
});

test('3 별도 창의 ⌘N·⌘⇧H 는 주 창에서 하고, 별도 창에서 만든 대화는 주 창에서 엶', () => {
  assert.match(main, /const MAIN_ONLY_COMMANDS = new Set\(\['home', 'newRoom', 'newDm', 'replaySetup'\]\);/);
  assert.match(main, /if \(MAIN_ONLY_COMMANDS\.has\(payload\) && focused && !focused\.isDestroyed\(\) && windowRoom\(focused\.webContents\)\) \{\n\s+showPrimaryWindow\(\);\n\s+primaryNavigation\.send\(channel, payload\);\n\s+return;\n\s+\}/);
  assert.match(app, /if \(config\.windowRoomId\) window\.room\.openInMain\(s\.room\.id\)\.catch\(\(e\) => notify\(e\.message, null, 'error'\)\);\n\s+else openRoom\(s\.room\.id\);/);
});

test('4 별도 창: 보관하면 대화를 그대로 보이고, 대화를 닫게 되면 "대화를 여는 중"에 멈추지 않고 창을 닫음', () => {
  // 주 창은 보관한 대화의 탭을 모든 칸에서 닫고, 별도 창은 읽기 전용이 된 대화를 그대로 보임
  assert.match(app, /if \(!config\.windowRoomId\) closeRoomView\(roomId\);\n\s+\}, close\);/);
  // 채널이 닫히면(1:1 대화 나가기·접근을 잃음 등) 창을 닫고, 세션 탭이 있으면 홈을 보여 줌. '채널로 돌아가기'는 돌아갈 채널이 있을 때만
  assert.match(app, /if \(currentId\) \{ popoutOpened\.current = true; return; \}\n\s+if \(!popoutOpened\.current\) return;\n\s+if \(desk\.tabs\.length\) setPopoutDesk\(true\);\n\s+else \(window\.room\.closeSelf \? window\.room\.closeSelf\(\)/);
  assert.match(app, /\{config\.windowRoomId && homeShown && currentId && <button className="btn sm home-room-return"/);
});

test('5 "워크스페이스에 추가했어요" 알림도 쓰던 창을 닫은 뒤에 옮김(viaNotice)', () => {
  assert.match(app, /window\.room\.onOpenSpace\?\.\(\(\{ spaceId: id \}\) => viaNotice\(\(\) => switchSpace\(id\)\)\)/);
});

test('6 별도 창의 쓰던 글을 주 창 입력칸으로 옮김: 빈 칸이면 그대로, 글이 있으면 뒤에 붙이고 같은 글은 다시 붙이지 않음', () => {
  const st = storage({
    [popKey(1)]: '별도 창에서 쓰던 글',
    [mainKey(2)]: '주 창 글',
    [popKey(2)]: '별도 창 글',
    [mainKey(3)]: '같은 글',
    [popKey(3)]: '같은 글',
  });
  move(st);
  assert.equal(st.getItem(mainKey(1)), '별도 창에서 쓰던 글');
  assert.equal(st.getItem(mainKey(2)), '주 창 글\n\n별도 창 글');
  assert.equal(st.getItem(mainKey(3)), '같은 글');
  assert.deepEqual(st.keys().filter((k) => k.includes(':popout')), []);
  // 사이드바 연필과 입력칸이 같은 곳을 봄(옮긴 뒤 주 창 키에 있음)
  assert.deepEqual([...draftRooms(st.keys(), S, U, st.getItem)].sort(), [1, 2, 3]);
});

test('6 보내지 못한 글(:unsent)·스레드·내 AI 입력칸도 옮기고, 답장 대상이 있는 글은 되살린 글로 둠', () => {
  const st = storage({
    [unsentKey(popKey(4))]: JSON.stringify([{ text: '못 보낸 글', maybe: true }]),
    [`${popKey(4)}:t9`]: '스레드 답글 쓰던 것',
    [`${popKey(4)}:ai`]: '내 AI 에게',
    [mainKey(5)]: '주 창 글',
    [popKey(5)]: '답장 쓰던 글',
    [replyDraftKey(popKey(5))]: '42',
    [`${popKey(5)}:ai:share:1:question`]: '다른 쓰임의 키',
  });
  move(st);
  assert.equal(st.getItem(mainKey(4)), '못 보낸 글');
  assert.equal(st.getItem(`${mainKey(4)}:t9`), '스레드 답글 쓰던 것');
  assert.equal(st.getItem(`${mainKey(4)}:ai`), null); // 내 AI 입력칸(:ai)은 옮기지 않음(주 창 내 AI 입력칸이 다시 읽지 않고, 셸 모드와 섞일 수 있음)
  assert.equal(st.getItem(`${popKey(4)}:ai`), '내 AI 에게');
  // 주 창 글은 그대로, 다른 사람에게 답하던 글은 되살린 글 목록으로(합치면 답할 대상이 바뀜)
  assert.equal(st.getItem(mainKey(5)), '주 창 글');
  assert.deepEqual(readRecovered(st.getItem(recoveredQueueKey(mainKey(5)))), [{ text: '답장 쓰던 글', maybe: false, replyTo: 42 }]);
  // 모르는 꼬리의 키는 건드리지 않음
  assert.equal(st.getItem(`${popKey(5)}:ai:share:1:question`), '다른 쓰임의 키');
  assert.equal(st.getItem(unsentKey(popKey(4))), null);
  assert.equal(st.getItem(replyDraftKey(popKey(5))), null);
});

test('6 별도 창에서 보내지 못한 글은 주 창의 보내지 못한 줄로: 주 창 줄 뒤에 붙고, 같은 번호는 두 번 적지 않으며, 입력칸의 글은 그대로', () => {
  const rec = (cid, text, room = 1) => ({ text, maybe: true, row: { cid, roomId: room, threadId: null, createdAt: 1, tries: 0, text, body: { kind: 'chat', body: text } } });
  const st = storage({ [mainKey(1)]: '주 창 글', [unsentKey(mainKey(1))]: JSON.stringify([rec('c-main-0001', '주 창 줄')]), [unsentKey(popKey(1))]: JSON.stringify([rec('c-main-0001', '주 창 줄'), rec('c-pop-00001', '별도 창 줄')]) });
  const moves = move(st);
  assert.deepEqual(moves.rows.map((x) => [x.cid, x.state, x.back]), [['c-main-0001', 'failed', true], ['c-pop-00001', 'failed', true]]);
  assert.deepEqual(unsentRows(st.getItem(unsentKey(mainKey(1)))).map((x) => x.cid), ['c-main-0001', 'c-pop-00001'], '줄이 서기 전에 앱이 꺼져도 남음');
  assert.equal(st.getItem(mainKey(1)), '주 창 글');
  assert.equal(st.getItem(unsentKey(popKey(1))), null);
  assert.deepEqual(move(st).rows, []);
});

test('6 아직 열린 별도 창(keep)의 글은 옮기지 않고, 닫힌 창(rooms)의 것만 옮김', () => {
  const st = storage({ [popKey(1)]: '열린 창', [popKey(2)]: '닫힌 창', [roomDraftKey(S, 8, 2, true)]: '다른 계정' });
  move(st, { keep: [1] });
  assert.equal(st.getItem(popKey(1)), '열린 창');
  assert.equal(st.getItem(mainKey(2)), '닫힌 창');
  assert.equal(st.getItem(roomDraftKey(S, 8, 2, true)), '다른 계정');
  const st2 = storage({ [popKey(1)]: '가', [popKey(2)]: '나' });
  move(st2, { rooms: [2] });
  assert.deepEqual([st2.getItem(popKey(1)), st2.getItem(mainKey(2))], ['가', '나']);
});

test('6 옮기는 때: 별도 창이 닫히면 주 창이 옮기고, 열려 있는 입력칸은 바뀐 초안을 다시 읽음', () => {
  assert.match(main, /if \(orchestrator\.me && win && !win\.isDestroyed\(\)\) win\.webContents\.send\('ui:popoutClosed', \{ roomId: popoutRoomId \}\);/);
  assert.match(main, /popoutRoomIds: \[\.\.\.roomWindows\.keys\(\)\]/);
  assert.match(read('electron/preload.cjs'), /onPopoutClosed: \(fn\) => on\('ui:popoutClosed', fn\),/);
  assert.match(app, /try \{ move\(\{ keep: config\.popoutRoomIds \|\| \[\] \}\); \} catch \{\}\n\s+return window\.room\.onPopoutClosed\?\.\(\(\{ roomId \}\) => \{ try \{ move\(\{ rooms: \[roomId\] \}\); \} catch \{\} \}\)/);
  assert.match(app, /window\.dispatchEvent\(new StorageEvent\('storage', \{ key, newValue, storageArea: localStorage \}\)\)/);
  const composer = read('src/components/Composer.jsx');
  assert.match(composer, /if \(e\.key === draftKey\) setText\(e\.newValue\);/);
  assert.match(composer, /window\.addEventListener\('storage', onStorage\);/);
});

test('6 알림을 누르면 그 대화의 별도 창이 있으면 그 창을 앞으로', () => {
  assert.match(main, /const popout = m\.roomId \? roomWindows\.get\(Number\(m\.roomId\)\) : null;\n\s+if \(popout && !popout\.isDestroyed\(\)\) \{/);
  assert.match(main, /popout\.focus\(\);\n\s+popout\.webContents\.send\('ui:openRoom', /);
  // 별도 창이 홈을 보던 중이면 채널로 돌아감
  assert.match(app, /if \(config\.windowRoomId\) setPopoutDesk\(false\); \/\/ 별도 창이 홈\(세션 탭\)을 보던 중이면/);
});

test('7 앱 관리자 화면은 회사 공간의 이름과 관리자 지정 기능을 표시하지 않는다', () => {
  const settings = read('src/dialogs/Settings.jsx');
  const userSettings = settings.slice(settings.indexOf('function Users('), settings.indexOf('function Org('));
  assert.doesNotMatch(userSettings, /\/api\/admin\/spaces|워크스페이스 관리자|팀 워크스페이스/);
  assert.match(userSettings, /사용을 중지할까요\?\\n바로 로그아웃돼요/);
  assert.match(settings, /'GET', '\/api\/org\/spaces'/);
});

test('8 별도 창 제목은 ‘대화 이름’ — Oh! About, 창 메뉴는 열린 창 목록(windowMenu)', () => {
  assert.match(app, /document\.title = popoutTitle \? `‘\$\{popoutTitle\}’ — \$\{BRAND_NAME\}` : BRAND_NAME;/);
  assert.match(app, /const popoutTitle = config\.windowRoomId \? snap\?\.room\?\.title : null;/);
  assert.match(read('electron/menuTemplate.mjs'), /role: 'windowMenu',\n\s+label: '창',\n\s+submenu: \[\n\s+\{ role: 'minimize', label: '최소화' \},\n\s+\{ role: 'zoom', label: '확대\/축소' \},\n\s+\{ type: 'separator' \},\n\s+\{ role: 'front', label: '모두 앞으로 가져오기' \},/);
});

test('9 별도 창 홈의 "대화로 돌아가기"는 신호등 단추 자리를 비움(대화 머리 줄과 같은 88px)', () => {
  const home = read('src/home.css');
  assert.match(home, /\.app\.popout \.home-room-return \{ margin-left: 88px; \}/);
  assert.match(read('src/styles.css'), /\.app\.popout \.room-header \{ padding-left: 88px; \}/);
});

test('10 별도 창의 ⌘\\ 는 주 창의 사이드바 숨김 설정을 바꾸지 않음', () => {
  assert.match(app, /const toggleSidebar = \(\) => \{\n\s+if \(config\.windowRoomId\) return;/);
});

test('10 긴 워크스페이스 이름은 말줄임과 title, 구성원 수는 사용 중지된 사람을 세지 않음', () => {
  const sw = read('src/components/SpaceSwitcher.jsx');
  assert.match(sw, /<span className="mi-name space-menu-name" style=\{\{ paddingInlineStart: `\$\{depth \* 14\}px` \}\}>\{s\.name\}<\/span>/);
  assert.match(read('src/lib/spaceMenu.js'), /\['\{n\}명', badge\.waiting > 0 && '판정 \{n\}'/);
  const css = read('src/spaces.css');
  assert.match(css, /\.space-menu-name \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;/);
  // 머리 부제 "구성원 N명"은 사용 중지된 사람을 세지 않음(r3: 얼굴 묶음 단추는 없앰)
  assert.match(read('src/components/Room.jsx'), /const active = \(members \|\| \[\]\)\.filter\(\(m\) => !m\.disabled\);\n\s*const bots = active\.filter/);
});

test('11 열린 모든 창의 방을 서버에 알림(roomIds), 앞에 있는 창의 방은 roomId', () => {
  assert.match(main, /function sendView\(\) \{\n\s+const roomIds = \[\.\.\.new Set\(\[\.\.\.viewedRooms\.values\(\)\]\.filter\(\(id\) => Number\.isSafeInteger\(id\) && id > 0\)\)\]\.slice\(0, 20\);\n\s+conn\.send\(\{ type: 'view', roomId: currentRoom \|\| 0, roomIds \}\);/);
  assert.equal((main.match(/conn\.send\(\{ type: 'view'/g) || []).length, 1, 'view 는 sendView 한 곳에서만 보냄');
  // 뒤에 있는 창이 방을 바꿔도 목록은 다시 알리고, 창이 닫히면 그 방을 뺌
  assert.match(main, /if \(e\.sender\.isFocused\(\) \|\| !BrowserWindow\.getFocusedWindow\(\)\) currentRoom = id;\n\s+sendView\(\);/);
  assert.match(main, /sendView\(\); \/\/ 이 창이 보던 방은 더 보지 않습니다\./);
});

test('검토 보강: 보내는 중에 옮겨 온 글은 보내기 뒤에 이어 붙이고, 새 창은 스스로 닫을 때 남은 것 확인을 거치지 않음, 잘못된 바이트 하나로 EUC-KR 로 바꾸지 않음', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('src/components/Composer.jsx'), /if \(sending\.current\) \{ if \(e\.key === draftKey\) movedWhileSending\.current = e\.newValue; return; \}/);
  assert.match(read('electron/main.mjs'), /handle\('window:closeSelf', \(e\) => \{/);
  const { textPreview } = await import('../electron/previewKind.mjs');
  const broken = Buffer.concat([Buffer.from('한국어 '), Buffer.from([0xff]), Buffer.from(' 끝')]);
  assert.equal(textPreview(broken).encoding, undefined);
  assert.match(textPreview(broken).text, /^한국어 � 끝$/);
  assert.equal(textPreview(Buffer.from([0xc7, 0xd1, 0xb1, 0xb9, 0xbe, 0xee])).text, '한국어');
});
