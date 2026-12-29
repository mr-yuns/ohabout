// 공유할 글 다듬기(core/botHandoff.mjs shareText): 앞뒤의 가로줄과 빈 줄만 걷고 가운데 가로줄은 둬요(배포 전 확인 D).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shareText } from '../core/botHandoff.mjs';

test('공유 글: 맨 앞·맨 뒤의 가로줄(---·***·___, 띄어 쓴 것 포함)과 빈 줄을 걷고, 가운데 가로줄과 들여쓰기는 그대로', () => {
  assert.equal(shareText('---\n\n작업 내용을 정리합니다.\n\n**완료한 일**\n\n---\n\n기획 확인\n\n___\n'), '작업 내용을 정리합니다.\n\n**완료한 일**\n\n---\n\n기획 확인');
  assert.equal(shareText('\n * * *\n  ___\n본문\n\n- - -\n'), '본문');
  assert.equal(shareText('\r\n---\r\n본문\r\n'), '본문');
  assert.equal(shareText('- 목록 하나\n- 목록 둘'), '- 목록 하나\n- 목록 둘', '목록은 가로줄이 아님');
  assert.equal(shareText('--\n본문'), '--\n본문', '두 개는 가로줄이 아님');
  assert.equal(shareText('---\n---'), '');
  assert.equal(shareText(null), '');
});

test('공유 글: 편집 칸 기본 글(Mac·폰)과 메인의 올리기가 같은 다듬기를 써요', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('src/components/HandoffParts.jsx'), /setText\(shareText\(activityPlainText\(/);
  assert.match(read('../mobile/src/ui/HandoffCard.jsx'), /const now = text \?\? shareText\(e\.text\);/);
  assert.match(read('electron/orchestrator.mjs'), /const body = shareText\(activityForPost\(shareText\(raw\)\)\.text\)/);
});
