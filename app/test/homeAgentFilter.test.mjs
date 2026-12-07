// 홈 목록: 전체 대화를 보고 에이전트(Claude·Codex)별로 거르거나 묶습니다.
// (예전 homeLlmPick.test.mjs 에서 연결한 모델 고르기 시험을 빼고 이 시험만 남겼어요. API 키로 연결한 모델은 없앴습니다.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('홈 목록에서 전체 대화를 보고 연결별로 거르거나 묶는다', () => {
  const home = src('src/components/Home.jsx');
  assert.match(home, /aria-label="에이전트 필터"/);
  // 보기(최근순·에이전트별·폴더별)는 머리의 '정렬과 보기'(대화 목록과 같은 자리·아이콘, components/ListHead.jsx)
  assert.match(home, /<Select value=\{historyView\} aria-label="정렬과 보기"/);
  assert.match(home, /agentHistoryItems\(filtered/);
  // 필터 목록은 연결한 Claude·Codex 와 목록에 있는 대화의 에이전트로만 만듭니다(API 공급자 목록은 없음).
  assert.doesNotMatch(home, /check\?\.llm/);
  // 필터는 에이전트 칩(고른 칩만 이름·작업 수가 펼쳐짐)과 모든 에이전트 보기 메뉴(앱 공통 Select, 브라우저 기본 select 아님).
  assert.match(home, /<div className="solo-strip" role="group" aria-label="에이전트 필터">/);
  assert.match(home, /<Select variant="quiet" size="sm" aria-label="모든 에이전트 보기"/);
  assert.doesNotMatch(home.slice(home.indexOf('className="solo-strip"'), home.indexOf('className="solo-strip"') + 3500), /<select/);
});
