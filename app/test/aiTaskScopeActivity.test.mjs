// 옛 "내 AI에게 맡기기" 카드(3b 읽기 전용)의 화면 연결. 맡기기의 참고 범위·결과 읽기·보내기 시험은 그 길을 없애며(3b 검토 F8) 함께 지웠어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('화면 연결: 옛 맡긴 일 카드(3b 읽기 전용)의 미리보기·읽은 범위, 채널 메시지의 사람 글 미리보기, 맡기기 진입은 없음', () => {
  // 3b: 요청 창(AiTaskDialog)과 메인의 ai:task 진입은 없앴어요(넘기기 카드가 대신함).
  assert.throws(() => src('src/components/AiTaskDialog.jsx'), /ENOENT/);
  const main = src('electron/main.mjs');
  assert.doesNotMatch(main, /handle\('ai:task',|handle\('ai:taskRewrite',|handle\('ai:taskSend',|handle\('ai:taskMode',|orchestrator\.aiTask(?:Send|Rewrite)?\(/);
  // 3b 검토(F8): 맡기기 실행 길과 그 프롬프트 모듈도 없앴어요(옛 항목은 읽기 전용)
  assert.throws(() => src('electron/aiTask.mjs'), /ENOENT/);
  const orch = src('electron/orchestrator.mjs');
  assert.doesNotMatch(orch, /^  (?:async )?(?:aiTask|aiTaskRewrite|aiTaskSend|runTask|doTask|taskContext|taskMode|composerAnchor)\(/m);
  assert.doesNotMatch(src('electron/preload.cjs'), /aiTaskSend|aiTaskMode/);
  const card = src('src/components/AiTaskCard.jsx');
  // 읽기 전용: 미리보기는 올리지 않고(post 없음), 고쳐 보내기·다시 쓰기 단추는 없음
  assert.match(card, /<ActivityPreview key=\{act\.key\} proposal=\{act\} sourceId=\{taskActivitySource\(act\)\} revision=\{0\}[^>]*post=\{null\}/);
  assert.doesNotMatch(card, /window\.room\.(?:aiTaskSend|aiTaskRewrite)\(|<AutoTextarea/);
  // 2026-11 대화 화면 개편: 읽은 범위는 '참고한 대화' 제목 줄에 이어 붙입니다(두 줄 안내를 한 줄로).
  assert.match(card, /\{read && <span className="ai-task-read"/);
  // 예전 결과(본문에 블록이 그대로)도 카드에서 블록 대신 미리보기, 보내기와 같은 번호
  assert.match(src('src/lib/aiTask.js'), /key: taskLegacyKey\(e\.id\)/); // 나누기는 폰 작업 카드와 함께 쓰는 lib/aiTask.js 에
  assert.match(card, /const split = splitTaskBody\(e\);/);
  const message = src('src/components/Message.jsx');
  assert.match(message, /const activityPreview = !m\.deleted && !m\.locked \? parseActivityDraft\(m\.body\) : null;/, '사람 글의 블록도 미리보기로');
  assert.match(message, /post=\{ctx\.canPost && !ctx\.dm && \(m\.authorIsAi \|\| mine\) \?/, '사람 글의 제안은 쓴 사람만 올림');
});
