// 폰: 승인한 요청이 그 단계의 줄에 들어가고(정함 151·166), 줄을 열면 어떻게 승인했는지 보여요. Mac 이 보낸 자료(slimPart·slimTurnParts) 그대로 그려요(app/test/askRows.test.mjs 의 짝)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, loadApp, phone } from './support/screen.mjs';
import { slimAgentLog, slimPart, slimTurnParts } from '../../app/electron/remoteAi.mjs';

const { PartList } = await load('ui/AiSteps.jsx');
const { WorkSheet } = await load('ui/WorkSheet.jsx');
const { StepList } = await load('ui/TurnProgress.jsx');
const { default: AgentPage } = await load('ui/AgentDetail.jsx');
const { stepRows } = await loadApp('src/lib/turnProgress.js');
const run = { id: 't1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', input: 'npm test', output: 'PASS', status: 'done' };
const click = { id: 't2', kind: 'tool', tool: 'mcp__claude-in-chrome__computer', group: 'browser', label: '브라우저', target: '클릭', status: 'done', input: '{"action":"left_click"}' };
const ask = (n, call, state = 'once', x = {}) => ({ id: `a${n}`, kind: 'approval', approvalId: n, tool: 'Bash', summary: 'npm test', state, expiresAt: null, ...(call ? { call } : {}), ...x });
const BOTH = [run, ask(1, 't1'), click, ask(2, 't2', 'once', { tool: click.tool, summary: '클릭 · localhost:7970', site: 'localhost:7970' })];
const NO = [{ ...run, target: '묶음 지우기', input: 'rm -rf dist', output: '', status: 'denied' }, ask(1, 't1', 'deny', { summary: '에이전트 설명: 묶음 지우기' })];
const live = (parts) => parts.map((p) => slimPart(p));
const past = (parts) => slimTurnParts({ type: 'ai', text: '끝', parts }).parts;

for (const [name, slim] of [['진행 중', live], ['끝난 뒤', past]]) {
  test(`${name}: 승인한 단계는 한 줄, 사이트는 그 줄에. 거절도 한 줄, 옛 기록은 두 줄 그대로`, async (t) => {
    const v = await phone(t);
    await v.open(PartList, { parts: slim(BOTH), grouped: false });
    assert.equal(v.all('.ai-step').length, 2, v.text());
    assert.doesNotMatch(v.text(), /승인/);
    assert.match(v.text(), /클릭 · localhost:7970/);
    await v.open(StepList, { parts: slim(BOTH) });
    assert.equal(v.all('.turn-step-line').length, 2, v.text());
    assert.doesNotMatch(v.text(), /승인/);
    assert.deepEqual(stepRows(slim(NO)).map((r) => r.name), ['거절함 · 묶음 지우기']);
    const old = [run, { ...run, id: 't8', status: 'denied' }, ask(1, '', 'deny')];
    assert.deepEqual(stepRows(slim(old)).map((r) => r.name), ['명령 2개 실행', '거절함 · npm test']);
    assert.equal(stepRows(slim([run, ask(1, '')])).length, 2);
  });
}

test('판에서 연 명령: 어떻게 승인했는지와 명령·결과가 함께 보임. 승인하지 않은 명령에는 없음', async (t) => {
  const v = await phone(t);
  const show = async (parts, title = 'npm test') => {
    const ctl = { current: null };
    await v.open(WorkSheet, { key: String(parts.length), ctl, remote: {}, scope: { kind: 'solo', key: 'k' }, snap: { entries: [], parts: [], board: [], stopTask: async () => {} }, toast() {} });
    await v.run(() => ctl.current.open({ step: stepRows(past(parts))[0], ...(title ? { title } : {}) }));
    return v.text();
  };
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); })));
  assert.match(await show([run, ask(1, 't1')]), /이번만 승인했어요[\s\S]*npm test[\s\S]*PASS/);
  assert.doesNotMatch(await show([run]), /승인/);
  // 하나뿐인 일의 판은 제목을 줄로 되풀이하지 않아요(정함 166)
  const once = (s, x) => s.split(x).length - 1;
  const site = ask(2, 't2', 'once', { tool: click.tool, summary: '클릭 · localhost:7970', site: 'localhost:7970' });
  const clicked = await show([click, site], '');
  assert.deepEqual([once(clicked, 'localhost:7970'), once(clicked, '이번만 승인했어요'), v.all('.ai-step').length], [1, 1, 0], clicked);
  assert.match(await show([click], ''), /클릭\s*끝남/, '더 보일 것이 없어도 비지 않아요');
  const refused = await show(NO, '');
  assert.deepEqual([once(refused, '거절함'), once(refused, 'rm -rf dist')], [1, 1], refused);
  const failed = await show([{ ...click, status: 'error' }], '');
  assert.match(failed, /실패/);
  const read = await show([{ ...run, tool: 'Read', group: 'read', label: '파일 읽기', target: 'a.js', input: '', output: '' }], '');
  assert.equal(once(read, 'a.js'), 1, read);
  assert.match(read, /읽기/, '무슨 일인지는 남아요');
  const said = await show([{ id: 's', kind: 'text', text: '단추를 눌러 볼게요.' }, click, site], '');
  assert.match(said, /단추를 눌러 볼게요[\s\S]*클릭 · localhost:7970[\s\S]*이번만 승인했어요/, '말이 제목이면 무슨 일인지 줄로');
});

test('보통 보기에서 이어진 일을 펼치면 단계가 바로 보여요', async (t) => {
  const v = await phone(t);
  await v.open(PartList, { parts: past([...BOTH, { ...run, id: 't5', target: '글 검사' }, { ...run, id: 't6', target: '묶기' }]) });
  await v.press(/명령 3개/);
  assert.deepEqual([v.all('.ai-step-kids').length, v.all('.ai-step').length], [1, 5], v.text());
});

// 앱이 AI 에게 하는 말은 거절한 사람에게 보일 결과가 아니에요(electron/ai/denyText.mjs). Mac 이 보낼 때 빼고, 옛 Mac 이 그대로 보내도 폰이 그릴 때 빼요
test('거절한 명령의 판: 명령만 있고 AI 에게 하는 말과 결과 칸은 없어요. 진짜 출력은 남아요', async (t) => {
  const DENY = '담당자가 허용하지 않았습니다. 다른 방법으로 이어 가거나, 필요한 것을 담당자에게 알려 주세요.';
  const v = await phone(t);
  const show = async (key, parts) => {
    const ctl = { current: null };
    await v.open(WorkSheet, { key, ctl, remote: {}, scope: { kind: 'solo', key: 'k' }, snap: { entries: [], parts: [], board: [], stopTask: async () => {} }, toast() {} });
    await v.run(() => ctl.current.open({ step: stepRows(parts)[0] }));
    return v.text();
  };
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); })));
  const told = NO.map((p) => (p.kind === 'tool' ? { ...p, output: DENY } : p));
  const oldMac = (parts) => past(parts).map((p) => (p.kind === 'tool' ? { ...p, output: parts[0].output } : p));
  for (const [key, slim] of [['now', live], ['past', past], ['old', oldMac]]) {
    if (key !== 'old') assert.doesNotMatch(JSON.stringify(slim(told)), /담당자가/, `${key}: 보내지도 않아요`);
    const s = await show(key, slim(told));
    assert.match(s, /rm -rf dist/, key);
    assert.doesNotMatch(s, /담당자|결과|Mac에서/, `${key}: ${s}`);
  }
  // 안내문은 맨 앞에 있을 때만 거절이에요. 가운데 있으면 진짜 출력이라 그대로 남아요
  assert.match(await show('real', past([{ ...told[0], output: `앞의 출력\n${DENY}` }, told[1]])), /결과\s*앞의 출력\s*담당자가 허용하지 않았습니다/);
  await v.open(PartList, { parts: oldMac(told) });
  await v.press(/묶음 지우기/);
  assert.doesNotMatch(v.text(), /담당자/);
});

// ---- 넷째 판: 보조 에이전트 화면 · 막힘 · 종료 코드가 있는 실패 · 멈춘 명령
const sheet = async (t, locale = 'ko', v = null) => {
  v ||= await phone(t, locale);
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); })));
  let n = 0;
  return { v, show: async (parts, at = 0) => {
    const ctl = { current: null };
    await v.open(WorkSheet, { key: `s${++n}`, ctl, remote: {}, scope: { kind: 'solo', key: 'k' }, snap: { entries: [], parts: [], board: [], stopTask: async () => {} }, toast() {} });
    await v.run(() => ctl.current.open({ step: stepRows(parts)[at] }));
    return v.text();
  } };
};
const count = (s, x) => s.split(x).length - 1;

const agent = { id: 'g1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '점검', input: '점검해 줘', output: '', status: 'done' };
const inAgent = [agent, { ...run, id: 'k1', parent: 'g1', sub: true }, ask(1, 'k1'), { ...run, id: 'k2', target: 'git push', parent: 'g1', sub: true, status: 'denied', output: '' }, ask(2, 'k2', 'deny')];
const log = slimAgentLog({ id: 'g1', title: '점검', state: 'done', source: 'claude', rev: 'r1', items: [{ ...run, id: 'e0:k1' }, { ...run, id: 'e0:k2', target: 'git push', status: 'denied', output: '' }] });
for (const [name, slim, read] of [['진행 중', live, false], ['끝난 뒤', past, false], ['기록에서 읽은 뒤', past, true]]) {
  test(`보조 에이전트 화면: 그 안에서 승인한 명령에 "이번만 승인했어요"가 보이고 되돌리기는 없어요 · ${name}`, async (t) => {
    const v = await phone(t);
    const parts = slim(inAgent), opened = [];
    const { StepOpen } = await load('ui/agentOpen.js');
    const page = (props) => React.createElement(StepOpen.Provider, { value: (x) => opened.push(x) }, React.createElement(AgentPage, props));
    const remote = { mac: { sid: 'x' }, tasks: { log: async () => { if (!read) throw new Error('못 읽음'); return { log }; } } };
    await v.open(page, { id: 'g1', remote, scope: { kind: 'solo', key: 'claude:k' }, agentRef: { toolUseId: 'g1', partId: parts[0].id }, active: true, snap: { entries: [{ id: 'e1', type: 'ai', parts }], parts: [], board: [], stopTask: async () => {} }, toast() {}, onHead() {} });
    await v.settle();
    await v.press(/명령 1개 실행/);
    assert.match(v.text(), /거절함 · git push/);
    await v.press(/^npm test/);
    // 줄은 한 단계 판을 열어요: 그 판에 승인 글이 있어요
    assert.equal(opened.length, 1);
    const text = await (await sheet(t, 'ko', v)).show(opened[0].step.parts);
    assert.equal(count(text, '이번만 승인했어요'), 1, text);
    assert.equal(v.button('되돌리기'), null);
  });
}

const DENIED = { '앱의 규칙': [{ ...run, tool: 'Read', group: 'read', label: '파일 읽기', target: '.env', input: '', output: '비밀값이 들어 있을 수 있는 파일(.env, 키·인증서, 자격 증명 등)은 질문 조사에서 읽을 수 없습니다. 이 파일 없이 답하고, 필요하면 담당자가 직접 확인해야 한다고 메모에 적으세요.' }, '.env', '앱의 보호 규칙이 막았어요', "The app's protection rules blocked this"],
  '설정': [{ ...run, target: 'git push', input: 'git push --force', output: 'Permission to use Bash with command git push --force has been denied.' }, 'git push', 'Claude Code 설정이 막았어요', 'Your Claude Code settings blocked this'],
  '훅': [{ ...click, output: 'PreToolUse:x hook error: [./g.sh]: 이 폴더에서는 쓰지 않아요' }, { ko: '브라우저 · 클릭', en: 'Browser · Click' }, '훅이 막았어요', 'A hook blocked this'] };
for (const locale of ['ko', 'en']) {
  test(`막힌 일: 줄은 막힘, 판에는 무엇이 막았는지 한 줄과 훅이 적은 까닭: ${locale}`, async (t) => {
    const { v, show } = await sheet(t, locale);
    for (const [name, [part, title, ko, en]] of Object.entries(DENIED)) for (const slim of [live, past]) {
      const parts = slim([{ ...part, status: 'denied' }]);
      assert.deepEqual(stepRows(parts).map((r) => r.name), [`${locale === 'ko' ? '막힘' : 'Blocked'} · ${title[locale] || title}`]);
      const text = await show(parts);
      assert.equal(count(text, locale === 'ko' ? ko : en), 1, `${name}: ${text}`);
      assert.doesNotMatch(text, /거절|Declined|비밀값|has been denied/);
      if (name === '훅') assert.match(text, /이 폴더에서는 쓰지 않아요/);
      await v.open(PartList, { parts, grouped: false });
      assert.match(v.text(), locale === 'ko' ? /막힘/ : /Blocked/);
    }
  });
}

test('안쪽 명령을 거절해도 바깥 명령이 돌고 실패했으면 실패와 종료 코드', async (t) => {
  const { show } = await sheet(t);
  for (const slim of [live, past]) {
    const parts = slim([{ ...run, target: './deploy.sh', input: './deploy.sh', status: 'error', exit: 126, output: 'uploaded 12 files' }, ask(1, 't1'), ask(2, 't1', 'deny', { summary: 'rm -rf /srv' })]);
    assert.deepEqual(stepRows(parts).map((r) => [r.name, r.failed])[0], ['./deploy.sh', true]);
    const text = await show(parts);
    assert.match(text, /이번만 승인했어요[\s\S]*종료 126[\s\S]*uploaded 12 files/);
    assert.doesNotMatch(text, /거절함/);
  }
});

test('멈춘 명령의 판은 멈췄다고 말해요. 이름에 "멈춤"이 들어 있어도', async (t) => {
  const { show } = await sheet(t);
  assert.equal(count(await show(past([{ ...run, status: 'stopped', output: '' }])), '멈춤'), 1);
  const named = await show(past([{ ...click, target: '멈춤 단추', status: 'stopped' }]));
  assert.equal(count(named, '멈춤'), 2, named);
});
