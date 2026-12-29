// 계획 카드의 [더 다듬기](S2A-43): 바로 답하지 않고 입력칸으로 가서 고칠 점을 기다려요(Mac 과 같음). 고칠 점을 받지 못하는 옛 Mac 이면 예전처럼 바로 답해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone } from './support/screen.mjs';

const h = React.createElement;
const scope = { kind: 'solo', key: 'solo:claude:a' };
const PLAN = { id: 2, ai: 'claude', canRespond: true, createdAt: '2026-12-26T00:00:00Z', scope, kind: 'plan', tool: 'ExitPlanMode', detail: '# 계획\n1. 고치기', planChoices: [['plan-default', '매번 묻기', '']] };
const NONE = [];

const settled = () => new Promise((r) => { setTimeout(r, 400); }); // 시트·눌림의 움직임까지 마친 뒤 문서를 치워요

async function dock(t, { can = true } = {}) {
  const { AiDock, useDock } = await load('ui/AiSteps.jsx');
  t.after(settled);
  const s = await phone(t);
  let time = 10_000;
  t.mock.method(performance, 'now', () => time);
  const sent = [], asked = [];
  const approvals = { list: [PLAN], open() {}, respond: async (a, v) => { sent.push([a.id, v]); } };
  const Page = () => {
    const [refining, setRefining] = React.useState(null);
    return h('div', { className: 'screen' }, h(AiDock, { dock: useDock(approvals, scope, NONE), approvals, refining, onRefine: can ? (id) => { asked.push(id); setRefining(id); } : null }));
  };
  await s.open(Page, {});
  const tap = async (name) => {
    time += 700;
    const b = s.button(name);
    assert.ok(b, `단추 없음: ${name}`);
    let dropped = false;
    const e = { target: b, currentTarget: b, preventDefault() { dropped = true; }, stopPropagation() {}, nativeEvent: {} };
    await s.run(async () => { s.propsOf(s.all('.ai-dock')[0]).onClickCapture(e); if (!dropped) await s.propsOf(b).onClick(e); });
  };
  return { s, sent, asked, tap, text: () => s.all('.ap-planbar')[0].textContent };
}

test('[더 다듬기]는 답하지 않고 입력칸으로 가고, 그대로 더 세우는 것은 한 번 더 눌러야 함', async (t) => {
  const d = await dock(t);
  await d.tap('더 다듬기');
  assert.deepEqual([d.sent, d.asked], [[], [2]]);
  assert.match(d.text(), /무엇을 바꿀까요\?.*아래 입력칸에 적어 보내면 계획을 다시 세워요/);
  await d.tap('그대로 더 세우기');
  assert.deepEqual(d.sent, [[2, 'deny']]);
});

test('고칠 점을 받지 못하는 옛 Mac: [더 다듬기]가 바로 답함', async (t) => {
  const d = await dock(t, { can: false });
  await d.tap('더 다듬기');
  assert.deepEqual(d.sent, [[2, 'deny']]);
});

test('시트의 [더 다듬기]: 그 대화가 열려 있으면 답하지 않고 시트를 닫고, 아니면 바로 답함', async (t) => {
  const { ApprovalSheet } = await load('ui/Approvals.jsx');
  for (const here of [true, false]) await t.test(here ? '열려 있음' : '다른 화면', async (t) => {
    t.after(settled);
    const s = await phone(t);
    const sent = [], went = []; let closed = 0;
    await s.open(ApprovalSheet, { a: PLAN, list: [PLAN], onOpen() {}, onClose() { closed += 1; }, onRespond: async (a, v) => { sent.push(v); }, onRefine: (id) => { went.push(id); return here; } });
    const b = s.button('더 다듬기');
    await s.run(() => s.propsOf(b).onClick({ target: b, currentTarget: b, preventDefault() {}, stopPropagation() {} }));
    assert.deepEqual([went, sent, closed > 0], [[2], here ? [] : ['deny'], here]);
  });
});

test('대화 화면: Mac 이 고칠 점으로 받는다고 알려 준 때만 입력칸으로 감', () => {
  const ui = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(ui, /const canRefine = steerMode === 'plan' && !offline && composeReady && !otherComposer;/);
  assert.match(ui, /composerRetry\.current\?\.focus\?\.\(\)/);
});
