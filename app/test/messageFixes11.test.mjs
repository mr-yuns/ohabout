// 11회차: 메시지 작성·표시와 홈 화면에서 찾은 결함(소스 확인 + 순수 함수)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('예전 메시지 범위를 보는 중에 ↑ 를 누르면 옛 글을 고치기로 열지 않고, 최신 메시지로 옮긴 뒤 이어서 엶(채널·스레드)', () => {
  assert.match(src('components/Room.jsx'), /if \(snap\.hasNewer\) \{ upEditWait\.current = Date\.now\(\); toBottom\(\); return true; \}\s*const t = upEditTarget\(messages/);
  assert.match(src('components/Room.jsx'), /if \(!snap\.hasNewer && Date\.now\(\) - upEditWait\.current < 10_000\) \{ upEditWait\.current = 0; upEdit\(\); \}/);
  assert.match(src('components/ThreadPanel.jsx'), /if \(thread\.hasNewer\) \{ upEditWait\.current = \{ rootId: thread\.rootId, at: Date\.now\(\) \}; page\('latest'\); return true; \}\s*const t = upEditTarget\(replies/);
});

test('글 고치기: 한글 조합 중 Enter·Esc 는 조합에 맡기고, 커서는 처음 열 때만 끝으로, 메뉴로 연 고치기를 끝내면 ⋯ 단추로 포커스', () => {
  const s = src('components/Message.jsx');
  assert.equal((s.match(/if \(e\.nativeEvent\.isComposing \|\| e\.keyCode === 229\) return;/g) || []).length, 4); // 고치기 칸·판정 메모·반영 결과 한 줄·질문 카드의 판정 사유
  assert.match(s, /onFocus=\{\(e\) => \{ pickList\.focus\(\); if \(picker\.open\) picker\.refresh\(e\.target\); if \(placed\.current\) return; placed\.current = true;/);
  assert.match(s, /const hadFocus = !!root\.current\?\.contains\(document\.activeElement\);/);
  assert.match(s, /if \(!fromKey\.current\) \{ if \(hadFocus\) requestAnimationFrame\(\(\) => moreBtn\(\)\?\.focus\(\)\); return; \}/);
});

test('첨부 그림을 못 받으면 그림이 있던 칸 그대로 가운데 ↻ 로 다시 받기', () => {
  const s = src('components/Attach.jsx');
  assert.match(s, /\}, \[f\.id, source, !!pending\]\);/);
  // 받기 전·받은 뒤와 같은 칸(imageBox)이라 대화가 밀리지 않아요. 이름은 말풍선·화면 읽기로
  assert.match(s, /if \(failed\) return <PictureRetry local=\{onThisMac\(source\)\} className=\{`att-loading\$\{box \? ' sized' : ''\}`\} style=\{box\} label="\{name\} 다시 시도" onClick=\{read\} \/>;/);
  assert.match(s, /if \(settled\(failed\)\) return <button className="file-chip"[^\n]*onClick=\{onOpen\}>/, '지워졌거나 볼 수 없는 그림은 ↻ 대신 이름');
  assert.doesNotMatch(s, /att-retry/);
});

test('올리는 중인 첨부는 이름과 취소 단추를 보이고, 취소하면 메모에서 빼고 메인에도 알림', () => {
  const s = src('components/Attach.jsx');
  assert.match(s, /aria-label="\{name\} 올리기 취소" onClick=\{\(\) => attach\.cancelUpload\(u\.uploadId\)\}/);
  assert.match(s, /cancelUpload: \(id\) => \{ if \(draft\?\.cancel\(draftKey, id\)\) source\.cancelDraft\?\.\(id\); \}/);
  const c = src('components/Composer.jsx');
  assert.match(c, /uploads: setUploads, dropped: /);
  assert.match(c, /setUploads\(composerMemo\.uploads\(draftKey\)\);/);
});

test('담당자 목록: 고른 상태를 화면 읽기 프로그램에 알리고, 한도로 꺼진 사람에게 까닭을 보임', () => {
  assert.match(src('ui.jsx'), /role=\{checked === undefined \? 'menuitem' : radio \? 'menuitemradio' : 'menuitemcheckbox'\} aria-checked=\{checked === undefined \? undefined : !!checked\}/);
  assert.match(src('components/TargetMenu.jsx'), /full\(m\) \? '최대 \{n\}명'/);
});

test('고치기·지우기는 응답으로 받은 글을 바로 반영하고, 고친 글의 전체 멘션 여부를 함께 보냄', () => {
  const s = src('App.jsx');
  assert.match(s, /const applyUpdated = \(rid, id, message\) => \{/);
  assert.match(s, /applyRoomEvent\(s, 'message\.updated', message\)/);
  // 전체 멘션·부른 사람·AI 는 lib/mentionPick.js editRequest 가 정합니다(1:1 대화면 전체 멘션을 끔, 시험: test/mentionPick.test.mjs).
  assert.match(s, /editRequest\(m, body, picks, snapRef\.current\?\.room\?\.kind === 'dm'\)/);
  assert.match(s, /onApply=\{\(message\) => applyUpdated\(roomId, overlay\.m\.id, message\)\}/); // 지우기는 dialogs/DeleteMessageDialog.jsx
  const content = readFileSync(new URL('../core/content.mjs', import.meta.url), 'utf8');
  assert.match(content, /typeof b\.mentionAll === 'boolean' \? \{ mentionAll: b\.mentionAll \} : \{\}/);
});

test('홈: 현재 탭은 닫기 단추까지 보이게 묶음째 스크롤하고, 창 폭이 바뀌어도 다시 맞춤', () => {
  const s = src('components/SessionDesk.jsx');
  // 채팅 탭 줄과 같은 넘침 처리: 묶음(닫기 단추까지)째, 끝 흐림 16px 만큼 더 굴림
  assert.match(s, /const currentTab = \(\) => document\.getElementById\(`desk-tab-\$\{selected\}`\)\?\.closest\('\.desk-tab-group'\);/);
  assert.match(s, /revealTab\(tabBar\.current, currentTab\(\)\)/);
  assert.match(src('lib/edgeFade.js'), /bar\.scrollLeft = right \+ pad - bar\.clientWidth;/); // 값 시험: test/edgeFade.test.mjs
  // 새 탭(터미널 등)이 고른 뒤에 탭 목록에 붙어 탭 줄 밖에 숨던 문제로, 탭 수가 바뀔 때도 다시 맞추고 그린 다음 틀에서 한 번 더 맞춥니다.
  // 폭이 바뀔 때는 배치가 끝난 뒤(watchTabRoom)에 맞춰요.
  assert.match(s, /\[desk\.visible, selected, selectedIndex, tabs\.length\]/);
  assert.match(s, /const frame = requestAnimationFrame\(\(\) => reveal\.current\?\.\(\)\);/);
  assert.match(s, /watchTabRoom\(el, \(\) => reveal\.current\?\.\(\)\)/);
});

test('채널 머리의 단계 칩은 번호만 남아도 번호·∨ 가 칩 안에 들어감', () => {
  assert.match(src('styles.css'), /\.stage-chip:not\(:has\(\.stage-label\)\) \{ flex: none; \}/);
});

test('대화 정보: 겹쳐 열리는 좁은 칸에서는 기억한 열림으로 저절로 겹쳐 뜨지 않고 누른 칸에서만 열며, Esc·대화 쪽 누르기로 닫음', () => {
  const s = src('components/SessionInfo.jsx');
  assert.match(s, /export function useInfoPane\(key, mode = 'dock', active = true, onOpen = null\)/);
  // 2026-12: 겹쳐 뜨는 칸에서 눌러도 기억값을 함께 바꿔요(칸 최소 너비에 정보 칸이 더해져 칸이 넓어질 수 있으면 곧 나란히, Home paneMin)
  assert.match(s, /if \(overlay\) \{ const next = e\.type === 'section' \|\| !peek; setPeek\(next\); setOpen\(next\); writeInfoOpen\(localStorage, next\); return; \}/);
  assert.match(s, /return \[overlay \? peek : open \|\| peek, \(\) => toggleInfoPane\(key\)\];/);
  assert.match(s, /useEscape\(\(\) => onClose\?\.\(\), mode === 'overlay' && !!onClose && escActive, 0\);/); // 칸 안의 말풍선·메뉴가 먼저 닫히게 Esc 순서에 넣음
  assert.match(s, /useEffect\(\(\) => \{ setPeek\(false\); \}, \[key\]\);/); // 창 폭이 바뀌어도 잠깐 연 것은 그대로, 대화를 바꿀 때만 닫음
  assert.match(s, /const next = e\.type === 'section' \|\| !\(open \|\| peek\);/);
  const h = src('components/Home.jsx');

  // 창 바깥 누르기 전수 점검(2026-11-29): 칸에서 연 메뉴가 떠 있으면 대화 쪽 누르기는 메뉴만 닫고 칸은 그대로 둡니다(menuDismissedBy).
  assert.match(h, /onMouseDownCapture=\{infoOpen && infoMode === 'overlay' \? \(e\) => \{ if \(!menuDismissedBy\(e\.nativeEvent\)\) toggleInfo\(\); \} : undefined\}/);
  assert.match(h, /onClose=\{closeInfo\} escActive=\{focused && !obscured\}/); // 보이는(고른) 칸만 Esc 를 받음
  assert.match(h, /useInfoPane\(skey, infoMode, focused, onInfoOpen\)/);
  assert.match(s, /useEffect\(\(\) => \{ if \(!active && overlay\) setPeek\(false\); \}, \[active, overlay\]\);/);
});

// 연결한 모델의 파일 고르기 검사·끊긴 동안의 모델 상태 고침은 그 모델을 없애며 뺐어요. 남은 확인만 둡니다.
test('검토 뒤 보강: 서버를 바꾸면 이전 서버의 가입 정책과 대기 정보를 지워요', () => {
  assert.match(src('components/Auth.jsx'), /setError\(null\);\s*setSignupPolicy\(null\);\s*setWaitInfo\(null\);/);
});

test('채널 목록 순서는 안내 줄이 아닌 마지막 메시지 시각(activeAt, 서버와 같은 규칙)으로 정함', () => {
  const s = src('lib/roomListEvents.js');
  assert.match(s, /export const recentAt = \(r\) => String\(r\.activeAt \?\? r\.updatedAt \?\? ''\);/);
  assert.match(s, /\.\.\.\(bumpsRoom\(data\.kind\) && r\.activeAt !== undefined \? \{ activeAt: data\.createdAt \} : \{\}\),/);
  const server = readFileSync(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  assert.match(server, /ORDER BY CASE WHEN r\.archived = 1 THEN r\.updated_at END DESC, active_at DESC, r\.id DESC`;/);
});

test('3차 검토 보강: 사진은 저장 중 다시 바꾸면 남기고, 링크를 모두 지우면 채널 정보 제목으로 포커스, 답글 메타만 바뀌면 다시 모으지 않음, 채널 터미널은 직접 고른 폴더만 이어받음', () => {
  assert.match(src('dialogs/Settings.jsx'), /setPhoto\(\(p\) => \(p === sentPhoto \? undefined : p\)\);/);
  const link = src('components/RoomLink.jsx');
  assert.match(link, /panel\.current\.querySelector\('\.panel-title h2'\)/);
  assert.match(link, /const tab = title && !title\.getClientRects\(\)\.length && title\.closest\('\.pane'\)\?\.querySelector\('\.compact-pane-switch \[aria-selected="true"\]'\);[^\n]*\n\s*if \(tab\) tab\.focus\(\);/, '제목이 숨겨지고 탭이 대신하면 그 탭으로');
  assert.match(src('lib/roomCache.js'), /const mark = data\.deleted \? 'deleted' : data\.editedAt \|\| '';/);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(!cwd && previous\?\.launch\?\.picked && mode !== 'resume'\) \{ cwd = previous\.launch\.cwd; picked = true; \}/);
  assert.match(main, /if \(picked\) launch\.picked = true;/);
});

test('스레드에서 ↑ 로 고치기를 기다리다 다른 스레드로 옮기면 그쪽 글을 고치기로 열지 않음(검토 15번)', () => {
  const panel = src('components/ThreadPanel.jsx');
  const from = panel.indexOf('const upEditWait = useRef('), to = panel.indexOf('}, [thread.rootId, thread.hasNewer]);', from);
  assert.ok(from > 0 && to > from);
  const run = new Function('thread', 'replies', 'user', 'useRef', 'useEffect', 'setEditReq', 'page', 'upEditTarget', 'roomNow',
    `${panel.slice(from, to)}}, [thread.rootId, thread.hasNewer]); return upEdit;`);
  const make = () => {
    const ref = {}, opened = [];
    let made = false, last = null;
    const render = (thread) => {
      let effect = null;
      const up = run(thread, thread.replies, { id: 7 }, (v) => { if (!made) { ref.current = v; made = true; } return ref; }, (fn, deps) => { if (!last || deps.some((d, i) => d !== last[i])) effect = fn; last = deps; },
        (v) => opened.push(v.id), () => {}, (list) => list.at(-1) || null, () => 0);
      effect?.();
      return up;
    };
    return { render, opened };
  };
  const same = make();
  assert.equal(same.render({ rootId: 1, hasNewer: true, replies: [{ id: 11 }] })(), true);
  assert.deepEqual(same.opened, []);
  same.render({ rootId: 1, hasNewer: false, replies: [{ id: 19 }] });
  assert.deepEqual(same.opened, [19], '같은 스레드의 최신 댓글이 오면 이어서 엶');
  const moved = make();
  moved.render({ rootId: 1, hasNewer: true, replies: [{ id: 11 }] })();
  moved.render({ rootId: 2, hasNewer: false, replies: [{ id: 29 }] });
  moved.render({ rootId: 1, hasNewer: false, replies: [{ id: 19 }] });
  assert.deepEqual(moved.opened, [], '옮긴 뒤에는 어느 쪽도 열지 않음');
});
