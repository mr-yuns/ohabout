// 답한 뒤에도 계획 글이 대화에 남아요(폰도), 같은 글이 답과 겹치면 한 번만. 너무 긴 요청은 파일로 열어 볼 수 있지만 승인은 안 돼요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { keptPlan, runParts, turnFold } from '../src/lib/aiParts.js';
import { finalParts, planKeep } from '../electron/ai/feed.mjs';
import { liveView, slimPage, slimTurnParts } from '../electron/remoteAi.mjs';
import { Orchestrator } from '../electron/orchestrator.mjs';
import { ApprovalFiles, sweepApprovalFiles } from '../electron/approvalFile.mjs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plan = (id, text, state = 'plan-default', extra = {}) => ({ id, kind: 'approval', approvalId: 1, tool: 'ExitPlanMode', plan: true, summary: '', state, ...planKeep(text), ...extra });
const tool = (id) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'ls', status: 'done', input: 'ls', output: 'a' });

test('승인 조각에 계획 글을 남기되 답을 받은 뒤에만(기다리는 동안은 요청이 가짐), 계획이 아닌 승인에는 넣지 않음', async () => {
  const run = async (item, answer, more = {}) => {
    const seen = [];
    const self = { running: new Map(), planShow() {}, live: { change: (s, i, p) => seen.push(p), flush() {}, patch: (s, i, id, p) => seen.push(p) }, progress() {}, askApproval: async (r) => { r.onRequest(item); return answer; } };
    await Orchestrator.prototype.approvalFor.call(self, 'solo:claude:a', { streamId: 's', title: 'x', cwd: '/w', context: { kind: 'chat' } })({ tool: item.tool, ...more });
    return seen;
  };
  const [pending, done] = await run({ id: 1, kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획\n1. 고치기' }, 'plan-default');
  assert.equal(pending.planText, undefined);
  assert.deepEqual(done, { state: 'plan-default', planText: '# 계획\n1. 고치기' });
  assert.deepEqual((await run({ id: 1, kind: 'plan', tool: 'ExitPlanMode', detail: 'x'.repeat(50000) }, 'deny'))[1], { state: 'deny', planText: 'x'.repeat(40000), planCut: true });
  assert.deepEqual((await run({ id: 1, kind: 'tool', tool: 'Bash', detail: 'npm test' }, 'once'))[1], { state: 'once' });
  const mode = { id: 1, kind: 'tool', tool: 'Exit plan mode', detail: 'Exit plan mode' };
  assert.deepEqual((await run(mode, 'deny', { refine: true, planText: '# 계획' }))[1], { state: 'deny', plan: true, planText: '# 계획' }, 'ACP 의 계획 끝내기(S2A-57)');
  assert.deepEqual((await run(mode, 'once', { refine: true, planText: '' }))[1], { state: 'once' });
});

test('접은 일 안에 숨지 않고 그 자리에 남아요. 옛 기록(글이 없는 계획 승인)은 예전처럼 접힘', () => {
  const parts = [tool('1'), plan('a1', '계획 하나', 'deny'), tool('2'), plan('a2', '계획 둘'), tool('3'), tool('4')];
  const { work, after: rest } = turnFold(parts, { mode: 'compact', answer: true });
  assert.deepEqual([work.map((p) => p.id), rest.map((p) => p.id)], [['1', '2', '3', '4'], ['a1', 'a2']]);
  assert.deepEqual(runParts(parts).map((p) => p.kind), ['tool', 'approval', 'tool', 'approval', 'run']);
  const old = { ...plan('a3', ''), planText: undefined };
  assert.equal(keptPlan(old), false);
  assert.deepEqual(turnFold([tool('1'), old], { mode: 'compact' }).work.length, 2);
  assert.equal(keptPlan({ ...plan('a4', '글'), state: 'pending' }), false);
});

test('Codex 처럼 답에 계획이 들어 있으면 답에서 한 번만. 기록이 너무 크면 계획도 앞부분만', () => {
  const [p] = finalParts([plan('a1', '# 계획\n1. 고치기\n')], '# 계획\n1. 고치기\n\n다 고쳤어요.');
  assert.deepEqual([p.planText, p.state], [undefined, 'plan-default']);
  assert.equal(finalParts([plan('a1', '# 계획')], '다 고쳤어요.')[0].planText, '# 계획');
  const big = finalParts([plan('a1', 'x'.repeat(40000)), plan('a2', 'y'.repeat(40000)), plan('a3', 'z'.repeat(40000)), plan('a4', 'w'.repeat(40000))], '');
  assert.deepEqual(big.map((x) => [x.planText.length, x.planCut]), Array(4).fill([4000, true]));
});

test('폰: 진행 중과 기록 줄 모두 계획 글을 보내고(마지막 계획을 길게), 조각이 많아도 빼지 않으며, 한 쪽 크기를 넘지 않음', () => {
  const [live] = liveView({ streamId: 's', parts: [plan('a1', 'x'.repeat(30000))] }).parts;
  assert.deepEqual([live.planText.length, live.planCut], [20000, true]);
  const { parts } = slimTurnParts({ type: 'ai', text: '끝', parts: [plan('a1', '가'.repeat(9000), 'deny'), ...Array.from({ length: 80 }, (_, i) => tool(`t${i}`)), plan('a2', '나'.repeat(9000))] });
  const plans = parts.filter((p) => p.kind === 'approval');
  assert.deepEqual(plans.map((p) => [p.planText.length, p.planCut]), [[1000, true], [8000, true]]);
  const page = slimPage(Array.from({ length: 20 }, (_, i) => ({ id: `e${i}`, type: 'ai', at: new Date(i * 1000).toISOString(), text: '끝', parts: [tool('1'), plan('a', '다'.repeat(8000))] })), { room: 120000 });
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 120000);
  assert.equal(liveView({ streamId: 's', parts: [{ ...plan('a1', 'x'), state: 'pending' }] }).parts[0].planText, undefined);
});

test('화면: Mac 과 폰 모두 계획 글과 답한 줄을 그림', () => {
  assert.match(read('src/components/AiParts.jsx'), /return keptPlan\(p\) \? <><PlanBody text=\{p\.planText\} \/>\{p\.planCut && <p className="hint">\{t\('ai\.parts\.planCut'\)\}<\/p>\}\{line\}<\/> : line;/);
  assert.match(read('../mobile/src/ui/AiSteps.jsx'), /return keptPlan\(p\) \? <><PlanText text=\{p\.planText\} \/>/);
});

test('파일로 열어 보기: 누른 때만 나만 읽는 파일을 만들고, 요청이 끝나거나 앱을 끄면 지워요. 승인은 여전히 안 돼요', async () => {
  const base = mkdtempSync(join(tmpdir(), 'approval-file-'));
  after(() => rmSync(base, { recursive: true, force: true }));
  const opened = [];
  const files = new ApprovalFiles({ base, open: async (f) => { opened.push([f, readFileSync(f, 'utf8')]); return ''; } });
  files.keep(3, 'echo 1\n끝의 rm -rf ~');
  assert.equal(files.dir, '', '누르기 전에는 파일이 없음');
  assert.equal(await files.open(9), false);
  assert.equal(await files.open(3), true);
  const [[file, text]] = opened;
  assert.equal(text, 'echo 1\n끝의 rm -rf ~');
  assert.deepEqual([statSync(file).mode & 0o777, statSync(dirname(file)).mode & 0o777], [0o600, 0o700]);
  files.drop(3);
  assert.equal(existsSync(file), false);
  assert.equal(await files.open(3), false, '끝난 요청');
  files.keep(4, 'x');
  await files.open(4);
  files.clear();
  assert.equal(existsSync(dirname(file)), false);
  await assert.rejects(new ApprovalFiles({ base, open: async () => 'no app' }).open.call(Object.assign(new ApprovalFiles({ base, open: async () => 'no app' }), { full: new Map([[1, 'x']]) }), 1), /no app/);
  const main = read('electron/main.mjs');
  assert.match(main, /const final = \(item\.truncated \|\| item\.blank\) && fixed !== 'deny' \? 'deny' : fixed;/);
  assert.match(main, /if \(item\.truncated\) approvalFiles\.keep\(id, full\);/);
  assert.match(main, /handle\('approval:openFile'[\s\S]{0,260}windowMayAnswer\(pending\.item/);
  for (const f of ['src/components/ApprovalAsk.jsx', 'src/components/AiParts.jsx', 'src/dialogs/ApprovalDialog.jsx']) assert.match(read(f), /<OpenWhole req=\{req\} \/>/);
});

test('앱을 켤 때 남은 요청 파일 폴더를 지워요. 켜져 있는 다른 앱의 것, 링크, 다른 이름은 그대로', async () => {
  const base = mkdtempSync(join(tmpdir(), 'approval-sweep-'));
  after(() => rmSync(base, { recursive: true, force: true }));
  const put = (name) => { mkdirSync(join(base, name)); writeFileSync(join(base, name, 'request-1.txt'), 'x'); return name; };
  const [dead, mine, other, plain, near] = ['ohabout-request-111-abcDEF', 'ohabout-request-222-abcDEF', 'ohabout-request-333-abcDEF', 'ohabout-request-abcDEF', 'ohabout-request-notes'].map(put);
  mkdirSync(join(base, 'keep'));
  symlinkSync(join(base, 'keep'), join(base, 'ohabout-request-111-linked'));
  const opts = { base, self: 222, isAlive: (pid) => pid === 333 };
  assert.equal(sweepApprovalFiles(opts), 2, '끝난 앱의 것과, 예전에 내 번호를 쓰던 앱의 것');
  assert.deepEqual(readdirSync(base).sort(), ['keep', 'ohabout-request-111-linked', other, plain, near].sort());
  assert.ok(!existsSync(join(base, dead)) && !existsSync(join(base, mine)));
  assert.equal(sweepApprovalFiles({ ...opts, now: Date.now() + 7 * 3600e3 }), 1, '번호가 없는 폴더는 여섯 시간 지난 것만');
  assert.equal(sweepApprovalFiles({ base: join(base, 'none') }), 0);
  // 만든 폴더의 이름이 청소가 알아보는 이름(여기부터는 진짜로 살아 있는지 봐요)
  rmSync(join(base, other), { recursive: true });
  const files = new ApprovalFiles({ base, open: async () => '' });
  files.keep(1, 'x');
  await files.open(1);
  assert.match(files.dir, new RegExp(`/ohabout-request-${process.pid}-[A-Za-z0-9]{6}$`));
  assert.equal(sweepApprovalFiles({ base, self: 1 }), 0, '살아 있는 앱의 것');
  assert.equal(sweepApprovalFiles({ base }), 1);
  assert.match(read('electron/main.mjs'), /^sweepApprovalFiles\(\);/m);
});
