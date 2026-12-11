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

test('공지 줄은 기본으로 머리 칩으로 접히고 칩을 누르면 펼쳐짐, 새 공지는 칩에 회색 점', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /const \[noticeOpen, setNoticeOpen\] = useState\(false\);/);
  const preview = read('components/ChatPreview.jsx');
  assert.match(preview, /noticeChipFor\(noticeList\(snap\.pins\), loadFolded\(prefScope\)\)/);
  assert.match(preview, /noticeChip=\{noticeChip\}/);
  assert.match(room, /const showBar = notices\.length > 0 && noticeOpen;/);
  assert.match(room, /const showNotice = \(\) => setNoticeOpen\(true\);/);
  assert.match(room, /noticeChip=\{noticeChipFor\(notices, foldedId, noticeOpen\)\}/);
  assert.match(room, /className="head-chip notice-chip"[^>]*onClick=\{onShowNotice\}>/);
  assert.match(room, /\{noticeChip\.unseen && <NewDot \/>\}/);
  // [공지 숨기기]는 접은 기록을 남기고 줄을 닫음
  assert.match(room, /const foldNotice = \(\) => \{ const id = notices\[0\]\?\.messageId \?\? null; saveFolded\(prefScope, id\); setFoldedId\(id\); setNoticeOpen\(false\); \};/);
});

test('진행 줄은 바로 가기 단추·확인할 것이 없을 때만 머리 칩으로 접히고, 칩을 누르면 진행 현황', () => {
  const room = read('components/Room.jsx');
  assert.match(room, /const flowFolded = !!flowLine && !flowLine\.cta && !flowLine\.cta2 && !\(flowLine\.checks > 0\);/);
  assert.match(room, /\{flowLine && !flowFolded && <FlowBar /);
  assert.match(room, /flowChip=\{flowFolded \? \{ line: flowLine, open: !!flowOpen, onToggle: onFlowToggle \} : null\}/);
  assert.match(room, /className=\{`head-chip flow-chip\$\{flowChip\.open \? ' on' : ''\}`\} aria-expanded=\{flowChip\.open\}/);
  const css = read('shell.css');
  assert.match(css, /\.head-chip \{ flex: none; display: inline-flex;/);
});
