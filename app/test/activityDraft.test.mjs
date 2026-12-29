import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseActivityDraft } from '../src/lib/activityDraft.js';
import { immediateActivityRequest } from '../core/activityRequest.mjs';

const proposal = value => '초안을 준비했어요.\n\n```ohabout-activity\n' + JSON.stringify(value) + '\n```';

test('AI 투표와 사다리 초안은 확인 양식에 쓰는 필드만 돌려준다', () => {
  assert.deepEqual(parseActivityDraft(proposal({ kind: 'poll', question: '회식 날짜', options: ['수요일', '금요일'], roomId: 88, autoPost: true })), {
    text: '초안을 준비했어요.', kind: 'poll', draft: { question: '회식 날짜', options: ['수요일', '금요일'] },
  });
  assert.deepEqual(parseActivityDraft(proposal({ kind: 'ladder', title: '순서', players: ['가', '나'], results: ['먼저', '나중'], rungs: [[0, 0]] })).draft,
    { title: '순서', players: ['가', '나'], results: ['먼저', '나중'] });
});

test('형식·중복·길이가 맞지 않거나 여러 제안을 섞으면 게시 양식을 열지 않는다', () => {
  assert.equal(parseActivityDraft(proposal({ kind: 'poll', question: '중복', options: ['같음', '같음'] })).invalid, true);
  assert.equal(parseActivityDraft(proposal({ kind: 'poll', question: '숫자', options: [1, 2] })).invalid, true);
  assert.equal(parseActivityDraft(proposal({ kind: 'pinball' })).invalid, true);
  const repeated = parseActivityDraft([proposal({ kind: 'poll', question: '하나', options: ['예', '아니요'] }), proposal({ kind: 'poll', question: '둘', options: ['가', '나'] })].join('\n'));
  assert.equal(repeated.invalid, true);
  assert.doesNotMatch(repeated.text, /ohabout-activity|options/);
});

test('즉시 생성은 사용자의 원문에 적힌 질문과 선택지를 사용하고 AI 제안은 별도로 검토한다', () => {
  assert.deepEqual(immediateActivityRequest('투표 만들기: 점심 시간 | 1시 | 2시'), { poll: { question: '점심 시간', options: ['1시', '2시'] } });
  assert.deepEqual(immediateActivityRequest('투표를 바로 만들어 주세요\n질문: 점심 시간\n선택지: 1시, 2시'), { poll: { question: '점심 시간', options: ['1시', '2시'] } });
  assert.equal(immediateActivityRequest('내일 점심 투표를 바로 만들어 주세요.'), null);
  assert.equal(immediateActivityRequest('투표 만들기: 점심 시간 | 1시 | 1시'), null);
  const game = immediateActivityRequest('사다리 만들기: 발표 순서 | 가, 나 | 먼저, 나중');
  assert.deepEqual(game.ladder.players, ['가', '나']);
  assert.deepEqual(game.ladder.results.slice().sort(), ['나중', '먼저']);
  assert.equal(parseActivityDraft('초안\n```ohabout-activity\n{"kind":"poll"}').text, '초안');
});

test('AI가 모두 정해졌다고 표시한 제안(ready)만 ready로 읽고, 나머지는 미리보기로 둔다', () => {
  const coffee = parseActivityDraft('커피 사다리를 올릴게요.\n```ohabout-activity\n' + JSON.stringify({ kind: 'ladder', title: '커피쓰기', players: ['가', '나', '다'], results: ['커피쓰기', '통과', '통과'], ready: true }) + '\n```');
  assert.deepEqual(coffee, { text: '커피 사다리를 올릴게요.', kind: 'ladder', draft: { title: '커피쓰기', players: ['가', '나', '다'], results: ['커피쓰기', '통과', '통과'] }, ready: true });
  assert.equal(parseActivityDraft(proposal({ kind: 'poll', question: '점심', options: ['국밥', '피자'], ready: true })).ready, true);
  // 문자열 "true"·ready 없음은 바로 올리지 않습니다.
  assert.equal(parseActivityDraft(proposal({ kind: 'poll', question: '점심', options: ['국밥', '피자'], ready: 'true' })).ready, undefined);
  assert.equal(parseActivityDraft(proposal({ kind: 'poll', question: '점심', options: ['국밥', '피자'] })).ready, undefined);
  // ready여도 모양이 틀리면(결과가 모두 같음) 제안으로도 쓰지 않습니다.
  const same = parseActivityDraft(proposal({ kind: 'ladder', players: ['가', '나'], results: ['통과', '통과'], ready: true }));
  assert.equal(same.kind, null);
  assert.equal(same.ready, undefined);
});

test('화면용 activityDraft.js는 core의 같은 파서를 다시 내보낸다(메인 프로세스와 같은 규칙)', async () => {
  const core = await import('../core/activityRequest.mjs');
  assert.equal(parseActivityDraft, core.parseActivityDraft);
});

test('프롬프트 규칙은 사용자가 모두 정한 요청에만 ready를 붙이고, 당첨자와 참가자만 말하면 나머지를 통과로 채운다', async () => {
  const { ACTIVITY_RULE, NO_ACTIVITY_RULE, SYSTEM_RULES, CHAT_SYSTEM_RULES } = await import('../electron/prompts.mjs');
  assert.match(ACTIVITY_RULE, /"ready":true/);
  assert.match(ACTIVITY_RULE, /나머지 참가자에게는 "통과"/);
  assert.match(ACTIVITY_RULE, /ready를 넣지 않습니다/);
  // 의도 바뀜: 블록 규칙은 투표·사다리를 실제로 올릴 수 있는 내 AI 창(CHAT_SYSTEM_RULES)에만 두고,
  // 질문 조사·판정·작업 흐름·요약이 함께 쓰는 SYSTEM_RULES 에는 "규칙이 따로 오지 않으면 블록을 쓰지 않는다"(NO_ACTIVITY_RULE)를 둡니다.
  assert.ok(CHAT_SYSTEM_RULES.includes(ACTIVITY_RULE) && !SYSTEM_RULES.includes(ACTIVITY_RULE) && SYSTEM_RULES.includes(NO_ACTIVITY_RULE));
  // 규칙의 예시 블록은 실제 파서로 ready 사다리가 됩니다.
  const example = ACTIVITY_RULE.match(/→ (\{.*?"ready":true\})/)[1];
  const parsed = parseActivityDraft('```ohabout-activity\n' + example + '\n```');
  assert.equal(parsed.kind, 'ladder');
  assert.equal(parsed.ready, true);
});
