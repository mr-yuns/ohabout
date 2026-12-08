// 묻기 MCP 서버: 묻기 세션(askTools.mjs)의 ohabout 도구를 MCP 로 내놓아요(DESIGN §4.5·§8).
//   · Claude(네이티브): SDK 의 앱 안 서버(sdkMcpConfig) — 같은 프로세스 안에서 바로 이어요.
//   · Codex·ACP 에이전트: 실행마다 여는 유닉스 소켓(listenAskSocket) — 에이전트는 macOS 에 늘 있는 /usr/bin/nc 로
//     표준 입출력을 그 소켓에 이어요(bridge). 패키지 앱은 Electron 을 Node 로 띄울 수 없어서 따로 돌리는 서버가 없어요.
//     Codex 는 1단계에서 이 연결을 쓰지 않아요(orchestrator.askReady 가 assist:false, CODEX_ASK_ASSIST).
//
// 지키는 것
//   · 도구는 세션의 call 로만 가요. 앱 상태를 바꾸는 도구는 없고, 목록에도 읽기 전용 표시를 달아요.
//   · 소켓은 실행마다 새로 만든 0700 폴더 안에 세션 표 이름으로 두고, 그 소켓은 그 세션에만 닿아요.
//   · 한 실행에 연결은 ASK_TOOL_LIMITS.connections 개까지(동시에도, 합쳐서도). 넘는 연결은 바로 끊어요.
//   · 세션이 끝나면(onClose) 서버를 닫고 붙어 있던 연결을 끊고 폴더째 지워요. 늦게 온 연결은 닿을 곳이 없어요.
import net from 'node:net';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { ASK_TOOL_DEFS, ASK_TOOL_LIMITS, ASK_TOOL_TEXT } from './askTools.mjs';
import { t } from '../core/i18n/index.mjs';

export const NC_BRIDGE = '/usr/bin/nc';

const SOCK_PATH_MAX = 103; // macOS 유닉스 소켓 경로 한도(sun_path 104바이트, 끝의 0 포함)
const READ_BUFFER_MAX = 1 << 20; // 연결 하나가 쌓아 둘 수 있는 읽기 글(도구 인자는 작아요)
const ANNOTATIONS = Object.freeze({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });

/** 세션 하나에 묶인 MCP 서버. 연결(전송)마다 새로 만들어요. */
export function askMcpServer(session) {
  const mcp = new McpServer({ name: 'ohabout', version: '1' }, { capabilities: { tools: {} } });
  const tools = ASK_TOOL_DEFS.map((d) => ({ ...d, annotations: { ...ANNOTATIONS } }));
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));
  mcp.server.setRequestHandler(CallToolRequestSchema, ({ params }) => session.call(params.name, params.arguments ?? {}));
  return mcp;
}

/** Claude SDK 의 mcpServers 에 넣는 앱 안 서버 설정 */
export function sdkMcpConfig(session) {
  return { type: 'sdk', name: 'ohabout', instance: askMcpServer(session), timeout: 30000 };
}

/**
 * 이 실행만 쓰는 유닉스 소켓을 열어요. 세션이 끝나면 저절로 닫고 지워요.
 * → { sockPath, dir, bridge: { command, args }, close(), refused: 한도를 넘어 끊은 연결 수 }
 */
export async function listenAskSocket(session, { root = '/tmp' } = {}) {
  if (session.closed) throw new Error(ASK_TOOL_TEXT.ended);
  const dir = realpathSync(mkdtempSync(join(root, 'oha-')));
  chmodSync(dir, 0o700);
  const sockPath = join(dir, `${session.token}.s`);
  if (sockPath.length > SOCK_PATH_MAX) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(t('ai.ask.sockPathTooLong'));
  }

  const live = new Set();
  let accepted = 0;
  let refused = 0; // 한도를 넘어 끊은 연결 수(진짜 ohabout 호출이 서버에 닿지 못했을 수 있어요)
  let closed = false;
  const server = net.createServer((socket) => {
    socket.on('error', () => { /* 끊긴 연결은 close 에서 정리해요 */ });
    if (closed || session.closed) { socket.destroy(); return; }
    if (accepted >= ASK_TOOL_LIMITS.connections) { refused += 1; socket.destroy(); return; }
    accepted += 1;
    live.add(socket);
    const mcp = askMcpServer(session);
    mcp.server.onclose = () => socket.destroy();
    socket.on('close', () => { live.delete(socket); mcp.close().catch(() => {}); });
    mcp.connect(new StdioServerTransport(socket, socket, { maxBufferSize: READ_BUFFER_MAX })).catch(() => socket.destroy());
  });
  server.maxConnections = ASK_TOOL_LIMITS.connections;
  server.on('drop', () => { refused += 1; }); // 동시에 붙은 연결이 maxConnections 를 넘어 Node 가 끊은 것

  const close = () => {
    if (closed) return;
    closed = true;
    server.close();
    for (const s of live) s.destroy();
    live.clear();
    rmSync(dir, { recursive: true, force: true });
  };

  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(sockPath, () => { server.off('error', reject); resolve(); });
    });
  } catch (e) {
    close();
    throw e;
  }
  server.on('error', () => { /* 듣기 시작한 뒤의 오류는 연결마다 처리해요 */ });
  session.onClose(close); // 그 사이 세션이 끝났으면 바로 닫아요
  return { sockPath, dir, bridge: { command: NC_BRIDGE, args: ['-U', sockPath] }, close, get refused() { return refused; } };
}
