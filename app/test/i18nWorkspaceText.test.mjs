// core/workspaceText.mjs 의 화면 글을 보는 사람의 언어로(Task 4.4a): 영어는 한글이 섞이지 않고, 한국어 판(WS_*)은 옛 글 그대로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import {
  WS_DESK_TEXT, WS_ROOM_TEXT, WS_TEXT, discardAllText, headNotes, leftoverReason, openButtons, openHint, openedText, sessionRoomOf, wsDeskText, wsRoomText, wsText,
} from '../core/workspaceText.mjs';

const en = createI18n('en').t;
const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const noHangul = (s, what) => assert.ok(!HANGUL.test(s), `${what}: ${s}`);

test('영어: 작업 공간 글에는 한글이 없어요', () => {
  const w = wsText(en);
  assert.equal(w.openButton, 'Open work area');
  assert.equal(w.openedBranch('feat/x'), 'Opened the work area. It works on this branch: feat/x');
  assert.equal(w.hidden(['a.txt', 'b.txt']), 'The following files are hidden from the original repository: "a.txt", "b.txt". They come back when you close the work area.');
  for (const k of Object.keys(WS_TEXT)) noHangul(typeof w[k] === 'function' ? w[k](k === 'hidden' ? ['x'] : 'x') : w[k], k);
  const r = wsRoomText(en);
  assert.equal(r.noneText(false), "There's no work area in this channel.");
  assert.equal(r.folderAsk('docs', true), 'Connect the "docs" folder as the work folder of this direct message?');
  for (const k of Object.keys(r)) noHangul(r[k]('x', false), k);
  const d = wsDeskText(en);
  assert.equal(d.place({ title: 'dev', dm: false }), 'Work area of the "dev" channel');
  assert.equal(d.place({}), 'Work area of another place');
  for (const k of Object.keys(d)) noHangul(typeof d[k] === 'function' ? d[k]({ title: 'dev', dm: false }, 'y') : d[k], k);
});

test('영어: 열기 단추·안내·남은 폴더·모두 지우기 결과', () => {
  assert.deepEqual(openButtons({ carry: true }, en).map((b) => b.label), ['Continue by opening work area', 'Open new work area']);
  noHangul(openHint({ carry: false }, {}, en), 'openHint');
  assert.equal(openedText({ mode: 'worktree', branch: 'b' }, en), 'Opened the work area. It works on this branch: b');
  assert.deepEqual(headNotes({ elsewhere: 'Studio' }, false, en).map((n) => n.text), ['The work area of this channel is also open on another Mac (Studio). Close it on one of them so only one Mac uses it.']);
  assert.deepEqual(leftoverReason({ kind: 'orphan', why: { dirty: 2, ignored: 1 } }, en), ['No channel or direct message', '2 uncommitted changes', '1 files ignored by git']);
  const failed = [1, 2, 3, 4].map((i) => ({ name: `w${i}`, why: '' }));
  const out = discardAllText({ closed: 1, failed }, en);
  noHangul(out.text, 'discardAll');
  assert.match(out.text, /"w1": The reason is unknown\./);
  assert.match(out.text, / and 1 more$/);
});

test('한국어: 기본 판(WS_*)은 옛 글 그대로', () => {
  assert.equal(WS_TEXT.openButton, '작업 공간 열기');
  assert.equal(WS_TEXT.hidden(['a']), '원래 저장소에서 다음 파일을 숨기고 있어요: ‘a’. 작업 공간을 닫으면 풀려요.');
  assert.equal(WS_TEXT.otherMac('스튜디오'), '작업 공간이 다른 Mac(스튜디오)에 열려 있어요. 그 Mac에서 닫은 뒤 열어 주세요.');
  assert.equal(WS_ROOM_TEXT.noneText(false), '이 채널에는 작업 공간이 없어요.');
  assert.equal(WS_ROOM_TEXT.introText(true), '실행은 내 Mac 이 하고, 묻고 받은 것은 작업 공간 기록에만 남아요. 다이렉트 메시지에는 올라가지 않아요.');
  assert.equal(WS_DESK_TEXT.place({ title: '개발', dm: false }), '‘개발’ 채널의 작업 공간');
  assert.equal(sessionRoomOf({}), '다른 곳의');
});
