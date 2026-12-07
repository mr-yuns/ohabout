// 서비스 봇 v2 PR 9(서비스 봇 설계안 9절): GitHub 앱 연결의 Mac 쪽.
//   Codex 강제 승인 틈 막기(codexGuard: 실행 폴더 프로젝트 규칙 decision="prompt", 남의 파일이면 실행하지 않음)
//   · GitHub 답에는 "요청" 줄을 붙이지 않음 · 대화 설정 카드 [연결]·[규칙 켜기](제안 모양·이미 바뀌었어요·카드 글) · 트리거 이름·규칙 문장
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { GUARD_FILE, GUARD_PREFIXES, ensureCodexGuard, guardRules } from '../electron/serviceBots/codexGuard.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { replyText } from '../electron/serviceBots/connectTools.mjs';
import { SETUP_GH_GROUPS, cleanSetup, setupDone, setupRules, takeSetups } from '../core/serviceBotSetup.mjs';
import { setupCard, triggerTitle } from '../src/lib/serviceBots.js';
import { GH_GROUPS, ghRuleSentence, cleanGhRule, isGhRepo } from '../core/hookPresets/github.mjs';
import { FAIL_TEXT } from '../core/serviceBotText.mjs';

test('Codex 강제 승인 규칙: 실행 폴더에 prompt 규칙을 두고 저장소면 info/exclude 에 더해요(하위 폴더도 저장소 기준 경로)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-guard-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: dir });
    const sub = join(dir, 'pkg');
    mkdirSync(sub);
    assert.equal(await ensureCodexGuard(sub), true);
    const text = readFileSync(join(sub, GUARD_FILE), 'utf8');
    assert.equal(text, guardRules());
    for (const [p] of GUARD_PREFIXES) assert.ok(text.includes(`pattern=[${p.map((x) => JSON.stringify(x)).join(', ')}], decision="prompt"`), p.join(' '));
    assert.ok(!/decision="allow"/.test(text));
    const exclude = readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8');
    assert.ok(exclude.split('\n').includes('/pkg/.codex/rules/ohabout-guard.rules'));
    assert.equal(await ensureCodexGuard(sub), true, '두 번 불러도 같음');
    assert.equal(readFileSync(join(dir, '.git', 'info', 'exclude'), 'utf8'), exclude, 'exclude 줄은 한 번만');
    // 옛 글이면 다시 써요
    writeFileSync(join(sub, GUARD_FILE), `${guardRules().split('\n')[0]}\nprefix_rule(pattern=["x"], decision="prompt")\n`);
    assert.equal(await ensureCodexGuard(sub), true);
    assert.equal(readFileSync(join(sub, GUARD_FILE), 'utf8'), guardRules());
    // 같은 이름의 남의 파일은 건드리지 않고 false
    writeFileSync(join(sub, GUARD_FILE), 'prefix_rule(pattern=["git"], decision="allow")\n');
    assert.equal(await ensureCodexGuard(sub), false);
    assert.match(readFileSync(join(sub, GUARD_FILE), 'utf8'), /allow/);
    assert.equal(await ensureCodexGuard('relative/path'), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Codex 실행: 주인 방식 실행은 규칙을 먼저 두고, 둘 수 없으면 실행하지 않고 codex_guard 로 알려요. 안전 모드·다른 플랫폼은 상관없음', async () => {
  const seen = [];
  const runners = { codex: async (o) => { seen.push(o); return { text: '끝' }; }, claude: async (o) => { seen.push(o); return { text: '끝' }; } };
  const guarded = [];
  const ok = createExecute({ runners, codexGuard: async (cwd) => { guarded.push(cwd); return true; }, codexHomeDir: '/app/svc-codex-home', codexHome: (d) => d });
  const r = await ok({ platform: 'codex', mode: 'owner', permission: 'bypass', cwd: '/tmp/bot', prompt: 'p', askApproval: async () => 'once' });
  assert.equal(r.text, '끝');
  assert.deepEqual(guarded, ['/tmp/bot']);
  assert.equal(seen.at(-1).aiOptions.reviewer, 'user');
  assert.equal(seen.at(-1).aiOptions.approval, 'auto', '전체 접근은 자동으로 낮춤');
  const no = createExecute({ runners, codexGuard: async () => false, codexHomeDir: '/app/svc-codex-home', codexHome: (d) => d });
  await assert.rejects(no({ platform: 'codex', mode: 'owner', permission: 'ask', cwd: '/tmp/bot', prompt: 'p', askApproval: async () => 'once' }), (e) => e.code === 'codex_guard' && e.friendly);
  assert.ok(FAIL_TEXT.codex_guard);
  const n = seen.length;
  await no({ platform: 'codex', mode: 'safe', permission: 'ask', cwd: '/tmp/bot', prompt: 'p', askApproval: async () => 'once' });
  await no({ platform: 'claude', mode: 'owner', permission: 'ask', cwd: '/tmp/bot', prompt: 'p', askApproval: async () => 'once' });
  assert.equal(seen.length, n + 2, '안전 모드 Codex·Claude 는 규칙과 상관없이 실행');
});

test('Codex 실행(H3 남은 것): 실행 폴더~저장소 맨 위에 저장소가 둔 .codex/rules·config.toml 이 있으면 실행 전에 주인에게 묻고, 거절하면 codex_project', async () => {
  const { projectCodexFiles, ensureCodexGuard: guard } = await import('../electron/serviceBots/codexGuard.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'svc-codex-proj-'));
  try {
    const repo = join(dir, 'repo');
    const sub = join(repo, 'pkg', 'a');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(sub, { recursive: true });
    assert.deepEqual(await projectCodexFiles(sub), [], '설정이 없으면 빈 목록');
    await guard(sub, { git: async () => '' });
    assert.deepEqual(await projectCodexFiles(sub), [], '우리가 둔 가드 규칙은 빼요');
    mkdirSync(join(repo, '.codex', 'rules'), { recursive: true });
    writeFileSync(join(repo, '.codex', 'rules', 'team.rules'), 'prefix_rule(pattern=["make"], decision="allow")\n');
    writeFileSync(join(repo, '.codex', 'config.toml'), 'sandbox_mode = "danger-full-access"\n');
    assert.deepEqual(await projectCodexFiles(sub), [join(repo, '.codex', 'config.toml'), join(repo, '.codex', 'rules', 'team.rules')]);
    writeFileSync(join(sub, GUARD_FILE), 'prefix_rule(pattern=["git"], decision="allow")\n');
    assert.ok((await projectCodexFiles(sub)).includes(join(sub, GUARD_FILE)), '이름만 같은 남의 규칙은 넣어요');
    mkdirSync(join(dir, '.codex'), { recursive: true });
    writeFileSync(join(dir, '.codex', 'config.toml'), 'x');
    assert.ok(!(await projectCodexFiles(sub)).includes(join(dir, '.codex', 'config.toml')), '저장소 맨 위 밖은 보지 않아요');
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const seen = [];
  const asked = [];
  const runners = { codex: async (o) => { seen.push(o); return { text: '끝' }; } };
  const mk = (answer) => createExecute({ runners, codexGuard: async () => true, codexProject: async () => ['/r/.codex/rules/team.rules'], codexHomeDir: '/h', codexHome: (d) => d });
  await assert.rejects(mk()({ platform: 'codex', mode: 'owner', permission: 'bypass', cwd: '/r', prompt: 'p', askApproval: async (q) => { asked.push(q); return 'deny'; } }), (e) => e.code === 'codex_project' && e.friendly);
  assert.equal(seen.length, 0, '거절하면 실행하지 않음');
  assert.equal(asked[0].forced, true);
  assert.equal(asked[0].noRemember, true);
  assert.equal(asked[0].detail, '/r/.codex/rules/team.rules');
  assert.ok(FAIL_TEXT.codex_project);
  const r = await mk()({ platform: 'codex', mode: 'owner', permission: 'bypass', cwd: '/r', prompt: 'p', askApproval: async () => 'once' });
  assert.equal(r.text, '끝', '허용하면 실행');
  const none = createExecute({ runners, codexGuard: async () => true, codexProject: async () => [], codexHomeDir: '/h', codexHome: (d) => d });
  const before = asked.length;
  await none({ platform: 'codex', mode: 'owner', permission: 'ask', cwd: '/r', prompt: 'p', askApproval: async (q) => { asked.push(q); return 'once'; } });
  assert.equal(asked.length, before, '설정이 없으면 묻지 않음');
});

test('원본 답: GitHub·Slack 은 부른 사람 글에 달리므로 "요청" 줄을 붙이지 않고, GitLab·Jira 는 붙여요', () => {
  assert.equal(replyText('답', { botName: 'CI 지킴이', asker: '@octocat', ownerAsked: false, source: 'github' }), '답');
  assert.equal(replyText('답', { botName: 'CI 지킴이', asker: '@octocat', ownerAsked: false, source: 'jira' }), '답\n\n— @octocat님 요청 · CI 지킴이');
});

test('대화 설정 카드 [연결]·[규칙 켜기]: 모양 확인, 이미 바뀌었는지, 카드 글', () => {
  assert.equal(cleanSetup({ type: 'connect', provider: 'google' }), null, '서버에 없는 공급자(Google 은 PR 12)');
  assert.deepEqual(cleanSetup({ type: 'connect', provider: 'github', repos: ['owner/api', '../x', 'owner/api'] }), { type: 'connect', provider: 'github', repos: ['owner/api'] });
  assert.equal(cleanSetup({ type: 'rule', provider: 'github', groups: ['nope'] }), null, '묶음이 없으면 버림');
  const rule = cleanSetup({ type: 'rule', provider: 'github', groups: ['ci_failed'], repos: ['owner/api'], branches: ['main', 'bad branch'], room: 12, instructions: '원인을 봐 줘', replySource: true }, { rooms: [12] });
  assert.deepEqual(rule.branches, ['main']);
  assert.equal(rule.room, 12);
  const { setups } = takeSetups('켤게요\n<ohabout-setup>{"type":"connect","provider":"github","repos":["owner/api"]}</ohabout-setup>', { keep: true, known: {} });
  assert.equal(setups[0].type, 'connect');
  assert.equal(takeSetups('<ohabout-setup>{"type":"connect","provider":"github"}</ohabout-setup>', { keep: false }).setups.length, 0, '주인 대화가 아니면 버림');
  assert.equal(setupDone({ type: 'connect', provider: 'github', repos: ['owner/api'] }, { connectors: [{ provider: 'github', state: 'on', scopes: ['owner/api', 'owner/web'] }] }), true);
  assert.equal(setupDone({ type: 'connect', provider: 'github', repos: ['owner/x'] }, { connectors: [{ provider: 'github', state: 'on', scopes: ['owner/api'] }] }), false);
  assert.equal(setupDone(rule, { triggers: [{ kind: 'github', events: { groups: ['ci_failed'], repos: ['owner/api'] }, targetRoom: 12 }] }), true);
  const c = setupCard({ type: 'connect', provider: 'github', repos: ['owner/api'] }, { handle: 'ci-guard', ghSlug: 'ohabout-acme' });
  assert.equal(c.kind, '연결');
  assert.match(c.title, /GitHub owner\/api/);
  assert.equal(c.rows[0][1], '@ohabout-acme ci-guard 할 말 · 라벨 ohabout:ci-guard');
  const rc = setupCard(rule, { roomTitle: () => '배포 준비' });
  assert.equal(rc.kind, '규칙 켜기');
  assert.match(rc.title, /owner\/api의 main에서 CI 실패 이벤트가 오면 → 에이전트가 살펴 배포 준비에 올려요\. 그 이슈·PR에도 답글을 달아요\. 내가 일으킨 결과에도 깨어나요\./);
});

test('지침: 서버에 GitHub 앱이 있을 때만 [연결]·[규칙] 제안을 알려요', () => {
  assert.match(setupRules({}), /외부 연결은 아직 이 서버에서 쓸 수 없어요/);
  const t = setupRules({ github: { slug: 'ohabout-acme', connected: true, repos: ['owner/api'] } });
  assert.match(t, /"type":"connect"/);
  assert.match(t, /"type":"rule"/);
  assert.match(t, /지금 연결된 저장소: owner\/api/);
  assert.match(t, /@ohabout-acme <핸들>/);
});

test('트리거 이름·규칙 문장(목업 10)', () => {
  assert.equal(triggerTitle({ kind: 'github', events: { groups: ['ci_failed', 'conflict'], repos: ['owner/api'] }, replySource: true }), 'CI 실패·병합 충돌 · owner/api · GitHub에도 답');
  assert.equal(ghRuleSentence(cleanGhRule({ groups: ['new'], skipOwn: false })), '고른 저장소에서 새 이슈·PR 이벤트가 오면 → 에이전트가 살펴 봇 화면에 올려요. 내 글로도 깨어나요 · 고리 한도만 막아요.');
});

test('방 핵심 사본: 설정 카드의 GitHub 묶음·저장소 모양이 hookPresets/github.mjs 와 같아요', () => {
  assert.deepEqual(SETUP_GH_GROUPS, GH_GROUPS.map((g) => [g.id, g.label]));
  for (const r of ['owner/api', 'a.b/c-d', '../x', 'a/..', 'bad', 'a/b/c']) assert.equal(cleanSetup({ type: 'connect', provider: 'github', repos: [r] }).repos.length, isGhRepo(r) ? 1 : 0, r);
});
