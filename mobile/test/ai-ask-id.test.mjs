// 폰이 지시마다 붙인 번호(askId): 답만 끊긴 지시를 다시 보내도 Mac 이 두 번 일하지 않고, 실패 줄은 그 지시의 기록이 왔을 때만 사라져요.
// 폰(bridge/remote.js·aiFeed.js·aiDraft.js)과 Mac(remoteAi.mjs·aiFiles.mjs·askLedger.mjs)의 실제 코드를 잇고, 그 사이의 소켓과 AI 만 흉내 내요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { e2ee, openSigned } from '@core/index.mjs';
import { RemoteAi as PhoneRemote } from '../src/bridge/remote.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { AiDraft } from '../src/ui/aiDraft.js';
import { attachArg, soloScope, uploadMemo } from '../src/ui/aiState.js';
import { RemoteAi as MacRemote } from '../../app/electron/remoteAi.mjs';
import { AiFiles } from '../../app/electron/aiFiles.mjs';
import { AskLedger } from '../../app/electron/askLedger.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);
const PHONE = 'a'.repeat(24);
const KEY = 'claude:k1';
const SLOT = 7;
const wait = (ms = 0) => new Promise((r) => { setTimeout(r, ms); });
const flip = (bytes) => Buffer.from(bytes).map((b) => b ^ 0x5a);

/** Mac 한 대. old: 번호를 모르는 1.0.97. restart(): 앱을 다시 켬(이번 실행의 기록은 플랫폼 저장소의 지난 기록이 되고 번호가 없음) */
function mac(wire, { old = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ask-'));
  const m = { runs: [], log: [], past: [], busy: false, n: 0 };
  m.start = () => {
    const files = new AiFiles(join(dir, 'ai')); files.setScope('https://a.test', 4);
    const run = (text, ids, askId) => {
      const saved = files.commit(SLOT, ids)?.saved || [];
      m.runs.push(text);
      const entry = { id: `m${m.n += 1}`, type: 'me', text, at: new Date().toISOString(), ...(saved.length ? { files: saved } : {}), ...(askId ? { askId } : {}) };
      m.log.push(entry);
      m.remote.entry(KEY, entry);
    };
    m.remote = new MacRemote({
      send: (x) => { wire.toPhone(x); }, me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: false }), device: () => 'mac-dev', requireSigned: false,
      log: { info() {}, warn() {}, error() {} },
      deps: {
        aiProvider: () => 'claude',
        aiConsents: async () => ({ grants: ['private', 'images', 'files'].map((scope) => ({ provider: 'claude', version: 1, scope, roomId: null })) }),
        info: async () => ({}), activity: () => null, liveSnapshot: async () => ({}),
        soloHistory: async () => ({ entries: m.past, cursor: null }), soloRecent: async () => m.log,
        soloKnown: () => true, soloFile: (key, f) => files.stage(SLOT, { ...f, phone: true }), soloFileDrop: (id) => files.discard(id), soloFileStaged: (id) => files.staged.has(id),
        soloSend: async (key, text, image, ids = [], askId = '') => { if (m.refuse) throw Object.assign(new Error('준비 안 됨'), { code: 'busy', remote: true }); if (m.busy) m.queue = () => run(text, ids, askId); else run(text, ids, askId); },
        ...(old ? {} : { asks: new AskLedger({ dir: () => dir, seal: flip, open: flip }), askEntry: (scope, id) => m.log.findLast((e) => e.askId === id) || null }),
      },
    });
  };
  m.restart = () => { m.past = [...m.past, ...m.log.map(({ askId, ...e }) => ({ ...e, id: `p${e.id}` }))]; m.log = []; m.start(); };
  m.start();
  return m;
}

/**
 * 폰과 Mac 을 이은 자리(시험이 떨어져도 t.after 가 폰을 꺼요: 다시 구독하는 타이머가 남으면 시험 묶음이 끝나지 않음).
 * lose: 'answer' 보내기의 답만 잃음 · 'all' 보낸 뒤로 Mac 이 보낸 것을 모두 잃음(연결이 끊김).
 * 폰은 넉넉히 기다리고, 답을 잃는 보내기만 Mac 이 일을 마친 뒤 '답 없음'으로 끝내요(컴퓨터가 바빠도 차례가 바뀌지 않게).
 */
function pairUp(t, opts) {
  const w = { lose: '' };
  t.after(() => w.phone?.feed.stop());
  let cut = false;
  const lost = (x) => (w.lose === 'all' && cut) || (w.lose === 'answer' && x.toSid && openSigned(x.body, ME, { id: x.id, dir: 'm2p' }).value.value?.queued);
  w.mac = mac({ toPhone: (x) => { if (!lost(x)) w.phone?.remote.onMessage({ ...x, fromSid: MAC }); } }, opts);
  /** 폰 앱을 켬. kept: 껐을 때 기기에 남은 것(draftStore.js 의 줄) */
  w.open = (kept = null) => {
    w.phone?.feed.stop();
    const remote = new PhoneRemote({ me: () => ME, authorizeAi: () => true, timeoutMs: 20e3, filePaceMs: 0, send: (x) => {
      cut = openSigned(x.body, ME, { id: x.id, dir: 'p2m' }).value.op === 'solo.send';
      const gone = cut && w.lose;
      void w.mac.remote.onMessage({ ...x, fromSid: PHONE }).then(() => { if (gone) remote.onMessage({ type: 'remote_error', id: x.id, code: 'timeout' }); });
      return true;
    } });
    remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
    const feed = new ScopeFeed({ remote, scope: soloScope(KEY) });
    const draft = new AiDraft();
    let read = null;
    draft.keepIn({ attach: (scope, o) => { read = o.read; return kept; }, touch: () => {}, files: { has: () => true, drop: () => {} } }, `solo:${KEY}`);
    draft.follow(feed);
    w.phone = { remote, feed, draft, saved: () => JSON.parse(JSON.stringify(read())) };
    feed.start();
    return wait(20);
  };
  w.send = async ({ text, files }, no) => {
    const { feed, draft } = w.phone;
    const tag = draft.asking({ body: text, typed: text, list: files, ...(no ? { tag: no } : {}) });
    try {
      await feed.send(text, attachArg({ list: files, memo: files.length ? uploadMemo(null, MAC) : null }), tag);
      draft.received(tag);
      return 'ok';
    } catch (e) { w.error = e; return draft.bounced(tag, { failed: e.message }); }
  };
  /** 실패 줄의 ↻ (AiParts.jsx resend) */
  w.again = (files) => {
    const [e] = w.phone.draft.failed;
    w.phone.draft.dropTag(e.tag); w.phone.feed.dropTag(e.tag);
    return w.send({ text: e.text, files }, e.tag);
  };
  w.rows = () => w.phone.feed.state.entries.filter((e) => e.type === 'me').map((e) => `${e.local ? (e.failed ? '실패' : '임시') : '기록'}:${e.text}${(e.files || []).length ? `[${e.files.length}]` : ''}`);
  w.failed = () => w.phone.draft.failed.length;
  return w.open().then(() => w);
}
const file = (name, key = name) => ({ key, name, image: false, kept: true, blob: new File([key], name, { type: 'text/plain' }), size: key.length });
const CASES = {
  '보통 이름': [[file('a.txt')], ''],
  '자소가 나뉜 이름, 글 없음': [[file('스크린샷 2026-12-23.txt'.normalize('NFD'))], ''],
  '자소가 나뉜 이름, 글 있음': [[file('스크린샷 2026-12-23.txt'.normalize('NFD'))], '봐 줘'],
  '제어 문자가 든 이름': [[file('a\u0001b.txt')], ''],
  '파일 여럿': [Array.from({ length: 5 }, (_, i) => file(`IMG_${i}.jpeg`)), ''],
  '글만': [[], '안녕'],
};

const mine = (text, files) => `기록:${text}${files.length ? `[${files.length}]` : ''}`;

test('잘 간 지시는 줄이 하나예요(Mac 이 이름을 고쳐 적어도)', async (t) => {
  for (const [name, [files, text]] of Object.entries(CASES)) {
    const w = await pairUp(t);
    assert.equal(await w.send({ files, text }), 'ok', `${name} ${w.error?.stack}`);
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[mine(text, files)], 0, 1], name);
  }
});

test('기록은 왔는데 답만 끊김: 보내지 못했다고 하지 않아요', async (t) => {
  for (const [name, [files, text]] of Object.entries(CASES)) {
    const w = await pairUp(t); w.lose = 'answer';
    assert.equal(await w.send({ files, text }), 'sent', name);
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[mine(text, files)], 0, 1], name);
  }
});

test('Mac 은 받았는데 아무 답도 못 받음: ↻ 를 눌러도 두 번 일하지 않고 있던 기록으로 바뀌어요', async (t) => {
  for (const [name, [files, text]] of Object.entries(CASES)) {
    const w = await pairUp(t); w.lose = 'all';
    assert.equal(await w.send({ files, text }), 'wait', name); // 갔는지 아직 모름
    assert.deepEqual([w.failed(), w.mac.runs.length], [1, 1], name);
    w.lose = '';
    assert.equal(await w.again(files), 'ok', name);
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[mine(text, files)], 0, 1], name);
  }
});

test('아무 답도 못 받은 뒤: 다시 이어지거나, 폰을 껐다 켜거나, Mac 을 다시 켜면 실패 줄이 저절로 사라져요', async (t) => {
  for (const how of ['이어짐', '폰을 껐다 켬', 'Mac 을 다시 켬', '둘 다']) for (const [name, [files, text]] of Object.entries(CASES)) {
    const w = await pairUp(t); w.lose = 'all';
    await w.send({ files, text }); w.lose = '';
    assert.equal(w.failed(), 1);
    if (how === 'Mac 을 다시 켬' || how === '둘 다') w.mac.restart();
    if (how === '폰을 껐다 켬' || how === '둘 다') await w.open(w.phone.saved()); else await w.phone.feed.load();
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[mine(text, files)], 0, 1], `${how} · ${name}`);
  }
});

test('Mac 을 다시 켠 바로 뒤에 ↻ 를 눌러도(기록에 번호가 없음) 두 번 일하지 않아요', async (t) => {
  const w = await pairUp(t); const [files, text] = CASES['자소가 나뉜 이름, 글 없음'];
  w.lose = 'all'; await w.send({ files, text }); w.lose = '';
  w.mac.restart();
  assert.equal(await w.again(files), 'ok');
  await wait(20);
  assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[mine(text, files)], 0, 1]);
});

test('줄에 서 있는 지시도 ↻ 로 하나 더 서지 않아요', async (t) => {
  const w = await pairUp(t); w.mac.busy = true; w.lose = 'all';
  await w.send({ files: [], text: '다음 일' }); w.lose = '';
  assert.equal(await w.again([]), 'ok');
  assert.deepEqual([w.rows(), w.failed(), w.mac.runs], [[], 0, []]);
  w.mac.queue();
  assert.deepEqual([w.rows(), w.mac.runs], [['기록:다음 일'], ['다음 일']]);
});

test('줄에 서 있거나 멈춰 보류된 지시도 받은 번호로 알아봐요: 이어짐·폰을 껐다 켬·Mac 을 다시 켬 뒤에도, 같은 번호로 또 보내도', async (t) => {
  for (const how of ['이어짐', '폰을 껐다 켬', 'Mac 을 다시 켬', '둘 다']) {
    const w = await pairUp(t); w.mac.busy = true; w.lose = 'all'; // 차례가 오지 않음: Mac 은 받기만 하고 기록에는 아직 없음
    await w.send({ files: [], text: '다음 일' }); w.lose = '';
    const [{ tag }] = w.phone.draft.failed;
    if (how === 'Mac 을 다시 켬' || how === '둘 다') w.mac.restart();
    if (how === '폰을 껐다 켬' || how === '둘 다') await w.open(w.phone.saved()); else await w.phone.feed.check();
    assert.deepEqual([w.rows(), w.failed(), w.phone.draft.unsure()], [[], 0, false], how);
    assert.equal((await w.phone.remote.solo.send(KEY, '다음 일', { askId: tag })).known, true, how);
    assert.deepEqual(w.mac.runs, [], how);
  }
});

test('이름이 같은 카메라 사진 두 장: 앞 장이 실패하고 뒷장이 가도 앞 장의 줄은 남아요(껐다 켜도), ↻ 로 한 번 가요', async (t) => {
  for (const text of ['', '봐 줘']) {
    const w = await pairUp(t); const [one, two] = ['하나', '둘'].map((k) => [file('image.jpg', k)]);
    w.mac.refuse = true;
    assert.equal(await w.send({ files: one, text }), 'row');
    w.mac.refuse = false;
    assert.equal(await w.send({ files: two, text }), 'ok');
    const both = [`실패:${text}[1]`, `기록:${text}[1]`];
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [both, 1, 1], text);
    await w.phone.feed.load(); assert.equal(w.failed(), 1);
    await w.open(w.phone.saved()); assert.equal(w.failed(), 1, '껐다 켠 뒤');
    assert.equal(await w.again(one), 'ok');
    assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [[`기록:${text}[1]`, `기록:${text}[1]`], 0, 2]);
  }
});

test('같은 번호가 겹쳐 오면 하나만 일하고, 앞의 것이 거절됐으면 뒤의 하나만 일해요', async (t) => {
  const w = await pairUp(t); const { solo } = w.phone.remote; const askId = crypto.randomUUID();
  const r = await Promise.all([1, 2, 3].map(() => solo.send(KEY, '한 번만', { askId })));
  assert.deepEqual([w.mac.runs, r.filter((x) => x.known).length], [['한 번만'], 2]);
  let k = 0; const send = w.mac.remote.deps.soloSend;
  w.mac.remote.deps.soloSend = async (...a) => { k += 1; await wait(5); if (k === 1) throw Object.assign(new Error('준비 안 됨'), { code: 'busy', remote: true }); return send(...a); };
  const again = crypto.randomUUID();
  const s = await Promise.allSettled([1, 2, 3].map(() => solo.send(KEY, '또 한 번', { askId: again })));
  assert.deepEqual([w.mac.runs, s.map((x) => x.status)], [['한 번만', '또 한 번'], ['rejected', 'fulfilled', 'fulfilled']]);
  await assert.rejects(solo.send(KEY, '이상한 번호', { askId: '../x' }), { code: 'bad_request' });
});

test('번호를 모르는 옛 Mac(1.0.97): 글로 짝을 맞추되 실패한 줄은 다른 지시의 것과 짝짓지 않아요(껐다 켜도)', async (t) => {
  const w = await pairUp(t, { old: true }); const [one, two] = ['하나', '둘'].map((k) => [file('image.jpg', k)]);
  w.mac.refuse = true; await w.send({ files: one, text: '봐 줘' }); w.mac.refuse = false;
  assert.equal(await w.send({ files: two, text: '봐 줘' }), 'ok');
  assert.deepEqual([w.rows(), w.failed()], [['실패:봐 줘[1]', '기록:봐 줘[1]'], 1]);
  await w.phone.feed.load(); assert.equal(w.failed(), 1);
  await w.open(w.phone.saved()); assert.equal(w.failed(), 1, '껐다 켠 뒤');
  assert.equal(await w.again(one), 'ok');
  assert.deepEqual([w.rows(), w.failed(), w.mac.runs.length], [['기록:봐 줘[1]', '기록:봐 줘[1]'], 0, 2]);

  const x = await pairUp(t, { old: true }); x.lose = 'all';
  await x.send({ files: [], text: '안녕' }); x.lose = '';
  await x.phone.feed.load();
  assert.deepEqual([x.rows(), x.failed(), x.mac.runs.length], [['기록:안녕'], 0, 1], '이어진 뒤 글로 알아봄');
});

test('Mac 이 받아 둔 파일을 잊었으면(다시 켬) 폰이 스스로 다시 올려 한 번에 가요', async (t) => {
  const w = await pairUp(t);
  const { feed } = w.phone;
  const list = [file('a.txt'), file('b.txt')];
  const memo = uploadMemo(null, MAC);
  w.mac.refuse = true;
  await assert.rejects(feed.send('봐 줘', attachArg({ list, memo }), '1234567890ab'));
  assert.equal(memo.ids.size, 2, 'Mac 이 준 번호를 기억해요');
  w.mac.refuse = false;
  w.mac.restart();
  await feed.send('봐 줘', attachArg({ list, memo }), '1234567890ab');
  assert.deepEqual(w.mac.log.map((e) => [e.text, e.files.map((f) => f.name)]), [['봐 줘', ['a.txt', 'b.txt']]]);
});
