// 폰의 흐름 작업 [시작]·[지시 더하기]·남의 글 확인 카드(docs/flow-design.md):
// 다리(remote.ws.flowStart·flowNote 요청 모양), 시작 줄(Mac 과 같은 글·단추 차례, 작업 공간·폴더가 없을 때 안내), 확인 카드(세 단추·답 값), 크기 "계산 중", 알림 글.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { foreignNotes, FLOW_START_TEXT } from '@core/flowStart.mjs';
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

test('화면: 시작 줄은 Mac 과 같은 글·단추 차례, 작업 공간이 없으면 안내, 확인 카드는 세 단추, 크기는 "계산 중"', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { FlowStartBar, WorkspaceChips } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const remote = { ws: { flowStart: async () => ({}), flowNote: async () => ({}) } };
    const flow = { incoming: [{ taskId: 10, title: '로그인 버그 고치기', why: 'answers' }], results: [], running: null, confirming: null };
    const html = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow }, toast: () => {} }));
    const order = [FLOW_START_TEXT.incomingTitle, '「로그인 버그 고치기」', FLOW_START_TEXT.why.answers, `>${FLOW_START_TEXT.startButton}<`, `>${FLOW_START_TEXT.noteButton}<`].map((t) => html.indexOf(t));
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
    // Mac 과 같은 차례: [취소]·[실행](위험)·[매번 묻기로 실행](기본), 설명은 플랫폼의 매번 묻기 값으로 고른 같은 글
    const buttons = ['취소', '실행', '매번 묻기로 실행'].map((t) => sheet.indexOf(`>${t}<`));
    assert.ok(buttons.every((i, n) => i >= 0 && (n === 0 || i > buttons[n - 1])), `단추 ${buttons}`);
    assert.match(sheet, /class="btn lg danger"[^>]*>실행</);
    assert.match(sheet, /class="btn lg primary"[^>]*>매번 묻기로 실행</);
    for (const line of foreignNotes('')) assert.ok(sheet.includes(line), line);
    // 시트의 회색 단추 규칙이 [실행]의 위험 표시를 덮지 않음(Mac 과 같은 옅은 빨강)
    const { readFileSync } = await import('node:fs');
    assert.match(readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8'), /\.btn\.danger \{ background: var\(--danger-bg\); border-color: transparent; color: var\(--danger-ink\);/);
    assert.ok(sheet.includes(FLOW_START_TEXT.foreignTitle) && sheet.includes('로그인 버그 고치기'));
    assert.doesNotMatch(sheet, /\bAI\b/);
    // 남의 글이 든 세션 알림: Mac 과 같은 글·[닫기], 칸이 없으면 자리를 차지하지 않음
    const { SharedNotice } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const shared = renderToStaticMarkup(React.createElement(SharedNotice, { remote: { ws: { noticeClose: async () => ({}) } }, roomId: 7, ws: { has: true, sharedNotice: true } }));
    assert.ok(shared.includes(FLOW_START_TEXT.sharedNotice) && shared.includes(`>${FLOW_START_TEXT.sharedNoticeClose}<`));
    assert.equal(renderToStaticMarkup(React.createElement(SharedNotice, { remote: {}, roomId: 7, ws: { has: true } })), '');
    // 바깥 글만 든 세션은 그 사실대로(3a-2 2차), 작업 기억이 바뀐 줄은 [확인했어요]만(파일은 Mac 에)
    const ext = renderToStaticMarkup(React.createElement(SharedNotice, { remote: {}, roomId: 7, ws: { has: true, sharedNotice: 'external' } }));
    assert.ok(ext.includes(FLOW_START_TEXT.externalNotice));
    const { MemoryNotice } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const mem = renderToStaticMarkup(React.createElement(MemoryNotice, { remote: {}, roomId: 7, ws: { has: true, memoryTaint: 'members' } }));
    assert.ok(mem.includes(FLOW_START_TEXT.memoryNotice) && mem.includes(FLOW_START_TEXT.memoryOnMac) && mem.includes(`>${FLOW_START_TEXT.memoryOk}<`));
    assert.equal(renderToStaticMarkup(React.createElement(MemoryNotice, { remote: {}, roomId: 7, ws: { has: true } })), '');
    // 그 할 일의 [시작]을 막는 확인할 것(같은 단계)이 있으면 [시작] 대신 Mac 에서 확인하라는 안내(폰에는 결과 확인 화면이 없음)
    const staged = { ...flow, incoming: flow.incoming.map((x) => ({ ...x, stageId: 's2' })) };
    const checking = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's2' }] } }, toast: () => {} }));
    assert.ok(checking.includes(FLOW_START_TEXT.checkOnMac) && !checking.includes(`>${FLOW_START_TEXT.startButton}<`));
    assert.match(checking, /class="btn primary"[^>]*>확인하기</, '4차: Mac 과 같은 주 단추 [확인하기]');
    // 4차: Mac 이 보내는 재료(remoteAi publicWorkspace, 단계·결과 번호 포함)로 그려도 같은 판정
    const { publicWorkspace } = await import('../../app/electron/remoteAi.mjs');
    const fromMac = publicWorkspace({ has: true, available: true, folder: '/x', flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's2' }] } });
    const viaMac = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: fromMac, toast: () => {} }));
    assert.match(viaMac, /class="btn primary"[^>]*>확인하기</);
    assert.ok(!viaMac.includes(`>${FLOW_START_TEXT.startButton}<`));
    // 3차 C: 지난 단계의 확인할 것은 [시작]을 숨기지 않고 보조 단추 [확인하기](Mac 과 같은 차례·강조)
    const aside = renderToStaticMarkup(React.createElement(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow: { ...staged, results: [{ id: 'r1', taskId: 9, title: '이전 일', outcome: 'ask', stageId: 's1' }] } }, toast: () => {} }));
    const asideOrder = [`>${FLOW_START_TEXT.startButton}<`, `>${FLOW_START_TEXT.checkButton}<`, `>${FLOW_START_TEXT.noteButton}<`].map((t) => aside.indexOf(t));
    assert.ok(asideOrder.every((i, n) => i >= 0 && (n === 0 || i > asideOrder[n - 1])), `단추 ${asideOrder}`);
    assert.match(aside, /class="btn primary"[^>]*>시작</);
    assert.match(aside, /class="btn"[^>]*>확인하기</);
    // 3차 9: 같은 세션 알림·작업 기억 알림은 한 묶음 안의 낮은 강조 줄(Mac 과 같은 차례), 둘 다 없으면 자리를 차지하지 않음
    const { WorkspaceNotes } = await server.ssrLoadModule('/src/ui/WorkspaceScreen.jsx');
    const both = renderToStaticMarkup(React.createElement(WorkspaceNotes, { remote: {}, roomId: 7, ws: { has: true, sharedNotice: 'members', memoryTaint: 'members' } }));
    assert.equal((both.match(/class="ws-alerts"/g) || []).length, 1, '한 묶음');
    assert.equal((both.match(/class="ws-alert"/g) || []).length, 2, '두 줄');
    assert.ok(both.indexOf(FLOW_START_TEXT.sharedNotice) < both.indexOf(FLOW_START_TEXT.memoryNotice), '같은 세션 알림 → 작업 기억 알림');
    assert.equal(renderToStaticMarkup(React.createElement(WorkspaceNotes, { remote: {}, roomId: 7, ws: { has: true } })), '');
    const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
    assert.doesNotMatch(css, /\.ws-alert \{[^}]*warn-bg/, '주황 상자가 아님');
    // 크기를 세는 중이면 "계산 중"(자리를 비워 두지 않음)
    const chips = renderToStaticMarkup(React.createElement(WorkspaceChips, { ws: { has: true, mode: 'direct', folderLabel: 'shop', platform: 'kiro', bytes: 0, sizing: true } }));
    assert.ok(chips.includes(WS_TEXT.sizing));
    // 알림 글
    const { notifyText } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    assert.equal(notifyText({ kind: 'flow_start', roomId: 7 }), FLOW_START_TEXT.push);
  } finally { await server.close(); }
});
