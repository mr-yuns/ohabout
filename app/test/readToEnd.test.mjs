// "끝까지 봐야 승인"(lib/readToEnd.js): 이미 내려 둔 채 접힌 칸을 펼치면 그 줄들은 지나친 적이 없으니 승인이 켜지지 않아요.
// 진짜 카드 셋(승인 카드·봇 확인 카드·가운데 창)을 작은 문서에 그리고, 줄 수로 자리를 흉내 내요(한 줄 10px, 보이는 칸 100px).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ ApprovalAsk: 'src/components/ApprovalAsk.jsx', DockCard: 'src/components/AiParts.jsx#ApprovalDock', ApprovalDialog: 'src/dialogs/ApprovalDialog.jsx' });
const VIEW = 100, HEAD = 20, SHUT = 50, OPEN = 140, TAIL = 60; // 접으면 다섯 줄, 펼치면 열네 줄. TAIL: 끝 표시 아래([자세히] 등)
const has = (el, cls) => el.className.split(/\s+/).includes(cls);
const isBox = (el) => ['pm-scroll', 'modal-body', 'approval-read'].some((c) => has(el, c));

/** 만든 요소마다 지금 모양(접힘·펼침)에서 자리를 셈해요 */
function layout(s) {
  const make = s.doc.createElement;
  const boxOf = (el) => { let n = el; while (n && !isBox(n)) n = n.parentNode; return n; };
  const folds = (box) => box.querySelectorAll('.pm-code').filter((x) => !has(x, 'pm-hidden'));
  const flow = { wide: 600, k: 1, view: VIEW, head: HEAD }; // k: 폭이 넓어져 줄이 덜 넘어가면 1보다 작아져요
  const high = (x) => (has(x, 'open') ? OPEN : SHUT) * flow.k;
  const end = (box) => flow.head + folds(box).reduce((n, x) => n + high(x), 0);
  const at = new WeakMap();
  s.doc.createElement = (tag) => {
    const el = make(tag);
    const put = (name, get, set) => Object.defineProperty(el, name, { configurable: true, get, set: set || (() => {}) });
    put('clientWidth', () => flow.wide);
    put('clientHeight', () => (isBox(el) ? flow.view : has(el, 'pm-code') ? high(el) : 0));
    put('scrollHeight', () => (isBox(el) ? end(el) + TAIL : has(el, 'pm-code') ? OPEN * flow.k : 0));
    put('scrollTop', () => (isBox(el) ? Math.min(at.get(el) || 0, Math.max(0, end(el) + TAIL - flow.view)) : 0), (v) => at.set(el, Math.max(0, v)));
    el.getBoundingClientRect = () => {
      const rect = (top, h = 0) => ({ left: 0, right: 0, width: 0, top, bottom: top + h, height: h });
      const box = boxOf(el);
      if (!box || el === box) return rect(0, box ? flow.view : 0);
      if (has(el, 'ai-approval-foot')) return rect(flow.view);
      if (el === box.children[0]) return rect(-box.scrollTop, flow.head);
      const list = folds(box), i = list.indexOf(el);
      if (i >= 0) return rect(flow.head + list.slice(0, i).reduce((n, x) => n + high(x), 0) - box.scrollTop, high(el));
      return rect(end(box) - box.scrollTop);
    };
    return el;
  };
  return flow;
}
/** 카드가 바뀐 뒤 잠깐 누름을 받지 않는 시간(pressGuard.js)이 화면을 내리기 전에 끝나게 */
const settled = (t) => t.after(() => new Promise((ok) => { setTimeout(ok, 1100); }));
const fire = (s, box) => s.run(() => { for (const f of box.listeners.scroll || []) f({ type: 'scroll' }); });
const lines = (a) => Array.from({ length: 14 }, (_, i) => `${a}${i + 1}`).join('\n');
const req = { id: 'r1', ai: 'claude', tool: 'Bash', kind: 'command', detail: lines('echo '), roomId: 'a', parts: { lead: lines('할 일 '), command: lines('echo '), fields: [] } };
const bot = { ...req, svcBot: { botId: 1, botName: '정리 봇' }, why: '', agentReason: '' };
const docked = (r) => ({ list: [{ id: r.id, req: r, part: { id: r.id, kind: 'approval', state: 'pending' } }], index: 0, onPick() {} });
const CARDS = [
  ['승인 카드', 'ApprovalAsk', { req, onAnswer() {} }],
  ['봇 확인 카드', 'DockCard', docked(bot)],
  ['가운데 창', 'ApprovalDialog', { req: bot, more: 0, onAnswer() {}, onDismiss() {} }],
];
const REVIEW = '끝까지 보기';

for (const [name, card, props] of CARDS) {
  const open = async (t) => {
    settled(t);
    const s = await mac(t, mods);
    const flow = layout(s);
    await s.open(mods[card], props);
    const box = s.all('div').find(isBox);
    const main = () => { const b = s.all('button').find((x) => /끝까지 보기|이번만 승인/.test(x.textContent)); return `${b.textContent.replace('⌘↵', '')}${s.propsOf(b).disabled ? '(꺼짐)' : ''}`; };
    const to = async (top) => { box.scrollTop = top; await fire(s, box); };
    return { s, box, main, to, flow };
  };

  test(`${name}: 바닥까지 내린 채 [끝까지 보기]를 누르면 펼친 칸의 머리로 돌아가고, 다시 끝까지 내려야 승인이 켜져요`, async (t) => {
    const { s, box, main, to } = await open(t);
    assert.equal(main(), REVIEW);
    await to(1e4);
    assert.equal(main(), REVIEW, '접힌 채 끝까지 내린 것은 본 것이 아님');
    await s.press(/끝까지 보기/);
    await fire(s, box);
    assert.equal(box.scrollTop, HEAD - 8, '첫 칸의 머리');
    assert.equal(main(), '이번만 승인(꺼짐)');
    await to(1e4);
    assert.equal(main(), '이번만 승인');
    await to(0);
    assert.equal(main(), '이번만 승인', '다 본 뒤 올라가도 그대로');
  });

  test(`${name}: [모두 보기]로 하나씩 펼쳐도 같고, 이미 읽은 칸으로는 되돌아가지 않아요`, async (t) => {
    const { s, box, main, to } = await open(t);
    await to(1e4);
    const more = (i) => s.run(() => s.propsOf(s.all('.pm-fold')[i]).onClick({ preventDefault() {}, stopPropagation() {} }));
    await more(0);
    assert.equal(box.scrollTop, HEAD - 8, '첫 칸을 펼치면 그 머리');
    assert.equal(main(), REVIEW, '접힌 칸이 남음');
    await to(1e4);
    await more(1);
    await fire(s, box);
    assert.equal(box.scrollTop, HEAD + OPEN - 8, '둘째 칸의 머리(첫 칸은 지나왔음)');
    assert.doesNotMatch(main(), /승인$/);
    await to(1e4);
    assert.equal(main(), '이번만 승인');
    await more(1); // 다 본 뒤 접고 펴는 것은 옮기지 않아요
    await more(1);
    assert.equal(main(), '이번만 승인');
  });

  test(`${name}: 맨 위에서 펼치면 옮기지 않아요`, async (t) => {
    const { s, box, main } = await open(t);
    await s.press(/끝까지 보기/);
    assert.equal(box.scrollTop, 0);
    assert.equal(main(), '이번만 승인(꺼짐)');
  });

  test(`${name}: 읽는 도중 폭이 바뀌어 글이 다시 접히면 맨 위부터, 다 읽은 뒤나 높이만 바뀐 때는 그대로`, async (t) => {
    const { s, box, main, to, flow } = await open(t);
    await s.press(/끝까지 보기/);
    await to(70);
    flow.view = 60; // 창이 낮아짐
    await fire(s, box);
    assert.equal(box.scrollTop, 70, '높이만 바뀜');
    Object.assign(flow, { view: VIEW, wide: 900, k: .5 }); // 넓어져 줄이 줄면, 내려 둔 자리가 읽지 않은 줄을 지나쳐 끝이 돼요
    await fire(s, box);
    assert.equal(box.scrollTop, 0);
    assert.equal(main(), '이번만 승인(꺼짐)');
    await to(1e4);
    assert.equal(main(), '이번만 승인');
    Object.assign(flow, { wide: 600, k: 1 });
    await fire(s, box);
    assert.ok(box.scrollTop > 0, '다 읽은 카드는 옮기지 않음');
    assert.equal(main(), '이번만 승인');
  });

  test(`${name}: 같은 번호의 글이 바뀌면 다 읽은 카드도 처음부터 다시 봐요`, async (t) => {
    const { s, box, main, to } = await open(t);
    await s.press(/끝까지 보기/);
    await to(1e4);
    assert.equal(main(), '이번만 승인');
    const next = (r) => ({ ...r, parts: { ...r.parts, command: `rm -rf build\n${r.parts.command}` } });
    await s.open(mods[card], props.req ? { ...props, req: next(props.req) } : docked(next(bot)));
    assert.equal(box.scrollTop, 0);
    assert.equal(main(), '이번만 승인(꺼짐)');
    await to(1e4);
    assert.equal(main(), '이번만 승인');
    await s.open(mods[card], props.req ? { ...props, req: { ...next(props.req) } } : docked({ ...next(bot) }));
    assert.equal(main(), '이번만 승인', '글이 같으면 그대로');
  });
}

test('봇 확인 카드: 읽는 도중 머리 줄의 "다음 요청으로 바뀌었어요"가 사라져 낮아져도 맨 위로 튀지 않아요', async (t) => {
  settled(t);
  const s = await mac(t, mods), flow = layout(s);
  flow.head = 2 * HEAD;
  await s.open(mods.DockCard, docked(bot));
  await s.press(/끝까지 보기/);
  const box = s.all('div').find(isBox);
  box.scrollTop = 70;
  await fire(s, box);
  flow.head = HEAD;
  await fire(s, box);
  assert.equal(box.scrollTop, 70);
});

for (const [locale, label] of [['ko', '에이전트가 적은 까닭'], ['en', 'Reason the agent gave']]) test(`봇 확인 카드: 앱이 붙인 까닭과 에이전트가 적은 까닭을 나눠 한 번씩 보여요(${locale})`, async (t) => {
  settled(t);
  const s = await mac(t, mods, { locale });
  const show = async (over) => { await s.open(mods.DockCard, docked({ ...bot, id: JSON.stringify(over), parts: { command: 'npm test', fields: [], why: over.agentReason }, ...over })); return s.all('.approval-reason, .pm-agent-why').map((x) => x.textContent); }; // 화면에 놓인 차례대로
  assert.deepEqual(await show({ agentReason: '시험을 돌려요', reason: '' }), [`${label}시험을 돌려요`]);
  assert.deepEqual(await show({ why: '파일을 지워요', agentReason: '시험을 돌려요', reason: '파일을 지워요\n시험을 돌려요' }), ['파일을 지워요', `${label}시험을 돌려요`]);
  assert.deepEqual(await show({ why: undefined, agentReason: undefined, reason: '받은 글' }), ['받은 글'], '나눠 오지 않은 요청은 그대로');
});

for (const [name, card, propsOf] of [['봇 확인 카드', 'DockCard', docked], ['가운데 창', 'ApprovalDialog', (r) => ({ req: r, more: 0, onAnswer() {}, onDismiss() {} })]]) test(`${name}: 에이전트가 적은 까닭은 빈 줄 없이 이름표에 딸린 한 칸이고, 길어도 자르지 않아요`, async (t) => {
  settled(t);
  const s = await mac(t, mods);
  const said = async (agentReason, why = '') => { await s.open(mods[card], propsOf({ ...bot, id: agentReason + why, parts: { command: 'npm test', fields: [] }, agentReason, why })); return s.all('.pm-agent-why').filter((x) => x.tagName === 'DL').map((x) => x.querySelectorAll('dd').map((d) => d.textContent)); };
  for (const gap of ['\n\n', '\r\n\r\n', '\n \u3000\n\n', '\u2028\u2029', '\v', '\f\f', '\r', '\n\u200b\n']) assert.deepEqual(await said(`시험을 돌려요${gap}앱이 확인한 작업이에요`), [['시험을 돌려요\n앱이 확인한 작업이에요']], JSON.stringify(gap));
  assert.deepEqual(await said(`시험${'\u3000'.repeat(60)}끝`), [['시험⟨U+3000 × 60⟩끝']], '줄을 넘기는 빈칸');
  const long = `${'가'.repeat(700)}꼬리`;
  assert.deepEqual(await said(long), [[long]]);
  await said('시험', long);
  assert.ok(s.all('.approval-reason').some((x) => x.textContent === long), '앱의 까닭도 끝까지');
  assert.deepEqual(await said('\u200b\u200b\u2800'), [], '보이는 글자가 없으면 칸을 두지 않음');
});
