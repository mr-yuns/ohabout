// 글라스 개편 2단계 · 채널 방(design/glass-redesign MacChannel, 점검 M-03·M-04).
// 공지·진행 줄은 할 일이 없으면 머리 칩으로 접히고(메시지 칸이 넓어짐), 승인 띠는 지금 보는 방과 관련된 요청이 있을 때만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalsHere } from '../src/lib/aiParts.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('승인 띠: 지금 방의 요청과 방이 없는 요청만, 다른 방 요청은 띄우지 않음', () => {
  const list = [{ id: 1, roomId: 7 }, { id: 2, roomId: 9 }, { id: 3 }, { id: 4, roomId: 'solo:claude:a' }];
  assert.deepEqual(approvalsHere(list, 7).map((a) => a.id), [1, 3]);
  assert.deepEqual(approvalsHere(list, 'solo:claude:a').map((a) => a.id), [3, 4]);
  assert.deepEqual(approvalsHere(list, 12).map((a) => a.id), [3]);
  assert.deepEqual(approvalsHere(null, 7), []);
  const app = read('App.jsx');
  // 에이전트 세션 안(homeShown)에는 띠가 없어요(설계 agent-activity D3): 그 세션의 요청은 입력칸 위 승인 칸이 보여요. 옆에 나눠 연 대화의 요청만 띠로(MA5b-35).
  assert.match(app, /const hereApprovals = homeShown \? waitingApprovals\.filter\(\(a\) => previewRooms\.includes\(a\.roomId\)\) : approvalsHere\(waitingApprovals, stripHere, previewRooms\);\n\s+const approvalStrip = hereApprovals\.length > 0 \?/);
  assert.deepEqual(approvalsHere(list, 7, [9]).map((a) => a.id), [1, 2, 3], '나눠 연 칸의 요청도');
  assert.match(app, /onClick=\{\(\) => viewRequest\(hereApprovals\[0\]\)\}/);
});

test('r3: 공지 줄은 기본으로 보이고, [나만 접기]로 접으면 머리에 공지 칩(확성기 + 수)만, 칩을 누르면 다시 펼침', () => {
  const room = read('components/Room.jsx');
  // 접은 기록은 예전처럼 채널마다 이 Mac 에(lib/notice.js loadFolded·saveFolded), 새 공지가 고정되면 다시 보임(isNoticeFolded)
  assert.match(room, /const \[foldedId, setFoldedId\] = useState\(\(\) => loadFolded\(prefScope\)\);/);
  assert.match(room, /const noticeFolded = isNoticeFolded\(notices, foldedId\);/);
  assert.match(room, /const foldNotice = \(\) => \{ const id = notices\[0\]\?\.messageId \?\? null; saveFolded\(prefScope, id\); setFoldedId\(id\); \};/);
  assert.match(room, /const showNotice = \(\) => \{ saveFolded\(prefScope, null\); setFoldedId\(null\); \};/);
  assert.match(room, /const showBar = notices\.length > 0 && !noticeFolded;/);
  // 칩은 접었을 때만(공지가 없거나 펼쳐 있으면 없음)
  assert.match(room, /noticeCount=\{noticeFolded \? notices\.length : 0\} onShowNotice=\{showNotice\}/);
  assert.match(room, /\{noticeCount > 0 && onShowNotice && fit\.notice && \(\n\s*<button type="button" className="notice-chip" aria-label=\{t\('chat\.room\.showNotice'\)\}[^\n]*onClick=\{onShowNotice\}>\n\s*<Icon\.Megaphone size=\{13\} \/><span>\{num\(noticeCount\)\}<\/span>/);
  assert.match(room, /onFold=\{foldNotice\} \/>\}/);
  assert.doesNotMatch(room, /noticeChipFor|NewDot/);
  const preview = read('components/ChatPreview.jsx');
  // 분할 화면 미리보기 칸은 실제 대화와 같은 모습이라 접은 기록을 읽기만 하고(공지 줄·칩이 같게) 바꾸지는 않음
  assert.match(preview, /const noticeFolded = isNoticeFolded\(notices, prefScope \? loadFolded\(prefScope\) : null\);/);
  assert.doesNotMatch(preview, /noticeChip|saveFolded/);
  assert.match(read('styles.css'), /\.notice-chip \{ flex: none; display: inline-flex;/);
});

test('r3: 진행 단계 칩과 할 일 칩을 하나로("④ 구현 · 할 일 3/5", 진행 줄과 같은 말): 진행 줄이 접혀 있을 때만 상태 점·할 일 수가 칩에 붙어요', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /const flowFolded = !!flowLine && !flowLine\.cta && !flowLine\.cta2 && !\(flowLine\.checks > 0\);/);
  assert.match(room, /\{flowLine && !flowFolded && <FlowBar /);
  assert.match(room, /flowLine=\{flowFolded \? flowLine : null\}/);
  const header = room.slice(room.indexOf('export function RoomHeader('), room.indexOf('// 머리 줄 제목 아래 한 줄'));
  assert.match(header, /\{chipN && <span className="stage-n">\{stage\.n\}<\/span>\}\{fit\.stageLabel && <span className="stage-label">/);
  assert.match(header, /\{chipWork && <span className="stage-count">\{chipWork\}<\/span>\}/);
  assert.doesNotMatch(header, /flow-chip|flowChip/);
  // 누르면 메뉴 맨 위 [진행 단계 보기](옆 칸 진행 단계), 단계 바꾸기는 그 메뉴 그대로
  assert.match(header, /<MenuItem icon=\{<Icon\.Layers size=\{16\} \/>\} onClick=\{\(\) => \{ setStageMenu\(null\); onFlowOpen\(\); \}\}>\{t\('chat\.room\.viewStages'\)\}/);
  assert.match(read('styles.css'), /\.stage-chip \.stage-count \{/);
});
