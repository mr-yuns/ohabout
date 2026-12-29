// 앞에서 만든 브랜치 이어 고치기(S2B-21): "방금 더한 줄을 바꿔 줘"가 같은 브랜치·같은 PR 에 더해지는지, 실제 git 저장소와 로컬 bare 원격으로 처음부터 끝까지.
// 방 서버·gh·glab·AI 는 가짜예요. AI 가짜는 진짜처럼 지금 작업 폴더의 파일을 보고 고쳐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openOwned, sealOwned } from '../core/sealed.mjs';
import { sealInbox, sealOwnerAsk } from '../core/serviceBotInbox.mjs';
import { sharedTextIn } from '../core/l10n.mjs';
import { failText } from '../core/serviceBotText.mjs';
import { SvcRunner } from '../electron/serviceBots/runner.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { closeWorktree, finishWorktree, forgetWorktree, lookBranch, openWorktree, quietUrl, settleBranch, svcGit } from '../electron/serviceBots/worktree.mjs';
import { parseReply } from '../electron/serviceBots/policy.mjs';
import { git as realGit } from '../electron/taskWorktree.mjs';

// 이 Mac 의 git 설정이 섞이지 않게
const HOME = realpathSync(mkdtempSync(join(tmpdir(), 'svc-more-home-')));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(HOME, 'gitconfig'), GIT_CONFIG_SYSTEM: '/dev/null' });
writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[user]\n\tname = 주인\n\temail = owner@example.com\n[init]\n\tdefaultBranch = main\n');

const T = { timeout: 120_000 }, LONG = { timeout: 300_000 }; // LONG: 저장소를 여럿 만드는 것
const OWNER = 7, OTHER = 9, ROOM = 50, ROOM2 = 51;
const me = (() => { const k = generateKeyPair(); return { userId: OWNER, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() }; })();
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const tryGit = (cwd, ...a) => { try { return git(cwd, ...a); } catch { return ''; } };
const err = (code, status) => Object.assign(new Error(code), { code, status });
const until = async (pred, what, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (pred()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`${what} 을(를) 기다리다 끝났어요`); };
const put = (dir, name, text) => { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), text); };
const PICK = '<ohabout-branch n="1"/>';
const asked = (o) => /<ohabout-branch n="번호"\/>/.test(o.prompt);

/** forge: github·gitlab·''(원격은 있지만 PR 만들 곳이 아님)·null(원격 없음) */
function world({ forge = 'github', platform = 'claude', permission = 'bypass' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-more-')));
  const work = join(root, 'work'), far = join(root, 'far.git');
  git(root, 'init', '-q', work);
  put(work, 'README.md', '# 앱\n');
  git(work, 'add', '.');
  git(work, 'commit', '-qm', 'first');
  git(root, 'init', '--bare', '-q', far);
  if (forge !== null) {
    git(work, 'remote', 'add', 'origin', forge ? `https://${forge}.com/o/r.git` : far);
    git(work, 'remote', 'set-url', '--push', 'origin', far);
    git(work, 'push', '-q', far, 'main');
  }
  const w = { root, work, far, calls: [], turns: [], acks: new Map(), cards: [], asks: [], prs: [], tools: [], queue: [], warns: [], messages: new Map(), seen: { trees: new Map(), branches: new Map() }, n: 100, settings: { platform, permission, purpose: '고쳐요', repo: work } };
  const bots = new Map([3, 4].map((id) => [id, { id, name: '봇', handle: `b-${id}`, ownerId: OWNER, hostDevice: 'mac-a', state: 'on', rev: 1, places: [{ roomId: ROOM, placedAt: '2026-01-01T00:00:00Z' }, { roomId: ROOM2, placedAt: '2026-01-01T00:00:00Z' }], aiConsent: {} }]));
  const boxes = new Map(); // 같은 설정이면 같은 봉투(도는 동안 설정이 바뀌면 멈춰요)
  const sealed = (id) => { const k = `${id} ${JSON.stringify(w.settings)}`; if (!boxes.has(k)) boxes.set(k, sealOwned(w.settings, me, { key: `svcbot:${id}`, rev: 1 })); return boxes.get(k); };
  const api = async (m, p, b) => {
    if (p.endsWith('/claim')) return { items: w.queue.splice(0, 1), leaseMs: 600000 };
    if (p.endsWith('/lease')) return { leaseUntil: new Date(Date.now() + 600000).toISOString() };
    if (p.endsWith('/ack')) { w.acks.set(p.split('/').at(-2), b); return {}; }
    if (p.endsWith('/release')) return {};
    if (p === '/api/svc-bots') return { bots: [...bots.values()].map(({ id, name }) => ({ id, name })) };
    const bot = /^\/api\/svc-bots\/(\d+)$/.exec(p);
    if (bot) { const x = bots.get(Number(bot[1])); return { bot: { ...x, sealed: sealed(x.id) } }; }
    if (/\/(github|gitlab|jira|slack|google)$/.test(p)) throw err('none', 404);
    if (p.endsWith('/triggers')) return { triggers: [] };
    if (p.endsWith('/connectors')) return { connectors: [] };
    if (/\/runs\?/.test(p)) return { runs: [] };
    if (m === 'PATCH' && /\/runs\/\d+$/.test(p)) return {};
    if (p === '/api/rooms') return { rooms: [] };
    if (p === '/api/me/ai-consents') return { grants: [{ version: 1, scope: 'service', provider: w.settings.platform, roomId: null }] };
    if (/^\/api\/rooms\/\d+\/ai-consents\?/.test(p)) return { serviceCallers: [OWNER, OTHER], authors: [OWNER, OTHER] };
    const msg = /messages\/(\d+)$/.exec(p);
    if (m === 'GET' && msg) return { message: w.messages.get(Number(msg[1])) };
    const before = /before=(\d+)/.exec(p);
    if (m === 'GET' && before) return { messages: [...w.messages.values()].filter((x) => x.id < Number(before[1]) && x.old), hasMore: false };
    if (m === 'GET' && p.startsWith('/api/rooms/')) return { room: { title: '채널' }, members: [{ userId: OWNER, name: '나주인' }, { userId: OTHER, name: '이동료' }], messages: [] };
    if (m === 'POST' && p.endsWith('/messages')) { w.cards.push(b.body); return { messages: [{ id: 900 }] }; }
    if (m === 'PATCH') { w.cards.push(b.body); return {}; }
    throw err(`모르는 요청 ${m} ${p}`, 500);
  };
  const tool = async (cmd, args) => {
    if (basename(cmd) === 'git-lfs') { w.tools.push('git-lfs push'); return ''; }
    const at = (k) => args[args.indexOf(k) + 1];
    const lab = cmd === 'glab', branch = at(lab ? '--source-branch' : '--head');
    w.tools.push(`${cmd} ${args[1]}`);
    if (w.toolFails) throw Object.assign(err('gh', 1), { stderr: 'not logged in' });
    assert.equal(at('-R'), lab ? 'https://gitlab.com/o/r' : 'o/r');
    if (args[1] === 'list') {
      return JSON.stringify(w.prs.filter((x) => x.branch === branch).map((x) => (lab ? { iid: x.number, web_url: x.url, state: x.state === 'open' ? 'opened' : x.state, source_project_id: x.fork ? 2 : 1, target_project_id: 1 } : { number: x.number, url: x.url, state: x.state.toUpperCase(), isCrossRepository: !!x.fork })));
    }
    const number = w.prs.length + 11;
    w.prs.push({ branch, number, state: 'open', url: lab ? `https://gitlab.com/o/r/-/merge_requests/${number}` : `https://github.com/o/r/pull/${number}` });
    return w.prs.at(-1).url;
  };
  const run = async (o) => {
    const call = { prompt: o.prompt, mode: o.mode, cwd: o.cwd, branch: tryGit(o.cwd, 'symbolic-ref', '--short', 'HEAD'), readme: existsSync(join(o.cwd, 'README.md')) ? readFileSync(join(o.cwd, 'README.md'), 'utf8') : '' };
    w.calls.push(call);
    const turn = w.turns.shift();
    assert.ok(turn !== undefined, '더 물을 차례가 아니에요');
    return { text: typeof turn === 'function' ? await turn({ ...call, signal: o.signal, step: () => o.onProgress('고치는 중') }) : turn, usage: {} };
  };
  w.app = (over = {}) => {
    const runner = new SvcRunner({
      permissionSeen: { get: () => permission, set() {} }, me: () => me, device: () => 'mac-a', leaseEveryMs: 1e6, wakeEveryMs: 1e6, cardEveryMs: 0, ackBackoffMs: [], api,
      home: new SvcHome({ root: () => root, server: () => 'https://h', userId: () => OWNER, seal: (id, kind, bytes) => Buffer.from(bytes), open: (id, kind, blob) => blob, trees: { get: (id) => w.seen.trees.get(id), set: (id, v) => w.seen.trees.set(id, v) }, branches: { get: (id) => w.seen.branches.get(id), set: (id, v) => w.seen.branches.set(id, structuredClone(v)) } }),
      execute: createExecute({ runners: { claude: run, codex: run, acp: run }, available: () => true, acpReady: async () => ({ ready: 'ok' }), codexHomeDir: root, codexHome: async () => ({ home: root }), codexGuard: async () => ({ ok: true }), codexProject: async () => [] }),
      askApproval: async (r) => { w.asks.push(r); await w.onAsk?.(r); return w.answer ?? 'once'; }, trash: async (path) => rmSync(path, { recursive: true }),
      log: { info() {}, warn: (_, text, e) => w.warns.push(`${text} ${e?.message || ''} ${e?.stderr || ''}`) },
      git: { finish: (wt, o) => finishWorktree(wt, { ...o, tool, ...(w.gitRun ? { gitRun: w.gitRun } : {}) }), look: (wt, item, o) => lookBranch(wt, item, { ...o, tool, ...(w.gitRun ? { gitRun: w.gitRun } : {}) }) },
      ...over,
    });
    runner.setUser({ id: OWNER, features: { serviceBots: true } });
    w.runner = runner;
    return runner;
  };
  const send = (it, sealedPayload) => {
    const run = w.n += 1;
    const id = `${'R'.repeat(19)}${run}`;
    const item = { id, botId: 3, runId: run, triggerId: null, kind: 'chat', source: 'ohabout', roomId: null, messageId: null, askerId: OWNER, state: 'claimed', tries: 1, leaseToken: `t${run}`, ...it };
    w.last = { ...item, sealedPayload: sealedPayload(item) };
    w.queue.push(w.last);
    return id;
  };
  /** 끝난 실행의 결과: 서버에 보낸 것과 요약, 화면이 그리는 덧붙임 줄 */
  const result = async (id) => {
    await until(() => w.acks.has(id), `실행 ${id}`);
    await until(() => !w.runner.active().length, '정리');
    const b = w.acks.get(id);
    const s = b.summary ? openOwned(b.summary, me, { key: `svcrun:${Number(id.slice(19))}`, rev: 1 }).value : {};
    return { ...b, ...s, line: s.l10n ? sharedTextIn('ko', 'notes.svc.note', s.l10n).text : '' };
  };
  w.wait = result;
  w.push = (text, it = {}) => send(it, (item) => (item.kind === 'chat' ? sealOwnerAsk({ text }, me, { botId: item.botId, inboxId: item.id, kind: 'chat' }) : item.kind === 'manual' ? sealOwnerAsk({ manual: true }, me, { botId: item.botId, inboxId: item.id, kind: 'manual' }) : sealInbox({ source: item.source, kind: 'event', event: 'x', text }, me, { botId: item.botId, inboxId: item.id })));
  /** 부탁 하나를 끝까지. turns: AI 가 차례마다 하는 일(글이거나 함수) */
  w.say = async (text, turns, it) => {
    w.turns.push(...turns);
    const id = w.push(text, it);
    if (w.runner) w.runner.wake(); else w.app();
    const r = await result(id);
    assert.equal(w.turns.splice(0).length, 0, `남은 차례: ${r.result} ${r.error || ''} ${w.warns.join(' / ')}`);
    return r;
  };
  w.mention = (text, turns, { by = OWNER, roomId = ROOM } = {}) => {
    const messageId = w.n + 1000;
    w.messages.set(messageId, { id: messageId, kind: 'chat', authorId: by, authorName: by === OWNER ? '나주인' : '이동료', body: `@봇 ${text}`, createdAt: '2026-12-02T00:30:00.000Z', meta: {} });
    return w.say(text, turns, { kind: 'mention', messageId, roomId, askerId: by });
  };
  w.tip = (branch) => tryGit(work, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`);
  w.sent = (branch) => tryGit(far, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`);
  w.show = (at, name) => tryGit(work, 'show', `${at}:${name}`);
  w.bots = () => git(work, 'branch', '--list', 'ohabout/*', '--format=%(refname:short)').split('\n').filter(Boolean);
  return w;
}
const add = (line) => ({ cwd }) => { appendFileSync(join(cwd, 'README.md'), `${line}\n`); return `README 에 ${line} 을 더했어요`; };
const change = (from, to) => ({ cwd, readme }) => { assert.ok(readme.includes(from), `앞에서 더한 줄이 보여야 해요: ${readme}`); writeFileSync(join(cwd, 'README.md'), readme.replace(from, to)); return `${to} 로 바꿨어요`; };

test('방금 더한 줄을 바꿔 달라고 하면 같은 브랜치·같은 PR 에 더해요(Claude·Codex·ACP 모두)', T, async () => {
  for (const platform of ['claude', 'codex', 'gemini']) {
    const w = world({ platform });
    const one = await w.say('README 에 설치 방법을 더해 줘', [add('설치 방법')]);
    assert.deepEqual([one.result, one.pr?.number, one.files], ['done', 11, 1], platform);
    assert.equal(asked(w.calls[0]), false, '이어 고칠 것이 없으면 목록도 없음');
    const { branch } = one, tip = w.sent(branch);
    put(w.work, 'mine.txt', '주인이 그사이 더한 것\n');
    git(w.work, 'add', '.');
    git(w.work, 'commit', '-qm', 'mine');

    const two = await w.say('방금 더한 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
    const [, first, again] = w.calls;
    assert.ok(asked(first) && first.prompt.includes(`1. ${branch} · PR #11 · README 에 설치 방법 을 더했어요`), first.prompt);
    assert.notEqual(first.branch, branch);
    assert.equal(again.branch, branch, '그 브랜치를 열어 다시 물음');
    assert.equal(asked(again), false, '다시 고르게 하지 않음');
    assert.deepEqual([two.result, two.branch, two.pr?.number, two.files, two.line], ['done', branch, 11, 1, ''], platform);
    assert.equal(w.prs.length, 1, 'PR 을 새로 만들지 않음');
    assert.equal(git(w.far, 'rev-parse', `${branch}~1`), tip, '앞 커밋 위에 하나 더함');
    assert.equal(w.show(branch, 'README.md'), '# 앱\n시작하기');
    assert.equal(w.show(branch, 'mine.txt'), '', '주인의 다른 일은 섞이지 않음');
    assert.deepEqual(w.bots(), [branch], '고르느라 연 빈 브랜치는 남지 않음');
    assert.equal(git(w.work, 'worktree', 'list').split('\n').length, 1);
    assert.deepEqual(w.asks, []);

    if (platform !== 'claude') continue;
    // 세 번째도 이어서
    const three = await w.say('시작하기도 바꿔 줘', [PICK, change('시작하기', '처음 쓰기')]);
    assert.deepEqual([three.pr?.number, three.files, git(w.far, 'rev-list', '--count', `main..${branch}`)], [11, 1, '3']);
    // 열었지만 고칠 것이 없었으면 브랜치와 PR 은 그대로
    const four = await w.say('지금 뭐라고 돼 있어?', [PICK, ({ readme }) => (readme.includes('처음 쓰기') ? '처음 쓰기예요' : '못 봤어요')]);
    assert.deepEqual([four.text, four.files, w.tip(branch), w.prs.length], ['처음 쓰기예요', 0, w.sent(branch), 1]);
  }
});

test('관계없는 새 일은 지금처럼 새 브랜치·새 PR', T, async () => {
  const w = world();
  const one = await w.say('README 에 설치 방법을 더해 줘', [add('설치 방법')]);
  const two = await w.say('LICENSE 파일을 만들어 줘', [({ cwd }) => { put(cwd, 'LICENSE', 'MIT\n'); return 'LICENSE 를 만들었어요'; }]);
  assert.ok(asked(w.calls[1]));
  assert.notEqual(two.branch, one.branch);
  assert.deepEqual([two.pr.number, two.line, w.show(two.branch, 'README.md')], [12, '', '# 앱']);
  // 최근 것이 앞
  const three = await w.say('설치 방법 줄을 바꿔 줘', ['<ohabout-branch n="2"/>', change('설치 방법', '설치')]);
  assert.deepEqual([three.branch, three.pr.number], [one.branch, 11]);
});

test('GitLab 은 같은 MR 에, PR 을 만들 곳이 아니면 브랜치에만, 원격이 없으면 이 Mac 의 브랜치에 이어요', T, async () => {
  for (const [forge, number, line] of [['gitlab', 11, /^$/], ['', undefined, /PR은 만들지 않았어요/], [null, undefined, /origin\)가 없어/]]) {
    const w = world({ forge });
    const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    const two = await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
    assert.deepEqual([two.result, two.branch, two.pr?.number, two.files], ['done', one.branch, number, 1], String(forge));
    assert.match(two.line, line);
    assert.equal(git(w.work, 'rev-list', '--count', `main..${one.branch}`), '2');
    if (forge !== null) assert.equal(w.sent(one.branch), w.tip(one.branch));
    if (forge === 'gitlab') assert.ok(w.calls[1].prompt.includes('MR !11') && /merge_requests\/11$/.test(two.pr.url));
  }
});

test('앞 브랜치가 병합·닫힘·삭제됐으면 새 브랜치에서 하고 결과에 말해요', T, async () => {
  const cases = [
    ['닫힘', (w) => { w.prs[0].state = 'closed'; }, /닫혔어요/, '앞 PR(#11)이 닫혀 새 브랜치에서 했어요.', 12],
    ['원격에서 삭제', (w, b) => { w.prs = []; git(w.far, 'branch', '-D', b); }, /삭제됐어요/, (b) => `앞 브랜치(${b})가 삭제돼 새 브랜치에서 했어요.`, 11],
    ['병합(fork 의 같은 이름은 보지 않음)', (w, b) => { w.prs[0].state = 'merged'; w.prs.push({ ...w.prs[0], number: 90, state: 'open', fork: true, branch: b }); }, /병합됐어요/, '앞 PR(#11)이 병합돼 새 브랜치에서 했어요.', 13],
  ];
  for (const [what, end, told, line, number] of cases) {
    const w = world();
    const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    const tip = w.tip(one.branch);
    end(w, one.branch);
    const two = await w.say('방금 줄을 바꿔 줘', [PICK, add('시작하기')]);
    assert.match(w.calls[2].prompt, told, what);
    assert.equal(asked(w.calls[2]), false);
    assert.notEqual(two.branch, one.branch, what);
    assert.deepEqual([two.result, two.line, two.pr.number], ['done', typeof line === 'string' ? line : line(one.branch), number], what);
    assert.equal(sharedTextIn('en', 'notes.svc.note', two.l10n).text.startsWith('The earlier '), true);
    assert.equal(w.tip(one.branch), tip, '앞 브랜치는 건드리지 않음');
    // 끝난 브랜치는 다음 목록에 없음
    await w.say('또 바꿔 줘', ['알겠어요']);
    assert.ok(!w.calls.at(-1).prompt.includes(one.branch) && w.calls.at(-1).prompt.includes(two.branch), what);
  }
  // 원격이 없어도 저장소에 합쳤으면 새로. 아무것도 고치지 않았으면 새 브랜치 이야기도 없음
  const w = world({ forge: null });
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  git(w.work, 'merge', '-q', '--no-ff', '--no-edit', one.branch);
  const two = await w.say('방금 줄이 뭐였지?', [PICK, ({ readme }) => (readme.includes('설치 방법') ? '설치 방법이에요' : '못 봤어요')]);
  assert.deepEqual([two.text, two.branch, two.line], ['설치 방법이에요', '', '']);
  git(w.work, 'branch', '-D', one.branch);
});

test('원격 브랜치에 여기 없는 커밋이 있으면 가져오지도 강제로 올리지도 않고 사람에게 말해요. 받은 뒤 다시 하면 그 위에 더해요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const peer = join(w.root, 'peer');
  git(w.root, 'clone', '-q', '-b', one.branch, w.far, peer);
  put(peer, 'theirs.txt', '남이 더한 것\n');
  git(peer, 'add', '.');
  git(peer, 'commit', '-qm', 'theirs');
  git(peer, 'push', '-q', 'origin', one.branch);
  const theirs = w.sent(one.branch);

  const two = await w.say('방금 줄을 바꿔 줘', [PICK]);
  assert.deepEqual([two.result, two.error, two.branch, w.sent(one.branch)], ['failed', 'branch_ahead', one.branch, theirs]);
  assert.match(failText('branch_ahead'), /받고\(pull\) 다른 브랜치로 돌아온 뒤/); // 받은 채로 두면 branch_open 에 걸려요
  assert.deepEqual(w.bots(), [one.branch]);

  git(w.work, 'fetch', '-q', w.far, `${one.branch}:${one.branch}`);
  const three = await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([three.result, three.pr.number, three.files, git(w.far, 'rev-parse', `${one.branch}~1`)], ['done', 11, 1, theirs], '남의 커밋은 이번에 바꾼 것으로 세지 않음');

  // 확인한 뒤 일하는 사이에 남이 올림: git 이 거절하고, 고친 것은 이 Mac 에
  git(peer, 'pull', '-q', 'origin', one.branch);
  const four = await w.say('또 바꿔 줘', [PICK, (o) => {
    put(peer, 'late.txt', '늦게\n'); git(peer, 'add', '.'); git(peer, 'commit', '-qm', 'late'); git(peer, 'push', '-q', 'origin', one.branch);
    return change('시작하기', '처음 쓰기')(o);
  }]);
  assert.equal(w.sent(one.branch), git(peer, 'rev-parse', 'HEAD'));
  assert.equal(four.line, `원격 저장소의 브랜치에 다른 커밋이 있어 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${one.branch}에 있어요.`);
  assert.equal(w.show(one.branch, 'README.md'), '# 앱\n처음 쓰기');
});

test('봇이 이미 올린 커밋을 고쳐 써도(amend) 강제로 올리지 않고 그 위에 더해요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const tip = w.sent(one.branch);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { const text = change('설치 방법', '시작하기')(o); git(o.cwd, 'commit', '-qa', '--amend', '-m', 'amended'); return text; }]);
  assert.deepEqual([two.result, two.line, two.pr.number, two.files], ['done', '', 11, 1]);
  assert.equal(git(w.far, 'rev-parse', `${one.branch}~1`), tip);
  assert.equal(git(w.far, 'show', `${one.branch}:README.md`), '# 앱\n시작하기');
});

test('주인이 그 브랜치를 체크아웃해 쓰고 있으면 열지 않고 사람 말로. 바꾸고 [다시 시도]하면 봇에게 다시 고르게 하지 않고 이어 가요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  git(w.work, 'checkout', '-q', one.branch);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK]);
  assert.deepEqual([two.result, two.error, two.branch], ['failed', 'branch_open', one.branch], '어느 브랜치인지 요약에 실음');
  assert.match(failText('branch_open'), /^이어서 고칠 브랜치를 다른 폴더에서 쓰고 있어요/);
  assert.equal(git(w.work, 'symbolic-ref', '--short', 'HEAD'), one.branch);
  assert.deepEqual(w.bots(), [one.branch]);

  git(w.work, 'checkout', '-q', 'main');
  w.acks.clear();
  w.turns.push(change('설치 방법', '시작하기'));
  w.queue.push({ ...w.last, runId: w.n += 1 });
  w.runner.wake();
  await until(() => w.acks.size, '다시 시도');
  await until(() => !w.runner.active().length, '정리');
  assert.deepEqual([[...w.acks.values()][0].result, w.calls.at(-1).branch, w.prs.length], ['done', one.branch, 1]);
});

test('이어받지 않는 것: 다른 봇·다른 저장소·다른 채널·남이 시작한 실행·봇이 스스로 도는 일', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const none = async (what, r) => { await r; assert.equal(asked(w.calls.at(-1)), false, what); assert.ok(!w.calls.at(-1).prompt.includes(one.branch), what); };
  await none('다른 봇', w.say('방금 줄을 바꿔 줘', ['몰라요'], { botId: 4 }));
  await none('[지금 실행]', w.say('', ['했어요'], { kind: 'manual' }));
  await none('채널에서 부르면 봇 대화의 것은 보이지 않음', w.mention('방금 줄을 바꿔 줘', ['몰라요']));
  await none('남이 부름', w.mention('방금 줄을 바꿔 줘', ['몰라요'], { by: OTHER }));
  // 채널에서 만든 것은 그 채널과 봇 대화에서만
  const two = await w.mention('CHANGES 를 만들어 줘', [({ cwd }) => { put(cwd, 'CHANGES', '1\n'); return 'CHANGES 를 만들었어요'; }]);
  await w.mention('다른 채널', ['몰라요'], { roomId: ROOM2 });
  assert.equal(asked(w.calls.at(-1)), false);
  const three = await w.mention('방금 만든 것을 바꿔 줘', [PICK, ({ cwd }) => { put(cwd, 'CHANGES', '2\n'); return '바꿨어요'; }]);
  assert.deepEqual([three.branch, three.pr.number], [two.branch, two.pr.number]);
  await w.say('뭐 했어?', ['둘 했어요']);
  assert.ok(w.calls.at(-1).prompt.includes(one.branch) && w.calls.at(-1).prompt.includes(two.branch), '봇 대화는 주인만 봄');

  // 남이 시작한 실행(안전 모드 뒤 주인이 허용)이 만든 브랜치는 적지 않음
  const before = w.seen.branches.get(3).length;
  const theirs = await w.mention('LICENSE 를 만들어 줘', ['<ohabout-pc-work why="고쳐야 해요">만들기</ohabout-pc-work>', ({ cwd }) => { put(cwd, 'LICENSE', 'MIT\n'); return '만들었어요'; }], { by: OTHER });
  assert.ok(theirs.branch && theirs.pr);
  assert.equal(w.seen.branches.get(3).length, before);
  // 다른 저장소로 바꾼 뒤
  const other = world();
  w.settings.repo = other.work;
  await none('다른 저장소', w.say('방금 줄을 바꿔 줘', ['몰라요']));
});

test('봇이 준 글로는 목록의 번호만 골라요: 없는 번호·이름·브랜치 글은 새 브랜치에서 그대로', { ...T, skip: process.platform === 'linux' && 'ci/app-test.sh mac 에서 돌아요' }, async () => {
  assert.deepEqual(['<ohabout-branch n="2"/>', "가요 <ohabout-branch n='12' />", '```\n<ohabout-branch n="1"/>\n```', '`<ohabout-branch n="1"/>`', '<ohabout-branch n="main"/>', '<ohabout-branch n="-1"/>', '<ohabout-branch>', '`<ohabout-branch n="1"/>` 은 블록이에요', '했어요'].map((t) => parseReply(t).branch), [2, 12, 1, 1, -1, -1, -1, 0, 0]);
  const w = world();
  await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  for (const bad of ['<ohabout-branch n="7"/>', '<ohabout-branch n="main"/>', '<ohabout-branch name="main"/>']) {
    const before = w.bots();
    const two = await w.say('방금 줄을 바꿔 줘', [bad, add('새 줄')]);
    assert.match(w.calls.at(-1).prompt, /목록에 없어요/);
    assert.ok(two.branch && !before.includes(two.branch));
    assert.equal(git(w.work, 'rev-parse', 'main'), git(w.work, 'rev-parse', `${two.branch}~1`));
  }
  // 이미 고친 뒤에 고르면 고친 것을 버리지 않고 그 자리에서
  const two = await w.say('방금 줄을 바꿔 줘', [({ cwd }) => { put(cwd, 'x.txt', '1\n'); return PICK; }, '했어요']);
  assert.match(w.calls.at(-1).prompt, /이미 고친 것이 있어/);
  assert.equal(w.show(two.branch, 'x.txt'), '1');
});

test('껐다 켠 뒤: 다시 고르게 하지 않고 그 브랜치에서 이어요. 하다 만 커밋도 확인 목록에 들어요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  w.runner.setUser(null);
  // 이어 고치다 앱이 꺼짐
  let hung = false;
  w.turns.push(PICK, ({ cwd, step }) => { put(cwd, 'Makefile', 'all:\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', '하다 만 것'); step(); hung = true; return new Promise(() => {}); });
  const id = w.push('방금 줄을 바꿔 줘');
  w.app();
  await until(() => hung, '꺼질 자리');
  const seen = w.calls.length;
  w.runner = null;
  w.answer = 'deny';
  w.turns.push(change('설치 방법', '시작하기'));
  w.queue.push({ ...w.last, leaseToken: 'again' });
  w.app();
  const two = await w.wait(id);
  assert.deepEqual([w.calls.length - seen, w.calls.at(-1).branch], [1, one.branch], 'AI 는 한 번만 더');
  assert.ok(w.asks.at(-1).detail.includes('⚠ Makefile') && w.asks.at(-1).detail.includes('README.md'), '빌드 파일이 바뀌어 물음');
  assert.ok(!w.asks.at(-1).reason.includes('만들지 않은'), '꺼진 실행의 커밋도 봇이 만든 것');
  assert.deepEqual([two.result, two.branch, two.files], ['done', one.branch, 1], '이번에 바뀐 파일만 셈');
  assert.match(two.line, /허용하지 않아/);
  assert.notEqual(w.sent(one.branch), w.tip(one.branch));

  // 거절해 올리지 않은 것 위에 이어 고치면 나갈 것을 모두 다시 물음
  w.answer = 'once';
  const three = await w.say('한 번 더 바꿔 줘', [PICK, change('시작하기', '처음 쓰기')]);
  assert.ok(w.asks.at(-1).detail.includes('⚠ Makefile'));
  assert.deepEqual([three.pr.number, three.files, w.sent(one.branch)], [11, 1, w.tip(one.branch)]);
  const n = w.asks.length;
  await w.say('또 바꿔 줘', [PICK, change('처음 쓰기', '끝')]);
  assert.equal(w.asks.length, n, '이미 올린 것은 다시 묻지 않음');
});

test('같은 PR 에 올린 뒤 알리기 전에 꺼지면: 다시 고치거나 올리지 않고 그 PR 을 결과로. 그 뒤에도 이어 고쳐요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  w.runner.setUser(null);
  let sent = false;
  w.turns.push(PICK, change('설치 방법', '시작하기'));
  const id = w.push('방금 줄을 바꿔 줘');
  w.app({ git: { finish: async (wt, o) => { await finishWorktree(wt, { ...o, tool: async () => assert.fail('PR 을 만들지 않음') }); sent = true; return new Promise(() => {}); }, look: (wt, item, o) => lookBranch(wt, item, { ...o, tool: async () => JSON.stringify([{ number: 11, url: one.pr.url, state: 'OPEN' }]) }) } });
  await until(() => sent, '꺼질 자리');
  const [seen, tip] = [w.calls.length, w.sent(one.branch)];
  w.queue.push({ ...w.last, leaseToken: 'again' });
  w.app();
  const two = await w.wait(id);
  assert.deepEqual([two.result, two.branch, two.pr?.number, two.files, w.calls.length, w.sent(one.branch)], ['done', one.branch, 11, 1, seen, tip]);
  const three = await w.say('또 바꿔 줘', [PICK, change('시작하기', '처음 쓰기')]);
  assert.deepEqual([three.pr?.number, three.files, git(w.far, 'rev-parse', `${one.branch}~1`), w.prs.length], [11, 1, tip, 1]);
});

test('이어 열었다가 끊겨 남은 폴더를 나중에 치워도 브랜치는 남아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const { home } = w.runner;
  const open = (n, from) => openWorktree({ repo: w.work, dir: join(w.root, `t${n}`), branch: 'ohabout/sb3-chat-r900', from });
  const first = await open(1);
  const { from } = await lookBranch(first, home.branchesOf(3)[0], { tool: async () => '[]' });
  await closeWorktree(first, { keepBranch: false });
  const wt = await open(2, from);
  assert.deepEqual([wt.branch, from.start, from.base], [branch, w.sent(branch), w.sent(branch)]);
  home.noteTree(3, { ...wt, inboxId: 'x' });
  const left = home.treesOf(3).at(-1);
  rmSync(wt.dir, { recursive: true });
  await forgetWorktree(left, { emptyBranch: true });
  assert.deepEqual([w.bots(), git(w.work, 'worktree', 'list').split('\n').length], [[branch], 1]);
});

test('확인한 뒤 여는 사이에 주인이 그 브랜치를 체크아웃하면 그때도 사람 말로 멈춰요', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  w.app({ git: { look: async (wt, item, o) => { const r = await lookBranch(wt, item, { ...o, tool: async () => '[]' }); git(w.work, 'checkout', '-q', one.branch); return r; } } });
  const two = await w.say('방금 줄을 바꿔 줘', [PICK]);
  assert.deepEqual([two.result, two.error, git(w.work, 'worktree', 'list').split('\n').length], ['failed', 'branch_open', 1]);
});

test('멈추면 커밋은 그 브랜치에 남고, 잇달아 온 두 부탁은 차례로 같은 브랜치에', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  let on = false;
  w.turns.push(PICK, ({ cwd, signal }) => { git(cwd, 'commit', '-q', '--allow-empty', '-m', '반쯤'); on = true; return new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason))); });
  const id = w.push('방금 줄을 바꿔 줘');
  w.runner.wake();
  await until(() => on, '도는 중');
  w.runner.cancel(w.last.runId);
  assert.equal((await w.wait(id)).result, 'cancelled');
  assert.equal(git(w.work, 'log', '-1', '--format=%s', one.branch), '반쯤');
  assert.equal(git(w.work, 'worktree', 'list').split('\n').length, 1);

  w.turns.push(PICK, change('설치 방법', '하나'), PICK, change('하나', '둘'));
  const ids = [w.push('하나로'), w.push('둘로')];
  w.runner.wake();
  const got = [];
  for (const x of ids) got.push(await w.wait(x));
  assert.deepEqual(got.map((r) => [r.result, r.branch, r.pr?.number]), [['done', one.branch, 11], ['done', one.branch, 11]]);
  assert.equal(git(w.far, 'show', `${one.branch}:README.md`), '# 앱\n둘');
  assert.deepEqual(w.asks, [], '멈춘 실행의 커밋은 봇의 것이라 주인의 커밋이라고 묻지 않음');
});

test('이 Mac 에서 브랜치만 지웠으면 앞에 올린 그대로일 때 되살려 이어요. gh 를 쓸 수 없어도 적어 둔 PR 로', T, async () => {
  const w = world();
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  git(w.work, 'branch', '-D', one.branch);
  w.toolFails = true;
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([two.result, two.branch, two.pr?.number, w.sent(one.branch)], ['done', one.branch, 11, w.tip(one.branch)]);
});

test('보호는 새 브랜치 때와 같은 세기: 에이전트 설정이 바뀐 브랜치는 열지 않고, 앞에서 바꿔 올린 것이 필터의 새 기준이 되지 않아요', T, async () => {
  const w = world();
  const one = await w.say('훅을 더해 줘', [({ cwd }) => { put(cwd, '.claude/settings.json', '{"hooks":{}}'); return '더했어요'; }]);
  const two = await w.say('방금 것을 바꿔 줘', [PICK]);
  assert.deepEqual([two.error, two.branch, w.calls.length], ['branch_agent', one.branch, 2], '그 폴더에서 에이전트를 띄우지 않음');
  assert.match(failText('branch_agent'), /새 브랜치에서 하도록 시켜 주세요/);
  git(w.work, 'merge', '-q', '--no-ff', '--no-edit', one.branch);
  put(w.work, 'z.txt', '1\n');

  // 잠그는 파일의 규칙(.gitattributes)을 지운 것을 주인이 허용해 올린 뒤, 이어 고치며 그 파일을 잠그지 않고 커밋함
  const x = world();
  put(x.work, '.gitattributes', 'secret* filter=git-crypt\n');
  put(x.work, 'secret.txt', 'old\n');
  git(x.work, 'add', '.');
  git(x.work, 'commit', '-qm', 'locked');
  git(x.work, 'push', '-q', x.far, 'main');
  const first = await x.say('규칙을 지워 줘', [({ cwd }) => { rmSync(join(cwd, '.gitattributes')); return '지웠어요'; }]);
  assert.equal(x.asks.length, 1);
  assert.equal(first.pr.number, 11);
  const tip = x.sent(first.branch);
  const next = await x.say('secret 을 바꿔 줘', [PICK, ({ cwd }) => { put(cwd, 'secret.txt', '비밀 값\n'); git(cwd, 'commit', '-qam', 'by agent'); return '바꿨어요'; }]);
  assert.match(next.line, /암호화되지 않은/);
  assert.equal(x.sent(first.branch), tip, '올리지 않음');
});

let days = 0;
/** 주인의 커밋 하나 → 해시. 쓴 시각을 하루씩 떼어 둬요: 앱은 옮기거나 고쳐 쓴 커밋을 쓴 사람과 시각으로 알아보는데, 시험은 한 초 안에 다 해요 */
const own = (cwd, name) => {
  put(cwd, name, '주인의 임시 메모\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', `주인: ${name}`, `--date=${new Date(Date.UTC(2026, 0, days += 1)).toISOString()}`);
  return git(cwd, 'rev-parse', 'HEAD');
};
/** 주인이 그 브랜치에 더한 커밋 하나(올리지 않고 main 으로 돌아옴) → 해시 */
const mineOn = (w, branch, name = 'mine.txt') => {
  git(w.work, 'checkout', '-q', branch);
  const id = own(w.work, name);
  git(w.work, 'checkout', '-q', 'main');
  return id;
};
/** 물은 글의 첫 줄. 봇이 만들지 않은 커밋 n개 */
const told = (n) => `‘봇’이 만들지 않은 커밋 ${n}개도 함께 올라가요.`, vague = (n) => `누가 만들었는지 확인하지 못한 커밋 ${n}개도 함께 올라가요.`;
const reasons = (w) => w.asks.map((a) => a.reason.split('\n')[0]);

test('주인이 그 브랜치에 더하고 올리지 않은 커밋: 봇이 답만 했으면 올리지도 묻지도 않고 한 줄, 고쳤으면 함께 올라간다고 물어요(정함 167)', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch);
  const mine = mineOn(w, branch);

  const two = await w.say('그거 왜 그렇게 했어?', [PICK, '처음 쓰는 분을 위해서요']);
  assert.deepEqual([two.result, two.text, two.files, two.branch, two.pr], ['done', '처음 쓰는 분을 위해서요', 0, '', null]);
  assert.deepEqual([w.sent(branch), w.tip(branch), w.asks], [sent, mine, []], '올리지도 묻지도 않음');
  assert.equal(two.line, `주인이 브랜치 ${branch}에 더한 커밋 1개는 올리지 않았어요.`);
  assert.equal(sharedTextIn('en', 'notes.svc.note', two.l10n).text, `Didn't push the commit the owner added to branch ${branch}.`);

  // 고쳤으면 물음. 거절하면 커밋만 이 Mac 의 브랜치에
  w.answer = 'deny';
  const three = await w.say('설치 방법 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.equal(w.asks.length, 1);
  assert.equal(w.asks[0].reason, `${told(1)}\n· 주인: mine.txt\n허용하지 않으면 이 Mac의 브랜치에만 커밋해 둬요.`);
  assert.deepEqual(w.asks[0].detail.split('\n'), ['README.md', 'mine.txt'], '함께 나갈 파일까지');
  assert.match(three.line, /주인이 push·PR 을 허용하지 않아/);
  assert.deepEqual([w.sent(branch), git(w.work, 'rev-parse', `${branch}~1`)], [sent, mine]);

  // 거절한 뒤에도 주인의 커밋인 것을 잊지 않음: 답만 하면 그대로, 고치면 다시 물음
  const four = await w.say('지금 어떻게 돼 있어?', [PICK, '시작하기예요']);
  assert.deepEqual([w.asks.length, w.sent(branch), four.line], [1, sent, two.line]);
  w.answer = 'once';
  const five = await w.say('한 번 더 바꿔 줘', [PICK, change('시작하기', '처음 쓰기')]);
  assert.deepEqual(reasons(w), [told(1), told(1)]);
  assert.deepEqual([five.line, five.pr.number, five.files, w.sent(branch)], ['', 11, 1, w.tip(branch)]);
  assert.equal(git(w.far, 'show', `${branch}:mine.txt`), '주인의 임시 메모');
  // 이미 올라간 것은 다시 묻지 않음
  await w.say('또 바꿔 줘', [PICK, change('처음 쓰기', '끝')]);
  assert.equal(w.asks.length, 2);
});

test('앞 실행이 올리지 못한 봇의 커밋은 고친 것이 없어도 묻지 않고 올려요. 주인이 합친 기본 브랜치의 커밋은 주인이 더한 수로 세지 않아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch), away = `${w.far}.away`;
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { renameSync(w.far, away); return change('설치 방법', '시작하기')(o); }]);
  assert.match(two.line, /올리지 못했어요/);
  renameSync(away, w.far);
  assert.equal(w.sent(branch), sent);
  const three = await w.say('올려 줘', [PICK, '올릴게요']);
  assert.deepEqual([three.result, three.line, three.pr?.number, w.sent(branch) === w.tip(branch), w.asks], ['done', '', 11, true, []]);

  for (const n of [1, 2, 3]) { put(w.work, `m${n}.txt`, '1\n'); git(w.work, 'add', '.'); git(w.work, 'commit', '-qm', `main ${n}`); }
  git(w.work, 'push', '-q', w.far, 'main');
  git(w.work, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(w.work, 'checkout', '-q', branch);
  git(w.work, 'merge', '-q', '--no-edit', 'main');
  git(w.work, 'checkout', '-q', 'main');
  const four = await w.say('뭐가 바뀌었어?', [PICK, '기본 브랜치를 합쳤네요']);
  assert.equal(four.line, `주인이 브랜치 ${branch}에 더한 커밋 1개는 올리지 않았어요.`);
});

test('주인이 더한 커밋을 봇이 빼거나 고쳐 써도 이력에 남아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const mine = mineOn(w, branch);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { git(o.cwd, 'reset', '-q', '--hard', 'HEAD~1'); return change('설치 방법', '시작하기')(o); }]);
  assert.deepEqual(reasons(w), [told(1)], w.warns.join('\n'));
  assert.deepEqual([two.pr.number, git(w.work, 'rev-parse', `${branch}~1`), w.sent(branch)], [11, mine, w.tip(branch)], '주인의 커밋 위에 더함');
  assert.equal(w.show(mine, 'mine.txt'), '주인의 임시 메모');

  const next = mineOn(w, branch, 'more.txt');
  await w.say('또 바꿔 줘', [PICK, (o) => { const text = change('시작하기', '처음 쓰기')(o); git(o.cwd, 'commit', '-qa', '--amend', '-m', 'amended'); return text; }]);
  assert.deepEqual([git(w.work, 'rev-parse', `${branch}~1`), w.show(branch, 'more.txt'), w.show(branch, 'README.md')], [next, '주인의 임시 메모', '# 앱\n처음 쓰기']);
});

test('봇이 도는 동안 끌어온 주인의 커밋도 몇 개인지 물어요. 물은 수와 올라가는 수가 같아요(정함 182)', LONG, async () => {
  const mainTwo = (w) => { own(w.work, 'a.txt'); own(w.work, 'b.txt'); };
  const feature = (w, branch) => { git(w.work, 'checkout', '-q', '-b', 'feature', branch); mainTwo(w); git(w.work, 'checkout', '-q', 'main'); };
  for (const [what, before, args, n] of [
    ['로컬 main 을 합침', mainTwo, ['merge', '-q', '--no-edit', 'main'], 2],
    ['그 브랜치에 더한 것 + 로컬 main 을 합침', (w, branch) => { mainTwo(w); mineOn(w, branch); }, ['merge', '-q', '--no-edit', 'main'], 3],
    ['주인의 가지로 앞서감', feature, ['merge', '-q', '--ff-only', 'feature'], 2],
    ['주인의 가지에서 커밋을 옮겨 옴', feature, ['cherry-pick', 'feature'], 1],
  ]) {
    const w = world();
    const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    const sent = w.sent(branch);
    before(w, branch);
    w.answer = 'deny';
    const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { git(o.cwd, ...args); return change('설치 방법', '시작하기')(o); }]);
    assert.deepEqual([two.result, reasons(w), w.sent(branch)], ['done', [told(n)], sent], what);
    w.answer = 'once';
    const three = await w.say('한 번 더 바꿔 줘', [PICK, change('시작하기', '처음 쓰기')]);
    assert.deepEqual([three.pr?.number, reasons(w), w.sent(branch)], [11, [told(n), told(n)], w.tip(branch)], what);
    assert.equal(git(w.far, 'log', '--format=%s', `${sent}..${branch}`).split('\n').filter((l) => l.startsWith('주인:')).length, n, what);
  }
  // 주인의 가지를 꺼내 보기만 하고 답하면 올리지도 묻지도 않아요. 주인의 가지도 그대로
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch);
  feature(w, branch);
  const tip = w.tip('feature');
  const two = await w.say('feature 에는 뭐가 있어?', [PICK, (o) => { git(o.cwd, 'checkout', '-q', 'feature'); return '메모 둘이 있어요'; }]);
  assert.deepEqual([two.result, two.line, two.files, w.asks, w.sent(branch), w.tip(branch), w.tip('feature'), w.sent('feature')], ['done', '', 0, [], sent, sent, tip, '']);
});

test('다른 컴퓨터에서 원격만 되감아 뺀 커밋은 다시 올리기 전에 물어요. 답하는 사이에 되감아도 다시 물어요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch);
  const mine = mineOn(w, branch);
  git(w.work, 'push', '-q', 'origin', branch);
  git(w.far, 'update-ref', `refs/heads/${branch}`, sent);
  assert.equal(git(w.work, 'rev-parse', `refs/remotes/origin/${branch}`), mine, '이 Mac 의 기록은 낡음');
  w.answer = 'deny';
  await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([reasons(w), w.sent(branch)], [[told(1)], sent]);

  // 원격에 있을 때는 다른 까닭(빌드 파일)만 묻다가, 답하는 사이 빠지면 그 커밋까지 다시 말함
  git(w.work, 'push', '-q', 'origin', branch);
  w.asks.length = 0;
  w.answer = 'once';
  w.onAsk = async () => { if (w.asks.length === 1) { git(w.far, 'update-ref', `refs/heads/${branch}`, sent); await new Promise((r) => setTimeout(r, 1100)); } };
  const two = await w.say('빌드도 더해 줘', [PICK, ({ cwd }) => { put(cwd, 'Makefile', 'all:\n'); return '더했어요'; }]);
  assert.equal(w.asks.length, 2);
  assert.ok(!w.asks[0].reason.includes('만들지 않은') && w.asks[1].reason.startsWith(told(1)), JSON.stringify(reasons(w)));
  assert.deepEqual([two.pr.number, w.sent(branch)], [11, w.tip(branch)]);
});

test('원격에 무엇이 있는지 볼 수 없으면 묻지도 올리지도 않아요. 다시 되면 올려요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch);
  w.gitRun = (args, o) => (args.includes('ls-remote') ? Promise.reject(Object.assign(new Error('ls-remote'), { stderr: 'fatal: unable to access: Could not resolve host: github.com' })) : realGit(args, o));
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([two.result, w.asks, w.sent(branch)], ['done', [], sent]);
  assert.match(two.line, /올리지 못했어요\(인터넷 연결과/);
  w.gitRun = null;
  const three = await w.say('올려 줘', [PICK, '올릴게요']);
  assert.deepEqual([three.line, three.pr.number, w.asks, w.sent(branch)], ['', 11, [], w.tip(branch)]);
});

test('새 브랜치도 이 Mac 의 main 에만 있던 커밋이 함께 올라가면 물어요. 봇이 고쳐 썼어도', T, async () => {
  const w = world();
  own(w.work, 'a.txt');
  own(w.work, 'b.txt');
  w.answer = 'deny';
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.deepEqual([reasons(w), one.pr, w.sent(one.branch)], [[told(2)], null, '']);
  assert.deepEqual(w.asks[0].detail.split('\n'), ['README.md', 'a.txt', 'b.txt'], '함께 나갈 파일까지');
  git(w.work, 'push', '-q', w.far, 'main'); // 주인이 올린 뒤에는 묻지 않음
  w.answer = 'once';
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([two.pr.number, w.asks.length], [11, 1]);

  own(w.work, 'c.txt');
  const three = await w.say('LICENSE 를 만들어 줘', [({ cwd }) => { put(cwd, 'LICENSE', 'MIT\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-q', '--amend', '-m', 'LICENSE'); return '만들었어요'; }]);
  assert.deepEqual([three.pr.number, reasons(w).at(-1), git(w.far, 'show', `${three.branch}:c.txt`)], [12, told(1), '주인의 임시 메모']);
  // 커밋을 풀어 파일 이름만 바꿔 다시 커밋해도. 풀고 버린 뒤 다른 것을 한 것은 git 의 기록이 같아, 모른다고 말하며 물음
  git(w.work, 'push', '-q', w.far, 'main');
  own(w.work, 'd.txt');
  const undo = (how, name) => ({ cwd }) => { git(cwd, 'reset', '-q', how, 'HEAD~1'); if (how === '--soft') git(cwd, 'mv', 'd.txt', name); else put(cwd, name, '봇의 글\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', name); return '했어요'; };
  const four = await w.say('메모 이름을 바꿔 줘', [undo('--soft', 'e.txt')]);
  assert.deepEqual([four.pr.number, w.asks.length, reasons(w).at(-1)], [13, 3, vague(1)]);
  const five = await w.say('다른 메모를 만들어 줘', [undo('--hard', 'f.txt')]);
  assert.deepEqual([five.pr.number, w.asks.length, reasons(w).at(-1)], [14, 4, vague(1)]);
});

test('봇이 주인의 커밋을 고쳐 쓰거나 뺀 뒤 멈춤·실패·꺼짐으로 떠나도 그 브랜치에 그대로 있고, 이어 고치면 다시 물어요', LONG, async () => {
  const amend = (o) => git(o.cwd, 'commit', '-q', '--amend', '-m', '봇이 고쳐 씀');
  const drop = (o) => { git(o.cwd, 'reset', '-q', '--hard', 'HEAD~1'); put(o.cwd, 'bot.txt', '1\n'); git(o.cwd, 'add', '.'); git(o.cwd, 'commit', '-qm', '봇이 더함'); };
  const leave = (o) => { amend(o); git(o.cwd, 'checkout', '-q', '--detach'); git(o.cwd, 'commit', '-q', '--allow-empty', '-m', '봇이 떨어져서'); };
  for (const [what, work, end, left] of [['고쳐 쓰고 멈춤', amend, 'stop', '봇이 고쳐 씀'], ['빼고 실패', drop, 'fail', '봇이 더함'], ['브랜치를 떠나고 멈춤', leave, 'stop', '봇이 떨어져서'], ['고쳐 쓰고 꺼짐', amend, 'crash', '봇이 고쳐 씀'], ['빼고 꺼짐', drop, 'crash', '봇이 더함']]) {
    const w = world();
    const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    const sent = w.sent(branch), mine = mineOn(w, branch);
    let on = false;
    w.turns.push(PICK, (o) => {
      work(o);
      o.step(); // 다음 일을 시작함: 앱이 여기까지 봤어요
      on = true;
      if (end === 'fail') throw new Error('AI 가 답하지 못함');
      return new Promise((_, no) => { if (end === 'stop') o.signal.addEventListener('abort', () => no(o.signal.reason)); });
    });
    if (end === 'crash') { w.runner.setUser(null); w.app(); }
    const id = w.push('방금 줄을 바꿔 줘');
    w.runner.wake();
    await until(() => on, what);
    if (end === 'stop') w.runner.cancel(w.last.runId);
    if (end === 'crash') w.app(); else assert.equal((await w.wait(id)).result, end === 'stop' ? 'cancelled' : 'failed', what);
    w.answer = 'deny';
    const next = await w.say('설치 방법 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
    assert.deepEqual([next.result, next.branch, reasons(w), w.sent(branch)], ['done', branch, [told(1)], sent], `${what} ${next.error || ''} ${w.warns.join(' / ')}`);
    assert.equal(git(w.work, 'rev-parse', `${branch}~1`), mine, `${what}: 주인의 커밋 위에 더함`);
    assert.ok(git(w.work, 'log', '--branches', '--format=%s').split('\n').includes(left), `${what}: 봇이 만들던 것도 다른 이름의 브랜치에`);
  }
});

test('끝까지 했어도 봇이 고쳐 쓰고 그 브랜치를 떠났으면 되돌리고, 갈라졌다고 말해요. 합치다 만 채로 끝내도 한 일이 남아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const sent = w.sent(branch), mine = mineOn(w, branch);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { git(o.cwd, 'commit', '-q', '--amend', '-m', '고쳐 씀'); git(o.cwd, 'checkout', '-q', '--detach'); return change('설치 방법', '시작하기')(o); }]);
  assert.deepEqual([two.result, w.tip(branch), w.sent(branch), w.asks], ['done', mine, sent, []], w.warns.join('\n'));
  assert.equal(two.line, `이어 고치던 브랜치와 갈라져 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${two.branch}에 있어요.`);
  assert.equal(sharedTextIn('en', 'notes.svc.note', two.l10n).text, `The changes split off from the branch being continued, so nothing was pushed. They're on branch ${two.branch} on this Mac.`);
  assert.notEqual(two.branch, branch);
  assert.equal(w.show(two.branch, 'README.md'), '# 앱\n시작하기');

  // 고쳐 쓰고, main 을 합치다 만 채로 답함
  const x = world();
  const first = await x.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const keep = mineOn(x, first.branch);
  own(x.work, 'late.txt');
  git(x.work, 'push', '-q', x.far, 'main');
  const done = await x.say('방금 줄을 바꿔 줘', [PICK, (o) => { const text = change('설치 방법', '시작하기')(o); git(o.cwd, 'commit', '-qa', '--amend', '-m', '고쳐 씀'); git(o.cwd, 'merge', '-q', '--no-commit', '--no-ff', 'main'); return text; }]);
  assert.deepEqual([done.result, done.line, done.pr?.number, reasons(x), x.sent(first.branch)], ['done', '', 11, [told(1)], x.tip(first.branch)], x.warns.join('\n'));
  assert.deepEqual([git(x.work, 'merge-base', keep, first.branch), x.show(first.branch, 'README.md'), x.show(first.branch, 'mine.txt'), x.show(first.branch, 'late.txt')], [keep, '# 앱\n시작하기', '주인의 임시 메모', '주인의 임시 메모']);
});

test('앱이 갑자기 꺼진 뒤 주인이 그 브랜치에 더한 것은 봇의 것으로 적지 않아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  let on = false;
  w.turns.push(PICK, ({ cwd, step }) => { git(cwd, 'commit', '-q', '--allow-empty', '-m', '하다 만 것'); git(cwd, 'checkout', '-q', '--detach'); step(); on = true; return new Promise(() => {}); });
  w.runner.setUser(null);
  w.app();
  w.push('방금 줄을 바꿔 줘');
  w.runner.wake();
  await until(() => on, '꺼질 자리');
  const mine = mineOn(w, branch);
  w.app();
  await w.say('설치 방법 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([reasons(w), git(w.work, 'rev-parse', `${branch}~1`), w.sent(branch)], [[told(1)], mine, w.tip(branch)], '하다 만 것은 봇의 것');
});

/** 봇이 이어 고치다(work) 앱이 갑자기 꺼짐. 앱은 봇의 마지막 일까지 봤어요(blind: 보기 전에 꺼짐) → 남은 작업 폴더 */
async function dies(w, work, { blind = false } = {}) {
  let at = '';
  w.runner.setUser(null);
  w.app();
  w.turns.push(PICK, (o) => { work(o); if (!blind) o.step(); at = o.cwd; return new Promise(() => {}); });
  w.push('방금 줄을 바꿔 줘');
  w.runner.wake();
  await until(() => at, '꺼질 자리');
  return at;
}
/** 다시 켬: 남은 작업 폴더를 정리해요 */
const reopen = async (w) => { w.app(); await w.runner.sweep(); await w.runner.tidying; assert.ok(w.runner.home.treesOf(3).every((x) => x.seen.tip === null), `정리: ${w.warns.join(' / ')}`); }; // 고쳐 쓰기 전의 커밋이 있으면 폴더는 남아요
const half = ({ cwd }) => { put(cwd, 'half.txt', '1\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', '하다 만 것'); };

test('남은 작업 폴더에서 주인이 손으로 커밋한 것은 봇의 것이 아니라 물어요: 꺼진 뒤, 답을 기다리다 꺼져 이어서 끝낼 때', LONG, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const dir = await dies(w, half);
  const mine = own(dir, 'mine.txt');
  await reopen(w);
  w.answer = 'deny';
  await w.say('설치 방법 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([reasons(w), git(w.work, 'rev-parse', `${branch}~1`)], [[told(1)], mine], '하다 만 것은 봇의 것, 손으로 한 것은 주인의 것');

  // 봇은 끝났고(빌드 파일이라 물음) 답을 기다리다 꺼짐 → 그 폴더에서 주인이 커밋 → 켜서 이어 끝냄
  const x = world();
  const one = await x.say('설치 방법을 더해 줘', [add('설치 방법')]);
  let waiting = false;
  x.onAsk = () => { waiting = true; return new Promise(() => {}); };
  x.turns.push(PICK, ({ cwd }) => { put(cwd, 'Makefile', 'all:\n'); return '더했어요'; });
  const id = x.push('빌드를 더해 줘');
  x.runner.wake();
  await until(() => waiting, '물음');
  assert.ok(!/커밋/.test(reasons(x)[0]), '봇의 것뿐이라 커밋 수를 말하지 않음');
  const left = x.calls.at(-1).cwd, sent = x.sent(one.branch);
  own(left, 'mine.txt');
  x.onAsk = null;
  x.answer = 'deny';
  x.queue.push({ ...x.last, leaseToken: 'again' });
  x.app();
  const two = await x.wait(id);
  assert.deepEqual([two.result, reasons(x)[1], x.sent(one.branch)], ['done', vague(1), sent], x.warns.join(' / '));
});

test('꺼지거나 끝난 뒤 주인이 고쳐 쓰거나 지운 브랜치는 앱이 되돌리지 않아요', LONG, async () => {
  const leave = (o) => { half(o); git(o.cwd, 'commit', '-q', '--amend', '-m', '고쳐 씀'); git(o.cwd, 'checkout', '-q', '--detach'); };
  const undo = (o) => { git(o.cwd, 'reset', '-q', '--hard', 'HEAD~1'); leave(o); };
  for (const [what, work] of [['봇은 더하기만 함', leave], ['봇이 주인의 커밋을 뺌', undo]]) for (const [how, act] of [
    ['다른 바탕으로 옮김', (w, b) => { git(w.work, 'checkout', '-q', b); git(w.work, 'rebase', '-q', '--onto', 'main', 'HEAD~1'); git(w.work, 'commit', '-q', '--amend', '-m', '주인이 옮김'); git(w.work, 'checkout', '-q', 'main'); }],
    ['지움', (w, b) => { git(w.work, 'branch', '-q', '-D', b); }],
  ]) {
    const w = world();
    const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    mineOn(w, branch);
    await dies(w, work);
    act(w, branch);
    const want = w.tip(branch);
    await reopen(w);
    assert.equal(w.tip(branch), want, `${what} ${how}`);
    assert.ok(git(w.work, 'log', '--branches', '--format=%s').split('\n').includes('고쳐 씀'), `${what} ${how}: 봇이 만들던 것은 다른 이름으로`);
  }
  // 앱이 본 그대로면 되돌려요. 되돌리는 것은 한 번뿐이고, 주인이 다른 폴더에 열어 두었으면 그대로
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const mine = mineOn(w, branch);
  await dies(w, undo);
  const tree = w.runner.home.treesOf(3).at(-1), tip = w.tip(branch);
  assert.deepEqual([tree.seen.tip, tree.tips.includes(mine)], [tip, true]);
  git(w.work, 'worktree', 'add', '-q', join(w.root, 'other'), branch);
  await settleBranch(tree);
  assert.equal(w.tip(branch), tip, '다른 폴더가 열어 둠');
  git(w.work, 'worktree', 'remove', join(w.root, 'other'));
  assert.deepEqual([(await settleBranch(tree)).length, w.tip(branch)], [0, mine]);
  git(w.work, 'branch', '-q', '-f', branch, tip); // 주인이 봇이 고쳐 쓴 것을 골라 옮김
  await settleBranch({ ...tree, seen: { ...tree.seen, tip: null } });
  assert.equal(w.tip(branch), tip);
});

test('봇이 주인의 커밋을 고쳐 쓰거나 뺀 것을 앱이 보기 전에 꺼져도, 그 커밋은 다른 이름의 브랜치로 남아요', LONG, async () => {
  for (const [what, work] of [
    ['고쳐 씀', ({ cwd }) => { git(cwd, 'commit', '-q', '--amend', '-m', '고쳐 씀'); }],
    ['뺌', ({ cwd }) => { git(cwd, 'reset', '-q', '--hard', 'HEAD~1'); }],
  ]) {
    const w = world();
    const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    const mine = mineOn(w, branch), on = () => git(w.work, 'branch', '--format=%(refname:short)', '--contains', mine).split('\n').filter(Boolean);
    await dies(w, work, { blind: true });
    assert.deepEqual(on(), [], what);
    const tip = w.tip(branch);
    await reopen(w);
    assert.deepEqual([w.tip(branch), on().length], [tip, 1], `${what}: 브랜치는 그대로, 주인의 커밋은 다른 이름으로`);
    const names = on();
    await reopen(w);
    assert.deepEqual(on(), names, `${what}: 다시 켜도 더 만들지 않음`);
  }
});

test('받는 주소는 https, 올리는 주소는 ssh 여도 원격의 기본 브랜치가 앞서간 만큼을 세지 않아요', T, async () => {
  for (const [ssh, asks] of [['git@github.com:o/r.git', []], ['git@github.com:me/r.git', [told(4)]]]) {
    const w = world();
    for (const n of ['a.txt', 'b.txt', 'c.txt']) own(w.work, n);
    git(w.work, 'push', '-q', w.far, 'main');
    git(w.work, 'update-ref', 'refs/remotes/origin/main', 'main');
    git(w.root, 'clone', '-q', w.far, 'peer'); // 동료가 그 위에 더 올림: 이 Mac 에는 그 커밋이 없어요
    own(join(w.root, 'peer'), 'peer.txt');
    git(join(w.root, 'peer'), 'push', '-q', 'origin', 'main');
    w.gitRun = async (args, o) => (args.includes('--all') && args.includes('get-url') ? ssh : realGit(args.map((x) => (x === ssh ? w.far : x)), o));
    w.answer = 'deny';
    const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    assert.deepEqual([one.result, reasons(w)], ['done', asks], `${ssh} ${w.warns.join(' / ')}`);
  }
});

test('HEAD 기록을 적지 않는 저장소면 누가 만들었는지 모른다고 말하며 물어요. 브랜치를 떠나 커밋한 것도 남겨요', T, async () => {
  const w = world();
  git(w.work, 'config', 'core.logAllRefUpdates', 'false');
  const leave = ({ cwd }) => { git(cwd, 'checkout', '-q', '--detach'); put(cwd, 'half.txt', '1\n'); git(cwd, 'add', '.'); git(cwd, 'commit', '-qm', '떨어져서'); };
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.deepEqual([one.pr.number, reasons(w)], [11, [vague(1)]]);
  const bad = await w.say('다른 것을 해 줘', [(o) => { leave(o); throw new Error('AI 가 답하지 못함'); }]);
  assert.equal(bad.result, 'failed');
  assert.ok(git(w.work, 'log', '--branches', '--format=%s').split('\n').includes('떨어져서'));
});

test('확인 창에 봇이 만들지 않은 커밋의 제목을 셋까지 보여요', T, async () => {
  const w = world();
  for (const n of ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt']) own(w.work, n);
  w.answer = 'deny';
  await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.equal(w.asks[0].reason, [told(5), '· 주인: e.txt', '· 주인: d.txt', '· 주인: c.txt', '…그 밖에 2개', '허용하지 않으면 이 Mac의 브랜치에만 커밋해 둬요.'].join('\n'));
});

test('그 커밋들이 바꾼 파일은 커밋이 많아도 다 보고, 볼 수 없는 저장소면 다 못 봤다고 말해요', LONG, async () => {
  const w = world();
  own(w.work, 'Makefile');
  // 그 위에 600개(git commit 을 600번 부르지 않게 한꺼번에)
  const tip = git(w.work, 'rev-parse', 'main');
  const many = Array.from({ length: 600 }, (_, i) => `commit refs/heads/main\ncommitter 주인 <owner@example.com> ${1_800_000_000 + i} +0900\ndata 1\nx\n${i ? '' : `from ${tip}\n`}M 100644 inline n.txt\ndata ${String(i).length}\n${i}\n`).join('');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: w.work, input: many });
  git(w.work, 'reset', '-q', '--hard', 'main');
  w.answer = 'deny';
  await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.ok(reasons(w)[0] === told(601) && /^⚠ Makefile$/m.test(w.asks[0].detail) && !/모두 확인하지/.test(w.asks[0].reason), `${w.asks[0]?.reason}\n${w.asks[0]?.detail}`);

  // 파일 목록 없이 복제한 저장소(지난 커밋의 파일은 이 Mac 에 없고, 받을 곳에도 닿지 않음)
  const x = world({ forge: '' });
  for (const n of ['Makefile', 'b.txt', 'c.txt']) own(x.work, n);
  git(x.work, 'push', '-q', x.far, 'main:tmp');
  git(x.far, 'config', 'uploadpack.allowFilter', 'true');
  git(x.far, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  rmSync(x.work, { recursive: true });
  git(x.root, 'clone', '-q', '--filter=tree:0', '-b', 'tmp', `file://${x.far}`, x.work);
  git(x.work, 'branch', '-q', '-m', 'tmp', 'main');
  git(x.work, 'branch', '-q', '--unset-upstream');
  git(x.far, 'update-ref', '-d', 'refs/heads/tmp'); // 다른 컴퓨터에서 지움: 이 Mac 에 적힌 원격 가지만 남아요
  git(x.work, 'remote', 'set-url', 'origin', join(x.root, 'gone.git'));
  git(x.work, 'remote', 'set-url', '--push', 'origin', x.far);
  x.answer = 'deny';
  const one = await x.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.deepEqual([one.result, reasons(x)], ['done', [told(3)]], x.warns.join(' / '));
  assert.match(x.asks[0].reason, /모두 확인하지 못했어요/);
});

test('커밋이 많아도 git 을 커밋마다 부르지 않아요', LONG, async () => {
  const calls = [];
  for (const n of [3, 40]) {
    const w = world();
    const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
    git(w.work, 'checkout', '-q', branch);
    for (let i = 0; i < n; i++) own(w.work, `n${i}.txt`);
    git(w.work, 'checkout', '-q', 'main');
    own(w.work, 'main.txt');
    await dies(w, ({ cwd }) => { git(cwd, 'rebase', '-q', 'main'); });
    const tree = w.runner.home.treesOf(3).at(-1);
    let count = 0;
    const made = await settleBranch(tree, { gitRun: (args, o) => { count += 1; return realGit(args, o); } });
    assert.deepEqual(made, [], '주인의 것과, 이미 올려 더는 적어 두지 않는 것');
    calls.push(count);
  }
  assert.equal(calls[0], calls[1], `${calls}`);
  assert.ok(calls[1] < 50, `${calls}`);
});

test('답을 기다리는 사이 올릴 것이 자꾸 달라지면 허용했어도 올리지 않고, 까닭을 그대로 말해요', T, async () => {
  const w = world();
  for (const n of ['a.txt', 'b.txt', 'c.txt']) own(w.work, n);
  const ids = git(w.work, 'rev-list', '--reverse', 'main', '-3').split('\n');
  w.onAsk = async () => { git(w.work, 'push', '-q', w.far, `${ids.shift()}:refs/heads/main`); await new Promise((r) => setTimeout(r, 1100)); };
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  assert.deepEqual([reasons(w), w.sent(one.branch), one.line], [[told(3), told(2), told(1)], '', `확인하는 사이 올릴 내용이 계속 바뀌어 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${one.branch}에 있어요.`]);
});

test('올린 적 없는 브랜치를 주인이 다른 바탕으로 옮긴 뒤 이어 고쳐도 커밋이 뭉치지 않아요', T, async () => {
  const w = world({ forge: null });
  const first = git(w.work, 'rev-parse', 'HEAD');
  put(w.work, 'draft.txt', '1\n');
  git(w.work, 'add', '.');
  git(w.work, 'commit', '-qm', 'draft'); // 봇의 브랜치가 여기서 갈라짐
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  await w.say('한 줄 더', [PICK, add('둘째 줄')]);
  git(w.work, 'rebase', '-q', '--onto', first, 'main', branch);
  git(w.work, 'checkout', '-q', 'main');
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, change('둘째 줄', '마지막 줄')]);
  assert.deepEqual([two.result, two.files, git(w.work, 'rev-list', '--count', `${first}..${branch}`), w.show(branch, 'draft.txt')], ['done', 1, '3', '']);
  assert.equal(w.show(branch, 'README.md'), '# 앱\n설치 방법\n마지막 줄');
  // 원격이 없으면 답만 한 실행이 커밋했다고 하지 않음
  const three = await w.say('뭐라고 돼 있어?', [PICK, '마지막 줄이에요']);
  assert.deepEqual([three.line, three.branch], ['', '']);
});

test('다른 곳에서 원격의 커밋을 뺐으면 다시 올리지 않고 멈춰요. 이 Mac 의 브랜치를 맞추면 이어 가요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const keep = w.sent(branch);
  await w.say('한 줄 더', [PICK, add('빼고 싶은 줄')]);
  git(w.far, 'update-ref', `refs/heads/${branch}`, keep);
  const two = await w.say('첫 줄을 바꿔 줘', [PICK]);
  assert.deepEqual([two.error, two.branch, w.sent(branch)], ['branch_behind', branch, keep]);
  // 뺀 커밋 위에 다른 커밋을 얹어 받아 두어도(pull) 마찬가지
  const peer = join(w.root, 'peer');
  git(w.root, 'clone', '-q', '-b', branch, w.far, peer);
  put(peer, 'theirs.txt', '1\n'); git(peer, 'add', '.'); git(peer, 'commit', '-qm', 'theirs'); git(peer, 'push', '-q', 'origin', branch);
  git(w.work, 'checkout', '-q', branch);
  git(w.work, 'pull', '-q', '--no-rebase', '--no-edit', w.far, branch);
  git(w.work, 'checkout', '-q', 'main');
  assert.equal((await w.say('첫 줄을 바꿔 줘', [PICK])).error, 'branch_behind');

  git(w.work, 'branch', '-f', branch, git(peer, 'rev-parse', 'HEAD'));
  const three = await w.say('첫 줄을 바꿔 줘', [PICK, change('설치 방법', '시작하기')]);
  assert.deepEqual([three.result, three.pr.number, w.asks, git(w.far, 'show', `${branch}:README.md`)], ['done', 11, [], '# 앱\n시작하기']);
});

test('앞 브랜치가 끝났는데 올리지 않은 커밋이 남아 있으면 결과에 말해요. 말하기 전에는 기록을 지우지 않아요', T, async () => {
  const w = world();
  const { branch } = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  w.answer = 'deny';
  await w.say('빌드도 더해 줘', [PICK, ({ cwd }) => { put(cwd, 'Makefile', 'all:\n'); return '더했어요'; }]);
  mineOn(w, branch);
  w.prs[0].state = 'merged';
  const ask = await w.say('뭐 했어?', [PICK, '설치 방법을 더했어요']);
  assert.deepEqual([ask.line, w.seen.branches.get(3).length], ['', 1]);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, add('시작하기')]);
  assert.equal(two.line, `앞 PR(#11)이 병합돼 새 브랜치에서 했어요. 올리지 않은 커밋 2개는 브랜치 ${branch}에 그대로 있어요.`);
  assert.equal(sharedTextIn('en', 'notes.svc.note', two.l10n).text, `The earlier PR (#11) was merged, so this is on a new branch. 2 unpushed commits are still on branch ${branch}.`);
  assert.deepEqual(w.seen.branches.get(3).map((b) => b.branch), [two.branch]);
});

test('채널에서 더 읽은 앞 대화는 브랜치를 고른 뒤에도 그대로 넘겨요. 확인하는 걸음과 멈춘 브랜치의 이름이 카드에 보여요', T, async () => {
  const w = world();
  const one = await w.mention('설치 방법을 더해 줘', [add('설치 방법')]);
  w.messages.set(12, { id: 12, kind: 'chat', authorId: OWNER, authorName: '나주인', body: '제목은 "시작하기"가 좋겠어요', createdAt: '2026-12-02T00:20:00.000Z', meta: {}, old: true });
  const from = w.cards.length;
  const two = await w.mention('방금 말한 대로 고쳐 줘', ['<ohabout-more/>', PICK, change('설치 방법', '시작하기')]);
  const [first, read, again] = w.calls.slice(-3);
  assert.deepEqual([first, read, again].map((c) => c.prompt.includes('제목은 "시작하기"가 좋겠어요')), [false, true, true]);
  assert.ok(!asked(again) && again.branch === one.branch && /블록을 내지 말고/.test(again.prompt));
  assert.deepEqual([two.branch, two.pr.number], [one.branch, 11]);
  assert.ok(w.cards.slice(from).some((c) => c.includes('앞에서 만든 브랜치를 확인하고 있어요')));

  git(w.work, 'checkout', '-q', one.branch);
  await w.mention('또 바꿔 줘', [PICK]);
  assert.equal(w.cards.at(-1), `❌ 실행하지 못했어요: 이어서 고칠 브랜치(${one.branch})를 다른 폴더에서 쓰고 있어요. 그 폴더를 다른 브랜치로 바꾼 뒤 다시 시도해 주세요.`);
});

test('에이전트 설정은 이름의 대소문자·유니코드 모양이 달라도, 하위 폴더나 링크 너머에 있어도 알아봐요', T, async () => {
  const w = world();
  const env = { ...process.env, GIT_INDEX_FILE: join(w.root, 'index') };
  const blobs = new Map();
  const blob = (text) => { if (!blobs.has(text)) blobs.set(text, execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: w.work, input: text, encoding: 'utf8' }).trim()); return blobs.get(text); };
  /** 위 커밋에 파일들을 더한 커밋([경로, 내용, 링크인지]). 디스크에 꺼내지 않아 이 Mac 에서 같은 이름이 되는 것도 담겨요 */
  const commit = (on, files) => {
    const run = (...a) => execFileSync('git', a, { cwd: w.work, env, encoding: 'utf8' }).trim();
    run('read-tree', on);
    if (files.length) run('update-index', '--add', ...files.flatMap(([path, text, link]) => ['--cacheinfo', `${link ? '120000' : '100644'},${blob(text)},${path}`]));
    return run('commit-tree', run('write-tree'), '-p', on, '-m', 'x');
  };
  const main = git(w.work, 'rev-parse', 'main');
  let n = 0;
  /** root 위에 만든 브랜치가 files 를 더했을 때 lookBranch 의 답. head: 주인 저장소의 지금 커밋 */
  const look = async (root, files, { head = root, start = commit(root, files) } = {}) => {
    git(w.work, 'checkout', '-q', '--detach', head);
    const branch = `ohabout/sb3-r${n += 1}`;
    git(w.work, 'update-ref', `refs/heads/${branch}`, start);
    const wt = await openWorktree({ repo: w.work, dir: join(w.root, `look${n}`), branch: `ohabout/sb3-chat-r90${n}` });
    const r = await lookBranch(wt, { branch, top: w.work, root, head: start, out: '', made: [], pr: null }, { tool: async () => '[]' });
    await closeWorktree(wt, { keepBranch: false });
    return r.stop || (r.from ? 'ok' : JSON.stringify(r));
  };
  for (const path of ['.claude/settings.json', '.Claude/settings.json', '.CODEX/hooks.json', '.\u212Airo/settings.json', '.v\u017Fcode/mcp.json', '.MCP.json', 'Gemini.md', 'apps/web/.claude/settings.json', 'apps/web/.Cursor/rules/a.md']) {
    assert.equal(await look(main, [[path, '{}']]), 'branch_agent', path);
  }
  for (const path of ['claude/settings.json', 'docs/claude.md', '.claudes', 'x.claude/a']) assert.equal(await look(main, [[path, '{}']]), 'ok', path);

  // 주인의 저장소에서 링크로 둔 것: 가리키는 자리가 바뀌면 걸리고, 다른 파일이면 지나감
  const linked = commit(main, [['.claude', 'Cfg/agent', true], ['cfg/agent/settings.json', '{}'], ['cfg/other.json', '{}'], ['.codex/config.toml', '../shared/codex.toml', true], ['shared', 'real/./deep/../here', true], ['real/here/codex.toml', '1'], ['.gemini', '/etc/gemini', true], ['.qwen', '../../밖', true], ['.kiro', '.kiro', true]]);
  assert.equal(await look(linked, [['a.txt', '1']]), 'ok');
  assert.equal(await look(linked, [['cfg/other.json', '{"a":1}']]), 'ok');
  assert.equal(await look(linked, [['cfg/agent/settings.json', '{"hooks":{}}']]), 'branch_agent', '링크인 폴더의 대상');
  assert.equal(await look(linked, [['real/here/codex.toml', '2']]), 'branch_agent', '링크를 거친 링크의 대상');
  assert.equal(await look(linked, [['.claude', 'cfg', true]]), 'branch_agent', '가리키는 곳을 바꿈');

  // 주인이 기본 브랜치에서 바꾼 것을 합쳐 들어온 것은 주인의 것
  const base = commit(main, [['b.txt', '1']]), newer = commit(main, [['.claude/settings.json', '{}']]);
  const merged = git(w.work, 'commit-tree', `${newer}^{tree}`, '-p', base, '-p', newer, '-m', 'merge');
  assert.equal(await look(main, [], { start: merged, head: commit(newer, [['.claude/settings.json', '{"later":1}']]) }), 'ok');
  assert.equal(await look(main, [], { start: commit(merged, [['.claude/hooks/a.sh', 'x']]), head: newer }), 'branch_agent');
  // 이 Mac 의 main 은 뒤처졌고 원격의 main 을 합친 것이어도
  assert.equal(await look(main, [], { start: merged }), 'branch_agent');
  git(w.work, 'update-ref', 'refs/remotes/origin/main', newer);
  assert.equal(await look(main, [], { start: merged }), 'branch_agent', '이 Mac 에 적힌 것만으로는 아님');
  git(w.work, 'push', '-q', '-f', w.far, `${newer}:refs/heads/main`);
  assert.equal(await look(main, [], { start: merged }), 'ok');
  assert.equal(await look(main, [], { start: commit(merged, [['.claude/hooks/a.sh', 'x']]) }), 'branch_agent');

  // 바뀌지 않은 링크가 많아도(스킬을 링크로 모아 둔 저장소)
  const many = commit(main, [['shared/a', '1'], ...Array.from({ length: 300 }, (_, i) => [`.claude/skills/s${i}`, i % 2 ? '../../shared' : `../../shared/n${i}`, true])]);
  assert.equal(await look(many, [['b.txt', '1']]), 'ok');
  assert.equal(await look(many, [['shared/a', '2']]), 'branch_agent');
});

test('원격 주소에 든 로그인은 인자와 프로그램 목록에 보이지 않게 넘겨요', T, async (t) => {
  for (const url of ['git@github.com:o/r.git', 'https://github.com/o/r@v.git']) assert.deepEqual(quietUrl(url), { url, config: [], env: {} });
  const w = world();
  const branch = 'ohabout/sb3-r1', root = git(w.work, 'rev-parse', 'main');
  const tip = git(w.work, 'commit-tree', 'main^{tree}', '-p', root, '-m', '봇이 더한 것');
  git(w.work, 'update-ref', `refs/heads/${branch}`, tip);
  const got = [];
  const server = createServer((req, res) => {
    got.push(execFileSync('ps', ['-axo', 'args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter((l) => l.includes(`127.0.0.1:${server.address().port}`)));
    const who = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString();
    if (!['주인:p@ss/1', 'TOKENWORD:from-helper'].includes(who)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); res.end(); return; }
    if (req.url.includes('info/refs')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`${'5'.repeat(40)}\trefs/heads/${branch}\n`); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const at = `127.0.0.1:${server.address().port}/o/r.git`;
  git(w.work, 'config', 'credential.helper', '!f() { echo password=from-helper; }; f');
  let n = 0;
  for (const url of [`http://${encodeURIComponent('주인')}:p%40ss%2F1@${at}`, `http://TOKENWORD@${at}`]) {
    git(w.work, 'remote', 'set-url', 'origin', url);
    git(w.work, 'remote', 'set-url', '--push', 'origin', url);
    const args = [];
    const wt = await openWorktree({ repo: w.work, dir: join(w.root, `quiet${n += 1}`), branch: `ohabout/sb3-chat-r90${n}` });
    const r = await lookBranch(wt, { branch, top: w.work, root, head: tip, out: tip, pr: null }, { tool: async () => '[]', gitRun: (a, o) => { args.push(a.join(' ')); return realGit(a, o); } });
    await closeWorktree(wt, { keepBranch: false });
    assert.deepEqual(r, { stop: 'branch_ahead' }, '로그인이 통해 원격의 끝(이 Mac 에 없는 커밋)을 읽음');
    assert.ok(args.some((a) => a.includes('ls-remote')) && !args.some((a) => /p%40ss|p@ss|TOKENWORD/.test(a)), '앱이 부르는 인자');
  }
  assert.ok(got.length >= 3 && got.flat().some((l) => l.includes('git-remote-http')), '도우미가 도는 동안 봄');
  assert.deepEqual(got.flat().filter((l) => /p%40ss|p@ss|TOKENWORD|Authorization/.test(l)), []);
});

test('원격 저장소가 다른 서버로 넘겨도(리다이렉트) 주소에 든 로그인은 따라가지 않아요', T, async (t) => {
  const pkt = (s) => (s.length + 4).toString(16).padStart(4, '0') + s, id = '5'.repeat(40);
  const got = [], serve = (name, answer) => new Promise((done) => {
    const server = createServer((req, res) => { got.push(`${name} ${req.method} ${req.headers.authorization ? Buffer.from(req.headers.authorization.slice(6), 'base64') : '-'}`); req.resume().on('end', () => answer(req, res)); });
    t.after(() => { server.closeAllConnections(); server.close(); });
    server.listen(0, '127.0.0.1', () => done(server.address().port));
  });
  const there = await serve('새 곳', (req, res) => {
    if (req.url.startsWith('/locked')) { res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); res.end(); return; }
    const what = req.method === 'GET' ? ['advertisement', `${pkt('# service=git-upload-pack\n')}0000${pkt('version 2\n')}${pkt('ls-refs\n')}${pkt('object-format=sha1\n')}0000`] : ['result', `${pkt(`${id} refs/heads/x\n`)}0000`];
    res.writeHead(200, { 'content-type': `application/x-git-upload-pack-${what[0]}` });
    res.end(what[1]);
  });
  const here = await serve('처음 곳', (req, res) => {
    res.writeHead(302, { location: `http://127.0.0.1:${there}${req.url}` });
    res.end();
  });
  const w = world();
  const look = (path) => { const { url, config, env } = quietUrl(`http://me:s3cret@127.0.0.1:${here}/${path}.git`); return svcGit(realGit)(['ls-remote', '--', url, 'refs/heads/x'], { cwd: w.work, programs: true, config, env: { ...process.env, ...env } }); };
  assert.match(await look('o/r'), new RegExp(`^${id}`));
  assert.deepEqual(got.splice(0), ['처음 곳 GET -', '새 곳 GET -', '새 곳 POST -']);
  await assert.rejects(look('locked/r'), '새 곳이 로그인을 물어도');
  assert.ok(got.some((l) => l.startsWith('새 곳')) && !got.some((l) => l.includes('s3cret')), got.join(' / '));
});

test('주소에 든 로그인은 주인의 자격 증명 도우미에 저장하거나 지우게 하지 않아요', T, async (t) => {
  const server = createServer((req, res) => {
    const ok = req.headers.authorization === `Basic ${Buffer.from('me:s3cret').toString('base64')}`;
    if (!ok) { res.writeHead(401, { 'www-authenticate': 'Basic realm="x"' }); res.end(); return; }
    if (req.url.includes('info/refs')) { res.writeHead(200, { 'content-type': 'text/plain' }); res.end(`${'5'.repeat(40)}\trefs/heads/x\n`); return; }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const w = world(), note = join(w.root, 'helper.log');
  const helper = `!f() { echo "$1" >> '${note}'; }; f`, sys = ['-c', `credential.helper=${helper}`];
  const ask = (login) => { const { url, config, env } = quietUrl(`http://${login}127.0.0.1:${server.address().port}/o/r.git`); return svcGit(realGit, { helpers: sys })(['ls-remote', '--', url, 'refs/heads/x'], { cwd: w.work, programs: true, config, env: { ...process.env, ...env } }); };
  git(w.work, 'config', 'credential.helper', helper);
  assert.match(await ask('me:s3cret@'), /^5{40}/);
  await assert.rejects(ask('me:wrong@'));
  assert.ok(!existsSync(note), '맞는 로그인도 틀린 로그인도');
  await assert.rejects(ask('me@')); // 이름만 있으면 비밀번호는 주인의 도우미가 알아요
  assert.match(readFileSync(note, 'utf8'), /^get$/m);
});

test('봇을 삭제하는 동안 끝난 실행은 브랜치 기록을 다시 적지 않아요', T, async () => {
  const w = world();
  await w.say('설치 방법을 더해 줘', [(o) => { w.runner.keepTrees(3); w.runner.home.dropBranch(3); return add('설치 방법')(o); }]);
  assert.deepEqual(w.seen.branches.get(3), []);
});

test('Git LFS 저장소에서도 이어 고쳐요: 풀어 놓은 큰 파일을 이미 고친 것으로 보지 않음', T, async (t) => {
  const env = { ...process.env };
  t.after(() => { for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]; Object.assign(process.env, env); });
  const { bytes, lfsSetup, objectAt, pointer, write } = await import('./fixtures/lfsRepo.mjs');
  const extra = '[user]\n\tname = 주인\n\temail = owner@example.com\n[init]\n\tdefaultBranch = main\n';
  lfsSetup({ extra });
  const w = world();
  const big = bytes(4000);
  write(w.work, '.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
  write(w.work, 'a.bin', pointer(big));
  const at = objectAt(join(w.work, '.git', 'lfs'), big);
  write(dirname(at), basename(at), big);
  git(w.work, 'add', '.');
  git(w.work, 'commit', '-qm', 'big');
  git(w.work, 'push', '-q', w.far, 'main');
  lfsSetup({ config: 'required', program: true, extra });
  const one = await w.say('설치 방법을 더해 줘', [add('설치 방법')]);
  const two = await w.say('방금 줄을 바꿔 줘', [PICK, (o) => { assert.ok(readFileSync(join(o.cwd, 'a.bin')).equals(big), '큰 파일은 풀려 있음'); return change('설치 방법', '시작하기')(o); }]);
  assert.deepEqual([one.line, two.line, two.branch, two.pr.number, two.files], ['', '', one.branch, 11, 1]);
  assert.equal(git(w.far, 'rev-list', '--count', `main..${one.branch}`), '2');
});
