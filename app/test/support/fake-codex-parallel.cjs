// 개인 세션별 프로세스·질문·중지 순서를 기록하는 합성 app-server입니다.
const fs = require('node:fs');
const readline = require('node:readline');

const logFile = process.env.FAKE_CODEX_PARALLEL_LOG;
const write = (event, data = {}) => fs.appendFileSync(logFile, `${JSON.stringify({ event, pid: process.pid, at: Date.now(), ...data })}\n`);
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const reply = (id, result) => out({ id, result });
const rl = readline.createInterface({ input: process.stdin });
let threadNo = 0;
let requestNo = 0;
const threads = new Map();
const requests = new Map();

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && msg.method === undefined && requests.has(msg.id)) {
    requests.get(msg.id)(msg.result);
    requests.delete(msg.id);
    return;
  }
  if (msg.method === 'initialize') return reply(msg.id, { userAgent: 'fake-parallel/1.0.0' });
  if (msg.method === 'initialized') return;
  if (msg.method === 'config/read') return reply(msg.id, { config: {}, origins: {} });
  if (msg.method === 'thread/start') {
    const id = `parallel-${process.pid}-${++threadNo}`;
    threads.set(id, true);
    return reply(msg.id, { thread: { id }, sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request' });
  }
  if (msg.method === 'thread/resume') return reply(msg.id, { thread: { id: msg.params.threadId }, sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request' });
  if (msg.method === 'thread/unsubscribe') return reply(msg.id, {});
  if (msg.method === 'turn/start') {
    const threadId = msg.params.threadId;
    const prompt = msg.params.input?.[0]?.text || '';
    const delay = prompt.includes('PARALLEL-LEFT') ? 500 : 25;
    write('turn-start', { threadId, prompt });
    if (prompt.includes('PARALLEL-COMPACT')) {
      out({ method: 'thread/compacted', params: { threadId: '다른 스레드' } });
      out({ method: 'item/completed', params: { threadId, turnId: 'compact-item', item: { type: 'contextCompaction', id: 'i' } } });
      out({ method: 'thread/compacted', params: { threadId, turnId:'compact-notice' } });
    }
    if (prompt === 'PARALLEL-TURN-IDENTITY' || prompt === 'PARALLEL-TURN-FAIL') {
      const fail = prompt === 'PARALLEL-TURN-FAIL', id = fail ? 'failure-own' : 'identity-own';
      out({ method:'turn/started', params:{threadId:'other-thread',turn:{id:'foreign-turn'}} });
      if (fail) reply(msg.id,{turn:{id}});
      out({ method:'turn/started', params:{threadId,turn:{id}} });
      if (!fail) reply(msg.id,{turn:{id}});
      out({ method:'item/completed',params:{threadId,item:{type:'agentMessage',id:'a',text:'확인'}} });
      out({ method:'turn/completed',params:{threadId,turn:{id,status:fail?'failed':'completed',error:fail?{message:'합성 실패'}:null}} });
      return;
    }
    reply(msg.id, { turn: { id: `turn-${threadId}` } });
    if (prompt.includes('PARALLEL-QUESTION') || prompt === 'PARALLEL-RIGHT-WATCHDOG') {
      const id = ++requestNo;
      new Promise((resolve) => requests.set(id, resolve)).then((answer) => {
        write('question-answer', { threadId, answer });
        write('turn-complete', { threadId, prompt });
        out({ method: 'item/completed', params: { threadId, turnId: `turn-${threadId}`, item: { type: 'agentMessage', id: `message-${threadId}`, text: `완료 ${prompt}` } } });
        out({ method: 'turn/completed', params: { threadId, turn: { id: `turn-${threadId}`, status: 'completed' } } });
      });
      out({ id, method: 'item/tool/requestUserInput', params: { threadId, questions: [{ id: 'order', question: '질문 순서를 골라 주세요.', options: [{ label: '먼저' }, { label: '나중' }] }] } });
      return;
    }
    if (prompt === 'PARALLEL-WATCHDOG') {
      out({ method: 'item/agentMessage/delta', params: { threadId, turnId: `turn-${threadId}`, delta: '시작' } });
      return;
    }
    setTimeout(() => {
      write('turn-complete', { threadId, prompt });
      out({ method: 'item/agentMessage/delta', params: { threadId, turnId: `turn-${threadId}`, delta: `완료 ${prompt}` } });
      out({ method: 'item/completed', params: { threadId, turnId: `turn-${threadId}`, item: { type: 'agentMessage', id: `message-${threadId}`, text: `완료 ${prompt}` } } });
      out({ method: 'turn/completed', params: { threadId, turn: { id: `turn-${threadId}`, status: 'completed' } } });
    }, delay).unref?.();
    return;
  }
  if (msg.method === 'thread/backgroundTerminals/list') {
    const { threadId } = msg.params;
    const data = threads.has(threadId) ? [{ processId: String(process.pid), command: '검증용 터미널' }] : [];
    return reply(msg.id, { data });
  }
  if (msg.method === 'thread/goal/get') {
    const { threadId } = msg.params;
    const goal = threads.has(threadId) ? { objective: '세션 ' + threadId, status: 'active' } : null;
    return reply(msg.id, { goal });
  }
  if (msg.method === 'thread/loaded/list') return reply(msg.id, { data: [...threads.keys()] });
  if (msg.id !== undefined) return reply(msg.id, {});
});

rl.on('close', () => process.exit(0));
