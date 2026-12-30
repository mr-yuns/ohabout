// Mac 메인 프로세스의 로컬 글(3.3b, 영역 main): 화면에 던지는 오류, 승인 설명, 선택지 이름표.
// 한국어는 옛 글과 한 글자도 다르지 않고, 영어에는 한글이 없어야 해요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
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
const fakeWorktree = ({ remote = 'https://github.com/o/r.git', pushFails = null, stray = false, config = '', commits = '1', dirty = '', links = '', apart = false, wtPatch = {}, moving = false } = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'wt-code-')));
  const gitdir = join(dir, 'r', '.git', 'worktrees', 'wt');
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, 'gitdir'), `${join(dir, '.git')}\n`);
  writeFileSync(join(dir, '.git'), `gitdir: ${gitdir}\n`);
  const wt = { dir, gitdir, config: '', branch: 'ohabout/sb1-r1', base: 'abc', ...wtPatch };
  const asked = []; // 부른 명령들(설정 읽기는 빼고): 도중에 설정이 바뀌는 것을 흉내 낼 때
  const gitRun = async (args) => {
    const a = args.join(' ');
    if (a.includes('--name-only')) return ''; // 훅·필터 이름: 없음
    if (!a.includes('config --list')) asked.push(a);
    if (a.includes('config --list')) return typeof config === 'function' ? config(asked) : config;
    if (a.includes('remote get-url')) { if (!remote) throw new Error('none'); return remote; }
    if (a.includes('status --porcelain')) return dirty;
    if (a.includes('ls-files')) return links;
    if (a.includes('--not --branches')) return '0'; // 브랜치에 없는 커밋은 없음
    if (a.includes('rev-list')) return a.includes('--count') ? commits : `${'f'.repeat(40)}\n`.repeat(Number(commits));
    // apart: 이어 고치던 브랜치('b'…)와 갈라진 곳에서 커밋함
    if (apart && a.includes('merge-base')) throw Object.assign(new Error('no'), { code: 1 });
    if (apart && a.includes('rev-parse') && a.includes('refs/heads/ohabout/')) return 'b'.repeat(40);
    // stray: 실행 브랜치와 갈라진 곳에서 브랜치 없이 커밋했고, 새 브랜치도 만들 수 없음
    if (stray && a.includes('refs/heads/ohabout/')) { if (a.includes('update-ref')) throw new Error('no'); return 'b'.repeat(40); }
    if (a.includes(':.lfsconfig')) return ''; // 저장소에 든 LFS 설정은 없음
    if (a.includes('rev-parse')) return 'a'.repeat(40);
    if (a.includes('ls-tree')) return `100644 blob ${moving ? String(asked.length).padStart(40, '0') : '1'.repeat(40)}\t${moving ? asked.length : 'a.txt'}\0`; // moving: 볼 때마다 다름
    if (a.includes(' push ') || a.startsWith('push')) { if (pushFails != null) throw Object.assign(new Error('no'), { stderr: pushFails }); return ''; }
    return '';
  };
  return { wt, gitRun };
};
// 그 명령을 부른 뒤부터 설정이 달라요
const changedAfter = (what) => (asked) => (asked.some((a) => a.includes(what)) ? 'local\0hook.x.command\nid\0' : '');
const fine = { hold: async () => ({ blocked: [], held: [] }), sent: async () => ({ blocked: [], lfs: false, moved: [] }) };
const big = { ...fine, sent: async () => ({ blocked: [], lfs: true, moved: [] }) };
// 실행 전에도 있던 git-lfs(부르지는 않음)
const lfsTool = () => {
  const bin = mkdtempSync(join(tmpdir(), 'wt-lfs-'));
  const file = join(bin, 'git-lfs');
  writeFileSync(file, '', { mode: 0o755 });
  const real = realpathSync(file), s = statSync(real, { bigint: true });
  return { env: { PATH: bin }, filters: big, lfs: [file, real, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('|') };
};
const missing = Object.assign(new Error('x'), { code: 'ENOENT' });
const WORKTREE_CASES = [
  ['blockedGitdir', () => fakeWorktree({ wtPatch: { gitdir: '/elsewhere' } }), {}],
  ['blockedNoConfig', () => fakeWorktree({ wtPatch: { config: undefined } }), {}],
  ['blockedConfigChanged', () => fakeWorktree({ config: 'local\0remote.origin.url\nx\0' }), {}],
  ['blockedSubmodule', () => fakeWorktree({ dirty: ' M x', links: `160000 ${'1'.repeat(40)} 0\ts\uFFFDb\0` }), {}],
  ['pushStopped', () => fakeWorktree({ config: changedAfter('ls-tree') }), {}],
  ['prStopped', () => fakeWorktree({ config: changedAfter('push --no-follow-tags') }), {}],
  // 까닭(kind)마다 글이 달라요: 암호화 도구, 큰 파일(Git LFS), 그 밖
  ...[['lock', ''], ['lfs', 'Lfs'], ['other', 'Other']].flatMap(([kind, tail]) => [
    [`filterLeft${tail}`, () => fakeWorktree({ dirty: ' M a.psd' }), { filters: { ...fine, hold: async () => ({ blocked: ['a.psd'], kind, held: ['a.psd'] }) } }],
    [`filterLeft${tail}`, () => fakeWorktree({ dirty: ' M a.psd' }), { filters: { ...fine, hold: async () => ({ blocked: ['a.psd', 'x/y/z/b.psd', 'c\nd.psd', 'e.psd', 'f.psd'], kind, held: [] }) } }],
    [`filterKept${tail}`, () => fakeWorktree({ dirty: ' M a.psd', commits: '0' }), { filters: { ...fine, hold: async () => ({ blocked: ['a.psd', 'b', 'c', 'd'], kind, held: [] }) } }],
    [`filterCommitted${tail}`, () => fakeWorktree(), { filters: { ...fine, sent: async () => ({ blocked: ['a.psd'], kind, lfs: false, moved: [] }) } }],
    [`filterCommitted${tail}`, () => fakeWorktree({ dirty: ' M a.psd' }), { filters: { hold: async () => ({ blocked: ['b.psd'], kind: 'other', held: [] }), sent: async () => ({ blocked: ['a.psd', 'b', 'c', 'd'], kind, lfs: false, moved: [] }) } }],
  ]),
  ['filterUnchecked', () => fakeWorktree(), { filters: { ...fine, sent: async () => { throw new Error('x'); } } }],
  ['keptFolder', () => fakeWorktree({ dirty: ' M a' }), { filters: { ...fine, hold: async () => { throw new Error('x'); } } }],
  ['lfsNoTool', () => fakeWorktree(), { env: { PATH: '' }, filters: big }],
  ['lfsMoved', () => fakeWorktree(), { ...lfsTool(), config: '[lfs]\n' }],
  ['pushLfs', () => fakeWorktree(), { ...lfsTool(), tool: async () => { throw new Error('x'); } }],
  ['noOrigin', () => fakeWorktree({ remote: '' }), {}],
  ['heldByOwner', () => fakeWorktree(), { approve: async () => false }],
  ['pushMoving', () => fakeWorktree({ moving: true }), { approve: async () => true }],
  ['ownLeft', () => { const w = fakeWorktree({ commits: '2' }); w.wt.start = 'a'.repeat(40); return w; }, {}],
  ['apart', () => fakeWorktree({ apart: true, wtPatch: { start: 'b'.repeat(40) } }), {}],
  ['pushFailed', () => fakeWorktree({ pushFails: 'git@github.com: Permission denied (publickey).' }), {}],
  ['pushLfs', () => fakeWorktree({ pushFails: 'remote: error: GH008: Your push referenced at least 1 unknown Git LFS object:' }), {}],
  ['pushRefused', () => fakeWorktree({ pushFails: ' ! [remote rejected] a -> a (push declined due to repository rule violations)' }), {}],
  ['pushBehind', () => fakeWorktree({ pushFails: ' ! [rejected] a -> a (fetch first)' }), {}],
  ['pushError', () => fakeWorktree({ pushFails: '' }), {}],
  ['keptFolder', () => fakeWorktree({ stray: true }), { approve: async () => false }],
  ['commitDeclined', () => fakeWorktree({ dirty: ' M a', commits: '0' }), { declined: true }],
  ['noForge', () => fakeWorktree({ remote: 'https://example.com/o/r.git' }), {}],
  ['noPrUrl', () => fakeWorktree(), { tool: async () => '' }],
  ['prToolMissing', () => fakeWorktree({ remote: 'https://gitlab.com/o/r.git' }), { tool: async () => { throw missing; } }],
  ['prFailed', () => fakeWorktree(), { tool: async () => { throw new Error('x'); } }],
];

test('worktree 마무리 글: 코드와 params 가 따라오고, ko 문장은 옛 글 그대로, en 에는 한글이 없다', async () => {
  for (const [code, make, { lfs, config, ...extra }] of WORKTREE_CASES) {
    const { wt, gitRun } = make();
    if (lfs) wt.lfs = lfs;
    if (config) writeFileSync(join(wt.dir, '.lfsconfig'), config);
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, filters: fine, tool: async () => 'https://github.com/o/r/pull/1', ...extra });
    assert.equal(out.code, code, code);
    assert.ok(out.note, code);
    // 멈춘 실행의 커밋이 든 브랜치와 남긴 작업 폴더의 자리가 뒤에 붙어요(카드는 notes.svc 의 nLeft·nKept, 아래 시험)
    const left = out.params.left ? ` 이미 커밋한 것은 브랜치 ${out.params.left}에 남겨 뒀어요.` : '';
    const kept = code.startsWith('blocked') && out.params.kept ? ` 한 일은 지우지 않고 봇 폴더의 ${out.params.kept}에 남겨 뒀어요.` : '';
    assert.equal(!!kept, ['blockedGitdir', 'blockedSubmodule'].includes(code), code);
    assert.equal(withLocale('ko', () => t(`main.worktree.note.${code}`, out.params)) + left + kept, out.note, code);
    const en = withLocale('en', () => t(`main.worktree.note.${code}`, out.params));
    assert.ok(en && !HANGUL.test(en), `${code}: ${en}`);
  }
});

test('결과 카드의 작업 폴더 메모: worktree.mjs 가 실제로 돌려주는 코드로 만든 카드가 ko 는 옛 글 그대로, en 화면에는 한글이 없다', async () => {
  const { wtNote } = await import('../electron/serviceBots/runner.mjs');
  const { cardNote, noteText } = await import('../electron/serviceBots/post.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en').t;
  for (const [code, make, { lfs, config, ...extra }] of WORKTREE_CASES) {
    const { wt, gitRun } = make();
    if (lfs) wt.lfs = lfs;
    if (config) writeFileSync(join(wt.dir, '.lfsconfig'), config);
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, filters: fine, tool: async () => 'https://github.com/o/r/pull/1', ...extra });
    const o = { ...wtNote(out), reply: null };
    const card = withLocale('ko', () => cardNote({ state: 'done', result: '답', ...o }));
    assert.equal(card.text, `답\n\n(${out.note})`, code);
    assert.equal(withLocale('ko', () => noteText(o)), out.note, code);
    const view = en(card.l10n.key, card.l10n.params);
    assert.ok(!HANGUL.test(view.replace('답', '')), `${code}: ${view}`);
    // en 으로 쓴 카드도 한글 없이, ko 로 보는 사람은 옛 글 그대로
    const enCard = withLocale('en', () => cardNote({ state: 'done', result: 'ok', ...o }));
    assert.ok(!HANGUL.test(enCard.text), `${code}: ${enCard.text}`);
    assert.equal(createI18n('ko').t(enCard.l10n.key, enCard.l10n.params), `ok\n\n(${out.note})`, code);
  }
});

test('필터 때문에 뺀 파일의 이름을 세 개까지, 나머지는 수로', async () => {
  const say = async (blocked) => {
    const { wt, gitRun } = fakeWorktree({ dirty: ' M a' });
    const out = await finishWorktree(wt, { title: 't', body: 'b', gitRun, filters: { ...fine, hold: async () => ({ blocked, kind: 'lock', held: [] }) } });
    return ['ko', 'en'].map((lang) => withLocale(lang, () => t('main.worktree.note.filterLeft', out.params)));
  };
  const [ko1, en1] = await say(['a.psd']);
  assert.match(ko1, /브랜치 ohabout\/sb1-r1에만 .*: a\.psd$/);
  assert.match(en1, /: a\.psd$/);
  const [ko3, en3] = await say(['a', 'x/y/z/b', 'c\nd']);
  assert.match(ko3, /: a, z\/b, c d$/);
  assert.match(en3, /: a, z\/b, c d$/);
  const [ko5, en5] = await say(['a', 'b', 'c', 'd', 'e']);
  assert.match(ko5, /: a, b, c 외 2개$/);
  assert.match(en5, /: a, b, c, and 2 more$/);
});

test('뺀 파일을 사람이 겪는 말로: 암호화되지 않은 파일과 큰 파일을 나누고 "필터"라고 하지 않음', () => {
  const p = { branch: 'b1', files: 'a', more: 0, kept: 'worktrees/1' };
  const want = { '': [/^암호화되지 않은 파일/, /unencrypted/i], Lfs: [/^큰 파일/, /large files?/i], Other: [/^저장소 규칙\(\.gitattributes\)/, /\.gitattributes/] };
  for (const [tail, [ko, en]] of Object.entries(want)) for (const code of ['filterLeft', 'filterKept', 'filterCommitted']) {
    const [k, e] = ['ko', 'en'].map((lang) => withLocale(lang, () => t(`main.worktree.note.${code}${tail}`, p)));
    assert.match(k, ko);
    assert.match(e, en);
    assert.ok(!/필터|filter/i.test(k + e), `${k} ${e}`);
    assert.ok(k.includes('worktrees/1') && e.includes('worktrees/1') && k.length <= 90, k);
  }
});

test('카드의 작업 폴더 메모: 이 앱이 모르는 막힘 코드면 코드 이름 대신 보낸 쪽의 글', async () => {
  const { wtNote } = await import('../electron/serviceBots/runner.mjs');
  const { cardNote } = await import('../electron/serviceBots/post.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const card = withLocale('ko', () => cardNote({ state: 'done', result: 'ok', ...wtNote({ code: 'blockedLater', note: '나중 앱의 까닭이에요.', params: {} }), reply: null }));
  for (const lang of ['ko', 'en']) assert.equal(createI18n(lang).t(card.l10n.key, card.l10n.params), 'ok\n\n(나중 앱의 까닭이에요.)', lang);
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

// ---- 검토 1회차: 번역 뒤에도 같은 뜻으로 알아보는 곳들
import { readFileSync } from 'node:fs';
import { folderRisk } from '../electron/ipcGuard.mjs';
import { folderWarnText, saveErrorText } from '../electron/dialogText.mjs';
import { sourceStatus } from '../electron/flowBrief.mjs';
import { guardRules } from '../electron/serviceBots/codexGuard.mjs';
import dictKo from '../core/i18n/ko/main.mjs';
import dictEn from '../core/i18n/en/main.mjs';

test('cliProvider 의 기능 이름: ko 는 옛 글 그대로, en 에는 id 도 한글도 없다', () => {
  const OLD = { guideFile: '지침 파일', importAgentTask: '에이전트 작업 가져오기', mcpSignIn: 'MCP 로그인', mcp: 'MCP' };
  for (const [id, label] of Object.entries(OLD)) {
    const ko = withLocale('ko', () => t('main.app.agentDoesntSupport', { action: t(`main.app.agentAction.${id}`) }));
    assert.equal(ko, `이 에이전트는 ${label} 기능을 지원하지 않아요.`);
    const en = withLocale('en', () => t('main.app.agentDoesntSupport', { action: t(`main.app.agentAction.${id}`) }));
    assert.ok(!HANGUL.test(en) && (id === 'mcp' || !en.includes(id)), en);
  }
});

test('한 번에 처리할 수: 숫자를 그대로 받아 ko 는 옛 글, en 은 NaN 없이', () => {
  assert.equal(withLocale('ko', () => t('main.app.tasksAtOnce', { max: 2000 })), '한 번에 2,000개까지 처리할 수 있어요.');
  assert.equal(withLocale('en', () => t('main.app.tasksAtOnce', { max: 2000 })), 'You can process up to 2,000 tasks at once.');
});

test('에이전트 설정 한 줄: en 에는 한글과 굽은 따옴표가 없다', () => {
  const p = { setting: '권한', option: '전체' };
  assert.equal(withLocale('ko', () => t('main.app.settingItem', p)), '권한 ‘전체’');
  const en = withLocale('en', () => t('main.app.settingItem', { setting: 'Permission', option: 'Full' }));
  assert.equal(en, 'Permission "Full"');
});

test('폴더 경고: 코드로 알아보고(en 에서도 구체적인 글), 옛 한국어 까닭 글도 알아본다', () => {
  const volume = withLocale('en', () => folderRisk('/Volumes/Work', '/Users/me'));
  const docs = withLocale('en', () => folderRisk('/Users/me/Documents', '/Users/me'));
  assert.equal(volume.code, 'volume');
  assert.equal(docs.code, 'homeBroad');
  assert.equal(withLocale('en', () => folderWarnText(volume)), 'This is an entire disk. Every file on it could be shared in answers.');
  assert.equal(withLocale('en', () => folderWarnText(docs)), 'This is all of ~/Documents. Personal files could be shared in answers.');
  const koVolume = withLocale('ko', () => folderRisk('/Volumes/Work', '/Users/me'));
  assert.equal(withLocale('ko', () => folderWarnText(koVolume)), koVolume.reason);
  assert.equal(withLocale('en', () => folderWarnText({ reason: koVolume.reason })), 'This is an entire disk. Every file on it could be shared in answers.');
});

test('저장 오류 안내: local 표시가 있는 글은 그대로, 시스템 영문 오류는 일반 안내', () => {
  const local = Object.assign(new Error('The file is too large.'), { local: true });
  assert.equal(withLocale('en', () => saveErrorText(local)), 'The file is too large.');
  const raw = withLocale('en', () => saveErrorText(new Error('fetch failed')));
  assert.ok(raw && raw !== 'fetch failed' && !HANGUL.test(raw));
});

test('취소·표시 판별은 코드와 표시를 먼저 보고, 한국어 글은 옛 입력용으로만 남는다', () => {
  for (const f of ['src/components/FlowBrief.jsx', 'src/components/FolderPick.jsx']) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.match(src, /e\?\.code !== 'cancelled' && !\//, f);
  }
  // 새 연결 창은 옛 입력이 없어 코드만 봐요
  for (const f of ['src/components/SvcConnect.jsx', 'src/components/SvcGoogleSetup.jsx']) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /e\?\.code !== 'cancelled' && live\.current/, f);
  assert.match(readFileSync(new URL('../src/components/TerminalView.jsx', import.meta.url), 'utf8'), /err\?\.local === true \|\|/);
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /e\?\.code === 'stopped' \|\| e\?\.code === 'aborted'/);
});

test('기준 자료 상태 까닭: 앱이 정한 까닭에는 reasonCode 가 붙고 en 문장에 한글이 없다', () => {
  const rows = sourceStatus([{ id: 'S1', kind: 'folder', title: 'x', path: '/nope' }, { id: 'S2', kind: 'guide', title: '봇 지침', locked: true }, { id: 'S3', kind: 'link', title: '참고 링크', locked: true }], [], { missing: new Set(['/nope']) });
  assert.deepEqual(rows.map((r) => r.reasonCode), ['folderMissing', 'guideLocked', 'linkLocked']);
  for (const r of rows) {
    assert.equal(withLocale('ko', () => t(`main.flowBrief.reason.${r.reasonCode}`)), r.reason);
    const en = withLocale('en', () => t(`main.flowBrief.reason.${r.reasonCode}`));
    assert.ok(en && !HANGUL.test(en), en);
  }
});

test('codexGuard: 다른 언어로 쓴 우리 규칙 파일도 우리 것으로 알아본다(두 언어 글이 서로 다르다)', () => {
  assert.notEqual(guardRules('ko'), guardRules('en'));
  assert.ok(!HANGUL.test(guardRules('en').split('\n').slice(1).join('\n')));
  assert.ok(HANGUL.test(guardRules('ko')));
});

test('extGuard·codexGuard 사전 문장: en 에는 한글이 없고 ko 와 짝이 맞는다', () => {
  for (const group of ['extGuard', 'codexGuard']) {
    const walk = (ko, en, path) => {
      for (const k of Object.keys(ko)) {
        if (ko[k] && typeof ko[k] === 'object') { walk(ko[k], en?.[k] || {}, `${path}.${k}`); continue; }
        assert.ok(k in (en || {}), `${path}.${k} en 없음`);
        if (typeof en[k] === 'string') assert.ok(!HANGUL.test(en[k]), `${path}.${k}: ${en[k]}`);
      }
    };
    walk(dictKo[group] || dictKo.main?.[group], dictEn[group] || dictEn.main?.[group], group);
  }
});

// ---- 검토 2회차 N-1: 화면에 그대로 보이는 오류는 우리가 만든 것만
import { isLocalError, localError } from '../electron/localError.mjs';

test('local 표시: 라이브러리·시스템 오류는 표시가 없고, 우리가 만든 오류에만 있다(ko·en 같음)', () => {
  const moduleMissing = Object.assign(new Error("Cannot find module 'node-pty'"), { code: 'MODULE_NOT_FOUND' });
  const execFileFailed = Object.assign(new Error('Command failed: git status\nfatal: /Users/me/x'), { code: 128, cmd: 'git status', killed: false });
  const abort = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
  for (const e of [moduleMissing, execFileFailed, abort, new Error('plain library text'), new TypeError('x is not a function')]) assert.equal(isLocalError(e), false, e.message);
  for (const loc of ['ko', 'en']) {
    const ours = withLocale(loc, () => localError(t('main.app.agentDoesntSupport', { action: t('main.app.agentAction.mcp') })));
    assert.equal(isLocalError(ours), true);
  }
  // ipcGuard 의 검사 오류도 우리 것
  assert.equal(isLocalError((() => { try { guard.idNo('a'); } catch (e) { return e; } return null; })()), true);
  assert.equal(withLocale('ko', () => thrown(() => guard.idNo('a'))), '번호가 맞지 않아요.');
});

// ---- 검토 2회차 N-2: 안전 실행 실패 까닭은 조각으로 올리고, 보는 쪽 언어로 풀어 쓴다
import { mkdtempSync as mkTmp, writeFileSync as writeTmp, chmodSync as chmodTmp } from 'node:fs';
import { IsolationStatus, publicRows } from '../electron/isolationStatus.mjs';
import { reasonText } from '../core/isolationReason.mjs';
import { cleanIsolation } from '../../server/src/userSettings.mjs';

test('안전 실행 실패 까닭: en Mac 이 조각(코드)을 올리고, ko 폰·en 폰이 각자 언어로 보인다', async () => {
  const dir = mkTmp(join(tmpdir(), 'iso-reason-'));
  const bin = join(dir, 'kiro-cli');
  writeTmp(bin, '#!/bin/sh\necho kiro-cli 9.9.9\n');
  chmodTmp(bin, 0o755);
  const st = new IsolationStatus({
    file: join(dir, 'isolation.json'), locate: async (name) => (name === 'kiro-cli' ? bin : null),
    selfCheck: async () => ({ ok: false, canary: true, exec: false, write: true, network: true, allowed: true }),
  });
  // en 으로 확인해 기록한다
  setLocale('en');
  let row;
  try { row = await st.check('kiro'); } finally { setLocale('ko'); }
  assert.equal(row.state, 'failed');
  assert.deepEqual(row.reason.fail, ['exec']);
  const pushed = publicRows([row]);
  assert.deepEqual(pushed[0].reason, { fail: ['exec'], kind: '', detail: '' });
  assert.ok(pushed[0].why && !HANGUL.test(pushed[0].why), '옛 폰용 글(why)은 쓴 때의 언어');
  // 서버가 조각을 받아 둔다(모르는 id·kind 는 버림)
  const stored = cleanIsolation({ platforms: [{ ...pushed[0], reason: { ...pushed[0].reason, fail: ['exec', 'bogus'], kind: 'nope' } }] });
  assert.deepEqual(stored.platforms[0].reason, { fail: ['exec'], kind: '', detail: '' });
  const koPhone = withLocale('ko', () => reasonText(stored.platforms[0].reason));
  const enPhone = withLocale('en', () => reasonText(stored.platforms[0].reason));
  assert.equal(koPhone, dictKo.isolationStatus.fail.exec);
  assert.equal(enPhone, dictEn.isolationStatus.fail.exec);
  assert.ok(HANGUL.test(koPhone) && !HANGUL.test(enPhone));
  // 같은 기록을 ko 로 다시 보면 Mac 화면도 ko 로 바뀐다(쓴 때의 언어에 묶이지 않음)
  const koRow = (await st.list()).find((r) => r.id === 'kiro');
  assert.equal(koRow.why, dictKo.isolationStatus.fail.exec);
});

test('안전 실행 실패 까닭: 고정 문장(kind)과 오류 상세도 조각으로, 기록이 옛 모양이면 저장된 글 그대로', () => {
  const r = { fail: ['leak'], kind: 'toolsUnfinished', detail: 'timed out' };
  assert.equal(withLocale('en', () => reasonText(r)), `${dictEn.isolationStatus.failLeak} · ${dictEn.isolationStatus.toolsUnfinished.replace('{e}', ' (timed out)')}`);
  assert.equal(withLocale('ko', () => reasonText({ fail: [], kind: '', detail: '직접 쓴 상세' })), '직접 쓴 상세');
});
