// Mac 메인 프로세스의 로컬 글(3.3b, 영역 main): 화면에 던지는 오류, 승인 설명, 선택지 이름표.
// 한국어는 옛 글과 한 글자도 다르지 않고, 영어에는 한글이 없어야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLocale, setLocale } from '../core/i18n/index.mjs';
import * as guard from '../electron/ipcGuard.mjs';
import { forcedCommand } from '../electron/serviceBots/extGuard.mjs';
import { CLAUDE_MODES, CODEX_MODES, ACP_MODES, EFFORT_LABEL } from '../electron/aiOptions.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const withLocale = (locale, fn) => { const before = getLocale(); setLocale(locale); try { return fn(); } finally { setLocale(before); } };
const thrown = (fn) => { try { fn(); } catch (e) { return e.message; } return ''; };

const ERRORS = [
  [() => guard.text('x'.repeat(30), 10, 'reason'), '이유가 너무 길어요.', 'The reason is too long.'],
  [() => guard.uuid('zz'), '번호가 맞지 않아요.', "The number isn't valid."],
  [() => guard.idNo('a'), '번호가 맞지 않아요.', "The number isn't valid."],
  [() => guard.fileNo('q'), '파일 번호가 맞지 않아요.', "The file number isn't valid."],
  [() => guard.roomNo('x'), '채널·다이렉트 메시지 번호가 맞지 않아요.', "The channel or direct message number isn't valid."],
];

test('IPC 오류: ko는 옛 글 그대로, en에는 한글이 없다', () => {
  for (const [fn, ko, en] of ERRORS) {
    assert.equal(withLocale('ko', () => thrown(fn)), ko);
    const text = withLocale('en', () => thrown(fn));
    assert.equal(text, en);
    assert.ok(!HANGUL.test(text), text);
  }
});

test('승인 화면의 명령 설명: ko는 옛 글 그대로, en에는 한글이 없다', () => {
  assert.equal(withLocale('ko', () => forcedCommand('git push --force origin main')), 'git push --force(강제 push)');
  assert.equal(withLocale('ko', () => forcedCommand('echo $(ls)')), '판정할 수 없는 명령(명령 치환)');
  for (const cmd of ['git push --force origin main', 'echo $(ls)']) {
    const text = withLocale('en', () => forcedCommand(cmd));
    assert.ok(text && !HANGUL.test(text), text);
  }
});

test('선택지 이름표: en에는 한글이 없고 ko는 옛 글 그대로다', () => {
  const all = () => [...CLAUDE_MODES, ...CODEX_MODES, ...ACP_MODES].flatMap((m) => [m.label, m.desc || '']).concat(Object.values(EFFORT_LABEL));
  assert.ok(withLocale('en', all).every((s) => !HANGUL.test(s)));
  assert.equal(withLocale('ko', () => CLAUDE_MODES[0].label), '매번 묻기');
  assert.equal(withLocale('ko', () => EFFORT_LABEL.high), '높음');
  assert.equal(withLocale('en', () => EFFORT_LABEL.high), 'High');
});
