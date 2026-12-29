// 긴 채널(1,000건 넘음)의 스크롤·이동·불러오기: 확인용 앱에서 재현한 결함을 다시 들이지 않게 지킵니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const room = read('src/components/Room.jsx');
const app = read('src/App.jsx');
const threadPanel = read('src/components/ThreadPanel.jsx');

test('예전 범위의 맨 아래에서는 맨 아래 지키기를 켜지 않음(뒤쪽을 이어 불러올 때 꼬리를 물어 글을 건너뛰지 않게)', () => {
  assert.match(room, /hasNewerRef\.current = snap\.hasNewer;/);
  assert.match(room, /const setStick = \(on\) => \{\n    const v = on && !hasNewerRef\.current && !cutRef\.current;/); // cutRef: 나눠 그리는 중이라 아래쪽을 덜 붙임(test/itemFill.test.mjs)
});

test('최신 쪽으로 가는 중(최신 메시지로·예전 범위에서 보냄)은 맨 아래 지키기와 따로: 최신 범위가 오면 이어 불러오던 중이어도 맨 아래로', () => {
  assert.match(room, /const arriving = toLatest\.current && !snap\.hasNewer;/);
  assert.match(room, /if \(appended\.current\) \{ appended\.current = false; if \(!arriving\) return; \}/);
  assert.match(room, /if \(stick\.current \|\| arriving\) \{/);
  assert.match(room, /function send\(\.\.\.args\) \{\n    if \(snap\.hasNewer\) \{ toLatest\.current = true; setNewBelow\(false\); \}\n    return onPost\(\.\.\.args\);/);
  assert.match(room, /queueOffline onSend=\{send\}/);
  // 직접 스크롤하면 최신 쪽으로 끌려가지 않게 풂
  assert.match(room, /const letGo = \(\) => \{ pin\.current = null; seekHold\.current = null; toLatest\.current = false; \};/);
});

test('예전 범위에서 보낸(보내는 중·실패) 내 글은 구분 줄 아래에 보이고, 생기면 그 글로 옮김', () => {
  assert.match(room, /const heldPending = snap\.hasNewer \? pending : EMPTY;/);
  assert.match(room, /\{ type: 'held', key: 'held' \}/);
  assert.match(room, /아직 보내지 않은 메시지/);
  assert.match(room, /\[data-cid="\$\{CSS\.escape\(heldPending\.at\(-1\)\.cid\)\}"\]`\)\?\.scrollIntoView\(\{ block: 'end', behavior: 'instant' \}\);/);
});

test('한 번 옮긴 이동 요청은 다시 옮기지 않고 끝났다고 알림(나중에 그 글이 다시 불러와져도 끌려가지 않게)', () => {
  assert.match(room, /if \(!focus\?\.messageId \|\| !byId\.has\(focus\.messageId\) \|\| jumpedFor\.current === focus\.nonce\) return;/);
  assert.match(room, /const done = \(\) => \{ jumpedFor\.current = nonce; onFocusDone\?\.\(nonce\); \};/);
  assert.match(app, /onFocusDone=\{\(nonce\) => setFocus\(\(f\) => \(f && f\.nonce === nonce \? \{ \.\.\.f, loaded: true, settled: true \} : f\)\)\}/);
});

test('도착한 자리를 바로 기억(붙잡는 동안 다른 채널에 다녀와도 그 글로 돌아옴)', () => {
  assert.match(room, /started = true;\n      remember\(\);/);
  assert.match(room, /scrollIntoView\(\{ block: 'center', behavior: 'instant' \}\); rememberSoon\(\); return; \}/);
});

test('내 역할·AI·구성원 정보가 바뀌어 다시 읽어도 읽던 범위를 지킴(지금 화면과 합침)', () => {
  assert.match(app, /const reloadHere = \(id\) => loadRoom\(id, \{ keepMarker: true, \.\.\.\(snapRef\.current\?\.room\.id === id \? \{ fresh: \{ snap: snapRef\.current \} \} : \{\}\) \}\);/);
  assert.equal((app.match(/reloadHere\(/g) || []).length, 9); // 기본 AI 맞춤·내 구성원 정보 바뀜·내 봇 칩(고르기·기본 따르기)·채널 삭제 실패·합의 답 다시 읽기·⌘R(보이는 당기기 칸이 없을 때, U-003)·안내 띠 ↻(같은 경우)·정보 칸 당기기(U-028)(흐름 시작 창은 이제 봇을 저장하지 않음)
  assert.ok(!/loadRoom\([^,]+, \{ keepMarker: true \}\)/.test(app), '범위를 버리는 다시 읽기가 남아 있음');
});

test('위·아래 이어 불러오기 응답은 요청할 때의 범위가 그대로일 때만 붙임(늦게 온 응답으로 순서가 섞이지 않게)', () => {
  assert.match(app, /if \(!cur \|\| cur\.room\.id !== s\.room\.id \|\| cur\.messages\[0\]\?\.id !== before\) return cur;/);
  assert.match(app, /if \(!cur \|\| cur\.room\.id !== s\.room\.id \|\| !cur\.hasNewer \|\| cur\.messages\[cur\.messages\.length - 1\]\?\.id !== after\) return cur;/);
  assert.match(app, /return applied && older\.messages\.length > 0;/);
  assert.match(app, /return applied && newer\.messages\.length > 0;/);
});

test('고른 글 앞뒤 받기가 다른 다시 읽기에 밀리면 없다고 하지 않고 다시 받아 옴(두 번까지)', () => {
  assert.match(app, /if \(use && currentRef\.current === id\) \{ showRoom\(id, use\.value\); setRoomWait\(\(w\) => \(w\?\.roomId === id \? null : w\)\); perfFresh\(id\); return true; \}\n    return false;/);
  assert.match(app, /!applied && tries < 2 && currentRef\.current === roomId && focusRef\.current\?\.nonce === nonce \? fetchAround\(tries \+ 1\) : applied/);
});

test('예전 범위를 보는 중 온 새 글도 모아 두었다가 최신 범위를 받으면 빠진 글을 끝에 붙임', () => {
  assert.match(app, /if \(!snapRef\.current \|\| snapRef\.current\.room\.id !== roomId \|\| snapRef\.current\.hasNewer\) arrived\.current/);
  assert.match(app, /if \(late\.length && !s\.hasNewer\) s\.messages = \[\.\.\.s\.messages, \.\.\.late\.sort\(\(a, b\) => a\.id - b\.id\)\];/);
});

test('스레드: 다음 답글 보기는 받아 온 곳부터 이어 읽고, 최신 답글로 이동은 맨 아래로', () => {
  assert.match(threadPanel, /const page = \(direction\) => \{ stick\.current = direction === 'latest'; return onPage\?\.\(direction\); \};/);
  assert.ok(!/onClick=\{\(\) => onPage/.test(threadPanel), '쪽 옮기기 단추가 page() 를 거치지 않음');
});

test('연결이 끊긴 동안에는 위·아래 이어 불러오기를 하지 않음(실패 알림만 뜸)', () => {
  assert.match(room, /if \(connected === false\) return;\n    if \(el\.scrollTop < 120 && snap\.hasMore/);
  assert.match(room, /if \(el && connected !== false && snap\.hasMore && !loadingOlder/);
});


test('대화에 최신 메시지 이동은 입력바 위에 한 번만 표시한다', () => {
  const file = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  // 새 글이 있으면 '최신 메시지로' 단추, 없으면 조금만 올려도 둥근 '맨 아래로'(2026-12-18): 한 식 안에서 둘 중 하나만 보여요
  assert.equal((file.match(/onClick=\{toBottom\}/g) || []).length, 2);
  assert.match(file, /\(newBelow \|\| snap\.hasNewer\) \? <Leave as="button" type="button" kind="menu" className="new-pill"[^\n]+\n\s*: away && <Leave as="button" type="button" kind="menu" className="to-bottom"[^\n]+onClick=\{toBottom\}/);
  assert.match(file, /className="new-pill" aria-label="최신 메시지로 이동"/);
  assert.match(file, /newBelow \|\| snap\.hasNewer/);
  assert.doesNotMatch(file, /TerminalLauncher/); // 대화 머리의 터미널 바로가기는 없앰
});
