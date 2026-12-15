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
  assert.match(app, /const hereApprovals = approvalsHere\(waitingApprovals, stripHere\);\n\s+const approvalStrip = hereApprovals\.length > 0 \?/);
  assert.match(app, /onClick=\{\(\) => viewRequest\(hereApprovals\[0\]\)\}/);
});

test('r3: 공지는 머리 칩 없이 공지 줄 하나(공지가 있으면 늘 보임), 미리보기 칸에도 공지 칩 없음', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /const showBar = notices\.length > 0;/);
  assert.doesNotMatch(room, /noticeChip|notice-chip|noticeOpen|foldNotice|onShowNotice|NewDot/);
  const preview = read('components/ChatPreview.jsx');
  assert.doesNotMatch(preview, /noticeChip|loadFolded|prefScope/);
  assert.doesNotMatch(read('shell.css'), /\.notice-chip|\.head-chip/);
});

test('r3: 진행 단계 칩과 할 일 칩을 하나로("④ 구현 · 3/5"): 진행 줄이 접혀 있을 때만 상태 점·할 일 수가 칩에 붙어요', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /const flowFolded = !!flowLine && !flowLine\.cta && !flowLine\.cta2 && !\(flowLine\.checks > 0\);/);
  assert.match(room, /\{flowLine && !flowFolded && <FlowBar /);
  assert.match(room, /flowLine=\{flowFolded \? flowLine : null\}/);
  const header = room.slice(room.indexOf('export function RoomHeader('), room.indexOf('// 머리 줄 제목 아래 한 줄'));
  assert.match(header, /<span className="stage-n">\{stage\.n\}<\/span>\{fit\.stageLabel && <span className="stage-label">/);
  assert.match(header, /\{fit\.count && flowLine\?\.counts\?\.total > 0 && <span className="stage-count">\{`\$\{flowLine\.counts\.done\}\/\$\{flowLine\.counts\.total\}`\}<\/span>\}/);
  assert.doesNotMatch(header, /flow-chip|flowChip/);
  // 누르면 메뉴 맨 위 [진행 단계 보기](옆 칸 진행 단계), 단계 바꾸기는 그 메뉴 그대로
  assert.match(header, /<MenuItem icon=\{<Icon\.Layers size=\{16\} \/>\} onClick=\{\(\) => \{ setStageMenu\(null\); onFlowOpen\(\); \}\}>\{t\('chat\.room\.viewStages'\)\}/);
  assert.match(read('styles.css'), /\.stage-chip \.stage-count \{/);
});
