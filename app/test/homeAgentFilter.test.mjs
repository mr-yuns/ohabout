// 홈 목록: 전체 대화를 보고 에이전트(Claude·Codex)별로 거르거나 묶습니다.
// (예전 homeLlmPick.test.mjs 에서 연결한 모델 고르기 시험을 빼고 이 시험만 남겼어요. API 키로 연결한 모델은 없앴습니다.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('홈 목록에서 전체 대화를 보고 연결별로 거르거나 묶는다', () => {
  const home = src('src/components/Home.jsx');
  assert.match(home, /aria-label="에이전트 필터"/);
  // 보기(최근순·에이전트별·폴더별)는 머리의 '정렬과 보기'(대화 목록과 같은 자리·아이콘, components/ListHead.jsx)
  assert.match(home, /<Select value=\{historyView\} aria-label="정렬과 보기"/);
  assert.match(home, /agentHistoryItems\(filtered/);
  // 필터 목록은 연결한 Claude·Codex 와 목록에 있는 대화의 에이전트로만 만듭니다(API 공급자 목록은 없음).
  assert.doesNotMatch(home, /check\?\.llm/);
  // 두 필터는 앱 공통 고르기 칸(Select)의 테두리 없는 칩 모양으로 목록 바탕에 스며듭니다(브라우저 기본 select 아님).
  assert.match(home, /<Select variant="quiet" size="sm" aria-label="에이전트 필터"/);
  assert.doesNotMatch(home.slice(home.indexOf('solo-history-controls'), home.indexOf('solo-history-controls') + 2000), /<select/);
});
