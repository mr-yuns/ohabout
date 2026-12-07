// 묻기 MCP 서버(askMcp.mjs): 묻기 세션의 도구를 MCP 로 내놓는 두 길 — Claude SDK 의 앱 안 서버(sdkMcpConfig)와
// 실행마다 여는 유닉스 소켓(/usr/bin/nc -U 로 잇는 다리) — 을 고정해요. 도구는 읽기 전용 표시로만 나가고,
// 소켓은 0700 폴더 안에서 세션 표로 이름 짓고, 한 실행에 연결 2개까지, 세션이 끝나면 소켓·폴더를 지우고 붙은 연결도 끊어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ASK_TOOL_NAMES, ASK_TOOL_TEXT, createAskSession } from '../electron/askTools.mjs';
import { NC_BRIDGE, askMcpServer, listenAskSocket, sdkMcpConfig } from '../electron/askMcp.mjs';
import { fakeDeps } from './support/askWorld.mjs';

const SOCK_RE = /^\/private\/tmp\/oha-[A-Za-z0-9]{6}\/[0-9a-f]{48}\.s$/;
const connectOnce = (p) => new Promise((res, rej) => { const c = net.connect(p); c.on('connect', () => { c.destroy(); res(); }); c.on('error', rej); });
const closedBy = (c) => new Promise((r) => c.on('close', r));
const ncClient = async (sock) => {
  const client = new Client({ name: 't', version: '1' });
  await client.connect(new StdioClientTransport(sock.bridge));
  return client;
};

test('MCP 서버: 도구 11개를 읽기 전용 표시로 내놓고, 부르면 그 세션의 call 로', async () => {
  const s = createAskSession({ deps: fakeDeps() });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await askMcpServer(s).connect(st);
  const client = new Client({ name: 't', version: '1' });
  await client.connect(ct);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((x) => x.name), ASK_TOOL_NAMES);
  assert.ok(tools.every((x) => x.annotations?.readOnlyHint === true && x.annotations?.destructiveHint === false && x.annotations?.openWorldHint === false));
  assert.ok(tools.every((x) => x.inputSchema?.type === 'object'));
  const r = await client.callTool({ name: 'propose', arguments: { action: 'notify.dnd', args: { on: true } } });
  assert.equal(r.content[0].text, '카드를 보여 줬어요. 사용자가 누르면 실행돼요.');
  assert.equal(s.cards.length, 1);
  assert.equal(s.ledger.count('propose'), 1);
  s.close();
  const late = await client.callTool({ name: 'list_actions', arguments: {} });
  assert.equal(late.isError, true);
  assert.equal(late.content[0].text, ASK_TOOL_TEXT.ended, '세션이 끝나면 MCP 로 온 늦은 호출도 거절해요');
  await client.close();
});

test('sdkMcpConfig: Claude SDK 의 앱 안 서버 모양', () => {
  const s = createAskSession({ deps: fakeDeps() });
  const c = sdkMcpConfig(s);
  assert.equal(c.type, 'sdk'); assert.equal(c.name, 'ohabout'); assert.equal(c.timeout, 30000);
  assert.ok(c.instance instanceof McpServer);
  s.close();
});

test('소켓 다리: /usr/bin/nc 로 이어 부르고, 다른 표·닫은 뒤에는 닿지 않아요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const s = createAskSession({ deps: fakeDeps() });
  const sock = await listenAskSocket(s);
  assert.ok(sock.sockPath.length <= 103);
  assert.match(sock.sockPath, SOCK_RE);
  assert.equal(statSync(sock.dir).mode & 0o777, 0o700);
  assert.deepEqual(sock.bridge, { command: '/usr/bin/nc', args: ['-U', sock.sockPath] });
  const client = await ncClient(sock);
  assert.match((await client.callTool({ name: 'list_actions', arguments: {} })).content[0].text, /notify\.dnd/);
  await client.close();
  await assert.rejects(connectOnce(join(sock.dir, `${'0'.repeat(48)}.s`)), /ENOENT/);
  s.close();
  assert.equal(existsSync(sock.dir), false, '세션을 닫으면 소켓 폴더도 지워요');
  await assert.rejects(connectOnce(sock.sockPath), /ENOENT/);
});

test('소켓: 한 실행에 연결은 2개까지', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const s = createAskSession({ deps: fakeDeps() });
  const sock = await listenAskSocket(s);
  const held = [net.connect(sock.sockPath), net.connect(sock.sockPath)];
  await Promise.all(held.map((c) => new Promise((r) => c.on('connect', r))));
  const third = net.connect(sock.sockPath);
  await closedBy(third);
  held.forEach((c) => c.destroy());
  await Promise.all(held.map(closedBy));
  const fourth = net.connect(sock.sockPath);
  await closedBy(fourth); // 앞의 둘이 끊겨도 이 실행에서는 더 붙지 않아요
  assert.equal(sock.refused, 2, '한도를 넘어 끊은 연결을 세요(동시에 넘은 것·합쳐서 넘은 것)');
  s.close();
});

test('소켓: 세션이 끝나면 붙어 있던 연결도 끊고, close() 는 여러 번 불러도 돼요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const s = createAskSession({ deps: fakeDeps() });
  const sock = await listenAskSocket(s);
  const c = net.connect(sock.sockPath);
  await new Promise((r) => c.on('connect', r));
  const gone = closedBy(c);
  s.close();
  await gone;
  sock.close(); sock.close();
  assert.equal(existsSync(sock.dir), false);
});

test('소켓: 한 실행의 소켓은 그 실행의 세션에만 닿아요', async (t) => {
  if (!existsSync(NC_BRIDGE)) return t.skip('nc 가 없어요');
  const a = createAskSession({ deps: fakeDeps() });
  const b = createAskSession({ deps: fakeDeps() });
  const sa = await listenAskSocket(a);
  const sb = await listenAskSocket(b);
  assert.notEqual(sa.dir, sb.dir);
  assert.ok(sa.sockPath.endsWith(`/${a.token}.s`) && sb.sockPath.endsWith(`/${b.token}.s`));
  const client = await ncClient(sa);
  await client.callTool({ name: 'propose', arguments: { action: 'notify.dnd', args: { on: true } } });
  await client.close();
  assert.equal(a.cards.length, 1);
  assert.equal(b.cards.length, 0);
  assert.equal(b.ledger.count(), 0);
  a.close();
  assert.equal(existsSync(sa.dir), false);
  assert.equal(existsSync(sb.dir), true, '다른 실행의 소켓은 그대로예요');
  b.close();
  assert.equal(existsSync(sb.dir), false);
});

test('소켓: 끝난 세션에는 열지 않고, 경로가 길면 폴더를 남기지 않고 거절해요', async (t) => {
  const done = createAskSession({ deps: fakeDeps() });
  done.close();
  await assert.rejects(listenAskSocket(done), { message: ASK_TOOL_TEXT.ended });
  const s = createAskSession({ deps: fakeDeps() });
  const root = mkdtempSync(join('/tmp', `oha-long-${'x'.repeat(60)}-`));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await assert.rejects(listenAskSocket(s, { root }), { message: '연결 경로가 너무 길어요.' });
  assert.deepEqual(readdirSync(root), [], '만든 폴더는 지워요');
  s.close();
});
