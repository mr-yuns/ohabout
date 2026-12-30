// 에이전트 작업·작업 공간에 쓰던 글과 보내지 못한 요청(PA5-16, PA4-11): 화면을 나갔다 와도 같은 로그인 동안 작업마다 남아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { AiDraft, aiDraft, forgetAiDrafts, withFailed } from '../src/ui/aiDraft.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const timers = { set: () => 1, clear: () => {} };
const history = [{ id: 'h1', type: 'me', text: '처음', at: '2026-12-01T01:00:00.000Z' }, { id: 'h2', type: 'ai', text: '답', at: '2026-12-01T01:01:00.000Z' }];
function fakeRemote(send) {
  return { mac: { sid: 'A' }, on() {}, off() {}, solo: { send, watch: async () => ({}), history: async () => ({ entries: history }), log: async () => ({ entries: history }), unwatch: async () => {} } };
}
const wait = () => new Promise((ok) => setImmediate(ok));

test('작업마다 따로 남고, 로그아웃·다시 로그인·다른 계정이면 비어 있음', () => {
  const room = { epoch: 1 };
  const a = aiDraft(room, 7, 'solo:claude:a');
  a.set('text', '쓰던 글');
  a.set('files', [{ key: 'f1', name: 'a.pdf' }]);
  assert.equal(aiDraft(room, 7, 'solo:claude:a'), a, '나갔다 와도 같은 것');
  assert.equal(aiDraft(room, 7, 'solo:claude:b').state.text, '', '다른 작업');
  assert.equal(aiDraft(room, 8, 'solo:claude:a').state.text, '', '다른 계정');
  const b = aiDraft(room, 8, 'solo:claude:a');
  b.set('text', 'x');
  room.epoch = 2;
  assert.equal(aiDraft(room, 8, 'solo:claude:a').state.text, '', '다시 로그인');
  aiDraft(room, 8, 'solo:claude:a').set('text', 'y');
  // 로그아웃하는 사이: 열린 대화는 전 계정으로, 새 작업 칸은 계정 없이 그려도 서로의 것을 지우지 않음(지우면 끝없이 다시 그림)
  const open = aiDraft(room, 8, 'solo:claude:a'); const sheet = aiDraft(room, undefined, 'new'); const shown = open.snapshot();
  assert.deepEqual([aiDraft(room, 8, 'solo:claude:a') === open, aiDraft(room, undefined, 'new') === sheet, open.snapshot() === shown], [true, true, true]);
  forgetAiDrafts(room);
  assert.equal(aiDraft(room, 8, 'solo:claude:a').state.text, '', '로그아웃');
  assert.match(read('ui/MobileApp.jsx'), /forgetRoomDrafts\(room\);\n\s*clearPlanDrafts\(\);[^\n]*\n\s*forgetAiDrafts\(room\);/);
});

test('보내지 못한 요청: 나갔다 와도 남고, 화면을 나간 뒤 늦게 실패해도 남으며, 지우거나 다시 보내면 사라짐', async () => {
  const draft = new AiDraft();
  let fail = null;
  const remote = fakeRemote(() => new Promise((_ok, no) => { fail = no; }));
  const open = () => { const f = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'claude:a' }, timers }); draft.follow(f); f.start(); return f; };
  const first = open();
  const sent = first.send('못 간 말', null, 't1').catch(() => {});
  draft.attach.links.set('t1', { tag: 't1', typed: '못 간 말', list: [], img: null });
  first.stop(); // 보내는 중에 뒤로
  const second = open();
  await wait();
  assert.deepEqual(draft.failed, []);
  fail(Object.assign(new Error('Mac 이 답하지 않아요'), { code: 'timeout' }));
  await sent;
  assert.deepEqual(draft.failed.map((e) => [e.text, e.failed, e.tag]), [['못 간 말', 'Mac 이 답하지 않아요', 't1']]);
  assert.equal(second.attach.links.get('t1').typed, '못 간 말', '[다시 보내기]가 쓸 내용도 같이');
  const shown = withFailed(second.state.entries, draft.failed);
  assert.equal(shown.at(-1).text, '못 간 말', '기록 끝(보낸 때의 자리)에 보임');
  second.dropTag('t1'); draft.dropTag('t1');
  assert.deepEqual(draft.failed, []);
  // 지운 것이 옛 화면의 기록 때문에 되살아나지 않음
  first.set({ notice: 'x' });
  assert.deepEqual(draft.failed, []);
});

test('보내지 못한 글과 파일은 말풍선 줄에만 있고 입력칸은 비며, 그사이 쓴 글은 그대로. 답만 끊기고 Mac 이 받은 말이면 줄도 되돌림도 없음', async () => {
  const draft = new AiDraft();
  let no = null;
  const remote = fakeRemote(() => new Promise((_ok, bad) => { no = bad; }));
  const feed = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'claude:a' }, timers });
  draft.follow(feed); feed.start();
  await wait();
  const cut = () => no(Object.assign(new Error('끊김'), { code: 'offline' }));
  // AiParts.jsx submit → run 의 차례
  const send = (typed, list = []) => { const tag = draft.asking({ body: typed, typed, list }); draft.set('text', ''); return feed.send(typed, list.length ? { files: list } : null, tag).then(() => assert.fail(), () => draft.bounced(tag)); };
  let sent = send('못 간 말', [{ name: 'a.pdf' }]);
  draft.set('text', '새로 쓴 글');
  no(Object.assign(new Error('바쁨'), { code: 'busy' }));
  assert.equal(await sent, 'row');
  assert.deepEqual([draft.state.text, draft.failed.map((e) => [e.text, e.files])], ['새로 쓴 글', [['못 간 말', [{ name: 'a.pdf', image: false }]]]]);
  draft.set('text', '');
  sent = send('간 말');
  feed.on.entry({ scope: { kind: 'solo', key: 'claude:a' }, entry: { id: 'h3', type: 'me', text: '간 말', at: new Date().toISOString() } });
  cut();
  assert.equal(await sent, 'sent');
  assert.deepEqual([draft.state.text, draft.failed.map((e) => e.text)], ['', ['못 간 말']]);
  feed.stop();
});

test('답만 끊긴 지시: 다시 이어져 기록을 읽었을 때 Mac 이 받은 말이면 실패 줄을 지워 한 줄만 보이고, 받지 않은 말·방금 보낸 같은 말이면 줄을 둠', async () => {
  const draft = new AiDraft();
  let no = null; let ok = null; const hist = [];
  const remote = fakeRemote(() => new Promise((yes, bad) => { ok = yes; no = bad; }));
  remote.solo.history = async () => ({ entries: [...hist] });
  const feed = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'claude:a' }, timers });
  draft.follow(feed); feed.start();
  await wait();
  const mac = (id, text) => hist.push({ id, type: 'me', text, at: new Date().toISOString() });
  const send = (typed) => { const tag = draft.asking({ body: typed, typed }); draft.set('text', ''); return feed.send(typed, null, tag).then(() => draft.answered(tag), () => draft.bounced(tag)); };
  const cut = () => no(Object.assign(new Error('끊김'), { code: 'offline' }));
  const seen = () => withFailed(feed.state.entries, draft.failed).map((e) => [e.text, !!e.failed]);
  let sent = send('배포해 줘'); mac('m1', '배포해 줘'); cut();
  assert.equal(await sent, 'wait');
  assert.deepEqual(seen(), [['배포해 줘', true]], '아직 모름');
  await feed.load(); // 다시 이어짐
  assert.deepEqual([seen(), draft.failed.length, draft.attach.links.size], [[['배포해 줘', false]], 0, 0]);
  sent = send('확인'); cut(); await sent; await feed.load();
  assert.deepEqual(seen(), [['배포해 줘', false], ['확인', true]], '가지 않은 말은 줄로 남음');
  draft.dropTag(draft.failed[0].tag); feed.drop(feed.state.entries.find((e) => e.failed).id);
  // 같은 말을 잇달아: 앞의 것은 가고 뒤의 것만 못 감
  sent = send('계속'); mac('m2', '계속'); feed.on.entry({ scope: { kind: 'solo', key: 'claude:a' }, entry: hist.at(-1) }); ok({}); await sent;
  sent = send('계속'); cut(); await sent; await feed.load();
  assert.deepEqual(seen().slice(-2), [['계속', false], ['계속', true]], '앞에 간 같은 말로 지우지 않음');
  feed.stop();
});

test('갔는지 모르는 줄: 확인하는 동안은 보내는 중 모습, Mac 이 꺼져 있으면 ↻ 를 누를 수 없고(✕ 는 됨), 확인한 뒤에는 누를 수 있음. 파일이 빠졌다는 줄은 없음', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const draw = (o, more) => renderToStaticMarkup(React.createElement(AiEntry, { e: { id: 'local-t1', type: 'me', local: true, failed: true, failedCode: '', tag: 't1', text: '못 간 말', at: '2026-12-01T01:00:00.000Z', ...o }, ai: 'claude', onRetry() {}, onDrop() {}, toast() {}, ...more }));
    const pill = (html) => /class="send-retry"[^>]*>/.exec(html)[0];
    assert.match(pill(draw({ back: true }, { offline: true, onRetry: null })), /disabled/);
    const asking = draw({ back: true, failed: '사람이 할 일이 있는 까닭', failedCode: 'bad_file' });
    assert.match(asking, /class="send-state"><i class="spin sm"/); assert.doesNotMatch(asking, /send-pill|send-note|ai-row me failed/, '아직 실패가 아님');
    assert.doesNotMatch(pill(draw({ back: false })), /disabled/);
    assert.match(draw({ back: true }, { offline: true }), /class="send-drop"/);
    assert.doesNotMatch(draw({ back: false }), /send-note/, '끊겨서 못 간 것뿐이면 까닭 줄 없음');
    assert.doesNotMatch(draw({ lost: true }), /send-note/);
  } finally { await server.close(); }
});

test('실패 줄의 자리: 보낸 때에 맞춰 끼우고, Mac 기록에 같은 말이 남았으면(실제로는 감) 보이지 않음', () => {
  const at = (m) => `2026-12-01T01:0${m}:30.000Z`;
  const failed = [{ id: 'local-1', type: 'me', text: '둘째', local: true, failed: 'x', at: at(0) }];
  assert.deepEqual(withFailed(history, failed).map((e) => e.id), ['h1', 'local-1', 'h2']);
  assert.deepEqual(withFailed([], failed).map((e) => e.id), ['local-1']);
  assert.deepEqual(withFailed([...history, failed[0]], failed).length, 3, '이미 있는 줄은 두 번 그리지 않음');
  assert.deepEqual(withFailed([...history, { id: 'h3', type: 'me', text: '둘째', at: at(2) }], failed).map((e) => e.id), ['h1', 'h2', 'h3']);
  const old = [{ id: 'h0', type: 'me', text: '둘째', at: '2026-12-01T00:10:00.000Z' }, ...history];
  assert.equal(withFailed(old, failed).length, 4, '예전에 보낸 같은 말은 상관없음');
});

test('미리보기 주소: 뺀 것과 로그아웃한 것만 풀고, 남아 있는 것은 그대로', () => {
  const freed = [];
  const real = URL.revokeObjectURL;
  URL.revokeObjectURL = (u) => { freed.push(u); };
  try {
    const d = new AiDraft();
    const [f1, f2] = [{ key: 'f1', url: 'blob:1' }, { key: 'f2', url: 'blob:2' }];
    d.set('files', [f1, f2]);
    d.set('files', (cur) => cur.filter((f) => f.key !== 'f1'));
    assert.deepEqual(freed, ['blob:1']);
    d.set('image', { name: 'a', bytes: new Uint8Array(1), url: 'blob:3' });
    d.set('image', null);
    assert.deepEqual(freed, ['blob:1', 'blob:3']);
    d.dispose();
    assert.deepEqual(freed, ['blob:1', 'blob:3', 'blob:2']);
  } finally { URL.revokeObjectURL = real; }
});

test('화면: 다시 연 입력칸에 쓰던 글·파일이 보이고, 이 Mac 이 파일을 받는지 알기 전에는 파일만 빠진 채 보내지 않음. 적던 지시도 펼쳐져 남음', async () => {
  const server = await createServer({ root, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AiComposer, AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
    const d = new AiDraft();
    d.set('text', '쓰던 글이에요');
    d.set('files', [{ key: 'f1', name: 'guide.pdf', size: 10, image: false, url: '' }]);
    const draw = (props) => renderToStaticMarkup(React.createElement(AiComposer, { busy: false, onSend() {}, onStop() {}, toast() {}, draft: d, macSid: 'A', ...props }));
    const limits = { size: 1000, count: 5, total: 5000 };
    const known = draw({ limits, macKnown: true });
    assert.ok(known.includes('쓰던 글이에요') && known.includes('guide.pdf'));
    assert.match(known, /composer-send ready/);
    const unknown = draw({ limits: null, macKnown: false });
    assert.ok(unknown.includes('guide.pdf'));
    assert.doesNotMatch(unknown, /composer-send ready/);
    d.set('sending', true);
    assert.doesNotMatch(draw({ limits, macKnown: true }), /composer-send ready/, '보내는 중에 나갔다 와도 두 번 보내지 않음');
    // 옛 판에서 파일이 빠진 줄도 따로 알리지 않음(기록을 읽으면 글만 입력칸에 조용히 돌려놓음)
    const row = (lost) => renderToStaticMarkup(React.createElement(AiEntry, { e: { id: 'l1', type: 'me', local: true, failed: true, failedCode: '', tag: 't', text: '봐 줘', at: new Date().toISOString(), lost }, onRetry() {}, onDrop() {} }));
    for (const x of [true, false]) {
      assert.match(row(x), /class="send-retry" aria-label="보내지 못했어요\. 다시 보내기"/);
      assert.doesNotMatch(row(x), /send-note/);
    }
  } finally { await server.close(); }
  const ws = read('ui/WorkspaceScreen.jsx');
  assert.match(ws, /onClick=\{\(\) => \{ if \(row\.kind === 'kept'\) setNote\(''\); setWriting\(''\); \}\}>\{flowStartText\(t\)\.noteCancel\}/, '[취소]는 접기만 하고 글은 남김. 할 일의 줄이 없어져 글만 남았으면 글도 지움');
  assert.match(ws, /draft=\{aiDraft\(room, me\?\.id, `room:\$\{roomId\}`\)\}/);
});

test('줄의 ↻ 로 다시 보낸 것을 거절해 칸으로 돌아오면 파일도 함께: 칸에 없는 것만 새 미리보기 주소로, 처음 보내기(타일이 남음)는 두 번 넣지 않음', () => {
  const declined = (d, list) => d.bounced(d.asking({ body: '봐 줘', typed: '봐 줘', list }), { failed: '취소', failedCode: 'cancelled' });
  const photo = { key: 'f1', name: 'a.png', size: 1, image: true, preview: new Blob([new Uint8Array([1])]), url: 'blob:old' };
  // ↻: 실패하며 타일을 뺀 뒤라 칸이 비어 있음. 그사이 새로 붙인 파일은 뒤에 남음
  const again = new AiDraft();
  again.set('files', [{ key: 'g', name: 'g.pdf', url: '' }]);
  assert.equal(declined(again, [photo, { key: 'f2', name: 'b.pdf', url: '' }]), 'composer');
  assert.deepEqual([again.state.text, again.state.files.map((f) => f.key)], ['봐 줘', ['f1', 'f2', 'g']]);
  assert.match(again.state.files[0].url, /^blob:/);
  assert.notEqual(again.state.files[0].url, 'blob:old');
  assert.equal(again.state.files[1].url, '');
  again.dispose();
  // 처음 보내기: 타일이 칸에 그대로
  const first = new AiDraft();
  first.set('files', [photo]);
  assert.equal(declined(first, first.state.files), 'composer');
  assert.deepEqual(first.state.files, [photo]);
  // 글 없이 파일만 다시 보낸 것
  const bare = new AiDraft();
  assert.equal(bare.bounced(bare.asking({ body: '', typed: '', list: [{ key: 'f3', name: 'c.pdf', url: '' }] })), 'composer');
  assert.deepEqual(bare.state.files.map((f) => f.key), ['f3']);
});

test('폰과 Mac 의 시계가 5분 달라도 다시 연 화면에서 못 보낸 줄이 보낸 때의 자리에', () => {
  const at = (m) => new Date(Date.UTC(2026, 11, 24, 9, m)).toISOString();
  for (const off of [5, -5]) { // 폰 시계 − Mac 시계(분)
    const log = [1, 3, 5].map((m, i) => ({ id: `h${i}`, type: 'me', text: `말 ${i}`, at: at(m - off) }));
    const failed = [{ id: 'local-1', type: 'me', text: '못 보냄', local: true, failed: '안 됨', tag: 't', at: at(2) }];
    assert.deepEqual(withFailed(log, failed, true, off * 60e3).map((e) => e.id), ['h0', 'local-1', 'h1', 'h2'], `${off}분`);
  }
});
