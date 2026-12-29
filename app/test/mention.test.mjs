// 내 AI 입력칸의 @파일·@폴더 멘션: gitignore 판정, 폴더 훑기(상한·비밀값 제외·링크 안 따라감), 순위, 입력칸 글 고치기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitignoreRules, scanFolder, mentionScore, rankMentions, mentionAt, insertMention, MentionIndex } from '../electron/mentionIndex.mjs';

test('gitignore: 이름·앵커·폴더 전용·** ·부정', () => {
  const r = gitignoreRules();
  r.add('node_modules/\n*.log\n/build\ndocs/**/draft.md\n!keep.log\n# 주석\n\\#hash');
  assert.equal(r.ignored('node_modules', true), true);
  assert.equal(r.ignored('a/node_modules', true), true);
  assert.equal(r.ignored('node_modules', false), false); // 폴더 전용 규칙은 같은 이름의 파일에 맞지 않음
  assert.equal(r.ignored('x/debug.log'), true);
  assert.equal(r.ignored('keep.log'), false);
  assert.equal(r.ignored('build', true), true);
  assert.equal(r.ignored('src/build', true), false); // 맨 앞 / 는 맨 위 폴더만
  assert.equal(r.ignored('docs/a/b/draft.md'), true);
  assert.equal(r.ignored('docs/draft.md'), true);
  assert.equal(r.ignored('#hash'), true);
  const sub = gitignoreRules();
  sub.add('*.tmp', 'pkg');
  assert.equal(sub.ignored('pkg/a.tmp'), true);
  assert.equal(sub.ignored('other/a.tmp'), false);
});

test('폴더 훑기: .gitignore 존중, .git·비밀값 제외, 링크는 따라가지 않음, 상한', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mention-'));
  try {
    mkdirSync(join(root, 'src/deep'), { recursive: true });
    mkdirSync(join(root, '.git'), { recursive: true });
    mkdirSync(join(root, 'dist'), { recursive: true });
    mkdirSync(join(root, '.ssh'), { recursive: true });
    writeFileSync(join(root, '.gitignore'), 'dist/\n*.log\n');
    writeFileSync(join(root, 'src/app.js'), '');
    writeFileSync(join(root, 'src/deep/util.ts'), '');
    writeFileSync(join(root, 'src/.gitignore'), 'secret-notes.md\n');
    writeFileSync(join(root, 'src/secret-notes.md'), '');
    writeFileSync(join(root, 'dist/out.js'), '');
    writeFileSync(join(root, 'a.log'), '');
    writeFileSync(join(root, '.env'), 'X=1');
    writeFileSync(join(root, 'id_rsa'), '');
    writeFileSync(join(root, '.ssh/config'), '');
    writeFileSync(join(root, '.git/HEAD'), '');
    symlinkSync(tmpdir(), join(root, 'outside'));
    const { entries, partial } = await scanFolder(root);
    const paths = entries.map((e) => e.path).sort();
    assert.equal(partial, false);
    assert.deepEqual(paths, ['.gitignore', 'outside', 'src/', 'src/.gitignore', 'src/app.js', 'src/deep/', 'src/deep/util.ts']);
    assert.equal(entries.find((e) => e.path === 'outside').dir, false); // 링크는 폴더로 들어가지 않음
    const cut = await scanFolder(root, { max: 2 });
    assert.equal(cut.entries.length, 2);
    assert.equal(cut.partial, true);
    let t = 0;
    const slow = await scanFolder(root, { timeMs: 5, now: () => (t += 10) });
    assert.equal(slow.partial, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('순위: 이름이 맞는 것 먼저, 퍼지, 맞지 않으면 뺌', () => {
  const entries = ['src/components/AiChat.jsx', 'src/lib/chat.js', 'docs/features.md', 'app/test/aiChat.test.mjs', 'src/'].map((path) => ({ path, dir: path.endsWith('/') }));
  const top = rankMentions(entries, 'aichat').map((e) => e.path);
  assert.deepEqual(top.slice(0, 2).sort(), ['app/test/aiChat.test.mjs', 'src/components/AiChat.jsx']);
  assert.ok(!top.includes('docs/features.md'));
  assert.equal(rankMentions(entries, 'scac')[0].path, 'src/components/AiChat.jsx'); // 낱말 첫 글자
  assert.equal(mentionScore('a/b.js', 'zz'), -1);
  assert.equal(rankMentions(entries, '', 2).length, 2);
});

test('입력칸: @ 위치 찾기와 넣기', () => {
  assert.deepEqual(mentionAt('이 파일 @src/Ai'), { start: 5, query: 'src/Ai' });
  assert.deepEqual(mentionAt('@'), { start: 0, query: '' });
  assert.equal(mentionAt('메일 a@b.com'), null); // 낱말 가운데의 @ 는 아님
  assert.equal(mentionAt('@a b'), null);
  const at = mentionAt('봐 줘 @sr 그리고', 7);
  const r = insertMention('봐 줘 @sr 그리고', at, 7, 'src/');
  assert.equal(r.value, '봐 줘 @src/ 그리고');
  assert.equal(r.caret, 10);
  assert.equal(insertMention('@a', mentionAt('@a'), 2, 'my docs/x.md').value, '@"my docs/x.md" ');
});

test('색인: 폴더마다 잠깐 기억, 추가 폴더는 앞에 경로를 붙임', async () => {
  let scans = 0;
  let now = 0;
  const idx = new MentionIndex({ scan: (dir) => { scans++; return { entries: [{ path: dir === '/a' ? 'main.js' : 'extra.md', dir: false }], partial: false }; }, now: () => now });
  const roots = [{ dir: '/a', label: 'a', prefix: '' }, { dir: '/b', label: 'b', prefix: '/b/' }];
  const r = await idx.search(roots, '');
  assert.deepEqual(r.items.map((x) => x.path).sort(), ['/b/extra.md', 'main.js']);
  await idx.search(roots, 'm');
  assert.equal(scans, 2);
  now = 60e3;
  await idx.search(roots, 'm');
  assert.equal(scans, 4);
});

// 이벤트 루프가 막힌 가장 긴 시간(ms)을 재며 fn 을 돌립니다.
// 틱 사이의 벽시계 간격과 그 사이 이 프로세스가 쓴 CPU 시간 가운데 작은 쪽을 봅니다: 코드가 루프를 붙잡고 있으면 둘 다 길고,
// 다른 프로세스에 밀려 잠시 돌지 못한 것(시험을 동시에 돌리는 러너의 부하)은 벽시계만 길어 막힘으로 세지 않습니다.
const cpuNow = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
async function withLag(fn) {
  let worst = 0;
  let last = Date.now();
  let lastCpu = cpuNow();
  const tick = () => { const n = Date.now(); const c = cpuNow(); worst = Math.max(worst, Math.min(n - last - 5, c - lastCpu)); last = n; lastCpu = c; };
  const mon = setInterval(tick, 5);
  // 끝난 직후에도 한 번 잽니다(마지막 틱 뒤로 이어서 막은 구간은 틱이 다시 돌기 전에 끝나 놓치므로).
  try { return { r: await fn(), lag: () => worst }; } finally { tick(); clearInterval(mon); }
}

test('gitignore 악성 줄(*a*a…*b)과 긴 이름에도 되돌아가기가 쌓이지 않고 바로 끝남, 상한 넘는 줄은 무시', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mention-redos-'));
  try {
    writeFileSync(join(root, '.gitignore'), `${'*a'.repeat(11)}*b\n${'x'.repeat(300)}\n${'*'.repeat(40)}c\n`);
    writeFileSync(join(root, 'a'.repeat(200)), '');
    writeFileSync(join(root, 'ok.js'), '');
    const from = cpuNow();
    const { r, lag } = await withLag(() => scanFolder(root));
    const ms = cpuNow() - from; // 이 프로세스가 쓴 CPU 시간(밀려서 돌지 못한 시간은 빼고)
    assert.ok(ms < 1000, `${ms}ms`);
    assert.ok(lag() < 200, `막힘 ${lag()}ms`);
    assert.deepEqual(r.entries.map((e) => e.path).sort(), ['.gitignore', 'a'.repeat(200), 'ok.js']);
    const rules = gitignoreRules();
    rules.add(`${'*a'.repeat(11)}*b\n${'x'.repeat(300)}\n${'*'.repeat(40)}c`);
    assert.equal(rules.size, 1, '줄 길이·* 수 상한을 넘는 줄은 규칙으로 넣지 않음');
    assert.equal(rules.ignored(`${'a'.repeat(30)}b`), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('큰 .gitignore(8,000줄)와 파일 2만 개 폴더 하나: 규칙은 2,000개까지, 큰 폴더 안에서도 시간 상한에 멈추고 이벤트 루프를 막지 않음', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mention-big-'));
  try {
    writeFileSync(join(root, '.gitignore'), Array.from({ length: 8000 }, (_, i) => `**/nomatch${i}*/x?y`).join('\n'));
    for (let i = 0; i < 20000; i++) writeFileSync(join(root, `f${i}.txt`), '');
    const rules = gitignoreRules();
    rules.add(Array.from({ length: 8000 }, (_, i) => `n${i}`).join('\n'));
    assert.equal(rules.size, 2000);
    // 훑기가 한 번에 이어서 처리할 수밖에 없는 일(폴더 읽기·이름 정렬·.gitignore 읽기)을 이 기계에서 한 번 재어 둡니다.
    // 느린 CI(macOS 러너에서 막힘 266ms 가 난 적 있음)에서는 이 한 덩어리가 그대로 늘어나므로, 막힘 기준은 고정 250ms 와
    // "이 덩어리의 몇 배" 중 큰 값입니다. 양보 없이 계속 돌면 이 덩어리보다 훨씬 오래 막히므로 그 결함은 여전히 잡힙니다.
    const c0 = performance.now();
    readdirSync(root, { withFileTypes: true }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    gitignoreRules().add(readFileSync(join(root, '.gitignore'), 'utf8'));
    const inherent = performance.now() - c0;
    const t0 = Date.now();
    const from = cpuNow();
    const { r, lag } = await withLag(() => scanFolder(root, { timeMs: 400 }));
    const took = Math.min(Date.now() - t0, cpuNow() - from); // 다른 일에 밀려 돌지 못한 시간은 빼고
    assert.ok(took < 1500, `${took}ms`);
    assert.ok(lag() < Math.max(250, 5 * inherent + 100), `막힘 ${lag()}ms (기준 ${Math.round(Math.max(250, 5 * inherent + 100))}ms, 한 덩어리 ${Math.round(inherent)}ms)`);
    assert.ok(r.entries.length > 0);
    if (r.entries.length < 20001) assert.equal(r.partial, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('응답 없는 폴더 읽기는 시간 제한으로 건너뛰고, 실패한 훑기는 캐시에 남기지 않음', async () => {
  const r = await scanFolder('/x', { readdirMs: 30, readdir: (p) => (p === '/x' ? Promise.resolve([{ name: 'slow', isDirectory: () => true, isSymbolicLink: () => false }]) : new Promise(() => {})), readFile: async () => '' });
  assert.deepEqual(r.entries.map((e) => e.path), ['slow/']);
  let n = 0;
  const idx = new MentionIndex({ scan: async () => { n++; if (n === 1) throw new Error('실패'); return { entries: [{ path: 'a', dir: false }], partial: false }; } });
  assert.deepEqual((await idx.search([{ dir: '/d' }], '')).items, []);
  assert.equal((await idx.search([{ dir: '/d' }], '')).items.length, 1, '실패 뒤에는 다시 훑음');
});
