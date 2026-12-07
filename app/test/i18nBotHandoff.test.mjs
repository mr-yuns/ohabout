// core/botHandoff.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어 판(HANDOFF_*)은 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { HANDOFF_ROOM_TEXT, HANDOFF_TEXT, handoffCard, handoffErrorText, handoffRoomText, handoffRowView, handoffText } from '../core/botHandoff.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (s, what) => assert.ok(!HANGUL.test(s), `${what}: ${s}`);

test('영어: 넘기기 카드의 글·단추·안내', () => {
  const card = handoffCard({ state: 'ask', title: 'Fix login', summary: 'Fix the login bug' }, { mine: true, byOther: false, room: false }, en);
  assert.equal(card.head, 'Hand off to the work area?');
  assert.deepEqual(card.buttons.map((b) => b.label), ['Hand off', 'No']);
  assert.equal(card.hint, 'If you hand it off, my work area starts on this request. The result stays in the work area, and it only shows up in the channel after you select [Share to channel].');
  const other = handoffCard({ state: 'ask', title: 'Fix login', open: true }, { mine: false, owner: '', room: true }, en);
  assert.equal(other.head, 'Open a work area in this direct message?');
  assert.equal(other.status, 'Waiting for the bot owner to decide whether to open the work area.');
  for (const v of [card.head, card.hint, other.head, other.status]) noHangul(v, 'card');
});

test('영어: 오류·내 줄 상태·글 전체에 한글이 없음', () => {
  assert.equal(handoffErrorText({ code: 'handoff_done' }, en), 'The result of this request was already shared.');
  assert.equal(handoffRowView({ state: 'gate' }, {}, en).text, 'It has to go through a confirmation card before it runs.');
  const w = handoffText(en);
  for (const k of Object.keys(HANDOFF_TEXT)) noHangul(typeof w[k] === 'function' ? w[k]('x') : w[k], k);
  const r = handoffRoomText(en);
  for (const k of Object.keys(r)) noHangul(r[k](true), k);
  assert.equal(r.posted(false), 'Shared to the channel.');
  assert.equal(w.secretFound('API key'), "It looks like it contains a secret, so it wasn't shared (API key). Edit it and share again.");
});

test('한국어: 기본 판은 옛 글 그대로', () => {
  assert.equal(HANDOFF_TEXT.waitOwner(''), '봇 주인님이 넘길지 정하기를 기다려요.');
  assert.equal(HANDOFF_TEXT.entryFrom('나주인'), '나주인님의 요청');
  assert.equal(HANDOFF_TEXT.secretFound('토큰'), '비밀값처럼 보이는 글이 있어 공유하지 않았어요(토큰). 수정한 뒤 다시 공유해 주세요.');
  assert.equal(HANDOFF_ROOM_TEXT.openTitle(false), '이 채널에서 작업 공간을 열까요?');
  assert.equal(HANDOFF_ROOM_TEXT.mineHint(true), '넘기면 내 작업 공간에서 이 요청으로 작업을 시작해요. 결과는 작업 공간에 남고, [다이렉트 메시지에 공유]를 눌러야 다이렉트 메시지에 보여요.');
});
