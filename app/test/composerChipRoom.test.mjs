// 좁은 입력칸 도구 줄(S2A-29): 에이전트 이름 위에 컨텍스트 링이 겹치거나 첨부·보내기가 눌리지 않아요. 연결을 끊은 플랫폼의 모델 칸은 할 일을 말해요.
// AiMeter 를 실제로 그리고, 화면 크기는 스타일 파일의 값으로 흉내 내요(첨부·보내기 28, 링 34 + 글, 칩은 여백·아이콘·글).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { loadMac, mac } from './support/macScreen.mjs';
import { fitChips } from '../src/lib/chipFit.js';
import { aiLabelOf, aiPickLabel } from '../src/lib/format.js';

const Mac = await loadMac({ AiMeter: 'src/components/AiChat.jsx#AiMeter' });
const CHAR = 7; // 글자 하나의 폭
const has = (el, c) => ` ${el.getAttribute?.('class') || ''} `.includes(` ${c} `);
const kidsOf = (el) => [...el.childNodes].filter((c) => c.nodeType === 1);
const text = (el, c) => [...el.querySelectorAll(`.${c}`)].map((x) => x.textContent);
/** 도구 줄의 아이 하나가 눌리지 않을 때 차지하는 폭 */
function wide(el) {
  if (has(el, 'grow')) return 0;
  if (has(el, 'ctx-ring-tip')) return 34 + text(el, 'ctx-ring-pct').reduce((n, x) => n + 4 + x.length * CHAR, 0);
  if (has(el, 'mode-tip')) return 18 + 13 + 8 + 12 + text(el, 'picker-text').reduce((n, x) => n + 8 + x.length * CHAR, 0);
  if (has(el, 'ai-chip-tip')) return 18 + 14 + 6 + 12 + [...text(el, 'ai-chip-name'), ...text(el, 'ai-chip-model')].reduce((n, x) => n + 6 + x.length * CHAR, 0);
  return 28;
}
const styleOf = (el) => ({ columnGap: has(el, 'composer-row') ? '2px' : has(el, 'mode-picker') ? '8px' : '6px', paddingLeft: has(el, 'picker') ? '8px' : '0px', paddingRight: has(el, 'picker') ? '8px' : '0px',
  borderLeftWidth: has(el, 'picker') ? '1px' : '0px', borderRightWidth: has(el, 'picker') ? '1px' : '0px', marginLeft: '0px', marginRight: '0px', font: '500 12px x', fontSize: '12px', fontFamily: 'x', getPropertyValue: () => '' });

/** 폭이 room 인 도구 줄에 AiMeter 를 그려요: 실제 입력칸처럼 첨부 … 보내기(일하며 글을 쓰면 중지도) */
async function row(t, { room, ai = 'claude', info, busy = false, ring = true, platform = {}, checkAi = async () => ({ claude: { available: true }, codex: { available: true } }) }) {
  const s = await mac(t, Mac, { room: { aiInfo: info, checkAi, aiLimits: async () => ({ limits: [] }) } });
  const make = s.doc.createElement.bind(s.doc);
  s.doc.createElement = (tag) => {
    const el = make(tag);
    if (tag === 'canvas') el.getContext = () => ({ font: '', measureText: (x) => ({ width: String(x).length * CHAR }) });
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => (has(el, 'composer-row') ? room : 0) });
    el.getClientRects = () => [1];
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, height: 28, width: has(el, 'composer-row') ? room : wide(el) });
    return el;
  };
  const had = globalThis.getComputedStyle;
  globalThis.getComputedStyle = s.view.getComputedStyle = styleOf;
  t.after(() => { globalThis.getComputedStyle = had; });
  const h = React.createElement;
  const context = ring ? { pct: 8, tone: '', tip: '', value: '' } : null;
  const Row = () => h('div', { className: 'composer-row' }, h('button', { className: 'tool-btn icon' }),
    h(Mac.AiMeter, { ai, scope: { roomId: Math.random() }, context, middle: h('span', { className: 'grow' }), platform: { key: 'ws:1', items: () => [{ id: ai, label: ai, on: true }], ...platform }, onToast() {} }),
    busy && h('span', { className: 'send-tip' }), h('button', { className: 'send' }));
  await s.open(Row, {});
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  const line = s.doc.querySelector('.composer-row');
  const kids = kidsOf(line);
  return { ...s, line, need: kids.reduce((n, c) => n + wide(c), 0) + 2 * (kids.length - 1), name: text(line, 'ai-chip-name')[0] || '', model: text(line, 'ai-chip-model')[0] || '', pct: text(line, 'ctx-ring-pct')[0] || '', ring: !!line.querySelector('.ctx-ring') };
}
const MODELS = [{ id: 'opus', name: 'Opus 5.5', efforts: [] }];
const known = async () => ({ available: true, connected: true, models: MODELS, limits: [], model: 'opus', options: { model: 'opus' }, userMode: '' });
const waiting = () => new Promise(() => {}); // 아직 확인하는 중
const cut = async () => ({ available: false, connected: false, models: [], options: {}, userMode: '' }); // 연결을 끊음(ai:info 의 답)

for (const [what, info] of [['모델을 확인하는 중', waiting], ['연결을 끊음', cut], ['모델을 앎', known]]) {
  for (const ai of ['claude', 'codex', 'kiro']) {
    test(`작업 공간 칸(도구 줄 203px)에서 이름과 링이 겹치지 않아요: ${what} · ${ai}`, async (t) => {
      const r = await row(t, { room: 203, ai, info });
      assert.ok(r.need <= 203, `다 그리는 데 ${r.need}px(203px 안이어야 함)`);
      assert.equal(r.ring, true, '링은 원만 남아요');
      assert.equal(r.pct, '');
      assert.equal(r.name, '', '이름은 말풍선·읽기 프로그램으로');
    });
  }
}

test('일하는 중에 글을 쓰면(중지와 보내기가 함께) 링까지 잠깐 빼서 보내기가 줄 밖으로 나가지 않아요', async (t) => {
  const r = await row(t, { room: 203, info: known, busy: true });
  assert.ok(r.need <= 203, `${r.need}px`);
  assert.equal(r.ring, false);
});

test('자리가 있으면 이름·모델·퍼센트가 모두 보여요', async (t) => {
  const r = await row(t, { room: 520, info: known });
  assert.deepEqual([r.name, r.model, r.pct], ['Claude Code', 'Opus 5.5', '8%']);
});

test('fitChips: 링은 다른 글을 다 뺀 다음에 퍼센트 글 → 원 차례로 빠지고, 링이 없으면 답에 넣지 않아요', () => {
  const fixed = { mode: 51, platform: 50 + 84, gap: 6, name: 84 };
  const at = (room, ring = { icon: 36, full: 54 }) => fitChips({ room, mode: '편집 수락', model: 'Opus 4.5', effort: '높음', fixed, measure: (x) => x.length * 7, ring });
  assert.deepEqual(at(600), { mode: true, model: true, effort: true, name: true, ring: 'full' });
  assert.deepEqual(at(51 + 134 + 54), { mode: false, model: false, effort: false, name: true, ring: 'full' });
  assert.deepEqual(at(51 + 134 + 53), { mode: false, model: false, effort: false, name: false, ring: 'full' });
  assert.deepEqual(at(51 + 50 + 54), { mode: false, model: false, effort: false, name: false, ring: 'full' });
  assert.deepEqual(at(51 + 50 + 53), { mode: false, model: false, effort: false, name: false, ring: 'icon' });
  assert.deepEqual(at(51 + 50 + 35), { mode: false, model: false, effort: false, name: false, ring: '' });
  assert.equal('ring' in at(600, null), false);
});

const openPanel = async (r) => { await r.on('.ai-chip', 'onClick'); await r.run(() => new Promise((ok) => setTimeout(ok, 5))); return r.text(); };
for (const ai of ['claude', 'codex', 'kiro']) {
  for (const [what, info] of [['목록 없음', cut], ['끊기 전에 읽어 둔 목록이 남음', known]]) {
    test(`연결을 끊은 플랫폼의 모델 칸은 정해진 모델로 일한다고 하지 않고 연결하라고 말해요: ${ai} · ${what}`, async (t) => {
      const all = await openPanel(await row(t, { room: 520, ai, info, checkAi: async () => ({ [ai]: { connected: false, available: false } }) }));
      assert.match(all, /설정 › 에이전트에서 연결해 주세요\./);
      assert.doesNotMatch(all, /정해진 모델로 일해요|추론 강도/);
    });
  }
}

const none = async () => ({ ...(await known()), models: [] });
test('연결돼 있는데 목록만 받지 못했으면 예전 말 그대로', async (t) => {
  assert.match(await openPanel(await row(t, { room: 520, info: none })), /모델 목록을 받지 못했어요\. 지금은 Claude Code에 정해진 모델로 일해요\./);
});

test('로그인이 풀린 플랫폼은 로그인 안내', async (t) => {
  const out = await openPanel(await row(t, { room: 520, info: none, checkAi: async () => ({ claude: { available: true, login: 'needed' } }) }));
  assert.match(out, /‘로그인’을 누르면 터미널에서 로그인해요\./);
  assert.doesNotMatch(out, /정해진 모델로/);
});

const OPEN = '에이전트 연결 열기';
const platformRows = (check, ai) => [{ id: ai, label: ai, on: true, note: check ? aiPickLabel(check[ai], aiLabelOf(ai)).text : '' }]; // PlatformRows.jsx 와 같은 상태 글
const off = (ai) => async () => ({ [ai]: { connected: false, available: false } });
for (const ai of ['claude', 'codex', 'kiro']) {
  for (const [what, platform] of [['플랫폼을 고르는 칸', {}], ['시작한 작업(플랫폼이 정해짐)', { items: undefined, locked: true }]]) {
    test(`연결이 끊긴 모델 칸에서 설정 › 에이전트가 바로 열려요: ${what} · ${ai}`, async (t) => {
      const went = [];
      const r = await row(t, { room: 520, ai, info: cut, checkAi: off(ai), platform: { items: (check) => platformRows(check, ai), ...platform, onSettings: () => went.push('settings'), onPanelClose: () => went.push('closed') } });
      const all = await openPanel(r);
      assert.equal(all.split(OPEN).length, 2, `단추는 하나: ${all}`);
      assert.doesNotMatch(all, /설정 › 에이전트에서 연결해 주세요/, '글과 단추로 같은 말을 두 번 하지 않음');
      assert.equal(all.split('연결 안 됨').length, 2, `상태는 한 번만: ${all}`);
      await r.on('.btn', 'onClick');
      assert.deepEqual(went, ['closed', 'settings'], '칸을 닫고 설정을 엶');
      assert.ok(!r.text().includes(OPEN));
    });
  }
}

test('설치가 필요한 플랫폼은 그 말과 설정을 여는 단추를 함께 보여요', async (t) => {
  const show = { onSettings() {} };
  const out = await openPanel(await row(t, { room: 520, info: cut, checkAi: async () => ({ claude: { available: false } }), platform: show }));
  assert.match(out, /설치하고 로그인해 주세요/);
  assert.ok(out.includes(OPEN));
});
test('로그인만 하면 되는 플랫폼에는 설정을 여는 단추를 더하지 않아요', async (t) => {
  const out = await openPanel(await row(t, { room: 520, info: none, checkAi: async () => ({ claude: { available: true, login: 'needed' } }), platform: { onSettings() {} } }));
  assert.match(out, /터미널에서 로그인해요/);
  assert.ok(!out.includes(OPEN));
});
test('연결돼 있으면 설정을 여는 단추가 없어요', async (t) => {
  assert.ok(!(await openPanel(await row(t, { room: 520, info: known, platform: { onSettings() {} } }))).includes(OPEN));
});
test('모델 칸을 여는 네 자리(작업 공간·에이전트 탭의 작업 공간·에이전트 작업·채널 봇)가 모두 설정을 여는 길을 넘겨요', () => {
  const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  assert.match(src('components/WorkspacePanel.jsx'), /workspacePlatform\(\{[^}]*onSettings: \(\) => onOpen\('aiSettings'\)/);
  assert.match(src('components/WorkspaceTab.jsx'), /workspacePlatform\(\{[^}]*onSettings,/);
  assert.match(src('components/Home.jsx'), /<WorkspaceTab [^\n]*[\s\S]{0,400}?onSettings=\{onSettings\}/);
  assert.match(src('components/Home.jsx'), /key: `solo:\$\{skey\}`[^\n]*onSettings/);
  assert.match(src('App.jsx'), /<BotChip key=\{snap\.room\.id\}[\s\S]{0,300}?onSettings=\{\(\) => setOverlay\(\{ type: 'settings', tab: 'ai' \}\)\}/);
});
