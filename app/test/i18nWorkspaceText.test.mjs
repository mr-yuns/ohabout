// core/workspaceText.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어 판(WS_*)은 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import {
  WS_DESK_TEXT, WS_ROOM_TEXT, WS_TEXT, discardAllText, headNotes, leftoverReason, openButtons, openHint, sessionRoomOf, wsDeskText, wsRoomText, wsText,
} from '../core/workspaceText.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (s, what) => assert.ok(!HANGUL.test(s), `${what}: ${s}`);

test('영어: 작업 공간 글에는 한글이 없어요', () => {
  const w = wsText(en);
  assert.equal(w.openButton, 'Open work area');
  assert.equal(w.openedBranch('feat/x'), 'Opened the work area: feat/x');
  assert.equal(w.hidden(['a.txt', 'b.txt']), 'Hidden in the original repository: "a.txt", "b.txt"');
  for (const k of Object.keys(WS_TEXT)) noHangul(typeof w[k] === 'function' ? w[k](k === 'hidden' ? ['x'] : 'x') : w[k], k);
  const r = wsRoomText(en);
  assert.equal(r.noneTitle(false), 'No work area in this channel');
  assert.equal(r.folderAsk('docs', true), 'Connect the "docs" folder as the working folder of this direct message?');
  for (const k of Object.keys(r)) noHangul(r[k]('x', false), k);
  const d = wsDeskText(en);
  assert.equal(d.place({ title: 'dev', dm: false }), 'Work area of the "dev" channel');
  assert.equal(d.place({}), 'Work area elsewhere');
  for (const k of Object.keys(d)) noHangul(typeof d[k] === 'function' ? d[k]({ title: 'dev', dm: false }, 'y') : d[k], k);
});

test('영어: 열기 단추·안내·남은 폴더·모두 지우기 결과', () => {
  assert.deepEqual(openButtons({ carry: true }, en).map((b) => b.label), ['Continue in work area', 'Open new work area']);
  noHangul(openHint({ carry: false }, {}, en), 'openHint');
  assert.deepEqual(headNotes({ elsewhere: 'Studio' }, false, en).map((n) => n.text), ["The work area of this channel is also open on another Mac (Studio). End it on the Mac you don't use."]);
  assert.deepEqual(leftoverReason({ kind: 'orphan', why: { dirty: 2, ignored: 1 } }, en), ['2 uncommitted changes', '1 file kept out of the repository']);
  const failed = [1, 2, 3, 4].map((i) => ({ name: `w${i}`, why: '' }));
  const out = discardAllText({ closed: 1, failed }, en);
  noHangul(out.text, 'discardAll');
  assert.match(out.text, /"w1": The reason is unknown\./);
  assert.match(out.text, / and 1 more$/);
});

test('한국어: 기본 판(WS_*)은 옛 글 그대로', () => {
  assert.equal(WS_TEXT.openButton, '작업 공간 열기');
  assert.equal(WS_TEXT.hidden(['a']), '원래 저장소에서 숨긴 파일: ‘a’');
  assert.equal(WS_TEXT.otherMac('스튜디오'), '작업 공간이 다른 Mac(스튜디오)에 열려 있어요. 그 Mac에서 끝낸 뒤 열어 주세요.');
  assert.equal(WS_ROOM_TEXT.noneTitle(false), '이 채널에는 작업 공간이 없어요');
  assert.equal(WS_DESK_TEXT.place({ title: '개발', dm: false }), '‘개발’ 채널의 작업 공간');
  assert.equal(sessionRoomOf({}), '다른 곳의');
});
