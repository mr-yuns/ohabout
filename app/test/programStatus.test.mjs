// 터미널 에이전트 상태(OSC 7501): 출력 조각에서 질문·보고를 읽고, 터미널 상태를 정합니다(electron/programStatus.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScanner, parseBody, nextStatus, statusPhase, QUERY_REPLY, OSC_PREFIX } from '../electron/programStatus.mjs';

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
const osc = (body, end = '\x07') => `${OSC_PREFIX}${body}${end}`;

test('질문과 보고를 읽고, 글은 base64 를 풉니다', () => {
  assert.deepEqual(parseBody('?'), { type: 'query' });
  assert.deepEqual(parseBody(`state=blocked:kind=permission:msg=${b64('Bash 실행 승인')}:app=claude`), { type: 'report', report: { id: null, state: 'blocked', kind: 'permission', msg: 'Bash 실행 승인', app: 'claude' } });
  assert.deepEqual(parseBody('state=working:progress=40'), { type: 'report', report: { id: null, state: 'working', progress: 40 } });
  assert.equal(parseBody('state=nope'), null);
  assert.equal(parseBody(`state=done:msg=${b64('a\u0007b')}`), null, '제어 문자가 든 글은 버림');
  assert.equal(parseBody('state=done:msg=a'), null, '풀 수 없는 base64');
  assert.deepEqual(parseBody('state=done:msg=@@@'), { type: 'report', report: { id: null, state: 'done' } }, '허용 밖 글자의 값은 그 칸만 버림(Orca 와 같음)');
  assert.equal(parseBody('state=working:kind=permission').report.kind, undefined, 'kind 는 blocked 에만');
  assert.match(QUERY_REPLY, /^\x1b\]7501;\?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\$/);
});

test('조각 경계에 걸친 신호를 이어 읽고, 끝맺음(BEL·ST)과 프롬프트·초기화를 알아봅니다', () => {
  const scan = createScanner();
  const full = `안녕${osc('?')}글자${osc('state=working', '\x1b\\')}더${'\x1b]133;A\x07'}${'\x1bc'}`;
  const events = [];
  for (let i = 0; i < full.length; i += 3) events.push(...scan(full.slice(i, i + 3)));
  assert.deepEqual(events.map((e) => e.type === 'report' ? `report:${e.report.state}` : e.type), ['query', 'report:working', 'prompt-start', 'full-reset']);
  assert.deepEqual(createScanner()('그냥 글 \x1b[31m빨강\x1b[0m'), []);
});

test('터미널 상태: 맨 위 프로그램만, 같은 상태는 다시 알리지 않고, idle·clear·프롬프트는 지움', () => {
  const r = (body) => parseBody(body);
  let s = null;
  s = nextStatus(s, r('state=working'), 1);
  assert.deepEqual(s, { state: 'working', at: 1 });
  assert.equal(nextStatus(s, r('state=working'), 2), undefined);
  assert.equal(nextStatus(s, r('state=blocked:id=main/sub1'), 3), undefined, '보조 에이전트 보고는 뺌');
  const blocked = nextStatus(s, r(`state=blocked:kind=question:msg=${b64('어느 쪽?')}`), 4);
  assert.deepEqual(blocked, { state: 'blocked', kind: 'question', msg: '어느 쪽?', at: 4 });
  assert.equal(nextStatus(blocked, r('state=idle'), 5), null);
  assert.equal(nextStatus(null, r('state=clear'), 6), undefined);
  assert.equal(nextStatus(blocked, { type: 'prompt-start' }), null);
  assert.deepEqual(['working', 'blocked', 'done', 'error'].map((state) => statusPhase({ state })), ['working', 'waiting', 'done', 'failed']);
  assert.equal(statusPhase(null), '');
});
