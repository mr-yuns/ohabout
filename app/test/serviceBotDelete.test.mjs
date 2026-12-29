// 봇을 삭제할 때 앱이 만든 봇 폴더만 휴지통으로: 확실하지 않으면 두고, 끝내지 않은 작업은 먼저 알려요(home.mjs leaving, ipc.mjs deleteBot, DeleteBot 화면)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SvcHome } from '../electron/serviceBots/home.mjs';
import { cleanSettings } from '../electron/serviceBots/policy.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { sealOwned } from '../core/sealed.mjs';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({ DeleteBot: 'components/ServiceBots.jsx' });

const OWNER = 7;
const setup = (t, { settings = {} } = {}) => {
  const root = mkdtempSync(join(tmpdir(), 'svc-del-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const marks = new Map();
  const home = new SvcHome({ root: () => root, server: () => 'https://h', userId: () => OWNER, made: { get: (id) => marks.get(id), set: (id, m) => marks.set(id, m) } });
  const dir = home.ensure({ id: 3, name: '지킴이' }, cleanSettings(settings));
  return { root, home, dir, marks };
};

test('봇 폴더: 앱이 만든 자리의 폴더만 치울 수 있고, 기록이 생기기 전에 만든 폴더도 bot.json 이 맞으면 치워요', (t) => {
  const { home, dir, marks } = setup(t);
  assert.ok(marks.get(3));
  assert.deepEqual(home.leaving(3), { dir, works: [] });
  assert.equal(home.leaving(4), null, '없는 폴더');
  marks.clear();
  assert.deepEqual(home.leaving(3), { dir, works: [] });
  writeFileSync(join(dir, 'bot.json'), JSON.stringify({ botId: 5 }));
  assert.equal(home.leaving(3), null, '다른 봇의 기록');
  rmSync(join(dir, 'bot.json'));
  assert.equal(home.leaving(3), null, '기록이 없음');
});

test('봇 폴더: 그 자리의 폴더가 바뀌었거나 링크면 두어요', (t) => {
  const { root, home, dir } = setup(t);
  const repo = join(root, 'my-repo');
  renameSync(dir, `${dir}-old`);
  mkdirSync(repo);
  writeFileSync(join(repo, 'bot.json'), JSON.stringify({ botId: 3 }));
  symlinkSync(repo, dir);
  assert.equal(home.leaving(3), null, '봇 폴더 자리에 놓인 링크');
  rmSync(dir);
  renameSync(repo, dir);
  assert.equal(home.leaving(3), null, '만들 때와 다른 폴더');
  rmSync(dir, { recursive: true });
  renameSync(`${dir}-old`, dir);
  assert.ok(home.leaving(3));
  const user = dirname(dir);
  renameSync(user, join(root, 'elsewhere'));
  symlinkSync(join(root, 'elsewhere'), user);
  assert.equal(home.leaving(3), null, '윗자리가 링크');
});

test('봇 폴더: 사람이 고른 폴더가 그 안에 있으면(링크로 가리켜도) 두고, 밖이면 치워요', (t) => {
  const { root, home, dir } = setup(t);
  mkdirSync(join(dir, 'site'));
  const link = join(root, 'link');
  symlinkSync(join(dir, 'site'), link);
  assert.equal(home.leaving(3, [join(dir, 'site')]), null);
  assert.equal(home.leaving(3, [link]), null);
  assert.equal(home.leaving(3, [dir]), null);
  assert.equal(home.leaving(3, [join(dir, '지금은-없는-폴더')]), null);
  assert.ok(home.leaving(3, [root, `${dir}-2`, join(root, '없는-폴더'), '', undefined]), '봇 폴더를 품은 폴더를 골랐어도 봇 폴더는 앱 것');
});

test('봇 폴더: 남은 코드 작업과 봇이 만든 저장소를 알려요', (t) => {
  const { home, dir } = setup(t);
  mkdirSync(join(dir, 'worktrees', '12'), { recursive: true });
  mkdirSync(join(dir, 'tool', '.git'), { recursive: true });
  assert.deepEqual(home.leaving(3).works.sort(), ['tool', 'worktrees/12']);
});

test('봇 폴더: 파일이 아주 많아도 진짜 작업 수만 알려요', (t) => {
  const { home, dir } = setup(t);
  mkdirSync(join(dir, 'a-out'));
  for (let i = 0; i < 2100; i += 1) writeFileSync(join(dir, 'a-out', `r${i}.txt`), '');
  assert.deepEqual(home.leaving(3).works, []);
  for (const n of ['1', '2']) mkdirSync(join(dir, 'worktrees', n), { recursive: true });
  mkdirSync(join(dir, 'tool', '.git'), { recursive: true });
  assert.deepEqual(home.leaving(3).works.sort(), ['tool', 'worktrees/1', 'worktrees/2']);
});

const ipcOf = async (t, { stop = async () => true, user = () => OWNER, bots, del, trash, picked = [], settings = {} } = {}) => {
  const at = setup(t, { settings });
  const k = generateKeyPair();
  const me = { userId: OWNER, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() };
  const bot = { id: 3, name: '지킴이', rev: 1, hostDevice: 'mac-a', sealed: sealOwned(cleanSettings(settings), me, { key: 'svcbot:3', rev: 1 }) };
  const log = [];
  const ipc = createSvcIpc({
    me: () => ({ ...me, userId: user() }), device: () => 'mac-a', home: at.home, picked: () => picked,
    runner: { keepTrees: () => () => log.push('release'), forgetTrees: async (id) => { log.push(`forget ${id}`); }, stopBot: async (id) => { log.push(`stop ${id}`); return stop(at); } },
    trash: trash || (async (p) => { log.push('trash'); assert.equal(realpathSync(p), realpathSync(at.dir)); rmSync(p, { recursive: true }); }),
    api: async (m, p) => {
      if (m === 'GET' && p === '/api/svc-bots') return { bots: bots ? bots(bot, me) : [bot] };
      if (m === 'DELETE' && p === '/api/svc-bots/3') { log.push('delete'); return del ? del(at) : { deleted: true }; }
      throw new Error(`${m} ${p}`);
    },
  });
  return { ...at, ipc, log };
};

test('삭제: 서버에서 삭제하고 하던 일을 멈춘 다음 봇 폴더를 휴지통으로 옮겨요', async (t) => {
  const { ipc, dir, log, home } = await ipcOf(t);
  const kept = new Map([[3, [{ branch: 'ohabout/sb3-1-x', top: '/r' }]], [4, [{ branch: 'ohabout/sb4-1-x', top: '/r' }]]]);
  home.branches = { get: (id) => kept.get(id), set: (id, v) => kept.set(id, v) };
  assert.deepEqual(await ipc.leaving(3), { folder: true, works: [] });
  assert.deepEqual(await ipc.deleteBot(3, []), { deleted: true, trashed: true });
  assert.deepEqual(log, ['delete', 'stop 3', 'trash', 'forget 3']);
  assert.equal(existsSync(dir), false);
  assert.deepEqual([home.branchesOf(3).length, home.branchesOf(4).length], [0, 1], '이어 고칠 브랜치의 기록도 그 봇 것만');
});

test('삭제: 다른 봇의 일 때문에 숨겨 둔 기억은 되돌려서 휴지통으로 옮겨요', async (t) => {
  let seen;
  const { ipc, home, dir } = await ipcOf(t, { trash: async (p) => { seen = readFileSync(join(p, 'MEMORY.md'), 'utf8'); rmSync(p, { recursive: true }); } });
  Object.assign(home, { seal: (id, kind, bytes) => Buffer.from(bytes), open: (id, kind, blob) => blob });
  home.writeMemory(3, '- 배포는 금요일');
  home.ensure({ id: 4, name: '다른 봇' }, cleanSettings({}));
  home.hide(4);
  assert.equal(existsSync(join(dir, 'MEMORY.md')), false);
  await ipc.deleteBot(3, []);
  assert.equal(seen, '- 배포는 금요일');
});

test('삭제: 휴지통으로 옮기는 사이 남의 일이 시작하거나 끝나도 지운 봇의 폴더와 기억이 되살아나지 않아요', async (t) => {
  for (const [what, failShow] of [['되돌린 뒤 옮김', false], ['되돌리지 못한 채 옮김', true]]) {
    let during;
    const { ipc, home, dir } = await ipcOf(t, { trash: async (p) => { rmSync(p, { recursive: true }); during(); } });
    Object.assign(home, { seal: (id, kind, bytes) => Buffer.from(bytes), open: (id, kind, blob) => blob });
    home.writeMemory(3, '- 배포는 금요일');
    home.ensure({ id: 4, name: '다른 봇' }, cleanSettings({}));
    const end = home.hide(4);
    if (failShow) home.unhide = () => { throw new Error('자리 없음'); };
    during = () => { const late = home.hide(4); end(); late(); };
    assert.deepEqual(await ipc.deleteBot(3, []), { deleted: true, trashed: true }, what);
    home.settle();
    home.hide(4)();
    assert.throws(() => home.ensure({ id: 3, name: '지킴이' }, cleanSettings({})), what);
    assert.throws(() => home.writeMemory(3, '- 늦게 온 글'), what);
    assert.deepEqual([existsSync(dir), readdirSync(home.base()).filter((n) => n !== '.held-live.json')], [false, ['4']], what); // 살아 있는 번호는 봇마다가 아니라 한 파일이에요
  }
});

test('삭제: 휴지통으로 옮기지 못했으면 도는 남의 일이 끝난 뒤 기억을 봇 폴더에 되돌려요', async (t) => {
  const { ipc, home, dir } = await ipcOf(t, { trash: async () => { throw new Error('휴지통 없음'); } });
  Object.assign(home, { seal: (id, kind, bytes) => Buffer.from(bytes), open: (id, kind, blob) => blob });
  home.writeMemory(3, '- 배포는 금요일');
  home.ensure({ id: 4, name: '다른 봇' }, cleanSettings({}));
  const end = home.hide(4);
  assert.deepEqual(await ipc.deleteBot(3, []), { deleted: true, trashed: false });
  assert.equal(existsSync(join(dir, 'MEMORY.md')), false, '남의 일이 아직 돌아요');
  assert.equal(end(), null);
  assert.equal(readFileSync(join(dir, 'MEMORY.md'), 'utf8'), '- 배포는 금요일');
});

test('삭제: 서버가 거절하면 폴더를 건드리지 않고, 멈추지 못했거나 휴지통이 없으면 폴더만 남겨요', async (t) => {
  const no = await ipcOf(t, { del: () => { throw Object.assign(new Error('서버 오류'), { status: 403, code: 'forbidden' }); } });
  await assert.rejects(no.ipc.deleteBot(3, []), /서버 오류/);
  assert.deepEqual(no.log, ['delete', 'release']);
  assert.ok(existsSync(no.dir));
  for (const o of [{ stop: async () => false }, { trash: async () => { throw new Error('휴지통 없음'); } }]) {
    const x = await ipcOf(t, o);
    assert.deepEqual(await x.ipc.deleteBot(3, []), { deleted: true, trashed: false });
    assert.ok(existsSync(x.dir));
  }
});

test('삭제: 알리지 않은 작업이 남아 있으면 폴더를 두고, 알린 것뿐이면 옮겨요', async (t) => {
  const late = await ipcOf(t, { stop: async (at) => { mkdirSync(join(at.dir, 'worktrees', '9'), { recursive: true }); return true; } });
  assert.deepEqual(await late.ipc.deleteBot(3, []), { deleted: true, trashed: false });
  assert.ok(existsSync(join(late.dir, 'worktrees', '9')));
  const told = await ipcOf(t);
  mkdirSync(join(told.dir, 'worktrees', '9'), { recursive: true });
  assert.deepEqual(await told.ipc.leaving(3), { folder: true, works: ['worktrees/9'] });
  assert.deepEqual(await told.ipc.deleteBot(3, ['worktrees/9']), { deleted: true, trashed: true });
});

test('삭제: 하던 일을 멈추는 사이 계정이 바뀌었거나, 남은 작업을 확인하기 전에 누르면 폴더를 두어요', async (t) => {
  let user = OWNER;
  const a = await ipcOf(t, { user: () => user, stop: async () => { user = 8; return true; } });
  assert.deepEqual(await a.ipc.deleteBot(3, []), { deleted: true, trashed: false });
  assert.deepEqual(a.log, ['delete', 'stop 3']);
  const b = await ipcOf(t);
  assert.deepEqual(await b.ipc.deleteBot(3, null), { deleted: true, trashed: false });
  assert.ok(existsSync(b.dir));
});

test('삭제: 다른 봇이나 채널이 그 안의 폴더를 쓰거나, 다른 봇의 설정을 볼 수 없으면 두어요', async (t) => {
  let inside = '';
  const other = (settings) => (bot, me) => [bot, { id: 4, rev: 1, sealed: sealOwned(cleanSettings(settings()), me, { key: 'svcbot:4', rev: 1 }) }];
  const a = await ipcOf(t, { bots: other(() => ({ folder: inside })) });
  inside = join(a.dir, 'site');
  mkdirSync(inside);
  assert.deepEqual(await a.ipc.leaving(3), { folder: false, works: [] });
  assert.deepEqual(await a.ipc.deleteBot(3, []), { deleted: true, trashed: false });
  assert.ok(existsSync(inside));
  const picked = [];
  const b = await ipcOf(t, { picked });
  picked.push(join(b.dir, 'site'));
  assert.deepEqual(await b.ipc.leaving(3), { folder: false, works: [] });
  const c = await ipcOf(t, { bots: (bot) => [bot, { id: 4, rev: 1, sealed: '깨진 값' }] });
  assert.deepEqual(await c.ipc.leaving(3), { folder: false, works: [] });
});

test('삭제 확인 창: 봇 폴더도 휴지통으로 간다고 알리고, 남은 작업이 있으면 그 수를 먼저 보여요', async (t) => {
  const calls = [];
  let works = [];
  let ready = true;
  const bot = { id: 3, name: '지킴이', handle: 'ci', state: 'on', settings: { platform: 'claude' }, places: [], thisMac: true };
  const ui = await screen(t, { svcBotLeaving: () => (ready ? Promise.resolve({ folder: true, works }) : new Promise(() => {})), svcBotDelete: async (id, seen) => { calls.push([id, seen]); return { deleted: true, trashed: calls.length > 1 }; } });
  const said = [];
  const show = () => ui.show(UI.DeleteBot, { bot, svc: { active: [], runs: {}, dropBot() {} }, onClose() {}, toast: (x) => said.push(x) });
  await show();
  assert.match(ui.text(), /이 Mac의 봇 폴더는 휴지통으로 옮겨요/);
  await ui.press(/^삭제/);
  assert.deepEqual(calls, [[3, []]]);
  assert.deepEqual(said, ['봇은 삭제했고, 봇 폴더는 이 Mac에 그대로 두었어요.']);
  await ui.hide();
  ready = false;
  await show();
  await ui.press(/^삭제/);
  assert.deepEqual(calls.pop(), [3, null], '남은 작업을 아직 읽지 못함');
  await ui.hide();
  ready = true;
  works = ['worktrees/9', 'tool'];
  await show();
  assert.match(ui.text(), /끝내지 않은 작업이 2개 있어요/);
  assert.ok(ui.button(/Finder에서 보기/));
  await ui.press(/^삭제/);
  assert.deepEqual(calls[1], [3, ['worktrees/9', 'tool']]);
  assert.equal(said.length, 1);
});
