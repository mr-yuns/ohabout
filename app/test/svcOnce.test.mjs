// 같은 요청을 다시 받아도(앱이 꺼짐·서버에 알리지 못함·임대를 잃음·[다시 시도]) 바깥에 쓰는 일은 한 번만(serviceBots/pendingRun.mjs).
// 앱을 한 자리에서 꺼뜨리고 같은 봇 폴더로 다시 켜 봐요. 방 서버·git(fixtures/memGit.mjs)·gh·Google·AI 는 메모리 가짜예요.
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { openOwned, sealOwned } from '../core/sealed.mjs';
import { sealInbox } from '../core/serviceBotInbox.mjs';
import { sharedTextIn } from '../core/l10n.mjs';
import { SvcRunner } from '../electron/serviceBots/runner.mjs';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { createExecute } from '../electron/serviceBots/execute.mjs';
import { closeWorktree, finishWorktree, forgetWorktree, keepLoose, openWorktree, settleBranch, workLeft } from '../electron/serviceBots/worktree.mjs';
import { memGit } from './fixtures/memGit.mjs';
import { until } from './support/until.mjs';
import { likeApp } from './support/likeApp.mjs';
import { PendingRun } from '../electron/serviceBots/pendingRun.mjs';

const OWNER = 7, ROOM = 50, ID = `${'A'.repeat(20)}01`, RUN = 101;
const keys = () => { const k = generateKeyPair(); return { userId: OWNER, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() }; };
const me = keys();
const err = (code, status) => Object.assign(new Error(code), { code, status });

const PC = '봤어요.\n<ohabout-pc-work why="고쳐야 해요">고치기</ohabout-pc-work>';
const DRAFT = '봤어요.\n<ohabout-mail-draft>확인했어요.</ohabout-mail-draft>\n<ohabout-mail-send/>';
const NOTE = '봤어요.\n<ohabout-event-note>결정 3개</ohabout-event-note>';
/** source: 'generic'(저장소에서 고쳐 PR) · 'github'(원본에 답) · 'gmail'(초안 뒤 보내기) · 'calendar'(메모). edit: 봇이 작업 폴더에서 하는 일 */
function world({ source = 'generic', own = false, works = source === 'generic', edit = (dir) => writeFileSync(join(dir, 'fix.js'), 'fixed\n') } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'svc-once-')));
  const repo = works ? realpathSync(mkdtempSync(join(tmpdir(), 'svc-once-repo-'))) : '';
  const git = repo ? memGit(repo) : null;
  const w = { root, git, edit, queue: [], acks: [], edits: [], posts: [], ai: 0, asks: [], prs: [], made: 0, replies: [], ext: new Map(), local: [], google: [], drafts: new Map(), sent: [], notes: [], warns: [], cards: new Map(), trees: new Map(), n: 0 }; // trees: 작업 폴더의 기록(앱이 꺼져도 남음)
  const ext = source === 'generic' ? null : source;
  w.send = (runId = RUN) => {
    const target = source === 'gmail' ? { id: 'm', threadId: 't' } : { calendarId: 'c', eventId: 'e' };
    const it = { id: ID, botId: 3, runId, triggerId: ext ? 11 : null, kind: ext ? 'ext' : 'webhook', source, roomId: ROOM, messageId: null, askerId: null, state: 'claimed', tries: 1, leaseToken: `tok-${++w.n}`, ...(ext ? { ext: { label: '원본', thread: 'x' }, extAsker: { id: '' } } : {}) };
    w.token = it.leaseToken;
    if (own) w.queue.push({ ...it, kind: 'schedule', source: 'schedule' }); // 주인이 시킨 일: push 전에 묻지 않음
    else w.queue.push({ ...it, sealedPayload: sealInbox({ source, kind: 'event', event: 'x', action: 'ai', body: { text: '실패' }, text: '실패', ref: { label: '원본', target } }, me, { botId: 3, inboxId: ID }) });
  };
  const settings = { platform: 'claude', permission: 'bypass', purpose: '고쳐요', repo };
  const bot = { id: 3, name: '봇', handle: 'b-one', ownerId: OWNER, hostDevice: 'mac-a', state: 'on', rev: 1, places: [], sealed: sealOwned(settings, me, { key: 'svcbot:3', rev: 1 }) };
  const triggers = [{ id: 11, kind: source, replySource: true, action: 'ai', state: 'on', rev: 1, sealed: sealOwned({ instructions: '', replyConfirm: true }, me, { key: 'svctrig:11', rev: 1 }) }];
  const api = (m, p, b) => {
    let x;
    if (p.endsWith('/claim')) return { items: w.queue.splice(0), leaseMs: 600000 };
    if (b?.leaseToken && b.leaseToken !== w.token) throw err('lease_lost', 409);
    if (p.endsWith('/lease')) return { leaseUntil: new Date(Date.now() + 600000).toISOString() };
    if (p.endsWith('/ack')) { w.acks.push(b); return {}; }
    if (p.endsWith('/release')) return {};
    if (p === '/api/svc-bots/3') return { bot };
    if (p === '/api/svc-bots/3/triggers') return { triggers };
    if (p === '/api/svc-bots/3/connectors') return { connectors: [{ provider: source, state: 'on', scopes: ['send', 'write'] }] };
    if (p.startsWith('/api/svc-bots/3/runs')) return { runs: [...new Set([...w.cards.keys(), ...w.ext.keys()])].map((id) => ({ id, cardMessageId: w.cards.get(id) || null, extReply: w.ext.get(id) || '' })) };
    if ((x = /runs\/(\d+)\/reply$/.exec(p))) {
      const run = Number(x[1]);
      if (['sent', 'sending'].includes(w.ext.get(run))) throw err('svc_reply_done', 409);
      w.replies.push(b.body); w.ext.set(run, w.extAfter || 'sent');
      if (w.extAfter === 'failed') throw err('send', 502); // 서버는 보내지 못하면 502 로 답해요
      return { ok: true };
    }
    if (p.endsWith('/local-reply')) { w.local.push(b.state); return {}; }
    if (m === 'PATCH' && (x = /runs\/(\d+)$/.exec(p))) { if (b.cardMessageId) w.cards.set(Number(x[1]), b.cardMessageId); return {}; }
    if (m === 'POST' && p.endsWith(`/${ROOM}/messages`)) { w.posts.push(b); return { messages: [{ id: 900 + w.posts.length }] }; }
    if (m === 'PATCH' && p.includes(`/${ROOM}/messages/`)) { w.edits.push(b); return {}; }
    if (m === 'GET' && p.startsWith(`/api/rooms/${ROOM}`)) return { room: { title: '채널' }, members: [] };
    throw err(`모르는 요청 ${m} ${p}`, 500);
  };
  const tool = (cmd, args) => {
    const at = (k) => args[args.indexOf(k) + 1];
    if (args[1] === 'list') { if (w.listFails) throw err('gh', 1); return JSON.stringify(w.prs.filter((x) => x.branch === at('--head')).map(({ url, number }) => ({ url, number }))); }
    w.made += 1;
    if (w.prs.some((x) => x.branch === at('--head'))) throw Object.assign(err('gh', 1), { stderr: `a pull request for branch "${at('--head')}" into branch "main" already exists:\n${w.prs[0].url}\n` });
    const number = w.prs.length + 1, url = `https://github.com/o/r/pull/${number}`;
    w.prs.push({ branch: at('--head'), url, number });
    return url;
  };
  const same = (text) => [...w.drafts].find(([, t]) => t === text)?.[0];
  const google = {
    status: () => ({ connected: true }),
    draftReply: (target, text) => { const id = `d${w.drafts.size + w.sent.length + 1}`; w.drafts.set(id, text); return { draftId: id, extId: 'a'.repeat(32) }; },
    sendDraft: (id) => { if (!w.drafts.has(id)) throw err('google', 404); w.sent.push(w.drafts.get(id)); w.drafts.delete(id); },
    calendarNote: (target, note) => { w.notes.push(note); return { extId: 'b'.repeat(32) }; },
    findReply: (target, text) => { if (w.lookFails) throw err('google'); return w.sent.includes(text) ? { state: 'sent' } : same(text) ? { state: 'draft', draftId: same(text), extId: 'a'.repeat(32) } : { state: 'none' }; },
    hasNote: (target, note) => { if (w.lookFails) throw err('google'); return w.notes.includes(note); },
  };
  /** 앱 하나. dies: 꺼지는 자리(이름의 정규식, nth 번째 것). 뒤에 ! 이면 그 일을 한 뒤 답을 받기 전에. 꺼진 뒤로는 아무것도 나가지 않아요 */
  // cancels: 이름이 그런 일을 시작할 때 [멈추기]를 누름
  w.app = ({ dies = '', cancels = null, nth = 1, user = me, ask = async () => 'once', ...over } = {}) => {
    let dead = false, stopped = false;
    const at = dies && new RegExp(dies.replace(/!$/, ''));
    const gate = (name, fn) => async (...a) => {
      const now = !dead && at && at.test(name(...a)) && (nth -= 1) < 1;
      if (dead) return new Promise(() => {});
      if (cancels?.test(name(...a))) runner.cancel(RUN);
      if (now) { dead = true; if (dies.endsWith('!')) await fn(...a).catch(() => {}); stopped = true; return new Promise(() => {}); }
      return fn(...a);
    };
    const run = gate(() => 'ai', async (o) => {
      w.ai += 1;
      if (ext && !works) return { text: { gmail: DRAFT, calendar: NOTE }[ext] || '봤어요.', usage: { input: 10 } };
      if (o.mode === 'summary') return { text: PC, usage: { input: 10 } };
      await w.edit(o.cwd, w.ai, o);
      return { text: w.says ?? `고쳤어요 (${w.ai})`, usage: { input: 10 } };
    });
    const bare = (a) => { const i = a.findIndex((x, n) => !['-c', '--git-dir', '--work-tree'].includes(x) && !['-c', '--git-dir', '--work-tree'].includes(a[n - 1])); return a.slice(i).join(' '); };
    const gitRun = git && gate(bare, (...a) => git.gitRun(...a));
    const runner = new SvcRunner({
      permissionSeen: { get: () => 'bypass', set() {} }, me: () => user, device: () => 'mac-a', leaseEveryMs: 1e6, wakeEveryMs: 1e6, cardEveryMs: 0, ackBackoffMs: [], sendingWaitsMs: [0, 1],
      api: gate((m, p) => `${m} ${p}`, async (m, p, b) => { if (w.apiFails?.test(p)) throw err('down', 503); return api(m, p, b); }),
      home: new SvcHome({ root: () => root, server: () => 'https://h', userId: () => OWNER, seal: (id, kind, bytes) => Buffer.from(bytes), open: (id, kind, blob) => blob, trees: { get: (id) => w.trees.get(id), set: (id, list) => w.trees.set(id, list) } }),
      execute: createExecute({ runners: { claude: run, codex: run, acp: run } }),
      askApproval: gate((r) => `ask ${r.kind} ${r.waitId}`, likeApp(async (r) => { w.asks.push(r.waitId || r.kind); return ask(r); })),
      google: Object.fromEntries(Object.entries(google).map(([k, f]) => [k, gate(() => k, async (...a) => f(...a))])),
      log: { info() {}, warn: (_, text, e) => w.warns.push(`${text} ${e?.message || ''}`) },
      git: git && {
        open: (o) => openWorktree({ ...o, gitRun }),
        finish: (wt, o) => finishWorktree(wt, { ...o, gitRun, tool: gate((c, a) => `${c} ${a.slice(0, 2).join(' ')}`, async (...a) => tool(...a)), filters: { hold: async () => ({ blocked: [], kind: '', held: [] }), sent: async () => ({ blocked: [], kind: '', lfs: false, moved: [], unsure: [], secret: false }) } }),
        close: (wt, o) => closeWorktree(wt, { ...o, gitRun }),
        settle: (wt, o) => settleBranch(wt, { ...o, gitRun }),
        keep: (wt, o) => keepLoose(wt, { ...o, gitRun }),
        forget: (wt, o) => forgetWorktree(wt, { ...o, gitRun }),
        work: (wt, { env, ignored }) => workLeft(wt, gitRun, env, { ignored }),
      },
      ...over,
    });
    runner.setUser({ id: OWNER, features: { serviceBots: true } });
    return { runner, died: dies ? until(() => stopped, `${dies} 에서 꺼짐`) : null };
  };
  /** 한 번 돌다가 dies 에서 꺼지고, 같은 요청을 다시 받아 끝까지 */
  w.twice = async (dies, { runId = RUN, between = () => {}, ...o } = {}) => {
    w.send();
    await w.app({ dies, ...o }).died;
    w.first = { ai: w.ai, asks: w.asks.length };
    await between();
    w.send(runId);
    const { runner } = w.app(o);
    await until(() => w.acks.length === 1, '다시 받은 것의 ack');
    await until(() => !runner.active().length, '실행이 끝남');
    await runner.stop();
    w.card = w.edits.at(-1);
    w.again = { ai: w.ai - w.first.ai, asks: w.asks.slice(w.first.asks) };
    return w;
  };
  /** 꺼지지 않고 한 번 끝까지 */
  w.once = async (runId = RUN, o = {}) => {
    const n = w.acks.length;
    w.send(runId);
    const { runner } = w.app(o);
    await until(() => w.acks.length > n && !runner.active().length, '끝');
    await runner.stop();
    w.card = w.edits.at(-1);
    return w.acks.at(-1);
  };
  w.pending = () => { try { return readdirSync(join(root, 'svcbots'), { recursive: true }).map(String).filter((p) => /pending\/./.test(p)); } catch { return []; } };
  w.record = () => join(root, 'svcbots', w.pending()[0]);
  return w;
}
const BRANCH = /^ohabout\/sb3-.*r101$/;

test('끝까지 했는데 서버에 알리지 못한 실행: 다시 받으면 AI·주인 확인 없이 결과만 알려요', async () => {
  const w = await world().twice('/ack$');
  assert.deepEqual(w.again, { ai: 0, asks: [] });
  assert.deepEqual([w.prs.length, w.made, w.git.pushes.length, w.git.commits.length, w.posts.length], [1, 1, 1, 1, 1]);
  assert.equal(w.acks[0].result, 'done');
  assert.equal(w.acks[0].platform, 'claude');
  assert.equal(w.acks[0].usage.inputTokens, 20, '첫 시도의 사용량');
  const sum = openOwned(w.acks[0].summary, me, { key: `svcrun:${RUN}`, rev: 1 }).value;
  assert.deepEqual([sum.text, sum.pr.url], ['고쳤어요 (2)', 'https://github.com/o/r/pull/1']);
  assert.match(w.card.body, /^고쳤어요 \(2\)/);
  assert.match(w.card.body, /PR #1/);
  assert.deepEqual(w.pending(), [], '서버가 받으면 기록을 지움');
});

test('알리기가 계속 실패해도(앱은 켜져 있음) 다시 받으면 결과만 알려요', async () => {
  const w = world();
  w.apiFails = /\/ack$/;
  w.send();
  const { runner } = w.app();
  await until(() => w.warns.some((x) => /알리지 못했어요/.test(x)) && !runner.active().length, '알리기를 포기함');
  assert.equal(w.pending().length, 1);
  w.apiFails = null;
  w.send();
  runner.wake();
  await until(() => w.acks.length === 1, 'ack');
  assert.deepEqual([w.ai, w.prs.length, w.asks.length], [2, 1, 2]);
  await runner.stop();
});

test('기록은 잠겨 있어요: 봇의 답이 그대로 보이지 않음', async () => {
  const w = world();
  w.send();
  await w.app({ dies: '/ack$' }).died;
  assert.doesNotMatch(readFileSync(w.record(), 'utf8'), /고쳤|pull|fix\.js/);
});

test('push 까지 하고 꺼진 실행: 다시 부르거나 묻지 않고 같은 브랜치로 PR 만 이어서', async () => {
  for (const dies of ['^push ', '^push !', 'gh pr create']) {
    const w = await world().twice(dies);
    assert.deepEqual(w.again, { ai: 0, asks: [] }, dies);
    assert.equal(w.git.commits.length, 1, dies);
    assert.deepEqual([w.prs.length, w.git.branches.size], [1, 1], dies);
    assert.equal(new Set(w.git.pushes).size, 1, dies);
    assert.match(w.prs[0].branch, BRANCH);
    assert.match(w.card.body, /PR #1/, dies);
  }
});

test('PR 을 만들고 답을 받기 전에 꺼짐: 이미 있는 PR 을 찾아 써요', async () => {
  const w = await world().twice('gh pr create!');
  assert.deepEqual([w.again.ai, w.prs.length, w.made], [0, 1, 1]);
  assert.match(w.card.body, /PR #1/);
});

test('PR 을 만들었는지 확인하지 못하면 다시 만들지 않고 알려요', async () => {
  const w = world();
  w.listFails = true;
  await w.twice('gh pr create!');
  assert.deepEqual([w.prs.length, w.made], [1, 1]);
  assert.match(w.card.body, /PR 주소를 받지 못했어요/);
});

test('같은 브랜치에 열린 PR 이 이미 있다고 gh 가 답하면 그것을 써요', async () => {
  const w = world();
  w.listFails = true;
  await w.twice('^push !', { between: () => w.prs.push({ branch: w.git.pushes[0], url: 'https://github.com/o/r/pull/5', number: 5 }) });
  assert.deepEqual([w.prs.length, w.made], [1, 1]);
  assert.match(w.card.body, /PR #5/);
});

test('그사이 작업 폴더가 없어졌으면 새로 하지 않고 어디까지 했는지 알려요', async () => {
  for (const [dies, card] of [['gh pr create', /올렸어요\. PR 주소를 받지 못했어요/], ['^push ', /올리지 못했어요/]]) {
    const w = world();
    await w.twice(dies, { between: () => { for (const p of readdirSync(join(w.root, 'svcbots'), { recursive: true }).map(String)) if (/worktrees$/.test(p)) rmSync(join(w.root, 'svcbots', p), { recursive: true, force: true }); } });
    assert.equal(w.again.ai, 0, dies);
    assert.match(w.card.body, card);
  }
});

test('작업 폴더가 없어져 새로 하다가 또 꺼지면: 하다 만 코드를 앞 시도의 답으로 올리지 않아요', async () => {
  const w = world({ edit: (dir, n) => writeFileSync(join(dir, n < 3 ? 'first.js' : `again-${n}.js`), 'x\n') });
  const trees = () => readdirSync(w.root, { recursive: true }).map(String).filter((p) => /worktrees\/101$/.test(p));
  w.send();
  await w.app({ dies: 'ask svcPush' }).died;
  assert.equal(trees().length, 1);
  for (const p of trees()) rmSync(join(w.root, p), { recursive: true, force: true });
  const can = [];
  await w.twice('^ai!', { nth: 2, trash: async (p) => { can.push(...readdirSync(p)); rmSync(p, { recursive: true }); } });
  assert.ok(w.again.ai > 0, '처음부터 다시 함');
  assert.match(w.card.body, new RegExp(`고쳤어요 \\(${w.ai}\\)`), '카드의 답은 마지막 시도의 것');
  assert.equal(w.prs.length, 1);
  assert.ok(can.some((n) => /^again-/.test(n)), '하다 만 폴더는 휴지통으로');
});

test('PR 을 올렸으면 메일 초안의 비밀값을 가리지 못해도 PR 이 결과예요. 메일은 쓰지 않아요', async () => {
  const w = world({ source: 'gmail', works: true });
  const screen = (text) => (text.includes('확인했어요') ? { text: '', withheld: true, blocked: true, kinds: [] } : { text, withheld: false, blocked: false, kinds: [] });
  w.says = DRAFT;
  const ack = await w.once(RUN, { screen });
  assert.deepEqual([ack.result, w.prs.length], ['done', 1]);
  assert.match(w.card.body, /PR #1/);
  assert.match(w.card.body, /비밀값/);
  assert.deepEqual([w.drafts.size, w.sent, w.local], [0, [], ['held']]);
  // 올린 것이 없으면 전처럼 실패
  const none = world({ source: 'gmail', works: true, edit: () => {} });
  none.says = DRAFT;
  assert.deepEqual([(await none.once(RUN, { screen })).error, none.drafts.size], ['secret_withheld', 0]);
});

test('주인이 push 를 허용하지 않은 뒤 꺼지면 다시 묻지 않아요', async () => {
  const w = await world().twice('^worktree remove', { nth: 2, ask: async (r) => (r.kind === 'svcPush' ? 'deny' : 'once') });
  assert.deepEqual([w.again, w.git.pushes, w.prs], [{ ai: 0, asks: [] }, [], []]);
  assert.match(w.card.body, /커밋해 뒀어요/);
});

test('주인이 허용한 뒤 작업 폴더가 더 바뀌었으면 다시 물어요', async () => {
  const w = world();
  await w.twice('^push ', { between: () => writeFileSync(join(w.root, readdirSync(w.root, { recursive: true }).map(String).find((p) => /worktrees\/101$/.test(p)), 'late.js'), '몰래\n') });
  assert.deepEqual(w.again, { ai: 0, asks: ['push'] });
});

test('주인에게 push 를 묻던 중에 꺼지면 AI 는 다시 부르지 않고 그 물음부터', async () => {
  const w = await world().twice('ask svcPush');
  assert.deepEqual(w.again, { ai: 0, asks: ['push'] });
  assert.equal(w.prs.length, 1);
});

test('[다시 시도]는 실행 번호가 바뀌어도 이어서 해요. 실패로 끝난 것은 새로 해요', async () => {
  const w = await world().twice('gh pr create!', { runId: 202 });
  assert.deepEqual([w.again.ai, w.prs.length, w.made], [0, 1, 1]);
  assert.match(w.prs[0].branch, BRANCH);
  assert.equal(openOwned(w.acks[0].summary, me, { key: 'svcrun:202', rev: 1 }).value.pr.number, 1);
  const bad = world({ edit: () => { if (!bad.fixed) throw err('run_error'); writeFileSync(join(bad.root, 'x'), ''); } });
  await bad.twice('/ack$', { runId: 202, between: () => { bad.fixed = true; } });
  assert.equal(bad.acks[0].result, 'done', '다시 해 봄');
  const still = world({ edit: () => { throw err('run_error'); } });
  await still.twice('/ack$');
  assert.deepEqual([still.acks[0].result, still.again.ai], ['failed', 0], '같은 실행이면 실패를 알리기만');
});

test('임대를 잃은 앞 시도가 아직 올리는 중이면 끝나기를 기다렸다가 이어서 해요', async () => {
  const w = world();
  let go; const slow = new Promise((r) => { go = r; });
  const real = w.git.gitRun;
  w.git.gitRun = async (a, o) => { if (a.includes('push')) await slow; return real(a, o); };
  w.send();
  const app = w.app();
  await until(() => w.ai === 2 && app.runner.active()[0]?.step, '올리는 중');
  await new Promise((r) => setTimeout(r, 50));
  w.send();
  app.runner.wake();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.ai, 2, '두 번째는 기다림');
  go();
  await until(() => w.acks.length === 1, 'ack');
  assert.deepEqual([w.ai, w.prs.length, w.made, w.acks[0].leaseToken], [2, 1, 1, 'tok-2']);
  await app.runner.stop();
});

test('답을 받고 올리기 전에 임대를 잃으면 올리지 않고, 다시 받은 쪽이 AI 를 다시 돌리지 않고 이어서 해요', async () => {
  const w = world();
  let go, n = 0; const slow = new Promise((r) => { go = r; });
  w.send();
  const app = w.app({ procs: () => ({ end: async () => { if (++n === 1) await slow; return 0; } }) });
  await until(() => w.ai === 2 && n === 1, '남은 프로그램을 끝내는 중');
  w.send();
  app.runner.wake();
  await until(() => !w.queue.length, '다시 받음');
  assert.equal(w.made, 0);
  go();
  await until(() => w.acks.length === 1, 'ack');
  assert.deepEqual([w.ai, w.prs.length, w.made, w.acks[0].result, w.acks[0].leaseToken], [2, 1, 1, 'done', 'tok-2']);
  await app.runner.stop();
});

test('앱을 끄면(돌려놓기) 하던 데까지 남기고 이어서 해요', async () => {
  const w = world();
  w.send();
  const app = w.app({ ask: (r) => (r.kind === 'svcPush' ? new Promise(() => {}) : 'once') });
  await until(() => w.asks.includes('push'), 'push 물음');
  await app.runner.stop();
  assert.equal(w.acks.length, 0);
  w.send();
  const b = w.app();
  await until(() => w.acks.length === 1, 'ack');
  assert.deepEqual([w.ai, w.prs.length, w.asks], [2, 1, ['pcWork', 'push', 'push']]);
  await b.runner.stop();
});

test('기록이 깨졌거나 다른 사람이 쓴 것이면 쓰지 않고, 새로 하지도 않고 알림. 주인이 보고 [다시 시도]하면 새로 해요', async () => {
  const forged = sealOwned({ run: 9, did: {}, outcome: { result: 'done', text: '가짜' } }, { ...me, ...generateSignKeyPair() }, { key: `svcrun:pending-${ID}`, rev: 1 });
  for (const text of ['{', '', forged, 'half']) {
    const w = world();
    await w.twice('/ack$', { between: () => writeFileSync(w.record(), text === 'half' ? readFileSync(w.record(), 'utf8').slice(0, 200) : text) });
    assert.deepEqual([w.again, w.prs.length], [{ ai: 0, asks: [] }, 1]);
    assert.deepEqual([w.acks[0].result, w.acks[0].error], ['failed', 'lost_track']);
    assert.match(w.card.body, /어디까지 했는지 확인하지 못해/);
    assert.match(sharedTextIn('en', w.card.l10n.key, w.card.l10n.params).text, /how far the last try got/);
    assert.equal((await w.once(202)).result, 'done');
    assert.equal(w.prs.length, 2, '주인이 다시 시킨 것');
  }
  const mail = world({ source: 'gmail' });
  await mail.twice('/ack$', { between: () => writeFileSync(mail.record(), '{') });
  assert.deepEqual([mail.sent.length, mail.again.asks, mail.acks[0].error], [1, [], 'lost_track']);
});

test('기록을 둘 자리가 폴더가 아니어서 읽지 못하면 아무것도 내보내지 않고 알려요. 알린 뒤의 [다시 시도]는 막히지 않아요', async () => {
  const at = world();
  at.send();
  await at.app({ dies: '/ack$' }).died;
  const w = world(), place = join(w.root, 'svcbots', at.pending()[0], '..');
  mkdirSync(join(place, '..'), { recursive: true });
  writeFileSync(place, 'x');
  new SvcHome({ root: () => w.root, server: () => 'https://h', userId: () => OWNER }).settle(); // 앱을 켤 때의 정리가 그 자리를 먼저 치우면 앞 시도를 모른 채 새로 해요
  assert.equal((await w.once()).error, 'lost_track');
  assert.deepEqual([w.ai, w.prs.length], [0, 0]);
  assert.deepEqual([(await w.once(RUN + 1)).result, w.prs.length], ['done', 1]);
});

test('앱이 쓰는 폴더 자리에 밖과 이어진 채 잠긴 파일이 있어도 새 요청을 계속 받고, 앞 시도가 내보낸 것은 다시 내보내지 않아요', { skip: process.platform === 'darwin' ? false : '잠금 표시는 Mac 에만 있어요' }, async () => {
  const sh = (cwd, cmd) => execFileSync('/bin/sh', ['-c', cmd], { cwd, stdio: 'pipe' });
  const seal = (w, name, more = '') => sh(join(w.root, 'svcbots', readdirSync(join(w.root, 'svcbots'))[0], '7', '3'), `rm -rf ${name}; echo x > zz; ln zz "${w.root}/이은-${name}"; mv zz ${name}; ${more} chflags uchg ${name}`);
  const open = (w) => sh(w.root, 'chflags -R nouchg .; chmod -R u+rwX .');
  for (const [name, more] of [['pending'], ['pending', 'chmod 000 pending;'], ['runs'], ['worktrees']]) {
    const w = world(), said = `${name} ${more || ''}`;
    let sealed = false;
    w.edit = (dir, n) => { writeFileSync(join(dir, 'fix.js'), `fixed ${n}\n`); if (!sealed) seal(w, name, more); sealed = true; };
    const ends = [];
    for (let i = 0; i < 4; i += 1) ends.push((await w.once(RUN + i)).result);
    assert.deepEqual(ends.slice(-2), ['done', 'done'], said);
    open(w);
    assert.equal(readFileSync(join(w.root, `이은-${name}`), 'utf8'), 'x\n', said);
  }
  for (const [source, sent] of [['gmail', 'sent'], ['generic', 'prs']]) for (const more of ['', 'chmod 000 pending;']) {
    const w = world({ source });
    await w.twice('/ack$', { between: () => seal(w, 'pending', more) });
    assert.deepEqual([w.acks[0].error, w[sent].length], ['lost_track', 1], `${source} ${more}`);
    assert.deepEqual([(await w.once(202)).result, w.pending()], ['done', []], '주인이 다시 시킨 것은 막히지 않음');
    open(w);
  }
});

const ONLY = '<ohabout-pc-work why="더 하려면">더 하기</ohabout-pc-work>';
test('봇이 글 없이 끝났어도 올린 것이 있으면 그 PR 이 결과예요. 올린 것이 없으면 실패이고 [다시 시도]는 새로 해요', async () => {
  const w = world();
  w.says = ONLY;
  const ack = await w.once();
  assert.deepEqual([ack.result, w.prs.length, w.pending()], ['done', 1, []]);
  const sum = openOwned(ack.summary, me, { key: `svcrun:${RUN}`, rev: 1 }).value;
  assert.deepEqual([sum.text, sum.pr.number], ['https://github.com/o/r/pull/1', 1]);
  assert.match(w.card.body, /PR #1/);
  const no = world();
  no.says = ONLY;
  const deny = { ask: async (r) => (r.kind === 'svcPush' ? 'deny' : 'once') };
  assert.deepEqual([(await no.once(RUN, deny)).error, no.pending().length], ['empty', 1], '실패한 끝은 서버가 받아도 기록을 남김');
  no.says = null;
  const ai = no.ai;
  assert.equal((await no.once(202)).result, 'done');
  assert.deepEqual([no.ai > ai, no.prs.length, no.pending()], [true, 1, []]);
});

test('PR 을 만든 뒤 실패로 끝난 실행을 [다시 시도]하면 새로 하지 않고 그 PR 로 끝나요', async () => {
  const w = world();
  // 앞 판의 앱이 PR 까지 만들고 실패로 알린 기록
  w.send();
  await w.app({ dies: '/ack$' }).died;
  const key = { key: `svcrun:pending-${ID}`, rev: 1 };
  const was = openOwned(readFileSync(w.record(), 'utf8'), me, key).value;
  writeFileSync(w.record(), sealOwned({ ...was, turn: { ...was.turn, text: '' }, outcome: { result: 'failed', error: 'empty' } }, me, key));
  assert.equal((await w.once()).error, 'empty', '같은 실행이면 실패를 알리기만');
  assert.equal(w.pending().length, 1);
  const { ai } = w;
  assert.equal((await w.once(202)).result, 'done');
  assert.deepEqual([w.ai, w.prs.length, w.made, w.pending()], [ai, 1, 1, []]);
  assert.match(w.card.body, /PR #1/);
});

test('주인을 기다리는 동안 기록의 때를 새로 적어 오래된 것으로 치우지 않아요', async () => {
  const w = world({ source: 'gmail' });
  w.send();
  let yes; const app = w.app({ leaseEveryMs: 20, ask: () => new Promise((go) => { yes = () => go('once'); }) });
  await until(() => w.asks.includes('gmailSend'), '보내기 물음');
  const old = new Date(Date.now() - 10 * 864e5);
  utimesSync(w.record(), old, old);
  await until(() => Date.now() - statSync(w.record()).mtimeMs < 60e3, '때를 새로');
  yes();
  await until(() => w.acks.length === 1, 'ack');
  assert.equal(w.sent.length, 1);
  await app.runner.stop();
});

// 봇이 고친 뒤 git 명령을 물어요. commands: 물을 명령들 [명령, 주인의 답('abort' 는 그 물음만 멈춤, 'blocked' 는 앱이 막음)]
const asking = (commands) => {
  const answers = new Map(commands);
  return {
    edit: async (dir, n, o) => {
      writeFileSync(join(dir, 'fix.js'), 'fixed\n');
      for (const [command, answer] of commands) {
        const stop = new AbortController();
        if (answer === 'abort') setTimeout(() => stop.abort(), 5);
        await o.askApproval({ tool: 'Bash', input: { command }, signal: stop.signal });
      }
    },
    ask: async (r) => {
      const said = answers.get(r.input?.command) ?? 'once';
      if (said === 'abort') return new Promise(() => {});
      r.onSettled?.('user', { blocked: said === 'blocked' }); // main.mjs askApproval
      return said === 'blocked' ? 'deny' : said;
    },
  };
};
const treeOf = (w) => readdirSync(w.root, { recursive: true }).map(String).find((p) => /worktrees\/101$/.test(p));

test('주인이 git commit 을 거절하면 앱도 커밋·push·PR 을 하지 않고, 고친 것을 작업 폴더에 그대로 두고 카드에 그렇게 말해요', async () => {
  for (const [name, commands, held] of [
    ['거절', [['git commit -m x', 'deny']], true],
    ['다른 폴더를 가리킨 커밋', [['git -C . commit -m x', 'deny']], true],
    ['이어 쓴 명령', [['git add -A && git commit -m x', 'deny']], true],
    ['고쳐 쓰기', [['git commit --amend --no-edit', 'deny']], true],
    ['허용한 뒤 거절(마지막 답)', [['git commit -m a', 'once'], ['git commit -m b', 'deny']], true],
    ['거절한 뒤 다른 명령은 허용', [['git commit -m x', 'deny'], ['npm test', 'once']], true],
    ['거절한 뒤 커밋을 허용', [['git commit -m a', 'deny'], ['git commit -m b', 'once']], false],
    ['다른 명령의 거절', [['git push origin main', 'deny'], ['rm -rf dist', 'deny'], ['git commit --dry-run', 'deny']], false],
    ['물음이 멈춤·시간 초과로 닫힘', [['git commit -m x', 'abort']], false],
    ['주인은 허용했지만 앱이 막음', [['git commit -m x', 'blocked']], false],
  ]) {
    for (const own of [true, false]) { // 주인이 시킨 일 · 남의 글로 시작해 주인이 허용한 일
      const w = world({ own });
      const { edit, ask } = asking(commands);
      w.edit = edit;
      const ack = await w.once(RUN, { ask });
      const at = `${name} · ${own}`;
      assert.equal(ack.result, 'done', at);
      assert.deepEqual([w.git.commits.length, w.git.pushes.length, w.prs.length], held ? [0, 0, 0] : [1, 1, 1], at);
      assert.equal(!!treeOf(w), held, `${at}: 작업 폴더`);
      if (!held) { assert.doesNotMatch(w.card.body, /커밋을 허용하지/, at); continue; }
      assert.equal(readFileSync(join(w.root, treeOf(w), 'fix.js'), 'utf8'), 'fixed\n', at);
      assert.equal(w.asks.some((x) => ['push', 'prText'].includes(x)), false, `${at}: 올릴지 묻지 않음`);
      assert.ok(w.card.body.includes(`주인이 커밋을 허용하지 않아 커밋·push 하지 않고 고친 것을 봇 폴더의 worktrees/101에 그대로 뒀어요.`), w.card.body);
      assert.doesNotMatch(w.card.body, /에만 커밋|올렸어요|남기지 못해/, at);
      const { value } = openOwned(ack.summary, me, { key: 'svcrun:101', rev: 1 });
      assert.deepEqual([w.card.l10n?.params.noteCode, w.card.l10n?.params.nKept], ['commitDeclined', 'worktrees/101'], `${at}: 보는 사람의 언어로 그림`);
      assert.deepEqual([!!value.pr, value.branch || ''], [false, ''], at);
    }
  }
});

test('커밋을 거절했지만 고친 것이 없으면 작업 폴더도 메모도 남기지 않아요', async () => {
  const w = world({ own: true });
  const { ask } = asking([['git commit --allow-empty -m x', 'deny']]);
  w.edit = (dir, n, o) => o.askApproval({ tool: 'Bash', input: { command: 'git commit --allow-empty -m x' } });
  await w.once(RUN, { ask });
  assert.deepEqual([w.git.commits, w.prs, treeOf(w)], [[], [], undefined]);
  assert.doesNotMatch(w.card.body, /허용하지/);
});

test('허용한 커밋 뒤의 커밋을 거절했으면 앞의 커밋도 올리지 않고, 그 브랜치의 이름을 함께 말해요', async () => {
  const w = world({ own: true });
  const commands = [['git commit -m a', 'once'], ['git commit -m b', 'deny']];
  const { ask } = asking(commands);
  w.edit = async (dir, n, o) => {
    writeFileSync(join(dir, 'one.js'), '1\n');
    if (await o.askApproval({ tool: 'Bash', input: { command: commands[0][0] } }) !== 'deny') for (const a of [['add', '-A'], ['commit', '-m', 'a']]) await w.git.gitRun(a, { cwd: dir });
    writeFileSync(join(dir, 'two.js'), '2\n');
    await o.askApproval({ tool: 'Bash', input: { command: commands[1][0] } });
  };
  await w.once(RUN, { ask });
  const [branch] = w.git.branches.keys();
  assert.deepEqual([w.git.commits.length, w.git.pushes, w.prs], [1, [], []]);
  assert.ok(readdirSync(join(w.root, treeOf(w))).includes('two.js'));
  assert.ok(w.card.body.includes(`worktrees/101에 그대로 뒀어요. 이미 커밋한 것은 브랜치 ${branch}에 있어요.`), w.card.body);
});

test('커밋한 뒤 더 고친 것 없이 고쳐 쓰기를 거절하면 폴더에 뒀다고 말하지 않고, 커밋이 든 브랜치만 남겨 말해요', async () => {
  const w = world({ own: true });
  const { ask } = asking([['git commit --amend', 'deny']]);
  w.edit = async (dir, n, o) => {
    writeFileSync(join(dir, 'one.js'), '1\n');
    for (const a of [['add', '-A'], ['commit', '-m', 'a']]) await w.git.gitRun(a, { cwd: dir });
    await o.askApproval({ tool: 'Bash', input: { command: 'git commit --amend' } });
  };
  await w.once(RUN, { ask });
  const [branch] = w.git.branches.keys();
  assert.deepEqual([w.git.commits.length, w.git.pushes, w.prs, treeOf(w)], [1, [], [], undefined]);
  assert.ok(branch && w.card.body.includes(`주인이 커밋을 허용하지 않아 push 하지 않았어요. 이미 커밋한 것은 브랜치 ${branch}에 있어요.`), w.card.body);
});

test('승인 창(main.mjs)은 사람이 허용했는데 앱이 막은 요청을 사람의 거절과 갈라 알려요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const final = \(item\.truncated \|\| item\.blank\) && fixed !== 'deny' \? 'deny' : fixed;.*\n  try \{ req\.onSettled\?\.\(how, \{ blocked: final !== fixed \}\); \} catch \{\}/);
});

test('커밋을 거절한 뒤 앱이 꺼졌다 켜져도 지켜요. 실패한 실행을 [다시 시도]해 새로 하면 다시 정해요', async () => {
  const { edit, ask } = asking([['git commit -m x', 'deny']]);
  for (const [dies, ai] of [['^symbolic-ref ', 0], ['/ack$', 0], ['ai!', 1]]) { // 끝내던 중 · 알리기 전 · 거절한 뒤 아직 답하기 전(처음부터 다시 함)
    const w = world({ own: true });
    w.edit = (dir, n, o) => (n === 1 ? edit(dir, n, o) : writeFileSync(join(dir, 'fix.js'), 'fixed\n')); // 다시 할 때는 커밋을 묻지 않고 끝남
    await w.twice(dies, { ask });
    assert.deepEqual([w.again.ai, w.git.commits.length, w.git.pushes.length, w.prs.length], [ai, 0, 0, 0], dies);
    assert.match(w.card.body, /주인이 커밋을 허용하지 않아/, dies);
    assert.ok(treeOf(w), dies);
  }
  const bad = world({ own: true });
  bad.edit = async (dir, n, o) => { await edit(dir, n, o); throw err('run_error'); };
  assert.equal((await bad.once(RUN, { ask })).result, 'failed');
  assert.equal(readFileSync(join(bad.root, treeOf(bad), 'fix.js'), 'utf8'), 'fixed\n', '실패로 끝나도 고친 것은 폴더에 남음');
  bad.edit = (dir) => writeFileSync(join(dir, 'fix.js'), 'fixed\n');
  assert.equal((await bad.once(202, { ask })).result, 'done');
  assert.equal(bad.prs.length, 1, '새로 한 실행에는 거절이 없음');
});

test('커밋을 거절한 뒤 빈 답으로 끝나도 고친 것을 남기고, 거절하지 않았거나 고친 것이 없으면 전처럼 치워요', async () => {
  const { edit, ask } = asking([['git commit -m x', 'deny']]);
  const run = async (own) => { const w = world({ own: true }); w.edit = own; await w.once(RUN, { ask }); return w; };
  const w = await run(async (dir, n, o) => { await edit(dir, n, o); throw err('empty'); });
  assert.ok(treeOf(w)); assert.equal(w.git.commits.length, 0);
  assert.equal(treeOf(await run((dir) => { writeFileSync(join(dir, 'fix.js'), 'fixed\n'); throw err('run_error'); })), undefined, '거절한 적 없음');
  assert.equal(treeOf(await run(async (dir, n, o) => { await o.askApproval({ tool: 'Bash', input: { command: 'git commit -m x' } }); throw err('run_error'); })), undefined, '고친 것 없음');
});

test('다 고치고 커밋하기 전에 꺼졌으면 그 폴더에서 이어서 해요', async () => {
  const w = await world().twice('^status ');
  assert.deepEqual([w.again.ai, w.prs.length], [0, 1]);
  assert.doesNotMatch(w.card.body, /그대로 뒀어요/);
});

test('주인이 새 파일을 보이지 않게 설정했어도(status.showUntrackedFiles=no) 새 파일만 만든 실행이 커밋돼요', async () => {
  const w = world();
  w.git.hideNew = true;
  w.send();
  const { runner } = w.app();
  await until(() => w.acks.length === 1, 'ack');
  assert.deepEqual(w.git.commits.map(([, ...f]) => f), [['fix.js']]);
  assert.equal(w.prs.length, 1);
  await runner.stop();
});

test('지운 봇의 기록과 오래된 기록은 연결될 때 지워요', async () => {
  const w = world({ source: 'github' });
  w.send();
  await w.app({ dies: '/ack$' }).died;
  const app = w.app();
  const list = (bots) => { app.runner.api = async () => ({ bots, triggers: [] }); return app.runner.sweep(); };
  const bot = { id: 3, hostDevice: 'mac-b' };
  await list([bot]);
  assert.equal(w.pending().length, 1, '있는 봇의 것은 둠');
  await list([]);
  assert.deepEqual(w.pending(), []);
  await app.runner.stop();
  const old = world({ source: 'github' });
  old.send();
  await old.app({ dies: '/ack$' }).died;
  const later = old.app({ now: () => Date.now() + 10 * 864e5 });
  later.runner.api = async () => ({ bots: [bot], triggers: [] });
  await later.runner.sweep();
  assert.deepEqual(old.pending(), []);
  await later.runner.stop();
});

// ---------- 원본 답

test('원본 답이 나간 뒤 꺼지면: 다시 보내거나 묻지 않고 카드는 답했다고 나와요', async () => {
  for (const dies of ['/reply$!', '/ack$']) {
    const w = await world({ source: 'github' }).twice(dies);
    assert.deepEqual([w.again, w.replies.length], [{ ai: 0, asks: [] }, 1], dies);
    assert.match(w.card.body, /원본에 답했어요/, dies);
    assert.doesNotMatch(w.card.body, /못했어요/);
  }
});

test('원본 답을 보내기 시작한 요청이 서버에 닿지 않았으면 묻지 않고 보내요', async () => {
  const w = await world({ source: 'github' }).twice('/reply$');
  assert.deepEqual([w.again, w.replies.length], [{ ai: 0, asks: [] }, 1]);
  assert.match(w.card.body, /답했어요/);
});

test('원본 답을 서버가 아직 보내는 중이거나, [다시 시도]인데 확인하지 못하면 다시 보내지 않고 알려요', async () => {
  const w = world({ source: 'github' });
  w.extAfter = 'sending';
  await w.twice('/reply$!');
  assert.equal(w.replies.length, 1);
  assert.match(w.card.body, /답했는지 확인하지 못했어요/);
  const again = await world({ source: 'github' }).twice('/reply$!', { runId: 202 });
  assert.equal(again.replies.length, 1, '실행 번호가 바뀌어도 앞 실행의 답을 봐요');
  assert.match(again.card.body, /답했어요/);
  const blind = world({ source: 'github' });
  await blind.twice('/reply$!', { runId: 202, between: () => { blind.apiFails = /runs\?/; } });
  assert.equal(blind.replies.length, 1);
  assert.match(blind.card.body, /답했는지 확인하지 못했어요/);
  const failed = world({ source: 'github' });
  failed.extAfter = 'failed';
  await failed.twice('/reply$!');
  assert.equal(failed.replies.length, 1, '실패로 끝난 답은 주인이 [다시 보내기]로');
  assert.match(failed.card.body, /답하지 못했어요/);
});

test('답하지 못한 채 앱이 꺼진 요청을 [다시 시도]하면 새 실행으로 답해요. 주인에게 다시 묻지 않음', async () => {
  for (const dies of ['/ack$', '/reply$!']) {
    const w = world({ source: 'github' });
    w.extAfter = 'failed';
    await w.twice(dies, { runId: 202, between: () => { w.extAfter = 'sent'; } });
    assert.deepEqual([w.replies.length, w.ext.get(202), w.again], [2, 'sent', { ai: 0, asks: [] }], dies);
    assert.match(w.card.body, /원본에 답했어요/, dies);
  }
  // 이미 보냈거나 주인이 보내지 않은 것은 그대로
  const sent = await world({ source: 'github' }).twice('/ack$', { runId: 202 });
  assert.deepEqual([sent.replies.length, sent.again.asks], [1, []]);
  const held = await world({ source: 'github' }).twice('/ack$', { runId: 202, ask: async () => 'deny' });
  assert.deepEqual([held.replies.length, held.again.asks], [0, []]);
});

test('Gmail: 초안·보내기 도중에 꺼져도 초안과 보낸 메일은 하나', async () => {
  for (const dies of ['^draftReply', '^draftReply!', 'ask svcReply gmailSend', '^sendDraft', '^sendDraft!', 'POST .*/local-reply', '/ack$']) {
    const w = await world({ source: 'gmail' }).twice(dies);
    assert.deepEqual([w.sent, w.drafts.size, w.again.ai], [['확인했어요.'], 0, 0], dies);
    assert.equal(w.asks.filter((x) => x === 'gmailSend').length, 1, `${dies}: 한 번만 물음`);
    assert.match(w.card.body, /보냈어요/, dies);
  }
});

test('Gmail: 나갔는지 확인하지 못하면 다시 보내지 않고 알려요', async () => {
  for (const dies of ['^draftReply!', '^sendDraft!', '^sendDraft']) {
    const w = world({ source: 'gmail' });
    w.lookFails = true;
    await w.twice(dies);
    assert.equal(w.sent.length + w.drafts.size, 1, dies);
    assert.deepEqual(w.again, { ai: 0, asks: [] }, dies);
    assert.match(w.card.body, /답했는지 확인하지 못했어요/, dies);
  }
  // 보내기 시작한 뒤 초안도 보낸 메일도 보이지 않으면(주인이 지웠을 수 있음) 새로 쓰지 않아요
  const w = world({ source: 'gmail' });
  await w.twice('^sendDraft', { between: () => w.drafts.clear() });
  assert.deepEqual([w.sent.length, w.drafts.size], [0, 0]);
  assert.match(w.card.body, /확인하지 못했어요/);
});

test('Calendar: 메모 도중에 꺼져도 메모는 하나, 확인하지 못하면 다시 쓰지 않아요', async () => {
  for (const dies of ['^calendarNote', '^calendarNote!', '/local-reply', '/ack$']) {
    const w = await world({ source: 'calendar' }).twice(dies);
    assert.deepEqual([w.notes.length, w.again], [1, { ai: 0, asks: [] }], dies);
    assert.doesNotMatch(w.card.body, /못했어요/, dies);
  }
  const w = world({ source: 'calendar' });
  w.lookFails = true;
  await w.twice('^calendarNote!');
  assert.equal(w.notes.length, 1);
  assert.match(w.card.body, /메모를 남겼는지 확인하지 못했어요/);
  assert.match(sharedTextIn('en', w.card.l10n.key, w.card.l10n.params).text, /whether the note was left/);
});

test('멈추면 그 뒤로 바깥에 아무것도 쓰지 않아요: 주인에게 묻지 않고, 묻던 것은 주인의 거절이 아니라 멈춤으로 끝나요', async (t) => {
  const { put } = PendingRun.prototype;
  const never = () => new Promise(() => {});
  /** at: 그 일을 시작할 때, asked: 그 물음이 떠 있을 때, answered: 봇의 답이 온 바로 뒤에 멈춤 */
  const stop = async (world, { at = null, asked = '', answered = false } = {}) => {
    const w = world;
    w.send();
    let app;
    const mock = t.mock.method(PendingRun.prototype, 'put', function (patch) { if (answered && patch.outcome) app.runner.cancel(RUN); return put.call(this, patch); });
    app = w.app({ cancels: at, ask: (r) => (r.waitId === asked ? never() : 'once') });
    if (asked) { await until(() => w.asks.at(-1) === asked, `${asked} 물음`); app.runner.cancel(RUN); }
    await until(() => w.acks.length === 1, 'ack');
    await app.runner.stop();
    mock.mock.restore();
    const card = w.edits.at(-1).body;
    assert.doesNotMatch(card, /허용하지 않/);
    return { end: w.acks[0].result, prs: w.prs.length, asks: w.asks, card };
  };
  // 올리기 전: 실행이 멈춤으로 끝나요
  for (const [name, w, when, asks] of [
    ['PC 작업을 묻는 동안', world(), { asked: 'pcWork' }, ['pcWork']],
    ['남이 시킨 일을 커밋하는 동안', world(), { at: /^commit / }, ['pcWork']],
    ['남이 시킨 일의 올리기를 묻는 동안', world(), { asked: 'push' }, ['pcWork', 'push']],
    ['주인이 시킨 일을 커밋하는 동안', world({ own: true }), { at: /^commit / }, []],
  ]) {
    const got = await stop(w, when);
    assert.deepEqual([got.end, got.prs, got.asks], ['cancelled', 0, asks], name);
    assert.ok(!w.git.pushes?.length, name);
  }
  const late = await stop(world({ own: true }), { at: /^gh pr create/ });
  assert.deepEqual([late.end, late.prs], ['done', 1], '올린 뒤에 멈춘 것은 그 PR 이 결과');
  assert.match(late.card, /PR #1/);
  // 답이 온 뒤: 일은 끝났고, 원본에만 쓰지 않아요
  for (const [source, when, out] of [
    ['github', { answered: true }, (w) => w.replies], ['github', { asked: 'reply' }, (w) => w.replies],
    ['gmail', { answered: true }, (w) => [...w.drafts]], ['calendar', { answered: true }, (w) => w.notes],
  ]) {
    const w = world({ source });
    const got = await stop(w, when);
    assert.deepEqual([got.end, out(w)], ['done', []], source);
    assert.match(got.card, /답하지 않았어요\(실행을 멈춤\)/, source);
  }
  const mail = world({ source: 'gmail' });
  const got = await stop(mail, { asked: 'gmailSend' });
  assert.deepEqual([mail.drafts.size, mail.sent], [1, []]);
  assert.match(got.card, /답장 초안을 만들었어요\(보내지 않음\)/);
});
