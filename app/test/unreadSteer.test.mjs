// 일하는 중에 끼워 넣은 말을 에이전트가 읽기 전에 차례가 끝남(S2A-66·67, 정함 146): 기다리던 말과 똑같이 줄·입력칸으로 돌아가고 "진행 중에 보냄"으로 남지 않아요.
// 조정부·홈 작업·줄 보관(queueKeep)은 실제 코드, 에이전트만 가짜예요. 실행부가 읽었는지를 알아내는 쪽은 claudeLive·codexAsyncAsk 시험에 있어요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptBytes, encryptBytes } from '../electron/e2ee.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { comesBack, quitPlan } from '../electron/quitPlan.mjs';
import { logoutAskText } from '../electron/logoutAsk.mjs';
import { RemoteAi, queueView, remoteSteerDeps, slimRow } from '../electron/remoteAi.mjs';
import { manageAsk, manageBlock, stopsWork } from '../src/lib/soloList.js';
import { createHeldAsks } from '../src/lib/heldAsks.js';
import { createSendLine } from '../src/lib/sendLine.js';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, sealSigned } from '../core/remote.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-unread-'));
after(() => rmSync(home, { recursive: true, force: true }));
const tick = (ms = 0) => new Promise((ok) => setTimeout(ok, ms));
const stopped = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

/** 가짜 에이전트. 차례마다 { prompt, words: 넣은 말, read(n): 앞의 n 개를 읽음, finish(), fail(오류) }. onStop: 멈출 때 읽지 않은 말을 어떻게 알리는지 */
function agent({ onStop = 'unread', gate = null } = {}) {
  const runs = [];
  const world = { runs, onStop, gate, get now() { return runs.at(-1); } };
  world.runner = (args) => new Promise((ok, no) => {
    const run = { prompt: args.prompt, words: [], over: false };
    const end = (settle, value) => { if (run.over) return; run.over = true; args.onSteer?.(null); settle(value); };
    const left = () => run.words.filter((w) => !w.fate);
    run.tell = (w, fate) => { w.fate = fate; w.onFate?.(fate); };
    run.read = (n = Infinity) => left().slice(0, n).forEach((w) => run.tell(w, 'read'));
    run.finish = () => { run.read(); end(ok, { text: '답', sessionId: world.sid || 'S1', blocked: [] }); };
    run.fail = (e = new Error('연결이 끊겼어요'), fate = 'unread') => { if (fate) left().forEach((w) => run.tell(w, fate)); end(no, e); };
    run.cut = () => run.fail(stopped(), world.onStop);
    args.signal.addEventListener('abort', () => { if (!world.stay) run.cut(); }, { once: true });
    args.onSteer?.({
      tells: true,
      send: async (text, id, { onFate, masked }) => {
        await world.gate?.();
        if (run.over && !world.late) return false;
        run.words.push({ text, masked, onFate, fate: '' });
        return true;
      },
    });
    runs.push(run);
    if (world.sid) args.onSession?.(world.sid); // 실제처럼 시작하자마자 세션이 생김
  });
  return world;
}

let seq = 0;
/** 이 Mac: 앱을 껐다 켜도 기록(채널)과 줄 보관이 남아요. 홈의 기록은 실제처럼 메모리에만 있어요 */
function mac() {
  const dir = join(home, `m${++seq}`), work = join(dir, 'work'), key = crypto.randomBytes(32), about = { roomId: 1, kind: 'local.queue', keyVersion: 1 };
  mkdirSync(work, { recursive: true });
  const disk = fakeDisk({ room: { folder: work } });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const file = () => { try { return Buffer.from(decryptBytes(key, readFileSync(join(dir, 'queue.bin')), about)).toString('utf8'); } catch { return ''; } };
  return {
    dir, disk, file,
    start(world) {
      const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
      const orch = new Orchestrator({
        connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 300, undoDir: join(dir, 'undo'),
        deps: {
          store: disk.store, logs: disk.logs, runners: { claude: world.runner, codex: world.runner }, codexApi: { terminals: async () => [] },
          sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
          solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [], codexDelete: async () => {}, codexArchive: async () => {} }, home: dir, confirm: async () => ({ ok: true }) },
        },
      });
      const keep = orch.queueKeep = new QueueKeep({ dir: () => dir, seal: (b) => encryptBytes(key, b, about), open: (b) => decryptBytes(key, b, about) });
      const gone = [], back = [];
      orch.on('error', () => {});
      orch.on('log', (scope, e) => { if (e?.gone) gone.push(e.id); });
      orch.on('queueKept', () => back.push(1));
      const app = { orch, keep, gone, back, work, world };
      app.login = () => { keep.load(); orch.setUser(me); orch.setAiAvailability({ claude: { available: true }, codex: { available: true } }); };
      app.login();
      return app;
    },
  };
}

/** 두 자리(채널의 작업 공간·홈 작업)를 같은 손으로 */
async function place(app, solo) {
  const { orch } = app;
  const key = solo ? solo === true ? await orch.solo.create('claude', app.work) : solo : 1;
  const logs = solo ? orch.solo.logs : orch.logs, side = solo ? orch.solo : orch;
  return {
    key,
    say: solo ? async (text, more) => orch.solo.chat(await orch.solo.prepare(key), text, null, null, '', null, more) : (text) => orch.chat(1, text),
    steer: (text, askId, shown, ask) => side.steer(key, text, undefined, askId, shown, ask),
    act: (id, action) => orch.queueAction(key, id, action),
    /** 줄: 보류면 앞에 ‖ */
    queue: () => orch.live.queue(key).map((x) => `${x.held ? '‖' : ''}${x.text}`),
    items: () => orch.live.queue(key),
    /** 기록의 내 말: "진행 중에 보냄"이면 앞에 > */
    mine: () => logs.readLog(key).filter((e) => e.type === 'me').map((e) => `${e.steered ? '>' : ''}${e.text}`),
    rows: () => logs.readLog(key),
    idle: () => until(() => !orch.running.has(key), '차례가 끝남'),
  };
}
const says = (run, text) => run.prompt.includes(text);

/** 화면(AiChat.jsx send)의 "지금 넣기" 갈래를 그 글자 그대로 */
const steerNow = (() => {
  const src = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  const from = src.indexOf('ask ||= heldAsks.add(sentKey, { text: body, own, said }, { quiet: true });'), to = src.indexOf('if (!still()) return;', from);
  assert.ok(from > 0 && to > from && to - from < 1500, 'AiChat.jsx send 의 갈래를 찾지 못함');
  return new (async () => {}).constructor('heldAsks', 'sendLine', 'api', 'still', 'sentKey', 'body', 'submit', `let ask = null; const own = body, said = [], stick = {}, noteSteered = () => {}; ${src.slice(from, src.indexOf('\n', to))}\n await submit(ask);`);
})();
/** 화면의 초안(실제 heldAsks·sendLine). disk: 디스크에 남는 초안(앱을 껐다 켜도, 계정을 바꿨다 돌아와도 있음) */
function screen(disk = {}) {
  const held = createHeldAsks({ store: (k, v) => { if (v) disk[k] = v; else delete disk[k]; } }), line = createSendLine();
  return {
    disk,
    /** steer(글): 메인의 답 · put(글): 보통 보내기 */
    async send(key, text, steer, put) {
      const still = held.watch();
      await steerNow(held, line, { steer }, still, key, text, async (ask) => {
        await line.open();
        if (!held.watch(ask)() || !still()) return;
        await put(text);
        held.done(ask);
      });
    },
    hold: () => line.hold(), // App.jsx switchAccount: 메인에 바꾸라고 하기 전
    /** App.jsx resetSession(clearAiDrafts): 메인이 답한 뒤. keep: 계정 바꾸기·만료, 아니면 로그아웃(디스크의 초안까지) */
    reset(keep) { held.clear({ keep }); line.clear(); if (!keep) for (const k of Object.keys(disk)) delete disk[k]; },
  };
}

for (const solo of [false, true]) {
  const where = solo ? '홈 작업' : '채널의 작업 공간';
  const begin = async (more) => {
    const m = mac(), world = agent(more), app = m.start(world), p = await place(app, solo);
    p.say('오래 걸리는 일').catch(() => {});
    await until(() => world.runs.length === 1 && app.orch.steers.has(p.key), '일하는 중');
    return { m, world, app, p, ...app };
  };

  for (const onStop of ['unread', 'unknown', '']) {
    test(`${where}: 읽기 전에 멈추면(${onStop || '알리지 않고 끝남'}) "진행 중에 보냄"이 빠지고 보류된 줄로 돌아가, [보내기]를 누를 때 한 번만 감`, async (t) => {
      const { world, p, gone, orch } = await begin({ onStop });
      t.after(() => orch.stop());
      assert.deepEqual(await p.steer('바로 넣은 말'), { ok: true });
      assert.deepEqual([p.mine(), p.queue()], [['오래 걸리는 일', '>바로 넣은 말'], []], '읽기 전까지는 지금처럼 보임');
      p.say('줄에 선 말').catch(() => {});
      await until(() => p.items().length === 1);
      assert.deepEqual(await p.act(p.items()[0].id, 'steer'), { ok: true });
      assert.deepEqual([p.mine().slice(1), p.queue()], [['>바로 넣은 말', '>줄에 선 말'], []]);
      orch.cancel(p.key);
      await p.idle();
      assert.deepEqual([p.mine(), p.queue()], [['오래 걸리는 일'], ['‖바로 넣은 말', '‖줄에 선 말']]);
      assert.equal(gone.length, 2, '열어 둔 화면과 폰도 그 줄을 뺌');
      assert.equal(p.rows().some((e) => e.steers?.length), false, '답 줄에 자리도 남지 않음');
      await tick(30);
      assert.equal(world.runs.length, 1, '저절로 시작하지 않음');
      p.act(p.items()[0].id, 'send');
      await until(() => world.runs.length === 2);
      assert.ok(says(world.now, '바로 넣은 말'));
      world.now.finish();
      await p.idle();
      assert.deepEqual([p.mine(), p.queue()], [['오래 걸리는 일', '바로 넣은 말'], ['‖줄에 선 말']]);
      assert.deepEqual(p.act(p.items()[0].id, 'cancel').text, '줄에 선 말');
      await tick(20);
      assert.deepEqual([world.runs.length, p.queue(), p.mine().length], [2, [], 2]);
    });
  }

  test(`${where}: 읽은 뒤 멈추면 "진행 중에 보냄"으로 남고 다시 가지 않음`, async (t) => {
    const { m, world, p, gone, orch } = await begin();
    t.after(() => orch.stop());
    await p.steer('첫 말'); await p.steer('둘째 말');
    world.now.read(1);
    orch.cancel(p.key);
    await p.idle();
    assert.deepEqual([p.mine(), p.queue(), gone.length], [['오래 걸리는 일', '>첫 말'], ['‖둘째 말'], 1]);
    p.act(p.items()[0].id, 'send');
    await until(() => world.runs.length === 2);
    world.now.finish();
    await p.idle();
    await tick(20);
    assert.deepEqual([world.runs.length, p.queue(), m.file()], [2, [], '']);
  });

  test(`${where}: 오류로 끝나면 읽지 않은 말은 줄에 섰던 순서 그대로 다음 차례가 되고, 읽었는지 모르면 보류로`, async (t) => {
    const { world, p, orch } = await begin();
    t.after(() => orch.stop());
    for (const text of ['하나', '둘']) p.say(text).catch(() => {});
    await until(() => p.items().length === 2);
    await p.act(p.items()[0].id, 'steer');
    await p.steer('셋');
    world.now.fail();
    await until(() => world.runs.length === 2);
    assert.deepEqual([says(world.now, '하나'), p.queue()], [true, ['둘', '셋']]);
    await p.steer('넷');
    world.now.fail(new Error('끊김'), 'unknown');
    await until(() => world.runs.length === 3);
    assert.deepEqual([says(world.now, '둘'), p.queue()], [true, ['셋', '‖넷']]);
    world.now.finish();
    await until(() => world.runs.length === 4);
    assert.ok(says(world.now, '셋'));
    world.now.finish();
    await p.idle();
    assert.deepEqual([p.mine(), p.queue()], [['오래 걸리는 일', '하나', '둘', '셋'], ['‖넷']]);
  });

  test(`${where}: 앱을 끄면 읽지 않은 말은 기다리던 말과 함께 입력칸으로, 끄는 사이 읽은 말은 남지 않음`, async (t) => {
    const { m, app, world, p, orch, keep } = await begin();
    world.stay = true; // 멈추라는 말에 바로 끝나지 않음
    await p.steer('읽을 말'); await p.steer('못 읽을 말');
    p.say('줄에 선 말').catch(() => {});
    await until(() => p.items().length === 1);
    const busy = orch.busyRooms()[0];
    assert.deepEqual([busy.queued, busy.kept], [3, { n: 3 }], '끄기 전에 묻는 창의 수');
    const quit = orch.stopForQuit(2000);
    world.now.read(1);
    world.now.cut();
    await quit;
    assert.deepEqual(p.mine(), ['오래 걸리는 일', '>읽을 말']);
    orch.stop();
    const next = m.start(agent());
    t.after(() => next.orch.stop());
    assert.deepEqual(next.keep.take().map((x) => x.text), ['못 읽을 말', '줄에 선 말']);
    assert.equal(next.world.runs.length, 0);
    assert.deepEqual((await place(next, solo && p.key)).mine(), solo ? [] : ['오래 걸리는 일', '>읽을 말']);
    void app; void keep;
  });

  test(`${where}: 끄기를 그만두면 읽지 않은 말도 입력칸으로 돌아오고 저절로 가지 않음`, async (t) => {
    const { world, p, orch, keep, back } = await begin();
    t.after(() => orch.stop());
    await p.steer('못 읽은 말');
    world.stay = true;
    const quit = orch.stopForQuit(20);
    await quit;
    orch.resumeAfterQuit();
    assert.deepEqual([keep.take().map((x) => x.text), back.length, p.queue(), p.mine()], [['못 읽은 말'], 1, [], ['오래 걸리는 일']]);
    world.now.cut();
    await p.idle();
    await tick(20);
    assert.deepEqual([world.runs.length, p.queue(), p.mine()], [1, [], ['오래 걸리는 일']]);
  });

  test(`${where}: 앱이 갑자기 꺼졌다 켜지면 읽지 않은 말은 입력칸으로 돌아오고 기록에서 빠짐. 읽은 말은 그대로`, async (t) => {
    const { m, world, p, orch } = await begin();
    t.after(() => { world.now.cut(); orch.stop(); });
    await p.steer('읽은 말'); await p.steer('못 읽은 말');
    world.now.read(1);
    await until(() => /못 읽은 말/.test(m.file()), '줄 보관에 남음');
    const next = m.start(agent());
    t.after(() => next.orch.stop());
    const rows = next.keep.take();
    assert.deepEqual(rows.map((x) => x.text), ['못 읽은 말']);
    assert.deepEqual((await place(next, solo && p.key)).mine(), solo ? [] : ['오래 걸리는 일', '>읽은 말']);
    next.keep.done(rows.map((x) => x.id));
    assert.equal(m.file(), '');
  });

  test(`${where}: 로그아웃하면 버리고, 계정을 바꾸거나 로그인이 만료되면 돌아왔을 때 입력칸으로`, async (t) => {
    for (const leave of ['clear', 'close']) {
      const { m, p, orch, keep, world } = await begin();
      await p.steer('못 읽은 말');
      keep[leave](); // main.mjs endSession·expireSession 의 순서
      const logged = p.mine;
      orch.setUser(null);
      assert.deepEqual([logged(), p.queue()], [solo ? [] : ['오래 걸리는 일'], []].map((x, i) => (solo && i === 0 ? logged() : x)));
      assert.ok(!logged().includes('>못 읽은 말'));
      const next = m.start(agent());
      t.after(() => next.orch.stop());
      assert.deepEqual(next.keep.take().map((x) => x.text), leave === 'clear' ? [] : ['못 읽은 말']);
      await tick(10);
      assert.equal(world.runs.length, 1);
    }
  });

  test(`${where}: 가린 답은 돌아온 줄에서도 가려져 있고 보관에 값이 남지 않으며, 보내면 원래 값으로 감. 폰이 붙인 번호도 그대로`, async (t) => {
    const { m, world, p, orch } = await begin();
    t.after(() => orch.stop());
    const asked = [];
    const ask = { questions: [{ id: 'q', question: '비밀번호는?' }], again: (id) => asked.push(id) };
    await p.steer('hunter2', 'phone-1', '••••••', ask);
    await p.steer('폰에서 보낸 말', 'phone-2');
    assert.equal(world.now.words[0].masked, true);
    orch.cancel(p.key);
    await p.idle();
    await until(() => m.file());
    assert.doesNotMatch(JSON.stringify([p.rows(), p.items(), m.file()]), /hunter2/);
    assert.match(m.file(), /비밀번호는/);
    assert.deepEqual(p.queue(), ['‖••••••', '‖폰에서 보낸 말']);
    const [secret, phone] = p.items();
    p.act(secret.id, 'send');
    await until(() => world.runs.length === 2);
    assert.ok(says(world.now, 'hunter2') && !says(world.now, '•'));
    const row = p.rows().filter((e) => e.type === 'me').at(-1);
    assert.deepEqual([row.text, row.masked, row.askId], ['••••••', true, 'phone-1']);
    assert.equal(p.act(phone.id, 'cancel').askId, 'phone-2');
    world.now.finish();
    await p.idle();
    // 줄에서 취소하면 값은 돌려주지 않고 같은 질문을 카드로 다시 물어요
    p.say('또').catch(() => {});
    await until(() => world.runs.length === 3);
    await p.steer('swordfish', '', '••••••', ask);
    orch.cancel(p.key);
    await p.idle();
    assert.equal(p.act(p.items()[0].id, 'cancel').text, '');
    assert.equal(asked.length, 1);
  });

  test(`${where}: 넣는 사이에 차례가 끝나면 "진행 중에 보냄"을 남기지 않고 보류로. 멈춘 것이면 보류로`, async (t) => {
    let open = null;
    const { world, p, orch } = await begin({ gate: () => new Promise((ok) => { open = ok; }) });
    t.after(() => orch.stop());
    world.late = true; // 차례가 끝났어도 받았다고 답함
    const sent = p.steer('사이에 넣은 말');
    await until(() => open);
    orch.cancel(p.key);
    await p.idle();
    open();
    assert.deepEqual(await sent, { ok: true });
    assert.deepEqual([p.mine(), p.queue()], [['오래 걸리는 일'], ['‖사이에 넣은 말']]);
    await tick(20);
    assert.equal(world.runs.length, 1);
  });

  test(`${where}: 플랫폼 연결을 끊거나 작업을 정리하면 기다리던 말과 같게(보류·버림)`, async (t) => {
    const a = await begin();
    t.after(() => a.orch.stop());
    await a.p.steer('못 읽은 말');
    a.orch.disconnectPlatform('claude');
    await a.p.idle();
    assert.deepEqual([a.p.mine(), a.p.queue()], [['오래 걸리는 일'], ['‖못 읽은 말']]);
    const b = await begin();
    t.after(() => b.orch.stop());
    await b.p.steer('못 읽은 말');
    if (solo) b.orch.dropWork(b.p.key); else b.orch.stopRoomWork(1, 'left');
    await b.p.idle();
    await tick(20);
    assert.deepEqual([b.p.queue(), b.m.file(), b.world.runs.length], [[], '', 1]);
    assert.ok(!b.p.mine().includes('>못 읽은 말'));
    const c = await begin();
    t.after(() => c.orch.stop());
    await c.p.steer('못 읽은 말');
    await c.orch.dropMyWork();
    assert.deepEqual([c.p.queue(), c.world.runs.length], [[], 1]);
  });

  // main.mjs·soloRunner·roomPurge 가 하는 차례 그대로
  const leave = {
    정리: async ({ orch, p }) => { if (solo) assert.equal((await orch.solo.manage('delete', [p.key])).ok, 1); else await orch.dropRoom(1); },
    '채널에서 나감': async ({ orch }) => { orch.revokeRoomAccess(1); },
    '내 자료 지우기': async ({ orch, keep }) => { await orch.dropMyWork(); keep.clear(); orch.solo.wipe(); keep.clear(); },
    로그아웃: async ({ orch, keep }) => { keep.clear(); orch.setUser(null); },
    '계정 바꾸기': async ({ orch, keep }) => { keep.close(); orch.setUser(null); },
  };
  for (const [name, go] of Object.entries(leave)) {
    if (solo && name === '채널에서 나감') continue;
    test(`${where}: 넣는 사이에 ${name}: 받았든 못 받았든 다시 보내지 않고, 줄과 디스크에 남지 않음`, async (t) => {
      for (const late of [true, false]) for (const queued of [false, true]) {
        const at = `${late ? '받음' : '받지 않음'}·${queued ? '줄에서' : '입력칸에서'}`;
        let open = null;
        const c = await begin({ gate: () => new Promise((ok) => { open = ok; }) }), { m, world, p, orch, keep } = c;
        t.after(() => orch.stop());
        world.late = late;
        if (queued) { p.say('넣는 말').catch(() => {}); await until(() => p.items().length === 1); }
        const ui = screen(), ends = name === '로그아웃' || name === '계정 바꾸기';
        let answer = null, shown = '';
        const steer = async (text) => { answer = await p.steer(text); return answer; };
        const sent = queued ? Promise.resolve(p.act(p.items()[0].id, 'steer')).then((r) => { answer = r; }) : ui.send('자리', '넣는 말', steer, (text) => { p.say(text).catch(() => {}); });
        await until(() => open);
        if (!queued) assert.equal(ui.disk['자리'], '넣는 말', '넣는 동안에는 초안에 있음');
        if (ends) ui.hold();
        const left = go(c);
        await tick(10);
        open(); // 메인이 먼저 닫히고, 답이 오고, 화면은 새 계정이 열린 뒤에야 비워요
        await sent;
        await left;
        shown = ui.disk['자리'] || '';
        if (ends) ui.reset(name === '계정 바꾸기');
        assert.equal(ui.disk['자리'] || '', name === '계정 바꾸기' && !queued ? '넣는 말' : '', `${at}: 초안`);
        assert.deepEqual(answer, { ok: true, ...(ends ? { gone: true } : {}) }, at);
        if (!ends) assert.equal(shown, '', `${at}: 버린 말은 초안에도 남지 않음`);
        await tick(30);
        keep.flush();
        assert.deepEqual([world.runs.length, p.queue(), orch.said.size, orch.live.queue(p.key)], [1, [], 0, []], at);
        if (name !== '계정 바꾸기') assert.equal(m.file(), '', at);
        orch.stop();
        const next = m.start(agent());
        t.after(() => next.orch.stop());
        assert.deepEqual(next.keep.take().map((x) => x.text), name === '계정 바꾸기' && queued ? ['넣는 말'] : [], `${at}: 다시 켬`); // 입력칸에서 넣던 말은 화면의 초안에 남아요(heldAsks.js)
      }
    });
  }

  test(`${where}: 넣는 말의 답이 끝내 오지 않아 앱을 그대로 끄면 초안에 남고 두 곳에 있지 않음`, async (t) => {
    let open = null;
    const { m, world, p, orch, keep } = await begin({ gate: () => new Promise((ok) => { open = ok; }) }), ui = screen();
    const sent = ui.send('자리', '넣는 말', (text) => p.steer(text), (text) => { p.say(text).catch(() => {}); });
    await until(() => open);
    world.stay = true;
    await orch.stopForQuit(20);
    keep.hold(); // main.mjs finishQuit
    orch.stop();
    world.late = true;
    open();
    await sent;
    const next = m.start(agent());
    t.after(() => next.orch.stop());
    assert.deepEqual([ui.disk['자리'], next.keep.take(), world.runs.length], ['넣는 말', [], 1]);
  });

  test(`${where}: 폰에서 넣는 사이에 Mac 의 계정을 바꾸면 갔다고 답하지 않고, 돌아와 같은 번호로 다시 보내면 한 번 감`, async (t) => {
    let open = null, who = null;
    const { m, world, p, orch, keep, app } = await begin({ gate: () => new Promise((ok) => { open = ok; }) });
    t.after(() => orch.stop());
    const pair = e2ee.generateKeyPair(), mine = who = { userId: me.id, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
    const out = [], known = new Set(), phone = 'a'.repeat(24);
    const put = (_scope, text) => { p.say(text).catch(() => {}); };
    const remote = new RemoteAi({
      send: (x) => out.push(x), me: () => who, prefs: () => ({ remoteAi: true }), log: { info() {}, warn() {}, error() {} }, timers: { set: () => ({}), clear() {} },
      deps: {
        aiProvider: () => 'claude', aiConsents: async () => ({ grants: [{ provider: 'claude', version: 1, scope: 'private', roomId: null }, { provider: 'claude', version: 1, scope: 'workspace', roomId: 1 }] }),
        asks: { has: (_scope, id) => known.has(id), add: (_scope, id) => known.add(id) },
        ...remoteSteerDeps({ orchestrator: orch, roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x }), soloSend: put, roomAsk: put,
      },
    });
    const ask = async () => {
      const { id, body } = sealSigned({ op: solo ? 'solo.send' : 'room.ask', args: { consentProvider: 'claude', ...(solo ? { key: p.key } : { roomId: 1 }), text: '폰에서 넣는 말', now: true, askId: 'ask-12345678' } }, mine, { dir: 'p2m' });
      await remote.onMessage({ type: 'remote', id, fromSid: phone, body });
      return out.map((x) => openSigned(x.body, mine, { id: x.id, dir: 'm2p' }).value).find((x) => x.re === id) || null;
    };
    const first = ask();
    await until(() => open);
    world.late = true;
    keep.close(); orch.setUser(null); who = null; remote.reset(); // main.mjs endSession
    await tick(5);
    open();
    assert.deepEqual([await first, [...known], world.runs.length], [null, [], 1], '폰은 답을 받지 못해 글을 지니고 있음');
    world.gate = null;
    app.login(); who = mine; // 그 계정으로 돌아옴
    assert.deepEqual([keep.take(), p.queue()], [[], []]);
    assert.equal((await ask()).value.queued, true);
    await until(() => world.runs.length === 2);
    assert.ok(says(world.now, '폰에서 넣는 말'));
    assert.deepEqual((await ask()).value, { queued: true, known: true });
    world.now.finish();
    await p.idle();
    assert.equal(world.runs.length, 2);
  });

  test(`${where}: 줄에서 넣는 사이에 앱을 끄면, 그사이 읽은 말은 돌아오지 않고 읽지 않았거나 받지 못한 말만 입력칸으로 한 번`, async (t) => {
    for (const fate of ['read', 'unread', 'refused']) {
      let open = null;
      const { m, world, p, orch } = await begin({ gate: () => new Promise((ok) => { open = ok; }) });
      p.say('넣는 말').catch(() => {});
      await until(() => p.items().length === 1);
      const sent = p.act(p.items()[0].id, 'steer');
      await until(() => open);
      world.stay = true; // 멈추라는 말을 듣고도 잠깐 더 돎
      const quit = orch.stopForQuit(1000);
      await tick(5);
      if (fate === 'refused') world.now.cut();
      open();
      assert.equal((await sent).ok, fate !== 'refused');
      if (fate !== 'refused') { world.now.tell(world.now.words[0], fate); world.now.cut(); }
      await quit;
      orch.stop();
      const next = m.start(agent());
      t.after(() => next.orch.stop());
      assert.deepEqual(next.keep.take().map((x) => x.text), fate === 'read' ? [] : ['넣는 말'], fate);
      assert.equal(world.runs.length, 1);
    }
  });
}

test('할 일에 더한 지시를 읽기 전에 그 일이 끝나면, 저절로 시작하지 않고 보류로 돌아옴', async (t) => {
  const m = mac(), world = agent(), app = m.start(world), p = await place(app, false);
  t.after(() => app.orch.stop());
  p.say('할 일').catch(() => {});
  await until(() => app.orch.steers.has(1));
  app.orch.steers.get(1).work = true;
  await p.steer('이것도 해 줘');
  world.now.fail();
  await p.idle();
  await tick(20);
  assert.deepEqual([world.runs.length, p.queue()], [1, ['‖이것도 해 줘']]);
});

const mainText = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), at = mainText.indexOf('async function leavingWork(');
/** 로그아웃·계정 바꾸기가 묻기 전에 세는 것(main.mjs leavingWork 그대로) */
const leavingWork = (orchestrator) => new Function('orchestrator', 'comesBack', `${mainText.slice(at, mainText.indexOf('\n}', at) + 2)} return leavingWork();`)(orchestrator, comesBack);

// ---------- 멈춘 뒤 보류된 말만 남은 곳은 일하는 중이 아니에요(목록·끄기 확인·폰)
for (const solo of [false, true]) {
  const where = solo ? '홈 작업' : '채널의 작업 공간';
  const heldOnly = async (t, text = '못 읽은 말') => {
    const m = mac(), world = agent(), app = m.start(world), p = await place(app, solo);
    t.after(() => app.orch.stop());
    p.say('오래 걸리는 일').catch(() => {});
    await until(() => world.runs.length === 1 && app.orch.steers.has(p.key), '일하는 중');
    await p.steer(text);
    app.orch.cancel(p.key);
    await p.idle();
    assert.deepEqual(p.queue(), [`‖${text}`]);
    return { m, world, app, p, ...app };
  };

  test(`${where}: 보류된 말만 남으면 묻지 않고 꺼지고(다시 켜면 입력칸으로), 남길 수 없는 Mac 이거나 로그아웃이면 물음`, async (t) => {
    const { m, orch, keep } = await heldOnly(t);
    const [row] = orch.busyRooms();
    assert.deepEqual([row.idle, row.held, row.queued, row.kept, row.jobs], [true, 1, 1, { n: 1 }, []]);
    assert.equal(quitPlan({ busy: orch.busyRooms() }), 'quit');
    assert.deepEqual(await leavingWork(orch), { n: 0, unsure: false, held: true, lost: false }, '계정을 바꿀 때는 그 계정에 남으므로 묻지 않음');
    orch.queueKeep = null;
    assert.equal(quitPlan({ busy: orch.busyRooms() }), 'ask', '남기지 못하면 잃으므로');
    assert.equal((await leavingWork(orch)).lost, true);
    orch.queueKeep = keep;
    const work = await leavingWork(orch);
    assert.equal(logoutAskText(work.n > 0, work.unsure, work.held), '로그아웃할까요? 이 Mac에서 쓰던 글은 삭제돼요. 대기 중인 요청이 있어요.');
    await orch.stopForQuit(500);
    orch.stop();
    const next = m.start(agent());
    t.after(() => next.orch.stop());
    assert.deepEqual(next.keep.take().map((x) => x.text), ['못 읽은 말']);
  });

  test(`${where}: 다른 일이 도는 중에 [보내기]를 누르면 바로 "앞의 작업이 끝나면"으로 바뀌고 그 뒤 한 번 감`, async (t) => {
    const { world, orch, p } = await heldOnly(t);
    p.say('새 일').catch(() => {});
    await until(() => world.runs.length === 2);
    assert.deepEqual(p.queue(), ['‖못 읽은 말'], '새 일은 보류된 말을 기다리지 않음');
    assert.equal(orch.chatWaits(p.key), false, '보류된 말 때문에 서두르지 않음');
    assert.equal(orch.busyRooms()[0].idle, undefined);
    p.act(p.items()[0].id, 'send');
    assert.deepEqual([p.queue(), orch.chatWaits(p.key)], [['못 읽은 말'], true]);
    world.now.finish();
    await until(() => world.runs.length === 3);
    assert.ok(says(world.now, '못 읽은 말'));
    world.now.finish();
    await p.idle();
    assert.deepEqual([p.queue(), p.mine(), orch.busyRooms()], [[], ['오래 걸리는 일', '새 일', '못 읽은 말'], []]);
  });

  test(`${where}: 폰의 [보내기]는 보류된 그 말만 한 번 보내고, 그사이 보냈거나 취소했으면 아무 일도 하지 않음`, async (t) => {
    const { world, orch, p } = await heldOnly(t);
    const seen = queueView(orch.live.queue(p.key)), [item] = seen.items;
    assert.deepEqual([seen.queued, seen.held, item.text, item.held], [1, 1, '못 읽은 말', true]);
    const d = remoteSteerDeps({ orchestrator: orch, roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x });
    let off = true;
    orch.consentOff = async () => (off ? [{ scope: 'files' }] : []);
    assert.deepEqual([await d.queueSend(p.key, item.id), p.queue()], [{ ok: false, reason: 'consent' }, ['‖못 읽은 말']], '보내도 다시 보류될 말은 그대로');
    off = false;
    const both = await Promise.all([d.queueSend(p.key, item.id), d.queueSend(p.key, item.id)]);
    assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
    await until(() => world.runs.length === 2);
    world.now.finish();
    await p.idle();
    await tick(20);
    assert.deepEqual([world.runs.length, p.queue(), await d.queueSend(p.key, item.id)], [2, [], { ok: false }]);
  });
}

test('홈 목록: 보류된 말만 남은 작업은 일하는 중으로 보이지 않고, 보관은 묻지 않고(입력칸으로 돌아감) 삭제는 그 요청이 있다고 물으며, 목록에서 밀려나지 않음', async (t) => {
  const m = mac(), world = agent(), app = m.start(world), p = await place(app, true), { orch } = app, { solo } = orch;
  t.after(() => orch.stop());
  const lists = [];
  orch.on('soloList', () => lists.push(solo.heldOf(p.key)));
  const row = async () => (await solo.list({ cached: true })).rows.find((r) => r.key === p.key);
  p.say('첫 일').catch(() => {});
  await until(() => world.runs.length === 1);
  world.now.finish(); // 세션이 생김
  await p.idle();
  p.say('오래 걸리는 일').catch(() => {});
  await until(() => world.runs.length === 2);
  p.say('줄에 선 말').catch(() => {});
  await until(() => p.items().length === 1);
  assert.equal((await row()).busy, true);
  orch.cancel(p.key);
  await p.idle();
  assert.equal(lists.at(-1), 1, '보류되면 목록에도 알림');
  const r = await row();
  assert.deepEqual([!!r.busy, r.held, solo.workingKeys().has(p.key), solo.busyKeys().has(p.key), solo.keptKeys().has(p.key)], [false, 1, false, false, true]);
  // Mac·폰의 보관·삭제 물음(폰은 받은 줄로)
  for (const x of [r, slimRow(r)]) {
    assert.deepEqual([stopsWork(x, 'archive'), stopsWork(x), stopsWork(x, 'delete'), manageBlock(x, { action: 'archive' })], [false, false, true, '']);
    assert.doesNotMatch(manageAsk('archive', [x], { name: '로그인' }), /대기 중인|하던 일/);
    assert.match(manageAsk('delete', [x], { name: '로그인' }), /대기 중인 요청이 있어요/);
  }
  // Mac 의 삭제 물음(메인이 그때 셈). 취소하면 그대로
  const asked = [];
  solo.confirm = async ({ message }) => { asked.push(message); return { ok: false }; };
  assert.equal((await solo.manage('delete', [p.key])).cancelled, true);
  assert.match(asked[0], /대기 중인 요청이 있어요\.$/);
  assert.deepEqual(p.queue(), ['‖줄에 선 말']);
  await assert.rejects(solo.adoptCheck(p.key, 'claude'), /대기 중인 요청이 있어요/, '채널로 옮기면 그 말이 남겨지므로');
  p.act(p.items()[0].id, 'cancel');
  assert.deepEqual([lists.at(-1), (await row()).held], [0, undefined]);
});
test('작업 삭제: 차례를 기다리는 말이 있으면 하나·여러 개·범위·폰 모두 그 말이 있다고 묻고, 보관은 돌려놓으니 말하지 않음', async (t) => {
  const m = mac(), world = agent(), app = m.start(world), p = await place(app, true), other = await place(app, true), { orch, keep } = app, { solo } = orch;
  t.after(() => orch.stop());
  const row = async () => (await solo.list({ cached: true })).rows.find((r) => r.key === p.key);
  const asked = [];
  let ok = false;
  solo.confirm = async ({ message }) => { asked.push(message); return { ok }; };
  const macAsks = async () => {
    asked.length = 0;
    for (const ask of [() => solo.manage('delete', [p.key]), () => solo.manage('delete', [other.key, p.key]), () => solo.manageScope('delete', {})]) assert.equal((await ask()).cancelled, true);
    return asked.map((x) => x.replace(/^.*되돌릴 수 없어요\. ?/, ''));
  };
  const phoneAsk = (r, action) => manageAsk(action, [r], { name: '로그인' }).replace(/^.*\? (되돌릴 수 없어요\. )?/, '');
  other.say('다른 작업의 일').catch(() => {}); // 실제로 보낸 작업이라야 목록에 있음
  await until(() => world.runs.length === 1);
  world.runs[0].finish();
  await other.idle();
  p.say('오래 걸리는 일').catch(() => {});
  await until(() => world.runs.length === 2);
  orch.enqueue(p.key, '뒤에서 끝난 일의 답', async () => {}, { private: true }).catch(() => {}); // 내가 보낸 말이 아니라 세지 않음
  const quiet = await row();
  assert.deepEqual([quiet.busy, quiet.held, await macAsks()], [true, undefined, ['하던 일이 멈춰요.', '일하는 중인 작업 1개가 멈춰요.', '일하는 중인 작업 1개가 멈춰요.']]);

  let told = 0;
  orch.on('soloList', () => { told++; });
  p.say('차례를 기다리는 말').catch(() => {});
  await until(() => p.items().some((x) => x.kind === 'chat'));
  assert.ok(told > 0, '폰이 든 목록도 새로워짐');
  const r = await row();
  assert.deepEqual([r.held, slimRow(r).held], [1, 1]);
  for (const x of [r, slimRow(r)]) assert.deepEqual([phoneAsk(x, 'delete'), /대기 중/.test(phoneAsk(x, 'archive'))], ['하던 일이 멈춰요. 대기 중인 요청이 있어요.', false]);
  assert.deepEqual(await macAsks(), ['하던 일이 멈춰요. 대기 중인 요청이 있어요.', '일하는 중인 작업 1개가 멈춰요. 대기 중인 요청이 있어요.', '일하는 중인 작업 1개가 멈춰요. 대기 중인 요청이 있어요.']);
  assert.deepEqual([p.items().filter((x) => x.kind === 'chat').map((x) => x.text), world.runs[1].over], [['차례를 기다리는 말'], false], '취소하면 그대로');

  ok = true;
  assert.equal((await solo.manage('delete', [p.key])).ok, 1);
  await tick(30);
  assert.deepEqual([world.runs.length, p.items(), keep.take()], [2, [], []], '확인하면 그 말도 함께 없어짐');
});

for (const solo of [false, true]) {
  test(`${solo ? '홈 작업' : '채널의 작업 공간'}: 기다리는 말에 붙인 파일을 화면이 열 수 있게 보낸 말과 같은 자리(batch·file)를 줌. 폰에는 수만`, async (t) => {
    const m = mac(), world = agent(), app = m.start(world), p = await place(app, solo), { orch } = app;
    t.after(() => orch.stop());
    p.say('오래 걸리는 일').catch(() => {});
    await until(() => world.runs.length === 1);
    const attach = { dir: m.dir, batch: 'b1', ids: [{ id: 'k1', name: '화면.png' }], saved: [{ name: '화면.png', file: '01-화면.png', size: 3, mime: 'image/png', image: true, path: join(m.dir, '01-화면.png') }] };
    if (solo) orch.solo.chat(await orch.solo.prepare(p.key), '이 화면', attach, null, '', null).catch(() => {});
    else orch.chat(1, '이 화면', attach).catch(() => {});
    await until(() => p.items().length === 1);
    const [q] = p.items();
    assert.deepEqual([q.batch, q.files], ['b1', [{ name: '화면.png', size: 3, image: true, file: '01-화면.png' }]]);
    orch.cancel(p.key);
    await p.idle();
    assert.deepEqual(queueView(p.items()).items, [{ id: q.id, text: '이 화면', files: 1, held: true }]);
  });
}
// ---------- 보관하면 기다리던 말도 앱을 끌 때처럼 그 작업의 입력칸으로(정함 171)
const archived = (orch, key) => { const { ai, sessionId } = orch.solo.store.get(key); return orch.solo.store.isArchived(ai, sessionId); };
const working = async (t, more) => {
  const m = mac(), world = agent(more), app = m.start(world), p = await place(app, true);
  t.after(() => app.orch.stop());
  p.say('첫 일').catch(() => {});
  await until(() => world.runs.length === 1);
  world.now.finish(); // 세션이 생김
  await p.idle();
  p.say('오래 걸리는 일').catch(() => {});
  await until(() => world.runs.length === 2 && app.orch.steers.has(p.key), '일하는 중');
  return { m, world, p, ...app };
};

for (const onStop of ['unread', 'unknown', '']) {
  test(`보관: 읽지 않은 말·줄에 선 말·보류된 말(${onStop || '알리지 않고 끝남'})이 보낸 차례대로, 파일도 함께 입력칸으로 가고 저절로 가지 않음`, async (t) => {
    const { m, world, p, orch, keep, back } = await working(t, { onStop });
    let clock = 1000;
    keep.now = () => ++clock;
    await p.steer('바로 넣은 말');
    await p.steer('읽은 말');
    world.now.tell(world.now.words[1], 'read');
    p.say('넣은 뒤 읽지 않은 말').catch(() => {});
    await until(() => p.items().length === 1);
    await p.act(p.items()[0].id, 'steer');
    const attach = { dir: m.dir, batch: 'b1', ids: [{ id: 'k1', name: '화면.png' }], saved: [{ name: '화면.png', file: '화면.png', size: 3, mime: 'image/png', image: true, path: join(m.dir, '화면.png') }] };
    orch.solo.chat(await orch.solo.prepare(p.key), '파일을 붙인 말', attach, null, '', null).catch(() => {});
    p.say('줄에 선 말').catch(() => {});
    await until(() => p.items().length === 2);
    orch.waiting.get(p.key)[1].held = true;
    back.length = 0;
    const done = await orch.solo.manage('archive', [p.key]);
    assert.deepEqual([done.ok, archived(orch, p.key), p.queue(), back.length > 0], [1, true, [], true]);
    assert.deepEqual(keep.take().map((x) => [x.scope, x.text, x.files]), [
      [p.key, '바로 넣은 말', []], [p.key, '넣은 뒤 읽지 않은 말', []], [p.key, '파일을 붙인 말', ['k1']], [p.key, '줄에 선 말', []],
    ]);
    assert.deepEqual(p.mine().filter((x) => x.startsWith('>')), ['>읽은 말'], '읽은 말만 진행 중에 보냄');
    await tick(30);
    assert.equal(world.runs.length, 2, '저절로 시작하지 않음');
    keep.done(keep.take().map((x) => x.id)); // 화면이 입력칸에 옮김
    assert.equal(m.file(), '');
  });
}

test('보관: 끼워 넣는 중이던 말은 받았으면 읽었는지 정해진 뒤, 못 받았으면 바로 입력칸으로(둘 다 한 번)', async (t) => {
  for (const got of [true, false]) {
    let open;
    const { world, p, orch, keep } = await working(t);
    p.say('보내는 중인 말').catch(() => {});
    await until(() => p.items().length === 1);
    world.gate = () => new Promise((ok) => { open = ok; });
    const sent = p.act(p.items()[0].id, 'steer');
    await until(() => open);
    world.late = got; world.stay = true; // 멈춤이 닿기 전에 답이 옴
    const done = orch.solo.manage('archive', [p.key]);
    await tick(20);
    assert.deepEqual(keep.take(), [], '정해지기 전에는 돌려놓지 않음');
    if (!got) world.now.over = true;
    open();
    assert.equal((await sent).ok, got);
    world.now.over = false; world.now.cut();
    assert.equal((await done).ok, 1);
    await tick(10);
    assert.deepEqual([keep.take().map((x) => x.text), p.queue(), world.runs.length], [['보내는 중인 말'], [], 2]);
  }
});

test('보관 해제: 해제하는 사이 보관한 작업에서 일하고 있었으면 기다리던 말은 버리지 않고 입력칸으로, 가린 답은 바로 다시 물음', async (t) => {
  const { m, world, p, orch, keep, back } = await working(t);
  let clock = 1000;
  keep.now = () => ++clock; // 보낸 때가 같은 밀리초에 겹치지 않게
  world.now.finish();
  await p.idle();
  assert.equal((await orch.solo.manage('archive', [p.key])).ok, 1);
  p.say('보관한 작업에 이어 보냄').catch(() => {}); // 보관한 작업도 열어 이어 보낼 수 있음
  await until(() => world.runs.length === 3 && orch.steers.has(p.key));
  await p.steer('읽지 않은 말');
  p.say('줄에 선 말').catch(() => {});
  const ask = { questions: [{ question: '토큰은?' }], again() {} };
  orch.solo.prepare(p.key).then((c) => orch.solo.chat(c, '토큰은? 비밀값', null, null, '', null, { shown: '토큰은? 가림', ask })).catch(() => {});
  await until(() => p.items().length === 2);
  back.length = 0;
  const done = await orch.solo.manage('unarchive', [p.key]);
  assert.deepEqual([done.ok, archived(orch, p.key), p.queue(), back.length > 0], [1, false, [], true]);
  assert.deepEqual(keep.take().map((x) => [x.scope, x.text]), [[p.key, '읽지 않은 말'], [p.key, '줄에 선 말']]);
  assert.deepEqual([keep.asks().map((x) => x.ask), /비밀값/.test(m.file())], [[ask.questions], false]);
  await tick(30);
  assert.equal(world.runs.length, 3, '저절로 시작하지 않음');
});

test('보관: 가린 답은 값 없이 질문만 남아, 보관을 해제할 때 다시 묻고 앱을 껐다 켜도 그대로임. 보관하지 못하면 바로 다시 물음', async (t) => {
  const { m, p, orch, keep, back } = await working(t);
  const ask = { questions: [{ question: '토큰은?' }], again() {} };
  const answer = () => orch.solo.prepare(p.key).then((c) => orch.solo.chat(c, '토큰은? 비밀값', null, null, '', null, { shown: '토큰은? 가림', ask }));
  answer().catch(() => {});
  await until(() => p.items().length === 1);
  assert.equal((await orch.solo.manage('archive', [p.key])).ok, 1);
  assert.deepEqual([keep.take(), keep.asks(), /비밀값/.test(m.file()), /토큰은/.test(m.file())], [[], [], false, true], '보관한 작업의 질문은 띄우지 않음');
  await orch.stopForQuit(200);
  orch.stop();
  const next = m.start(agent()), again = await place(next, p.key);
  t.after(() => next.orch.stop());
  assert.deepEqual(next.keep.asks(), []);
  assert.equal((await next.orch.solo.manage('unarchive', [again.key])).ok, 1);
  assert.deepEqual([next.back.length, next.keep.asks().map((x) => [x.scope, x.ask])], [1, [[p.key, ask.questions]]]);
  assert.equal(back.length > 0, true);
  // 멈추지 않아 보관하지 못함
  const two = await working(t);
  two.world.stay = true;
  two.orch.solo.stopWait = 60;
  two.orch.solo.prepare(two.p.key).then((c) => two.orch.solo.chat(c, '토큰은? 비밀값', null, null, '', null, { shown: '토큰은? 가림', ask })).catch(() => {});
  await until(() => two.p.items().length === 1);
  assert.equal((await two.orch.solo.manage('archive', [two.p.key])).skipped.busy, 1);
  assert.deepEqual([archived(two.orch, two.p.key), two.keep.asks().length], [false, 1]);
});

test('보관하지 못한 뒤에야 읽지 않은 것으로 정해지거나 넣지 못한 가린 답도 바로 다시 물음. 보관한 작업이면 해제할 때까지 묻지 않음', async (t) => {
  const ask = { questions: [{ question: '토큰은?' }], again() {} }, said = ['토큰은? 비밀값', '', '토큰은? 가림', ask];
  for (const way of ['끼워 넣음', '넣는 중']) for (const on of [false, true]) {
    const { m, world, p, orch, keep, back } = await working(t), at = `${way} ${on ? '보관됨' : '보관 못 함'}`;
    if (on) orch.solo.store.setArchived('claude', orch.solo.store.get(p.key).sessionId, true); // 보관한 작업에서 일하는 중. 해제하지 못함
    world.stay = true;
    orch.solo.stopWait = 60;
    let open, sent;
    if (way === '넣는 중') {
      orch.solo.prepare(p.key).then((c) => orch.solo.chat(c, said[0], null, null, '', null, { shown: said[2], ask })).catch(() => {});
      await until(() => p.items().length === 1);
      world.gate = () => new Promise((ok) => { open = ok; });
      sent = p.act(p.items()[0].id, 'steer');
      await until(() => open);
    } else await p.steer(...said);
    assert.equal((await orch.solo.manage(on ? 'unarchive' : 'archive', [p.key])).skipped.busy, 1, at);
    assert.deepEqual([archived(orch, p.key), keep.asks()], [on, []], `${at}: 아직 정해지지 않음`);
    back.length = 0;
    world.now.cut();
    if (open) { open(); assert.equal((await sent).ok, false); }
    await until(() => back.length, `${at}: 돌아옴`);
    assert.deepEqual([keep.asks().map((x) => [x.scope, x.ask]), keep.take(), p.queue(), /비밀값/.test(m.file())], [on ? [] : [[p.key, ask.questions]], [], [], false], at);
    if (!on) continue;
    assert.equal((await orch.solo.manage('unarchive', [p.key])).ok, 1);
    assert.deepEqual([archived(orch, p.key), keep.asks().length], [false, 1], at);
  }
});

test('삭제는 지금처럼 기다리던 말도 함께 없어짐', async (t) => {
  const { m, p, orch, keep } = await working(t);
  await p.steer('읽지 않은 말');
  p.say('줄에 선 말').catch(() => {});
  await until(() => p.items().length === 1);
  orch.solo.source.api.claudeDelete = async () => {};
  assert.equal((await orch.solo.manage('delete', [p.key])).ok, 1);
  await tick(20);
  assert.deepEqual([keep.take(), m.file()], [[], '']);
});

test('말·끼워 넣기·읽음·멈춤·오류·보관·새로 시작·정리·내 자료 지우기·로그아웃·계정 바꾸기·끄기·갑자기 꺼짐의 차례를 섞고 넣는 사이에 겹쳐도 잃은 말 0, 두 번 간 말 0, "진행 중에 보냄"은 읽은 말에만', async () => {
  const rand = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const SEEDS = 100, tally = { seeds: 0, words: 0, steers: 0, back: 0, unsure: 0, shelved: 0, fresh: 0, dropped: 0, crossed: 0, resent: 0, lateReset: 0 }, end = Date.now() + 25e3;
  for (let seed = 1; seed <= SEEDS && Date.now() < end; seed++) {
    tally.seeds++;
    const r = rand(seed * 7919), pick = (n) => Math.floor(r() * n), solo = seed % 2 === 1, m = mac(), ways = ['unread', 'unknown', ''];
    const texts = [], trail = [], box = []; // box: 입력칸에 돌아온 말
    const again = [], dropped = new Set(); // 정리·로그아웃·자료 지우기로 사람이 버린 말: 다시 나타나거나 가면 안 돼요
    let ui = screen(), crossing = false;
    const wipes = []; // 답이 온 뒤에야 화면을 비움(실제 계정 바꾸기의 차례)
    const heard = new Map(), unsure = new Set(); // heard: 에이전트가 정말 읽은 횟수 · unsure: 읽었지만 앱은 모르는 말(사람이 보고 정함)
    const hear = (text) => heard.set(text, (heard.get(text) || 0) + 1);
    const word = (text) => text.match(/말\d+끝/g)?.at(-1);
    let world, app, p, key = solo, login = 0, sid = 1;
    const open = async () => {
      world = agent({ onStop: ways[pick(3)] });
      world.sid = `S${sid}`;
      const push = world.runs.push.bind(world.runs);
      world.runs.push = (run) => {
        const first = word(run.prompt);
        if (dropped.has(first)) again.push(first);
        hear(first);
        const tell = run.tell;
        run.tell = (w, fate) => { if (fate === 'read') hear(word(w.text)); else if (fate === 'unknown' && r() < 0.7) { hear(word(w.text)); unsure.add(word(w.text)); } tell(w, fate); };
        return push(run);
      };
      app = m.start(world);
      app.orch.solo.source.api.claudeDelete = async () => {};
      p = await place(app, key);
      key = p.key === 1 ? false : p.key;
      grab();
    };
    const grab = () => {
      const rows = app.keep.take();
      box.push(...rows.map((x) => x.text));
      tally.back += rows.length;
      app.keep.done(rows.map((x) => x.id));
      return rows.length;
    };
    await open();
    const live = () => (world.now && !world.now.over ? world.now : null);
    const settle = () => tick().then(() => until(() => (app.orch.running.has(p.key) ? live() && app.orch.steers.has(p.key) : !p.items().some((x) => !x.held)), `${seed}: 가라앉음 (${trail.join(' ')})`)); // [보내기]한 보류는 한 박자 뒤에 시작해요
    /** 화면의 보통 보내기: 줄에도 서지 못했으면 글은 입력칸에 남음 */
    const put = async (text) => {
      const mine = app, key = p.key, me = login;
      const back = () => { if (!mine.off && me === login && !dropped.has(text) && !heard.get(text) && !box.includes(text)) box.push(text); };
      let c = null;
      try { c = solo && await mine.orch.solo.prepare(key); } catch { return back(); }
      (solo ? mine.orch.solo.chat(c, text) : mine.orch.chat(1, text)).catch(back);
    };
    /** 그 앱이 꺼짐: 늦게 온 것은 아무 데도 남지 않아요 */
    const die = (a) => { ui = screen(ui.disk); a.off = true; a.orch.queueKeep = null; a.keep.dir = () => ''; a.orch.stop(); };
    const name = () => { const text = `말${texts.length + 1}끝`; texts.push(text); tally.words++; return text; };
    /** 보류된 말: 이미 읽은 것을 사람이 알아보면 취소하고, 아니면 보냄 */
    const decide = (q) => p.act(q.id, unsure.has(q.text) ? 'cancel' : 'send');
    const type = async () => { const text = box.shift(); if (text && !unsure.has(text)) await put(text); };
    const check = (at) => {
      assert.deepEqual(again, [], `${seed}/${at}: 버린 말이 다시 감 (${trail.join(' ')})`);
      const running = live()?.words.filter((w) => !w.fate).map((w) => word(w.text)) || [];
      for (const line of p.mine().filter((x) => x[0] === '>')) assert.ok(heard.get(line.slice(1)) || running.includes(line.slice(1)), `${seed}/${at}: 읽지 않은 말이 "진행 중에 보냄"으로 남음 ${line} (${trail.join(' ')})`);
      for (const text of texts) {
        if (dropped.has(text)) { assert.ok(!p.items().some((x) => x.text === text) && !box.includes(text) && !running.includes(text), `${seed}/${at}: 버린 말이 남음 ${text} (${trail.join(' ')})`); continue; }
        const rows = p.items().filter((x) => x.text === text), left = box.filter((x) => x === text).length + rows.length;
        if (unsure.has(text)) { assert.ok(heard.get(text) === 1 && left <= 1 && rows.every((x) => x.held), `${seed}/${at}: 읽었는지 모르는 말이 저절로 감 ${text} (${trail.join(' ')})`); continue; }
        const seen = (heard.get(text) || 0) + left + running.filter((x) => x === text).length;
        assert.equal(seen, 1, `${seed}/${at}: ${text} ${seen ? '두 곳에' : '어디에도 없음'} (${trail.join(' ')}) 기록 ${p.mine()} 줄 ${p.queue()} 칸 ${box}`);
      }
    };
    /** 사람이 버림: 아직 읽지 않은 말 모두(넣는 중인 것·입력칸의 글까지) */
    const drop = (mine = () => true) => { for (const text of texts) if (mine(text) && !heard.get(text) && !dropped.has(text)) { dropped.add(text); tally.dropped++; } for (let i = box.length; i--;) if (dropped.has(box[i])) box.splice(i, 1); };
    const acts = ['put', 'steer', 'steer', 'steer', 'now', 'read', 'stop', 'fail', 'finish', 'decide', 'type', 'shelve', 'shelve', 'quit', 'crash', 'leave', 'cross', 'cross', 'cross'];
    const once = async (act) => {
      const run = live();
      trail.push(act);
      if (act === 'put') await put(name());
      if (act === 'steer') { const text = name(); if (run) { tally.steers++; assert.equal((await p.steer(text)).ok, true); } else await put(text); }
      if (act === 'now') { const q = p.items().find((x) => !x.held); if (run && q) { tally.steers++; await p.act(q.id, 'steer'); } }
      if (act === 'read') run?.read(1 + pick(2));
      if (act === 'stop' && run) { world.onStop = ways[pick(3)]; app.orch.cancel(p.key); }
      if (act === 'fail') run?.fail(new Error('끊김'), ways[pick(3)]);
      if (act === 'finish') run?.finish();
      if (act === 'decide') { const q = p.items().find((x) => x.held); if (q) decide(q); }
      if (act === 'type') await type();
      if (act === 'shelve' && solo) { // 도는 채로 보관했다가 해제
        world.onStop = ways[pick(3)];
        if ((await app.orch.solo.manage('archive', [p.key])).ok) assert.deepEqual([p.queue(), app.orch.running.has(p.key)], [[], false]);
        tally.shelved += grab();
        await app.orch.solo.manage('unarchive', [p.key]);
      }
      if (act === 'shelve' && !solo) { // 멈추고, 보류된 말을 둔 채 새로 시작
        world.onStop = ways[pick(3)];
        app.orch.cancel(p.key);
        await until(() => !run || run.over, '멈춤');
        await tick(); // 넣지 못한 말을 화면이 다시 보냈으면 새 차례가 돌아 건너뜀
        if (!app.orch.sessionBusyReason(1)) {
          assert.equal(await app.orch.startNewSession(1, 'claude'), true);
          tally.fresh += p.items().length;
        }
      }
      if (act === 'quit') { const a = app; await a.orch.stopForQuit(1000); a.keep.hold(); die(a); await open(); }
      if (act === 'crash') { // 정리할 틈 없이 꺼짐: 디스크에 남은 것만으로 다시 켜요
        app.keep.flush();
        for (const w of run?.words || []) w.fate ||= 'gone';
        app.orch.logs = { ...app.orch.logs, appendLog: (_scope, e) => e, updateLog: () => null, removeLog: () => false };
        die(app);
        await open();
      }
      if (act === 'leave') {
        const how = pick(solo ? 4 : 3), { orch, keep } = app;
        trail.push(['로그아웃', '계정 바꾸기', '자료 지우기', '정리'][how]);
        world.onStop = ways[pick(3)];
        if (how < 3) login++;
        if (how < 2) { const page = ui; page.hold(); if (crossing && pick(4)) { tally.lateReset++; wipes.push(() => page.reset(how === 1)); } else page.reset(how === 1); }
        if (how === 0) { drop(); keep.clear(); orch.setUser(null); app.login(); }
        if (how === 1) { keep.close(); orch.setUser(null); app.login(); grab(); }
        if (how === 2) { drop(); await orch.dropMyWork(); keep.clear(); orch.solo.wipe(); }
        if (how === 3) { drop((text) => !box.includes(text)); await orch.solo.manage('delete', [p.key]); }
        if (solo && how > 1) { world.sid = `S${++sid}`; p = await place(app, true); key = p.key; }
      }
      if (act === 'cross') { // 말을 넣는 동안(실행부의 답이 늦음) 다른 일이 겹침
        const q = p.items().find((x) => !x.held && pick(2)), text = q ? q.text : name();
        if (!run) { if (!q) await put(text); return; }
        let open = null;
        const was = world, mine = app, page = ui, at = p;
        was.gate = () => new Promise((ok) => { open = ok; });
        was.late = !pick(2);
        const phone = !pick(2);
        tally.crossed++;
        const resend = (x) => { tally.resent++; return put(x); }; // 넣지 못함: 보통 보내기로
        const steer = async (x) => { const r = await at.steer(x).catch(() => ({ ok: false })); if (mine.off) throw stopped(); return r; }; // off: 답을 듣기 전에 꺼짐
        const sent = q ? Promise.resolve(p.act(q.id, 'steer')).catch(() => {}) // 못 넣은 것은 줄에 그대로
          : !phone ? page.send('자리', text, steer, resend).catch(() => {}) // 화면(AiChat.jsx)
            : steer(text).catch(() => ({ gone: true })).then((r) => { // 폰(remoteAi.mjs solo.send·room.ask 의 now): 받지 못한 답이면 글을 지니고 있음
              if (r.gone) { if (!dropped.has(text)) box.push(text); return undefined; }
              return r.ok ? undefined : resend(text);
            });
        await until(() => open);
        was.gate = null;
        crossing = true;
        const other = once(['read', 'stop', 'fail', 'finish', 'shelve', 'quit', 'crash', 'leave', 'leave'][pick(9)]);
        await tick();
        open();
        await sent;
        await other;
        crossing = false;
        for (const wipe of wipes.splice(0)) wipe();
        await tick();
        for (const k of Object.keys(ui.disk)) { box.push(ui.disk[k]); delete ui.disk[k]; } // 초안에 남은 말: 사람이 다시 보냄
        if (!mine.off) grab(); // queueKept 를 받은 화면
      }
    };
    for (let step = 0; step < 14; step++) {
      const act = acts[pick(acts.length)];
      await once(act);
      await settle();
      check(`${step}:${act}`);
    }
    for (let left = 80; left > 0; left--) { // 남은 것을 모두 마저 보냄
      const q = p.items().find((x) => x.held);
      if (live()) live().finish(); else if (q) decide(q); else if (box.length) await type(); else break;
      await settle();
    }
    assert.deepEqual(texts.map((x) => [x, heard.get(x) || 0]).filter(([x, n]) => (dropped.has(x) ? n > 1 : n !== 1)), [], `${seed}: ${trail.join(' ')}`);
    app.keep.flush();
    assert.deepEqual([app.orch.said.size, p.queue(), m.file()], [0, [], '']);
    tally.unsure += unsure.size;
    app.orch.stop();
  }
  // 느린 기계에서는 다 돌지 못해요. 다 돌았으면 일마다 넉넉히 겹쳤는지도 봐요
  const enough = { steers: 60, back: 40, unsure: 2, shelved: 5, fresh: 3, dropped: 20, crossed: 50, resent: 8, lateReset: 5 };
  assert.ok(tally.seeds >= 30 && (tally.seeds < SEEDS || Object.entries(enough).every(([k, n]) => tally[k] > n)), JSON.stringify(tally));
});
