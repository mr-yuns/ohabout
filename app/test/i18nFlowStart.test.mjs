// core/flowStart.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어 판(FLOW_START_TEXT)은 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, i18nFor } from '../core/i18n/index.mjs';
import {
  FLOW_START_TEXT, FOREIGN_CHOICES, flowStartButtons, flowStartRow, flowStartText, foreignChoices, foreignNotes, foreignRoomLabel, foreignTitleOf, isForeignReview,
  memoryNoticeOf, reviewReasonOf, sharedNoticeOf,
} from '../core/flowStart.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (s, what) => assert.ok(!HANGUL.test(s), `${what}: ${s}`);

test('영어: 확인 카드 제목·설명·단추', () => {
  assert.equal(foreignTitleOf('members', en), "This turn includes other people's messages. Run it with all permissions skipped?");
  assert.equal(foreignTitleOf('external', en), 'This turn includes outside text (links or documents). Run it with all permissions skipped?');
  assert.equal(foreignRoomLabel(true, en), 'Direct message');
  assert.equal(foreignRoomLabel(null, en), 'Place');
  assert.deepEqual(foreignChoices(en).map((c) => c.label), ['Cancel', 'Run', 'Run, asking every time']);
  for (const mode of ['', 'read-only', 'other']) for (const line of foreignNotes(mode, 'external', en)) noHangul(line, mode);
  for (const k of ['members', 'external']) for (const f of [reviewReasonOf, sharedNoticeOf, memoryNoticeOf]) noHangul(f(k, en), k);
});

test('영어: 시작 줄과 단추, 도움말', () => {
  const row = flowStartRow({ incoming: [{ taskId: 1, title: 'Fix build', why: 'answers' }], results: [] }, en);
  assert.equal(row.text, 'A to-do has arrived');
  assert.equal(row.sub, 'The answer you were waiting for has arrived. Select [Start] to continue.');
  assert.deepEqual(flowStartButtons(row, en).map((b) => b.label), ['Start', 'Add instructions']);
  assert.equal(flowStartRow({ running: { kind: 'work', taskId: 2 } }, en).text, '"to-do" is running in the work area');
  const w = flowStartText(en);
  noHangul(w.reviewShareHelp, 'reviewShareHelp');
  noHangul(w.regateFailed('because'), 'regateFailed');
  for (const k of Object.keys(FLOW_START_TEXT)) { const v = w[k]; if (typeof v === 'string') noHangul(v, k); }
});

test('한국어: 기본 판은 옛 글 그대로(메인 프로세스와 같은 글 맞춰 보기)', () => {
  assert.equal(FLOW_START_TEXT.incomingTitle, '할 일이 왔어요');
  assert.equal(FLOW_START_TEXT.running('배포'), '「배포」 작업 공간에서 하고 있어요');
  assert.equal(FLOW_START_TEXT['foreignAsk_read-only'], '[매번 묻기로 실행]은 이 차례만 읽기 전용으로 돌고, 파일을 고치거나 명령을 실행하려면 물어요. 비밀 파일 읽기와 네트워크는 막아요.');
  assert.equal(foreignTitleOf('external'), '바깥 글(링크·문서)이 들어간 차례예요. 모든 권한 건너뛰기로 실행할까요?');
  assert.equal(isForeignReview(reviewReasonOf('members')), true);
  assert.equal(isForeignReview(reviewReasonOf('external', i18nFor('en').t)), true);
  assert.equal(isForeignReview('다른 글'), false);
  assert.deepEqual(FOREIGN_CHOICES.map((c) => c.label), ['취소', '실행', '매번 묻기로 실행']);
});
