// 보조 에이전트를 돌리다 이상하게 끝나는 가짜 ACP 에이전트. MODE: crash(프로세스가 죽음) · error(차례가 오류로 끝남) · ok(그냥 끝남) · wait(멈추라고 할 때까지 돎)
import { createInterface } from 'node:readline';
const send = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
let turn = null;
createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
  else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's' } });
  else if (m.method === 'session/cancel') { if (turn !== null) send({ jsonrpc: '2.0', id: turn, result: { stopReason: 'cancelled' } }); turn = null; }
  else if (m.method === 'session/prompt') {
    turn = m.id;
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'subagent_update', sessionId: 'kid', title: '시험 조사', state: { state: 'running' } } } });
    setTimeout(() => {
      if (process.env.MODE === 'crash') process.exit(1);
      if (process.env.MODE === 'error') send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'server overloaded' } });
      if (process.env.MODE === 'ok') send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
    }, 80);
  } else if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} });
});
