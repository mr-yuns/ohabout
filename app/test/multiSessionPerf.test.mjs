// 세션 여럿을 함께 열었을 때의 그리기 비용(PERF-w7).
// - 숨은 탭의 세션은 진행을 받아 두기만 하고 알리지 않아요. 다시 보이면 받아 둔 진행을 한 번에 알려요.
// - 홈의 세션(SoloView)은 진행을 구독하지 않고 AiChat 만 구독해요(머리 줄·메뉴는 묶음마다 다시 그리지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createLiveStore } from '../src/lib/liveStore.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('진행 저장소: 보이면 바로 알리고, 숨은 동안은 최신만 두고 알리지 않으며, 다시 보이면 한 번 알려요', () => {
  const st = createLiveStore();
  let n = 0;
  const off = st.subscribe(() => { n++; });
  const a = { streamId: 's', parts: [1] };
  st.set(a);
  assert.equal(n, 1);
  assert.equal(st.get(), a);
  st.set(a);
  assert.equal(n, 1, '같은 값이면 알리지 않음');
  st.pause(true);
  const b = { streamId: 's', parts: [1, 2] };
  const c = { streamId: 's', parts: [1, 2, 3] };
  st.set(b); st.set(c);
  assert.equal(n, 1, '숨은 동안은 알리지 않음');
  assert.equal(st.get(), a, '숨은 동안 다시 그려도 마지막으로 알린 값');
  assert.equal(st.latest(), c, '받은 진행은 최신으로 둠');
  st.pause(false);
  assert.equal(n, 2, '다시 보이면 한 번');
  assert.equal(st.get(), c);
  st.pause(true);
  st.pause(false);
  assert.equal(n, 2, '바뀐 것이 없으면 알리지 않음');
  st.pause(true);
  const empty = { streamId: null, parts: [] };
  st.set(empty, true);
  assert.equal(n, 3, '세션을 바꿀 때 비우기는 숨어 있어도 바로');
  assert.equal(st.get(), empty);
  off();
  st.pause(false); st.set(a);
  assert.equal(n, 3, '구독을 끊으면 알리지 않음');
});

test('홈의 세션은 진행을 저장소로만 넘기고 AiChat 이 구독해요', () => {
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /export function useAiLog\(api, \{ paused = false, store = false, logOnly = false \} = \{\}\)/);
  assert.match(chat, /const live = useLiveStore\(store \? null : liveStore, null\);/);
  assert.match(chat, /useLayoutEffect\(\(\) => \{ liveStore\.pause\(paused\); \}, \[liveStore, paused\]\);/);
  assert.match(chat, /const live = useLiveStore\(liveStore, liveProp\) \|\| EMPTY_LIVE;/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /useAiLog\(api, \{ paused: !paneShown, store: true \}\)/);
  assert.match(home, /liveStore=\{log\.liveStore\}/);
  assert.doesNotMatch(home, /log\.live\b/, 'SoloView 는 진행 값을 직접 읽지 않음');
  assert.match(home, /const panelLive = useLiveStore\(reviewReq \|\| infoOpen \|\| agentReq \? log\.liveStore : null, null\);/, '검토·정보·보조 에이전트 칸이 열렸을 때만 구독');
  assert.match(home, /visible=\{shown && !deskCovered\} paneShown=\{shown\}/, '책상이 숨긴 칸(hidden)일 때만 멈춤');
  assert.match(read('../src/home.css'), /\.desk-view\[hidden\] \{ display: none; \}/);
});
