// Mac 메인 프로세스의 로컬 글(3.3b, 영역 main): 화면에 던지는 오류, 승인 설명, 선택지 이름표.
// 한국어는 옛 글과 한 글자도 다르지 않고, 영어에는 한글이 없어야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getLocale, setLocale, t } from '../core/i18n/index.mjs';
import * as guard from '../electron/ipcGuard.mjs';
import { forcedCommand } from '../electron/serviceBots/extGuard.mjs';
import { finishWorktree } from '../electron/serviceBots/worktree.mjs';
import { replyBack } from '../electron/serviceBots/connectTools.mjs';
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

// ---- 서비스 봇: worktree 마무리 글과 원본 답 보류 사유에 코드가 따라오고, 코드마다 main 영역 문장이 있다
const fakeWorktree = ({ remote = 'https://github.com/o/r.git', pushFails = false, config = '', wtPatch = {} } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'wt-code-'));
  const gitdir = join(dir, 'gd');
  writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
  const wt = { dir, gitdir, config: '', branch: 'ohabout/sb1-r1', base: 'abc', ...wtPatch };
  const gitRun = async (args) => {
    const a = args.join(' ');
    if (a.includes('--get-regexp')) return config;
    if (a.includes('remote get-url')) { if (!remote) throw new Error('none'); return remote; }
    if (a.includes('status --porcelain')) return '';
    if (a.includes('rev-list')) return '1';
    if (a.includes('diff --name-only')) return 'a.txt';
    if (a.includes(' push ') || a.startsWith('push')) { if (pushFails) throw new Error('no'); return ''; }
    return '';
  };
  return { wt, gitRun };
};
const missing = Object.assign(new Error('x'), { code: 'ENOENT' });
const WORKTREE_CASES = [
  ['blockedGitdir', () => fakeWorktree({ wtPatch: { gitdir: '/elsewhere' } }), {}],
  ['blockedNoConfig', () => fakeWorktree({ wtPatch: { config: undefined } }), {}],
  ['blockedConfigChanged', () => fakeWorktree({ config: 'local\tremote.origin.url x' }), {}],
  ['noOrigin', () => fakeWorktree({ remote: '' }), {}],
  ['heldByOwner', () => fakeWorktree(), { approve: async () => false }],
  ['pushFailed', () => fakeWorktree({ pushFails: true }), {}],
  ['noForge', () => fakeWorktree({ remote: 'https://example.com/o/r.git' }), {}],
  ['noPrUrl', () => fakeWorktree(), { tool: async () => '' }],
  ['prToolMissing', () => fakeWorktree({ remote: 'https://gitlab.com/o/r.git' }), { tool: async () => { throw missing; } }],
  ['prFailed', () => fakeWorktree(), { tool: async () => { throw new Error('x'); } }],
];

test('worktree 마무리 글: 코드와 params 가 따라오고, ko 문장은 옛 글 그대로, en 에는 한글이 없다', async () => {
  for (const [code, make, extra] of WORKTREE_CASES) {
    const { wt, gitRun } = make();
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, tool: async () => 'https://github.com/o/r/pull/1', ...extra });
    assert.equal(out.code, code, code);
    assert.ok(out.note, code);
    assert.equal(withLocale('ko', () => t(`main.worktree.note.${code}`, out.params)), out.note, code);
    const en = withLocale('en', () => t(`main.worktree.note.${code}`, out.params));
    assert.ok(en && !HANGUL.test(en), `${code}: ${en}`);
  }
});

test('원본 답 보류 사유: code 가 따라오고 ko 문장은 옛 글 그대로, en 에는 한글이 없다', async () => {
  const api = async () => ({});
  const owner = await replyBack({ api, runId: 1, text: '고쳤어요', always: true, confirm: async () => false });
  assert.equal(owner.state, 'held');
  assert.equal(owner.code, 'ownerCheck');
  assert.equal(withLocale('ko', () => t('main.connectTools.ownerCheck', owner.params)), owner.reason);
  assert.ok(!HANGUL.test(withLocale('en', () => t('main.connectTools.ownerCheck', owner.params))));
  const bad = await replyBack({ api, runId: 1, text: 'a@b.co 로', confirm: async () => false });
  assert.equal(bad.code, 'outboundProblems');
  assert.equal(withLocale('ko', () => t('main.connectTools.outboundProblems', bad.params)), bad.reason);
  assert.ok(bad.params.problems);
});
