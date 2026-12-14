// Mac 셸·홈·막대·알림 화면 정리(WP1, U-013~U-027): 소스에서 연결이 지켜지는지 봐요. 계산은 각 lib 시험에서.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('U-013: 홈 보드·알림 목록(종 판·알림 목록 화면)·내 차례·북마크·스레드 창이 맨 위 당기기로 새로 읽어요', () => {
  for (const file of ['components/HomeBoard.jsx', 'components/AlertsList.jsx', 'dialogs/MyTurnDialog.jsx', 'dialogs/BookmarksDialog.jsx', 'dialogs/ThreadsDialog.jsx']) {
    const s = src(file);
    assert.match(s, /usePullRefresh\(/, `${file}: 당기기 훅`);
    assert.match(s, /<PullRefresh pull=\{pull\} \/>/, `${file}: 당기기 표시`);
  }
  const app = src('App.jsx');
  assert.match(app, /const refreshAlerts = \(\) => Promise\.all\(\[pullTurn\(\), alertThreads\.refresh\(\), reloadAgentUnread\(\)/);
  assert.match(app, /const refreshHome = \(\) => Promise\.all\(\[loadRooms\(\), pullTurn\(\)/);
  assert.match(app, /onRefresh: refreshAlerts/);
  assert.match(app, /onStat=\{boardStat\} onRefresh=\{refreshHome\}/);
  assert.match(app, /<MyTurnDialog [^\n]*onRefresh=\{pullTurn\}/);
  // 홈을 당기면 내 메모도 같이 다시 읽어요
  assert.match(src('components/HomeMemo.jsx'), /addEventListener\(HOME_REFRESH_EVENT, later\)/);
});

test('U-027: 홈 보드의 방 목록 실패 줄은 공용 ErrorLine([다시 시도])', () => {
  const s = src('components/HomeBoard.jsx');
  assert.match(s, /<ErrorLine className="board-error" text=\{t\('nav\.list\.failed'\)\} onRetry=\{onRetryRooms\} \/>/);
  assert.doesNotMatch(s, /link-btn" onClick=\{onRetryRooms\}/);
});
