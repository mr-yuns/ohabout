// 목록·기록·차례를 주다 꺼지거나 거절하는 가짜 ACP 에이전트. MODE: crash(스택을 남기고 죽음) · refuse(오류로 답함). LAST: 죽기 전에 남길 글
import { createInterface } from 'node:readline';
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const STACK = 'Error: boom\n    at Readable.push (node:internal/streams/readable:406:5)\n    at Pipe.onStreamRead (node:internal/stream_base_commons:191:23)\n\nNode.js v24.23.0\n';
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } }, authMethods: [] } });
  if (m.method === 'session/new') return send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's' } });
  if (!['session/list', 'session/load', 'session/prompt'].includes(m.method)) { if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} }); return undefined; }
  return process.stderr.write(process.env.LAST ? `${process.env.LAST}\n` : STACK, () => {
    if (process.env.MODE === 'crash') process.exit(1);
    setTimeout(() => send({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: m.method === 'session/list' ? 'list failed' : 'load failed' } }), 30);
  });
});
