// AI 를 부르는 자리마다 멈춤 신호를 받고, 보내기 허용을 거두거나 연결을 끊으면 바로 멈추는지. 부르는 자리를 새로 더하면 아래 표에 적어야 이 시험이 지나가요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parse } = createRequire(import.meta.url)('@babel/parser');
const root = new URL('../electron/', import.meta.url);
const CALLS = new Set(['runAi', 'runAsk', 'runAskAssist', 'runAcpWithAskTools', 'execute', 'relayToChannel', 'isolationProbe', 'askToolProbe', 'askMcpProbe']);
const ENGINES = new Set(['claude', 'codex', 'acp', 'codexSide', 'claudeSide', 'codexShell']);

const REGISTERS = /\bwhile(?:Sending|Working)\(/; // 보내는 동안 적어 두면 거두거나 끊을 때 멈춰요(orchestrator.whileSending)

// 부르는 함수가 스스로 적지 않는 자리: [누가 멈추는지, '파일 함수 부르는 것'들]
const ELSEWHERE = [
  ['runAi·relayToChannel·reviseDirection·묻기 시작(startAskRun)이 적거나 멈춰요. 부르는 쪽은 줄에 선 일의 멈춤만 넘겨요', `
    flowRunner.mjs/runReview/o.runAi flowRunner.mjs/ensureBrief/o.runAi flowRunner.mjs/runPlan/o.runAi×2 flowRunner.mjs/runWork/o.runAi
    flowRunner.mjs/settle/o.relayToChannel×2 flowRunner.mjs/resolvePlan/o.relayToChannel
    orchestrator.mjs/handoffTurn/this.runAi orchestrator.mjs/investigate/this.runAi orchestrator.mjs/chat/this.runAi orchestrator.mjs/liveTurn/this.runAi
    orchestrator.mjs/resumeAfterLimit/this.runAi orchestrator.mjs/rewrite/this.runAi
    orchestrator.mjs/investigate/this.relayToChannel orchestrator.mjs/postHandoffResult/this.relayToChannel orchestrator.mjs/share/this.relayToChannel`],
  ['AI에게 묻기: 첫 안내의 동의가 없어지거나 연결을 끊으면 main.mjs 가 askRuns 의 신호로 멈춰요(다시 쓰기는 reviseDirection 이 적음)', `
    main.mjs/startAsk/orchestrator.runAskAssist
    orchestrator.mjs/runAcpWithAskTools/this.runners.acp orchestrator.mjs/runAsk/this.runners.acp orchestrator.mjs/runAsk/this.runners[platform]
    orchestrator.mjs/runAskAssist/this.runAsk orchestrator.mjs/runAskAssist/this.runAcpWithAskTools orchestrator.mjs/runAskAssist/this.runners.codex
    orchestrator.mjs/runAskAssist/this.runners.claude`],
  ['안전 실행 확인: 정해 둔 시험 글만 보내고 사용자의 글은 싣지 않아요', `
    main.mjs//orchestrator.isolationProbe main.mjs//orchestrator.askToolProbe main.mjs//orchestrator.askMcpProbe
    orchestrator.mjs/isolationProbe/this.runners.acp orchestrator.mjs/isolationProbe/this.runners[platform] orchestrator.mjs/askToolProbe/this.runners.acp
    orchestrator.mjs/askMcpProbe/this.runAcpWithAskTools`],
  ['내가 친 명령을 이 Mac 에서 돌려요. 연결을 끊으면 작업째 멈춰요', `
    orchestrator.mjs/shell/this.runners.codexShell`],
  ['서비스 봇: 허용을 거두거나 연결을 끊으면 무엇이 시작했든(글·웹훅·메일·예약·둘러보기·기억 정리) runner.mjs 의 withdraw·disconnect 가 일의 신호로 멈추고, 시작하기 전에도 #checkOff 로 봐요', `
    serviceBots/execute.mjs/createExecute/runners.acp×2 serviceBots/runner.mjs/lookAround/this.execute serviceBots/runner.mjs/upkeep/this.execute
    serviceBots/runner.mjs/turns/this.execute`],
].flatMap(([, list]) => list.trim().split(/\s+/));

// 부르는 함수가 whileSending·whileWorking 으로 스스로 적는 자리. 하나를 더할 때는 그 안에서 부르는지 보고 여기에 적어요
const REGISTERED = `
  flowRunner.mjs/reviseDirection/o.runAsk
  orchestrator.mjs/answerMention/this.runAi orchestrator.mjs/gameJob/this.runners.acp orchestrator.mjs/gameJob/this.runners[kind]
  orchestrator.mjs/relayToChannel/this.runAi orchestrator.mjs/runAi/this.runners.acp orchestrator.mjs/runAi/this.runners.claude orchestrator.mjs/runAi/this.runners.codex
  orchestrator.mjs/sessionStarted/this.runners.codex orchestrator.mjs/side/this.runners.claudeSide orchestrator.mjs/side/this.runners.codexSide
  orchestrator.mjs/summarize/this.runAi
  soloRunner.mjs/run/o.runners.acp soloRunner.mjs/run/o.runners.claude soloRunner.mjs/run/o.runners.codex`.trim().split(/\s+/);

// 멈춤 신호를 부르는 글에 바로 쓰지 않는 자리: 넘기는 값에 신호가 들어 있거나(…base·options), 부른 것이 스스로 멈춰요(relayToChannel)
const NO_SIGNAL = `
  flowRunner.mjs/runPlan/o.runAi×2 flowRunner.mjs/resolvePlan/o.relayToChannel main.mjs//orchestrator.isolationProbe main.mjs//orchestrator.askToolProbe
  main.mjs//orchestrator.askMcpProbe main.mjs/startAsk/orchestrator.runAskAssist orchestrator.mjs/postHandoffResult/this.relayToChannel
  orchestrator.mjs/runAskAssist/this.runners.codex orchestrator.mjs/runAskAssist/this.runners.claude orchestrator.mjs/share/this.relayToChannel`.trim().split(/\s+/);

function calls(file) {
  const code = readFileSync(new URL(file, root), 'utf8');
  const out = [];
  const walk = (node, method) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const x of node) walk(x, method); return; }
    if (['ClassMethod', 'ClassPrivateMethod', 'FunctionDeclaration', 'ObjectMethod'].includes(node.type)) method = { name: node.key?.name || node.key?.id?.name || node.id?.name, body: code.slice(node.start, node.end) };
    if (node.type === 'CallExpression') {
      const c = node.callee;
      const engine = c.type === 'MemberExpression' && (c.object.name === 'runners' || c.object.property?.name === 'runners') && (c.computed || ENGINES.has(c.property.name));
      if (engine || CALLS.has(c.property?.name || c.name)) out.push({ line: node.loc.start.line, name: code.slice(c.start, c.end), method, args: node.arguments.map((a) => code.slice(a.start, a.end)).join(', ') });
    }
    for (const k of Object.keys(node)) if (!['loc', 'start', 'end', 'type'].includes(k)) walk(node[k], method);
  };
  walk(parse(code, { sourceType: 'module', plugins: ['topLevelAwait'] }).program, null);
  return out;
}
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.mjs') && !f.startsWith('ai/'));
const found = files.flatMap((f) => calls(f).map((c) => ({ ...c, id: `${f}/${c.method?.name || ''}/${c.name}` })));
// 같은 자리에 둘 이상이면 끝에 ×수: 이미 표에 있는 함수에 부르는 것을 더해도 잡아요
const ids = (list) => {
  const n = new Map();
  for (const { id } of list) n.set(id, (n.get(id) || 0) + 1);
  return [...n].map(([id, k]) => (k > 1 ? `${id}×${k}` : id)).sort();
};

test('AI 를 부르는 자리는 모두 멈춤 신호를 받음', () => {
  assert.ok(found.length > 40, `${found.length}곳`);
  assert.deepEqual(ids(found.filter((c) => !/\bsignal\b/.test(c.args))), [...NO_SIGNAL].sort());
});

test('AI 를 부르는 자리는 보내는 동안 스스로 적어 두거나, 멈추는 곳이 따로 정해져 있음', () => {
  assert.deepEqual(ids(found.filter((c) => !REGISTERS.test(c.method?.body || ''))), [...ELSEWHERE].sort());
  assert.deepEqual(ids(found.filter((c) => REGISTERS.test(c.method?.body || ''))), [...REGISTERED].sort());
});
