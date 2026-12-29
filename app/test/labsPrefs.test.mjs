// 예전 실험실 설정: 북마크·방 별도 창·AI 문장 다듬기는 정식 기능이 되어 스위치가 없고, 대화 간격 줄이기만 설정(compactChat)으로 남음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanPrefs, compactChatOf } from '../electron/ipcGuard.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('옛 실험실 키는 더 받지 않고, 대화 간격 줄이기는 boolean 만 받음', () => {
  assert.deepEqual(cleanPrefs({ labBookmarks: true, labCompact: true, labPopout: true, labRewrite: true, unknown: true }), {});
  assert.deepEqual([cleanPrefs({ compactChat: true }), cleanPrefs({ compactChat: false }), cleanPrefs({ compactChat: 'true' }), cleanPrefs({ compactChat: 1 })], [{ compactChat: true }, { compactChat: false }, {}, {}]);
});

test('대화 간격 줄이기: 새 값을 정하지 않았으면 실험실 때의 값(labCompact)을 이어받고, 정했으면 새 값이 먼저', () => {
  assert.equal(compactChatOf({ labCompact: true }), true);
  assert.equal(compactChatOf({ labCompact: false }), false);
  assert.equal(compactChatOf({}), false);
  assert.equal(compactChatOf(null), false);
  assert.equal(compactChatOf({ labCompact: true, compactChat: false }), false); // 설정에서 끈 뒤에는 옛 값으로 되살아나지 않음
  assert.equal(compactChatOf({ labCompact: false, compactChat: true }), true);
  assert.equal(compactChatOf({ labCompact: 'yes' }), false);
});

test('정식 채택: 화면과 메인 프로세스가 옛 실험실 키를 읽지 않고(저장소에 남아 있어도 무시), 실험실 탭·스타일 파일이 없음', () => {
  const main = read('electron/main.mjs');
  // 메인 프로세스는 옛 키를 걸러 내고 화면에 주지 않음
  assert.match(main, /const \{ labBookmarks, labCompact, labPopout, labRewrite, \.\.\.kept \} = saved;/);
  assert.match(main, /\.\.\.kept, askAiNoticed: personal\.askAiNoticed \|\| '', compactChat: compactChatOf\(saved\)/);
  assert.doesNotMatch(main, /prefsNow\(\)\.lab|\.labBookmarks\b(?! ,)|실험실에서/);
  for (const f of ['src/App.jsx', 'src/dialogs/Settings.jsx', 'src/components/Room.jsx', 'src/components/Composer.jsx', 'src/components/Message.jsx', 'src/components/ThreadPanel.jsx', 'electron/bookmarks.mjs', 'electron/orchestrator.mjs']) {
    assert.doesNotMatch(read(f), /prefs\.lab[A-Z]|lab-compact|lab-popout|실험실/, f);
  }
  const app = read('src/App.jsx');
  assert.match(app, /prefs\.compactChat \? ' compact-chat' : ''/);
  assert.match(app, /rewriteEnabled=\{!!snap\.me && snap\.me\.ai !== 'none'\}/);
  assert.match(app, /onBookmark=\{snap\.me \? \(m, on\) => bookmarkMsg\(/); // 북마크 결과 알림(U-020)
  // 새 창(옛 실험실 별도 창)은 목록 줄 메뉴의 '새 창에서 열기'로(r2: 방 머리 ⋯ 에는 없음)
  assert.match(app, /if \(type === 'newWindow'\) return window\.room\.openRoomWindow\(id\)/);
  assert.throws(() => read('src/labs.css'));
  assert.match(read('src/styles.css'), /\.app\.compact-chat \.msg \{/);
});

test('방 별도 창에서 시작한 확인(폴더 연결 등)은 주 창을 앞으로 가져와 보이게 함', () => {
  assert.match(read('electron/main.mjs'), /if \(\(!dismissable \|\| \(force && !person\)\) && \[\.\.\.roomWindows\.values\(\)\]\.includes\(BrowserWindow\.getFocusedWindow\(\)\)\) showPrimaryWindow\(\);\n    return confirmGate\.ask/);
});
