#!/usr/bin/env node
// 시험·화면 확인용 가짜 ACP 에이전트: 표준 입출력으로 JSON-RPC 를 주고받습니다(실제 CLI 를 띄우지 않음).
// 환경 변수: FAKE_ACP_BARE=1 이면 권한 요청에 도구 이름만 보내고, FAKE_ACP_AUTH=1 이면 로그인이 필요하다고 답하고, FAKE_ACP_NO_LOAD=1 이면 지난 대화를 불러오지 못합니다.
// 보낸 말에 "승인"이 있으면 명령 실행 전에 권한을 묻고, "느리게"가 있으면 멈출 때까지 기다립니다.
// FAKE_ACP_SHAPE: 세션 설정의 모양(test/fixtures/acp-shapes.mjs 의 이름: kiro·gemini·opencode2·antigravity·hermes·cline·none). 없으면 옛 models 만.
// "수정 승인"이 있으면 파일 수정(kind edit) 권한을, "비밀 승인"이면 .env 수정 권한을 묻습니다. 받은 요청은 FAKE_ACP_LOG 파일에 한 줄씩 남깁니다.
// FAKE_ACP_MCP=<JSON [{ tool, args, ask? }]>: session/new 의 첫 MCP 서버를 띄워 이어 두고, 차례에서 단계마다 그 ohabout 도구를 불러요
// (tool_call → ask 면 권한 요청 → tools/call → completed). FAKE_ACP_NO_MCP=1 이면 MCP 서버가 든 session/new 를 오류로 답해요.
// FAKE_ACP_CANCEL_ON_REJECT: Grok 처럼(test/fixtures/acp-reads/grok-fetch.json 의 도구 알림·권한 선택지 그대로) 웹 읽기 권한을 묻고, 거절되면 도구를
// failed(_meta.toolNotRun 'rejected')로 끝내고 stopReason 'cancelled' 로 차례를 끝내요. '1' 이면 그 세션의 다음 session/prompt 에는 글로 답하고, 'always' 면 다음에도 똑같이 끝내요.
// 'silent' 면 다음 session/prompt 에 글 없이 end_turn 으로 끝내요. FAKE_ACP_REJECT_TEXT: 거절된 도구 뒤, cancelled 로 끝내기 전에 쓰는 글.
// FAKE_ACP_ONLY_ALLOW=1: 권한 선택지에서 거절(reject_*)을 빼고 보내요(앱이 outcome 'cancelled' 로 답하게).
// FAKE_ACP_STOP=cancelled: FAKE_ACP_PLAIN 등 짧은 흐름을 권한 요청·거절 없이 글도 없이 stopReason 'cancelled' 로 끝내요(에이전트가 스스로 끝냄).
import { createInterface } from 'node:readline';
import { appendFileSync, readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ACP_SHAPES } from './acp-shapes.mjs';

const SHAPE = process.env.FAKE_ACP_SHAPE ? structuredClone(ACP_SHAPES[process.env.FAKE_ACP_SHAPE]) : null;
const log = (o) => { if (process.env.FAKE_ACP_LOG) appendFileSync(process.env.FAKE_ACP_LOG, `${JSON.stringify(o)}\n`); };

const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const update = (sessionId, u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: u } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let seq = 1000;
const pending = new Map();
const ask = (method, params) => new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); send({ jsonrpc: '2.0', id, method, params }); });
const sessions = new Set();
const cancelled = new Set();
const STEP = Number(process.env.FAKE_ACP_STEP_MS || 40);
let mcp = null; // FAKE_ACP_MCP: session/new 에서 이은 MCP 클라이언트(Promise)
const GROK = process.env.FAKE_ACP_CANCEL_ON_REJECT ? JSON.parse(readFileSync(new URL('./acp-reads/grok-fetch.json', import.meta.url), 'utf8')) : null;
const rejectedOnce = new Set(); // FAKE_ACP_CANCEL_ON_REJECT: 거절 뒤 cancelled 로 끝낸 세션

/** session/new 의 stdio MCP 서버 하나를 띄워 initialize·notifications/initialized 까지 해요(Client.connect). */
async function connectMcp(server) {
  const env = Array.isArray(server.env) && server.env.length ? Object.fromEntries(server.env.map((e) => [e.name, e.value])) : undefined;
  const client = new Client({ name: 'fake-acp', version: '1' });
  await client.connect(new StdioClientTransport({ command: server.command, args: server.args || [], ...(env ? { env } : {}) }));
  return client;
}

/** FAKE_ACP_MCP 의 단계마다 ohabout 도구를 불러요. 실제 에이전트처럼 도구 알림을 보낸 뒤 MCP 로 부르고, 끝을 알려요. */
async function mcpTurn(id, sessionId) {
  const client = await mcp;
  let n = 0;
  for (const step of JSON.parse(process.env.FAKE_ACP_MCP)) {
    const callId = `m${++n}`;
    const title = `ohabout: ${step.tool}`;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title, kind: 'other', status: 'pending', rawInput: step.args });
    if (step.ask) {
      const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: callId, title, kind: 'other' }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
      log({ mcpAskAnswer: r?.outcome });
      if (r?.outcome?.optionId !== 'yes') { update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'failed' }); continue; }
    }
    const out = await client.callTool({ name: step.tool, arguments: step.args || {} });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: (out.content || []).filter((c) => c.type === 'text').map((c) => ({ type: 'content', content: { type: 'text', text: c.text } })) });
  }
  await client.close().catch(() => {});
  update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '카드를 올렸어요.' } });
  send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
}

async function prompt(id, { sessionId, prompt: blocks }) {
  const text = (blocks || []).map((b) => b.text || '').join('');
  if (mcp) return mcpTurn(id, sessionId);
  if (GROK) {
    if (process.env.FAKE_ACP_CANCEL_ON_REJECT === 'silent' && rejectedOnce.has(sessionId)) return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    if (process.env.FAKE_ACP_CANCEL_ON_REJECT !== 'always' && rejectedOnce.has(sessionId)) {
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '읽은 것만으로 답을 끝냈어요.' } });
      return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }
    const [call, more, rejected] = GROK.toolUpdates;
    update(sessionId, call);
    update(sessionId, more);
    const req = GROK.permissionRequests[0];
    const options = process.env.FAKE_ACP_ONLY_ALLOW ? req.options.filter((o) => o.kind.startsWith('allow')) : req.options;
    const r = await ask('session/request_permission', { sessionId, toolCall: req.toolCall, options });
    log({ cancelOnRejectAnswer: r?.outcome });
    const picked = req.options.find((o) => o.optionId === r?.outcome?.optionId);
    if (String(picked?.kind || '').startsWith('allow')) {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '# Example Domain' } }] });
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '읽고 답했어요.' } });
      return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }
    update(sessionId, rejected);
    if (process.env.FAKE_ACP_REJECT_TEXT) update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: process.env.FAKE_ACP_REJECT_TEXT } });
    rejectedOnce.add(sessionId);
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } });
  }
  // FAKE_ACP_PLAIN=1: 도구 없이 글만 답함. FAKE_ACP_AUTO_TOOL=<kind>: 권한 요청 없이 그 종류의 도구를 바로 돌림(in_progress → completed).
  // FAKE_ACP_ASK_TOOL=<kind>: 그 도구를 돌리기 전에 권한을 묻고, 거절되면 failed 로 끝냄. 셋 다 도구 시험(noTools·toolWatch)용 짧은 흐름이에요.
  // FAKE_ACP_STEPS=<JSON 배열>: 도구 알림을 그대로 보냄(__sid 가 있으면 그 세션 번호로, 없으면 이 세션). FAKE_ACP_TEXT: 마지막 답 글.
  if (process.env.FAKE_ACP_STEPS) {
    for (const u of JSON.parse(process.env.FAKE_ACP_STEPS)) { const { __sid: sid, ...rest } = u; update(sid || sessionId, rest); await wait(20); }
    if (process.env.FAKE_ACP_HOLD_MS) await wait(Number(process.env.FAKE_ACP_HOLD_MS)); // 알림 뒤 얼마 더 기다렸다가 답함(유예 시험)
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: process.env.FAKE_ACP_TEXT || '도구 없이 답했어요.' } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (process.env.FAKE_ACP_PLAIN || process.env.FAKE_ACP_AUTO_TOOL || process.env.FAKE_ACP_ASK_TOOL || process.env.FAKE_ACP_ASK_CALL) {
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'k0', title: 'Thinking', kind: 'think', status: 'completed' });
    const auto = process.env.FAKE_ACP_AUTO_TOOL;
    const asking = process.env.FAKE_ACP_ASK_TOOL;
    if (auto) {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Fetch page', kind: auto, status: 'in_progress', rawInput: { url: 'https://example.com' } });
      await wait(STEP);
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: { text: 'ok' } });
    }
    if (asking) {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't2', title: 'Fetch page', kind: asking, status: 'pending', rawInput: { url: 'https://example.com' } });
      const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 't2', title: 'Fetch page', kind: asking }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
      log({ askToolAnswer: r?.outcome });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't2', status: 'failed' });
    }
    if (process.env.FAKE_ACP_ASK_CALL) {
      // FAKE_ACP_ASK_CALL=<JSON { call, ask? }>: call 모양의 도구를 pending 으로 알리고, call 에 ask 를 덮은 toolCall 로 권한을 물어요. 허용이면 completed, 아니면 failed.
      const { call, ask: over = {} } = JSON.parse(process.env.FAKE_ACP_ASK_CALL);
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 't3', status: 'pending', ...call });
      const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 't3', ...call, ...over }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
      log({ askCallAnswer: r?.outcome });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 't3', status: r?.outcome?.optionId === 'yes' ? 'completed' : 'failed' });
    }
    if (process.env.FAKE_ACP_STOP === 'cancelled') return send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } }); // 글 없이 스스로 끝냄
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '도구 없이 답했어요.' } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '요청을 확인하고 ' } });
  await wait(STEP);
  update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '파일을 먼저 읽을게요.' } });
  update(sessionId, { sessionUpdate: 'plan', entries: [{ content: '파일 읽기', priority: 'high', status: 'completed' }, { content: '고치기', priority: 'high', status: 'in_progress' }] });
  update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '먼저 파일을 살펴볼게요.' } });
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'r1', title: 'Read src/app.js', kind: 'read', status: 'pending', locations: [{ path: `${process.cwd()}/src/app.js` }] });
  await wait(STEP);
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'r1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'const a = 1;' } }] });
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'npm test', kind: 'execute', status: 'pending', rawInput: { command: 'npm test' } });
  if (/모드 바꾸기/.test(text)) {
    // 계획을 마치고 모드를 바꾸겠다고 묻기(Kiro·Claude ACP 의 switch_mode). 허용하면 모드를 바꾸고 알립니다.
    const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'm1', title: 'Exit plan mode', kind: 'switch_mode' }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] });
    if (r?.outcome?.optionId === 'yes' && SHAPE?.configOptions) {
      const m = SHAPE.configOptions.find((c) => c.category === 'mode');
      m.currentValue = 'vibe';
      update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: 'vibe' });
    }
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `모드 답: ${r?.outcome?.optionId}` } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/스스로 자동/.test(text) && SHAPE?.configOptions) {
    // 차례 도중에 에이전트가 스스로 묻지 않는 값(Autopilot 등)으로 바꿨다고 알림(3a-2 시험). 멈춤(session/cancel)을 기다려요.
    const c = SHAPE.configOptions.find((x) => x.id === 'autopilot') || SHAPE.configOptions.find((x) => x.category === 'mode');
    c.currentValue = c.id === 'autopilot' ? 'on' : 'yolo';
    update(sessionId, { sessionUpdate: 'config_option_update', configOptions: SHAPE.configOptions });
    for (let i = 0; i < 200 && !cancelled.has(sessionId); i++) await wait(20);
    if (cancelled.has(sessionId)) { cancelled.delete(sessionId); return send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } }); }
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '자동으로 끝까지 했어요.' } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/멈춤 무시/.test(text) && SHAPE?.configOptions) {
    // 취소를 무시하고 계속 도는 에이전트(3a-2 3차 시험): 스스로 묻지 않는 값으로 바꾼 뒤 session/cancel 이 와도 권한을 물으며 계속 돌아요.
    const c = SHAPE.configOptions.find((x) => x.id === 'autopilot') || SHAPE.configOptions.find((x) => x.category === 'mode');
    c.currentValue = c.id === 'autopilot' ? 'on' : 'yolo';
    update(sessionId, { sessionUpdate: 'config_option_update', configOptions: SHAPE.configOptions });
    await wait(50);
    const path = `${process.cwd()}/src/app.js`;
    const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'w9', title: 'Write', kind: 'edit', locations: [{ path }] }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    log({ ignoreCancelAnswer: r?.outcome });
    for (;;) await wait(100); // 끝내지 않음
  }
  if (/입력 요청/.test(text)) {
    // ACP 입력 요청(elicitation/create, 폼): 하나 고르기·여러 개 고르기·글 칸
    const r = await ask('elicitation/create', { sessionId, mode: 'form', message: '배포 방식을 정해 주세요.', requestedSchema: { type: 'object', required: ['how'], properties: {
      how: { type: 'string', title: '방식', oneOf: [{ const: 'now', title: '지금 배포' }, { const: 'later', title: '나중에' }] },
      envs: { type: 'array', title: '환경', items: { type: 'string', enum: ['dev', 'stg'] } },
      memo: { type: 'string', title: '메모' } } } });
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `입력 답: ${r?.action} ${JSON.stringify(r?.content || {})}` } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/수정 승인|비밀 승인/.test(text)) {
    const path = /비밀/.test(text) ? `${process.cwd()}/.env` : `${process.cwd()}/src/app.js`;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'w1', title: 'Write', kind: 'edit', status: 'pending', locations: [{ path }] });
    const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'w1', title: 'Write', kind: 'edit', locations: [{ path }] }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `수정 답: ${r?.outcome?.optionId || r?.outcome?.outcome}` } });
    return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
  }
  if (/승인/.test(text)) {
    // FAKE_ACP_BARE=1: Kiro 처럼 권한 요청에 이름만 보냄(kind·rawInput 은 앞선 tool_call 에만 있음)
    const call = process.env.FAKE_ACP_BARE ? { toolCallId: 'c1', title: 'npm test' } : { toolCallId: 'c1', title: 'npm test', kind: 'execute', rawInput: { command: 'npm test' } };
    const r = await ask('session/request_permission', { sessionId, toolCall: call, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] });
    const ok = r?.outcome?.outcome === 'selected' && r.outcome.optionId !== 'no';
    if (!ok) {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed' });
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `거절해서 실행하지 않았어요(${r?.outcome?.optionId || r?.outcome?.outcome}).` } });
      return send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
    }
  }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress', content: [{ type: 'content', content: { type: 'text', text: 'PASS 3\n' } }] });
  if (/느리게/.test(text)) {
    for (let i = 0; i < 200 && !cancelled.has(sessionId); i++) await wait(20);
    if (cancelled.has(sessionId)) { cancelled.delete(sessionId); return send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } }); }
  }
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'PASS 3\nPASS 42 tests\n' } }] });
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'e1', title: 'Edit src/app.js', kind: 'edit', status: 'pending', locations: [{ path: `${process.cwd()}/src/app.js` }] });
  update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed', content: [{ type: 'diff', path: `${process.cwd()}/src/app.js`, oldText: 'const a = 1;', newText: 'const a = 2;\nexport default a;' }] });
  update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'e2', title: 'Write src/new.js', kind: 'edit', status: 'completed', content: [{ type: 'diff', path: `${process.cwd()}/src/new.js`, oldText: null, newText: 'export const n = 1;' }] });
  update(sessionId, { sessionUpdate: 'usage_update', used: 52000, size: 200000 });
  update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '`src/app.js` 를 고치고 ' } });
  update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `\`src/new.js\` 를 만들었어요. (받은 말: ${text})` } });
  send({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) { pending.get(m.id)?.(m.result); pending.delete(m.id); return; }
  const { id, method, params = {} } = m;
  log({ method, params });
  if (method === 'initialize') { log({ method, clientCapabilities: params.clientCapabilities }); return send({ jsonrpc: '2.0', id, result: { protocolVersion: 1, agentCapabilities: { loadSession: !process.env.FAKE_ACP_NO_LOAD, promptCapabilities: { image: true }, sessionCapabilities: { ...(process.env.FAKE_ACP_NO_LIST ? {} : { list: {} }), close: {} } }, authMethods: [{ id: 'cli', name: 'CLI 로그인', description: '' }] } }); }
  if (method === 'session/close') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'session/set_config_option') {
    // 표준: 바꾼 뒤의 설정 전체를 돌려줍니다. 모델을 바꾸면 생각 수준의 고를 것이 줄어드는 것처럼(종속 설정) 바꿔 봅니다.
    const c = SHAPE?.configOptions?.find((x) => x.id === params.configId);
    if (!c || !(c.options || []).flatMap((o) => o.options || [o]).some((o) => o.value === params.value)) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'bad value' } });
    c.currentValue = params.value;
    if (c.category === 'model' && params.value === 'small') for (const x of SHAPE.configOptions) if (x.category === 'thought_level') x.options = x.options.slice(0, 1);
    if (c.category === 'mode') update(params.sessionId, { sessionUpdate: 'current_mode_update', currentModeId: params.value });
    return send({ jsonrpc: '2.0', id, result: { configOptions: SHAPE.configOptions } });
  }
  if (method === 'session/set_mode') {
    if (!SHAPE?.modes?.availableModes?.some((x) => x.id === params.modeId)) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'bad mode' } });
    SHAPE.modes.currentModeId = params.modeId;
    return send({ jsonrpc: '2.0', id, result: {} });
  }
  if (method === 'authenticate') return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Authentication required' } });
  if (method === 'session/new') {
    if (process.env.FAKE_ACP_AUTH) return send({ jsonrpc: '2.0', id, error: { code: -32000, message: 'Authentication required' } });
    const servers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
    if (process.env.FAKE_ACP_NO_MCP && servers.length) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: 'mcpServers not supported' } });
    if (process.env.FAKE_ACP_MCP && servers.length) { mcp = connectMcp(servers[0]); mcp.catch(() => {}); }
    const sid = `fake-acp-${Date.now()}-${sessions.size + 1}`;
    sessions.add(sid);
    const opts = SHAPE ? { ...(SHAPE.configOptions ? { configOptions: SHAPE.configOptions } : {}), ...(SHAPE.modes ? { modes: SHAPE.modes } : {}), ...(SHAPE.models ? { models: SHAPE.models } : {}) }
      : { models: { availableModels: [{ modelId: 'fast', name: 'Fast' }, { modelId: 'smart', name: 'Smart' }], currentModelId: 'fast' } };
    send({ jsonrpc: '2.0', id, result: { sessionId: sid, ...opts } });
    // Kiro 처럼: 모델은 응답 뒤의 config_option_update 로 줌
    if (SHAPE?.late) setTimeout(() => { SHAPE.configOptions = SHAPE.late; update(sid, { sessionUpdate: 'config_option_update', configOptions: SHAPE.late }); }, 80);
    // FAKE_ACP_ASK_ON_NEW=1: 세션을 열자마자 권한을 묻고 답을 기록(목록 미리 받기가 모두 거절하는지 보려고)
    if (process.env.FAKE_ACP_ASK_ON_NEW) ask('session/request_permission', { sessionId: sid, toolCall: { toolCallId: 'n1', title: 'Read ~/.ssh', kind: 'read' }, options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }] }).then((r) => log({ answered: r }));
    return;
  }
  if (method === 'session/list') {
    // 다른 곳(이 CLI 자체)에서 시작한 대화 두 개
    return send({ jsonrpc: '2.0', id, result: { sessions: [{ sessionId: 'outside-1', cwd: process.cwd(), title: '결제 모듈 정리', updatedAt: '2026-11-28T10:00:00Z' }, { sessionId: 'outside-2', cwd: process.cwd(), title: '로그인 화면', updatedAt: '2026-11-29T09:00:00Z' }] } });
  }
  if (method === 'session/load') {
    // 지난 대화를 다시 보냄: 내 말 → 생각·도구·답
    update(params.sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: '지난 질문이에요' } });
    update(params.sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '지난 생각' } });
    update(params.sessionId, { sessionUpdate: 'tool_call', toolCallId: 'old-r1', title: 'Read a.js', kind: 'read', status: 'completed', locations: [{ path: `${process.cwd()}/a.js` }] });
    update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '지난 대화 다시 보냄' } });
    sessions.add(params.sessionId);
    return send({ jsonrpc: '2.0', id, result: {} });
  }
  if (method === 'session/set_model') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'session/prompt') return void prompt(id, params);
  if (method === 'session/cancel') { cancelled.add(params.sessionId); return; }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `no ${method}` } });
});
