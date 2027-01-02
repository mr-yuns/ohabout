// 폰의 흐름 작업 [시작]·[지시 더하기]·남의 글 확인 카드(docs/flow-design.md):
// 다리(remote.ws.flowStart·flowNote 요청 모양), 시작 줄(Mac 과 같은 글·단추 차례, 작업 공간·폴더가 없을 때 안내), 확인 카드(세 단추·답 값), 크기 "계산 중", 알림 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { FLOW_START_TEXT } from '@core/flowStart.mjs';
import { WS_TEXT } from '@core/workspaceText.mjs';
import { RemoteAi } from '../src/bridge/remote.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '2'.repeat(24);

test('다리: ws.flowStart·ws.flowNote 요청 모양(carry 는 그대로 넘김, Mac 이 다시 판단)', async () => {
  const sent = [];
  const remote = new RemoteAi({ authorizeAi: () => true, send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const fromMac = (value) => { const s = sealToSelf(value, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body }); };
  const start = remote.ws.flowStart(7, 10);
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { provider: 'claude' } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.flowStart', args: { consentProvider: 'claude', roomId: 7, taskId: 10, carry: null } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { cancelled: false, workspace: { has: true } } });
  assert.equal((await start).cancelled, false);
  const note = remote.ws.flowNote(7, 10, '테스트도 더해 줘', { carry: true });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: true, value: { provider: 'claude' } });
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(opened(sent.at(-1)), { op: 'ws.flowNote', args: { consentProvider: 'claude', roomId: 7, taskId: 10, text: '테스트도 더해 줘', carry: true } });
  fromMac({ t: 'result', re: sent.at(-1).id, ok: false, error: { code: 'ws_choose', message: FLOW_START_TEXT.chooseFirst } });
  await assert.rejects(note, (e) => e.code === 'ws_choose');
});

test('다리: 되풀이가 남아 있으면 이 폰에서 하려던 일을 대며 묻고, 하겠다고 하면 stopRepeats 를 실어 같은 요청을 다시, [취소]면 취소한 결과로', async () => {
  const sent = [];
  const asked = [], whats = new Set();
  let yes = true;
  const remote = new RemoteAi({ authorizeAi: () => true, confirmRepeats: async (n, _jobs, what) => { asked.push(n); whats.add(what); return yes; }, send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000 });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  // 가짜 Mac: 되풀이가 남아 있어 stopRepeats 없이는 시작하지 않음
  let answered = 0;
  const mac = async (done) => {
    const ops = [];
    for (let i = 0; i < 40; i += 1) {
      while (answered < sent.length) {
        const { op, args } = opened(sent[answered]);
        ops.push([op, args.stopRepeats]);
        const reply = op === 'consent.preflight' ? { ok: true, value: { provider: 'claude' } }
          : op === 'ws.info' ? { ok: true, value: { workspace: { has: true } } }
            : args.stopRepeats === true ? { ok: true, value: { started: true, ok: 1, workspace: { has: true } } }
              : { ok: false, error: { code: 'repeats_left', message: '되풀이 2개가 남아 있어요.', key: 'session.repeats.left', params: { n: 2 } } };
        const s = sealToSelf({ t: 'result', re: sent[answered].id, ...reply }, ME, { dir: 'm2p', from: 'mac-dev' });
        answered += 1;
        remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body });
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    return [await done, ops.filter(([op]) => op !== 'consent.preflight')];
  };
  const calls = { 'ws.flowStart': () => remote.ws.flowStart(7, 10), 'ws.flowNote': () => remote.ws.flowNote(7, 10, '더'), 'ws.handoff': () => remote.ws.handoff(7, 12), 'ws.handoffRetry': () => remote.ws.handoffRetry(7, 'e1'), 'ws.reviewDecision': () => remote.ws.reviewDecision(7, 12), 'ws.continueChannelWork': () => remote.ws.continueChannelWork(7) };
  for (const [op, call] of Object.entries(calls)) {
    yes = true;
    const [ok, ops] = await mac(call());
    assert.deepEqual(ops, [[op, undefined], [op, true]], op);
    assert.equal(op === 'ws.continueChannelWork' ? ok.has : ok.started, true, op);
    yes = false;
    const [no, stopped] = await mac(call());
    assert.deepEqual(stopped, [[op, undefined], ['ws.info', undefined]], op);
    assert.deepEqual(no, op === 'ws.continueChannelWork' ? { has: true } : { started: false, cancelled: true, how: 'cancelled', workspace: { has: true } }, op);
  }
  assert.deepEqual(asked, Array(12).fill(2));
  // 플랫폼 바꾸기·보관·내 대화 보내기도 같은 물음 하나. 보관 확인 시트가 되풀이를 이미 말했으면 다시 묻지 않음
  const same = { 'ws.platform': [() => remote.ws.platform(7, 'codex'), (v) => v.cancelled], 'solo.manage': [() => remote.solo.manage('archive', 'claude:k1'), (v) => v.cancelled],
    'room.ask': [() => remote.room.ask(7, '이어서').catch((e) => ({ code: e.code })), (v) => v.code === 'cancelled'] };
  for (const [op, [call, cancelled]] of Object.entries(same)) {
    yes = true;
    const [ok, ops] = await mac(call());
    assert.deepEqual([ok.started, ops], [true, [[op, undefined], [op, true]]], op);
    yes = false;
    const [no, stopped] = await mac(call());
    assert.deepEqual([cancelled(no), stopped.filter(([x]) => x !== 'ws.info')], [true, [[op, undefined]]], op);
  }
  assert.equal(asked.length, 18);
  assert.deepEqual([...whats], ['start', 'note', 'handoff', 'retry', 'carry', 'look', 'platform', 'archive', 'chat'], '요청마다 하려던 일');
  assert.deepEqual((await mac(remote.solo.manage('archive', 'claude:k1', false, 2)))[1], [['solo.manage', true]]);
  assert.equal(asked.length, 18);
});

test('다리: 물은 되풀이 수를 함께 보내고, 그사이 늘어 Mac 이 다시 돌려보내면 새 수로 다시 물어요', async () => {
  const asked = [];
  const got = [];
  const remote = new RemoteAi({ authorizeAi: () => true, confirmRepeats: async (n) => { asked.push(n); return true; }, me: () => ME, timeoutMs: 2000 });
  let left = 1;
  remote.request = async (op, args) => {
    got.push([args.stopRepeats, args.repeats]);
    if (args.stopRepeats === true && args.repeats >= left) return { ok: 1 };
    const e = Object.assign(new Error('남음'), { code: 'repeats_left', params: { n: left } });
    if (got.length === 1) left = 3; // 폰이 묻는 사이 늘어남
    throw e;
  };
  assert.deepEqual(await remote.solo.manage('archive', 'claude:k1'), { ok: 1 });
  assert.deepEqual([asked, got], [[1, 3], [[undefined, undefined], [true, 1], [true, 3]]]);
  // 확인 시트가 말한 수보다 늘었을 때도 다시 물음
  got.length = 0; asked.length = 0;
  await remote.solo.manage('archive', 'claude:k1', false, 2);
  assert.deepEqual([asked, got], [[3], [[true, 2], [true, 3]]]);
});

test('다리: 플랫폼 바꾸기는 멈추는 백그라운드 작업도 묻고, 물은 수를 함께 보내요', async () => {
  const asked = [], got = [];
  const remote = new RemoteAi({ authorizeAi: () => true, confirmRepeats: async (n, jobs) => { asked.push([jobs, n]); return true; }, me: () => ME, timeoutMs: 2000 });
  remote.request = async (op, args) => {
    got.push(args);
    if (args.jobs === 2 || got.length > 3) return { changed: true };
    throw Object.assign(new Error('남음'), { code: 'repeats_left', params: { n: 0, jobs: 2 } });
  };
  assert.deepEqual(await remote.ws.platform(7, 'codex'), { changed: true });
  const base = { roomId: 7, platform: 'codex', stops: true };
  assert.deepEqual([asked, got], [[[2, 0]], [base, { ...base, stopRepeats: true, repeats: 0, jobs: 2 }]]);
});

test('다리: 파일을 붙인 내 대화도 되풀이를 물은 뒤 이미 올린 번호로 다시 보내고, Mac 이 번호를 잊었으면 한 번 더 올려요', async () => {
  const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'];
  for (const lost of [false, true]) for (const yes of [true, false]) {
    const sent = [];
    const remote = new RemoteAi({ authorizeAi: () => true, confirmRepeats: async () => yes, send: (m) => sent.push(m), me: () => ME, timeoutMs: 2000, filePaceMs: 0 });
    remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
    const ops = [];
    let done = null;
    remote.room.ask(7, '이어서', { files: [{ name: 'a.txt', blob: new Blob(['a']), size: 1, image: false, ...(lost ? { id: ids[0] } : {}) }], askId: 'ask-12345678' }).then((v) => { done = v; }, (e) => { done = e; });
    for (let i = 0; i < 80 && !done; i += 1) {
      await new Promise((r) => setTimeout(r, 0));
      const m = sent.shift();
      if (!m) continue;
      const { op, args } = openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
      if (op !== 'consent.preflight') ops.push(op === 'room.file' ? [op] : [op, args.files, args.askId, args.stopRepeats]);
      const reply = op === 'consent.preflight' ? { ok: true, value: { provider: 'claude' } }
        : op === 'room.file' ? { ok: true, value: { id: ids[1], name: 'a.txt', size: 1, image: false } }
          : args.files[0] === ids[0] ? { ok: false, error: { code: 'bad_request', message: '없음' } }
            : args.stopRepeats ? { ok: true, value: { queued: true } } : { ok: false, error: { code: 'repeats_left', message: '남음', params: { n: 1 } } };
      const s = sealToSelf({ t: 'result', re: m.id, ...reply }, ME, { dir: 'm2p', from: 'mac-dev' });
      remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body });
    }
    assert.deepEqual(yes ? done : done.code, yes ? { queued: true } : 'cancelled');
    const ask = (id, stop) => ['room.ask', [id], 'ask-12345678', stop];
    assert.deepEqual(ops, [...(lost ? [ask(ids[0], undefined)] : []), ['room.file'], ask(ids[1], undefined), ...(yes ? [ask(ids[1], true)] : [])]);
  }
});

test('화면: 시작 줄은 Mac 과 같은 글·단추 차례, 작업 공간이 없으면 안내, 확인 카드는 세 단추, 크기는 "계산 중"', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { FlowStartBar, WorkspaceInfo } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const remote = { ws: { flowStart: async () => ({}), flowNote: async () => ({}) } };
    const flow = { incoming: [{ taskId: 10, title: '로그인 버그 고치기', why: 'answers' }], results: [], running: null, confirming: null };
    const html = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow }, toast: () => {} }));
    const order = [FLOW_START_TEXT.incomingTitle, '<b class="flow-go-title">로그인 버그 고치기</b>', FLOW_START_TEXT.why.answers, `>${FLOW_START_TEXT.noteButton}<`, `>${FLOW_START_TEXT.startButton}<`].map((t) => html.indexOf(t));
    assert.ok(order.every((i, n) => i >= 0 && (n === 0 || i > order[n - 1])), `차례 ${order}`);
    // 작업 공간이 없고 폴더도 없으면 "먼저 폴더를 선택해요"(3b 검토 F9: [시작]이 폰의 폴더 고르기 시트를 띄움. Mac 에서만 고르라는 안내는 없음)
    const noWs = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: false, available: true, folderLabel: '', flow }, toast: () => {} }));
    assert.equal(noWs, '', 'workspace must first be opened explicitly');
    const withFolder = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: false, available: true, folderLabel: 'shop', flow }, toast: () => {} }));
    assert.equal(withFolder, '', 'a known folder does not open the workspace');
    // 도는 중이면 [지시 더하기]만, 확인 카드가 떠 있으면 단추 없이 안내
    const running = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...flow, incoming: [], running: { kind: 'work', taskId: 10 }, runningTitle: '로그인 버그 고치기' } }, toast: () => {} }));
    assert.ok(running.includes(FLOW_START_TEXT.running('로그인 버그 고치기')) && running.includes(FLOW_START_TEXT.noteButton) && !running.includes(`>${FLOW_START_TEXT.startButton}<`));
    const card = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...flow, confirming: 10 } }, toast: () => {} }));
    assert.ok(card.includes(FLOW_START_TEXT.confirming) && !card.includes('<button'));
    assert.equal(renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { incoming: [], results: [] } }, toast: () => {} })), '', '없으면 자리를 차지하지 않음');
    // 남의 글 확인 카드(승인 시트)
    const { ApprovalSheet } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const a = { id: 9, kind: 'flowForeign', canRespond: true, roomTitle: '로그인', ai: 'kiro', flow: { title: '로그인 버그 고치기', platform: 'kiro', askMode: '' }, expiresAt: Date.now() + 60e3 };
    const sheet = renderToStaticMarkup(React.createElement(ApprovalSheet, { a, onClose: () => {}, onRespond: () => {} }));
    // 제목·설명은 한 줄씩(DP-52). 단추는 시트 발에 있어 agent-small-fixes.test.mjs 가 눌러 봐요
    assert.equal(sheet.match(/class="ap-note"/g).length, 1, '설명은 한 줄');
    assert.ok(sheet.includes(FLOW_START_TEXT.foreignNote) && sheet.includes(FLOW_START_TEXT.sharedShort) && sheet.includes('로그인 버그 고치기'));
    assert.doesNotMatch(sheet, /\bAI\b/);
    // 여러 개면 몇 개 더 있는지 한 줄에(Mac 과 같은 "외 n개")
    const many = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...flow, incoming: [...flow.incoming, { taskId: 11, title: '둘째', why: 'mine' }, { taskId: 12, title: '셋째', why: 'mine' }] } }, toast: () => {} }));
    assert.ok(many.includes(`<small>${FLOW_START_TEXT.incomingTitle} · 외 2개</small>`), many);
    // 그 할 일의 [시작]을 막는 확인할 것(같은 단계)이 있으면 [시작]은 없어요. [확인하기]는 확인 카드가 있는 Mac 에서만 진행 단계 화면으로 가요(flow-checks.test.mjs), "Mac 에서 확인" 안내는 두지 않아요
    const staged = { ...flow, incoming: flow.incoming.map((x) => ({ ...x, stageId: 's2' })) };
    const checking = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's2' }] } }, toast: () => {} }));
    assert.ok(!checking.includes(`>${FLOW_START_TEXT.startButton}<`));
    assert.ok(!checking.includes('>확인하기<'), '옛 Mac(확인 카드 없음)에서는 눌러도 할 수 있는 것이 없는 단추를 두지 않아요(DP-77)');
    // 저절로 이어 하려던 일이 되풀이 때문에 시작하지 않음: 까닭과 [시작]이 그 줄에(Mac 과 같음), 되풀이를 멈추면 까닭만 사라짐
    for (const outcome of ['done', 'ask']) for (const n of [2, 0]) {
      const held = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { incoming: [], results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome }], byRepeats: { taskId: 9, n } } }, toast: () => {} }));
      assert.match(held, /class="btn primary"[^>]*>시작</, `${outcome} ${n}`);
      assert.equal(held.includes('되풀이가 남아 있어 시작하지 않았어요.'), n > 0, `${outcome} ${n}`);
    }
    // 4차: Mac 이 보내는 재료(remoteAi publicWorkspace, 단계·결과 번호 포함)로 그려도 같은 판정
    const { publicWorkspace } = await import('../../app/electron/remoteAi.mjs');
    const fromMac = publicWorkspace({ has: true, available: true, folder: '/x', flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's2' }] } });
    const viaMac = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: fromMac, toast: () => {} }));
    assert.ok(!viaMac.includes('>확인하기<'));
    assert.ok(!viaMac.includes(`>${FLOW_START_TEXT.startButton}<`));
    // 지난 단계의 다른 할 일에 확인할 것이 있어도 이 할 일의 줄에는 얹지 않아요
    const aside = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's1' }] } }, toast: () => {} }));
    const asideOrder = [`>${FLOW_START_TEXT.noteButton}<`, `>${FLOW_START_TEXT.startButton}<`].map((t) => aside.indexOf(t));
    assert.ok(asideOrder.every((i, n) => i >= 0 && (n === 0 || i > asideOrder[n - 1])), `단추 ${asideOrder}`);
    assert.match(aside, /class="btn primary"[^>]*>시작</);
    assert.ok(!aside.includes('>확인하기<'));
    // 알아 둘 것(남의 글이 든 작업 · 작업 기억 바뀜): 머리 아래에는 한 번에 하나, 짧은 한 줄(확정 시안 23). 글이 든 것은 그 줄에서 바로 닫고, 작업 기억은 [보기]로 시트를 열어 확인해요(D-24)
    const { WorkspaceNotes } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const note = (ws) => renderToStaticMarkup(React.createElement(WorkspaceNotes, { remote: { ws: {} }, roomId: 7, ws: { has: true, ...ws } }));
    const both = note({ sharedNotice: 'members', memoryTaint: 'members' });
    assert.equal((both.match(/class="ws-line"/g) || []).length, 1, '한 번에 하나');
    assert.ok(both.includes('다른 사람의 글이 들어 있어요') && both.includes(`>${FLOW_START_TEXT.sharedNoticeClose}<`) && !both.includes(FLOW_START_TEXT.memoryShort));
    assert.ok(note({ sharedNotice: 'external' }).includes('링크나 문서의 글이 들어 있어요'), '바깥 글만 든 작업은 그 사실대로(3a-2 2차)');
    assert.ok(note({ memoryTaint: 'external' }).includes('링크나 문서를 읽은 뒤 작업 기억이 바뀌었어요'));
    assert.ok(note({ memoryTaint: 'members' }).includes('다른 사람의 글을 읽은 뒤 작업 기억이 바뀌었어요'), '확인이 푸는 것의 까닭을 말함');
    assert.equal(note({}), '', '없으면 자리를 차지하지 않음');
    const screen = readFileSync(new URL('../src/ui/WorkspaceScreen.jsx', import.meta.url), 'utf8');
    assert.match(screen, /title=\{short\}>\s*\{memoryOn \? null : <p className="ws-info-note">\{flowStartText\(t\)\.memoryOnMac\}/, '옛 Mac 에서는 Mac 과 같은 글, 작업 기억을 여는 Mac 이면 [파일 보기](WP8)');
    assert.match(screen, /remote\.ws\.memoryFile\(roomId, progress, signal\), 'WORK\.md'\)\}>\{flowStartText\(t\)\.memoryOpen\}/, '[파일 보기]는 Mac 의 작업 기억 파일을 폰의 보기 화면으로');
    // 크기를 세는 중이면 "계산 중"(자리를 비워 두지 않음)
    const chips = renderToStaticMarkup(React.createElement(WorkspaceInfo, { ws: { has: true, mode: 'direct', folderLabel: 'shop', platform: 'kiro', bytes: 0, sizing: true } }));
    assert.ok(chips.includes(WS_TEXT.sizing));
    // 알림 글
    const { notifyText } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    assert.equal(notifyText({ kind: 'flow_start', roomId: 7 }), FLOW_START_TEXT.push);
  } finally { await server.close(); }
});
