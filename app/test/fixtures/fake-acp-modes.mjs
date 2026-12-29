// 모드만 흉내 내는 가짜 ACP 에이전트. 때를 재지 않고, 보낸 말의 "차례:[…]"대로 한 걸음씩 가요.
// { ask } 모드 바꾸기 허용을 물음 · { set } 스스로 그 모드로 바꾸고 알림 · { say } 글 · { sets: n } 모드 요청이 모두 n 개 올 때까지 기다림 · { hold } 멈추라고 할 때까지 기다림
// FAKE_MODES: 모드 목록(쉼표, 첫째가 처음 모드). FAKE_ONLY=modes|config|both: 설정을 알리는 모양(Cursor·Gemini | Copilot | Kiro)
// FAKE_SETS: ok 바로 · late 시험이 late/answer 를 보낼 때(차례가 끝난 뒤) 바꾸고 답함 · refuse 거절 · refuse-busy 도는 동안만 거절
import { createInterface } from 'node:readline';

const { FAKE_ONLY: only = 'both', FAKE_SETS: sets = 'ok' } = process.env;
const list = process.env.FAKE_MODES.split(',');
let mode = list[0], model = 'small', busy = false, answering = false, asked = 0, stopped = false, seq = 1000;
let wake = () => {};
const later = [], pending = new Map();
const send = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
const update = (sessionId, u) => send({ method: 'session/update', params: { sessionId, update: u } });
const select = (id, currentValue, values) => ({ type: 'select', id, name: id, category: id, currentValue, options: values.map((value) => ({ value, name: value })) });
const config = () => [select('mode', mode, list), select('model', model, ['small', 'big'])];
const settings = () => ({ ...(only !== 'config' ? { modes: { currentModeId: mode, availableModes: list.map((id) => ({ id, name: id })) } } : {}), ...(only !== 'modes' ? { configOptions: config() } : {}) });
const turnTo = (sessionId, next) => {
  mode = next;
  update(sessionId, only === 'config' ? { sessionUpdate: 'config_option_update', configOptions: config() } : { sessionUpdate: 'current_mode_update', currentModeId: mode });
};
const until = async (ok) => { while (!ok()) await new Promise((r) => { wake = r; }); };

async function prompt(id, { sessionId, prompt: blocks }) {
  busy = true;
  stopped = false;
  for (const step of JSON.parse(/차례:(\[.*\])/.exec(blocks.map((b) => b.text || '').join(''))[1])) {
    if (step.ask) await new Promise((done) => {
      pending.set(++seq, done);
      send({ id: seq, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId: `m${seq}`, title: 'Exit plan mode', kind: 'switch_mode' }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }, { optionId: 'no', name: 'No', kind: 'reject_once' }] } });
    });
    if (step.set) turnTo(sessionId, step.set);
    if (step.say) update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: step.say } });
    if (step.sets) await until(() => asked >= step.sets);
    if (step.hold) await until(() => stopped);
  }
  busy = false;
  send({ id, result: { stopReason: stopped ? 'cancelled' : 'end_turn' } });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params = {}, result } = JSON.parse(line);
  const ok = (r) => send({ id, result: r });
  if (!method) { pending.get(id)?.(result); pending.delete(id); return; }
  if (method === 'initialize') ok({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] });
  else if (method === 'session/new' || method === 'session/load') ok({ sessionId: params.sessionId || `modes-${process.pid}`, ...settings() });
  else if (method === 'session/set_config_option' && params.configId === 'model') { model = params.value; ok({ configOptions: config() }); }
  else if (method === 'session/set_mode' || method === 'session/set_config_option') {
    asked += 1;
    const run = () => { turnTo(params.sessionId, params.modeId || params.value); ok(method === 'session/set_mode' ? {} : { configOptions: config() }); };
    if (sets === 'refuse' || (sets === 'refuse-busy' && busy)) send({ id, error: { code: -32603, message: 'not now' } });
    else if (sets === 'late' && !answering) later.push(run);
    else run();
    wake();
  } else if (method === 'session/prompt') prompt(id, params);
  else if (method === 'late/answer') { answering = true; for (const run of later.splice(0)) run(); }
  else if (method === 'session/cancel') { stopped = true; wake(); }
  else if (id !== undefined) ok({});
});
