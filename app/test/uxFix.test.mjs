// 코드 검토·실제 앱 확인에서 나온 지적을 고친 것의 시험(묶음 1~4 뒤). 화면 로직은 순수 함수로 빼서 시험하고, 화면 배선은 원본 글에서 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs'; // 번역 키를 한국어 원문으로 풀어 읽음

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('1 보낸 글이 "연결되면 보내요"에 멈추지 않음: 연결이 붙는 것을 지켜보고, 붙어 있는데 실패하면 잠시 뒤 스스로 다시 보냄', () => {
  const app = read('src/App.jsx');
  assert.ok(app.includes('useEffect(() => { if (connected) flushQueued(); }, [connected, flushQueued]);'));
  const fail = between(app, 'async function sendOne(cid)', 'function deliver(cid)');
  assert.ok(fail.includes('applyFail(list, cid, e, connectedRef.current, roomsRef.current.find((r) => r.id === it.roomId))'));
  assert.ok(fail.includes("after?.state === 'queued' && connectedRef.current") && fail.includes('retryDelay(after.tries)'));
  // 줄 선 글도 [지우기]
  const msg = read('src/components/Message.jsx');
  const queued = between(msg, "pending === 'queued'", "pending === 'failed'");
  assert.ok(queued.includes('onDiscard'));
});

test('3 방·1:1 대화에서 나가면 그 방의 보낼 줄·보내기 사슬을 지움(초안으로 되살아나거나 나간 방으로 보내지 않게)', () => {
  const app = read('src/App.jsx');
  const forget = between(app, 'const forgetRoom = (roomId) => {', '\n  };');
  assert.ok(forget.includes('dropRoom(list, roomId)'));
  assert.ok(forget.includes('sendChains.current.delete(k)'));
  assert.ok(forget.includes('stopRetry'));
});

test('8·15 되살린 초안 안내와 로그아웃 때 사용자별 키 정리', () => {
  const app = read('src/App.jsx');
  assert.ok(app.includes('maybeSentKey(r.key)'));
  // 로그아웃이면 owner 가 없어 모두 지우고, 로그인 만료(hold)일 때만 쓰던 글을 주인과 함께 남깁니다.
  assert.ok(between(app, 'const resetSession = useCallback', 'setUser(null)').includes('clearSessionKeys(owner)'));
  assert.ok(app.includes("const owner = hold === true && userRef.current ? { serverUrl: serverUrlRef.current, userId: userRef.current.id } : null;"));
  assert.ok(read('src/components/Composer.jsx').includes('이미 보냈을 수 있어요.'));
});

test('4 내 AI 창 스크롤: 내용이 늘며 생긴 자리 줄어듦은 "위로 올림"이 아니고, 사용자 입력 직후 위로 올린 것만 멈춤', async () => {
  const { keepFollowing } = await import('../src/lib/scrollFollow.js');
  // 실제 앱에서 본 장면: 11494→11490(4px 줄어듦), 간격 1→99. 사용자 입력이 없었으니 계속 따라감
  assert.equal(keepFollowing({ follow: true, gap: 99, up: true, user: false }), true);
  // 휠로 위로 올리면 멈춤(바닥 가까이여도)
  assert.equal(keepFollowing({ follow: true, gap: 20, up: true, user: true }), false);
  assert.equal(keepFollowing({ follow: true, gap: 400, up: true, user: true }), false);
  // 멈춘 뒤 내용이 늘어도 그대로 멈춤, 바닥 가까이 내려오면 다시 따라감
  assert.equal(keepFollowing({ follow: false, gap: 300, up: false, user: false }), false);
  assert.equal(keepFollowing({ follow: false, gap: 30, up: false, user: true }), true);
  const panel = read('src/components/AiChat.jsx'); // 대화 목록은 채널과 홈이 함께 쓰는 공통 부품
  assert.ok(panel.includes('useScrollFollow(list, [scopeKey])') && panel.includes('follow.judge(el, stick.current)'));
  assert.ok(!panel.includes('lastTop.current - 2'));
  assert.ok(panel.includes('ro.observe(el);'));
});

test('11 "내 AI가 답했어요" 알림은 비공개 대화의 답에만(흐름 작업·요약은 아님)', async () => {
  const { aiDoneToast, isChatReply } = await import('../src/lib/aiRooms.js');
  const base = { roomId: 3, currentId: 1, aiShown: false };
  assert.equal(aiDoneToast({ ...base, entry: { type: 'ai', id: 'a' } }), true);
  assert.equal(aiDoneToast({ ...base, entry: { type: 'ai', id: 'b', flowWork: true } }), false);
  assert.equal(aiDoneToast({ ...base, entry: { type: 'ai', id: 'c', summary: true } }), false);
  assert.equal(isChatReply({ type: 'answer' }), false);
  assert.equal(isChatReply({ type: 'ai', flowWork: true }), false);
  const main = read('electron/main.mjs');
  assert.ok(between(main, 'function notifyAiDone', '\n}').includes('entry.flowWork || entry.summary'));
});

test('6 내 AI 작업 전후로 참고 폴더를 견준 고친 파일을 기록에 싣고 말풍선 끝에 그림', () => {
  const orch = read('electron/orchestrator.mjs');
  // 작업 공간 worktree 는 git 폴더를 레코드로 넘겨요(workspaceGit.mjs, 작업 폴더 안의 .git 을 믿지 않음)
  assert.ok(orch.includes("const scanBefore = mode === 'chat' ? await snapshotFolder(cwd, { gitArgs: scanGit })"));
  assert.ok(orch.includes('changed: answer.changed') && orch.includes('changed: e.changed'));
  assert.ok(read('electron/flowRunner.mjs').includes('changed: r.changed'));
  const panel = read('src/components/AiChat.jsx');
  // 답 끝의 "파일 N개 바뀜" 카드 하나가 고친 파일 조각과 폴더 견주기 변경을 함께 받습니다(같은 파일을 두 곳에 보이지 않게).
  assert.equal((panel.match(/<ChangedFiles parts=\{[^}]+\} changed=\{e\.changed\}/g) || []).length, 3);
  assert.ok(read('src/components/AiParts.jsx').includes('명령으로 바뀐 파일은 되돌리기에 잡히지 않아요.'));
});

test('10 글 고치기 입력칸에 포커스가 있으면 ⌥↑·⌥↓ 로 방을 옮기지 않음', () => {
  const app = read('src/App.jsx');
  const keys = between(app, 'const cmd = roomKey(e);', 'const sp = spacesRef');
  assert.ok(keys.includes("document.activeElement?.closest?.('.edit-box')"));
  assert.ok(read('src/components/Message.jsx').includes('<div className="edit-box">'));
});

test('9 다시 연결된 뒤 캐시 방·보던 방을 맞출 때, 위로 올려 읽던 중이면 보던 글 둘레를 받아 자리를 지킴', async () => {
  const { freshQuery, mergeFresh } = await import('../src/lib/roomCache.js');
  const snap = { room: { id: 1 }, hasMore: true, messages: [10, 20, 30, 40].map((id) => ({ id })) };
  assert.equal(freshQuery(snap, { stick: false, anchorId: 20 }, true), '?around=20');
  assert.equal(freshQuery(snap, { stick: true, anchorId: 20 }, true), '?latest=1'); // 맨 아래를 보던 방은 최신 쪽
  assert.equal(freshQuery(snap, { stick: false, anchorId: 20 }, false), '?latest=1'); // 놓친 것이 없으면 예전대로(앞쪽 글을 지켜 합침)
  assert.equal(freshQuery(snap, { stick: false, anchorId: 99 }, true), '?latest=1');
  // 둘레를 받아 합치면 보던 글이 남음
  const around = { room: { id: 1 }, hasMore: true, hasNewer: true, messages: [15, 20, 25].map((id) => ({ id })) };
  assert.ok(mergeFresh(snap, around, { stale: true }).messages.some((m) => m.id === 20));
  const app = read('src/App.jsx');
  assert.ok(app.includes('freshQuery(fresh.snap, roomCache.current.view(id), fresh.stale)'));
});

test('13 승인 알림 줄은 머리글 아래 흐름에 놓여 진행 줄과 겹치지 않고, [보기]·돌아오기 때 승인 칸으로 스크롤', () => {
  const css = read('src/styles.css');
  const rule = css.slice(css.indexOf('.approval-strip {'), css.indexOf('\n', css.indexOf('.approval-strip {')));
  assert.ok(!rule.includes('position: fixed'));
  const room = read('src/components/Room.jsx');
  assert.ok(room.indexOf('{topStrip}') < room.indexOf('{flowLine && !flowFolded && <FlowBar'));
  assert.ok(read('src/components/Home.jsx').includes('{topStrip}'));
  const app = read('src/App.jsx');
  assert.ok(app.includes('setApprovalFocus({ scope: a.roomId, id: a.id })') && app.includes('approvalFocus={approvalFocus}'));
  const panel = read('src/components/AiChat.jsx');
  assert.ok(panel.includes("card.scrollIntoView({ block: 'nearest' })") && panel.includes('[scopeKey, approvalFocus, pendingApproval, focused]'));
});
