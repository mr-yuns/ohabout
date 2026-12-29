// Mac 의 묻기 창(AskPanel): 창을 연 뒤 폰에서 보내기 동의를 거두면 그 자리에서 처음 안내부터 다시 보이고, 동의해야 이어서 물어요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from './support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: AskPanel } = await server.ssrLoadModule('/src/dialogs/AskPanel.jsx');
const agent = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
const OK = { enabled: true, connected: true, noticed: true, noticeKey: 'codex@2/plain', agent, ready: 'ok', reason: '', assist: false };

async function open(t, { status = OK, save = (m, key) => { m.noticed = key === m.now.noticeKey; } } = {}) {
  const m = { noticed: status.noticed, now: { ...status }, asked: [], saved: [], opened: [], closed: 0 };
  const page = await mountMini(t, act);
  globalThis.cancelAnimationFrame ||= clearTimeout;
  let tell;
  const known = {
    onAsk: (fn) => { tell = fn; return () => {}; },
    askStatus: async () => ({ ...m.now, noticed: m.noticed }),
    askStart: async ({ question }) => {
      if (!m.noticed) throw Object.assign(new Error('처음 안내를 먼저 확인해 주세요.'), { code: 'notice' });
      m.asked.push(question);
      return { id: `run-${m.asked.length}` };
    },
  };
  globalThis.window.room = new Proxy({}, { get: (_, k) => known[k] || (String(k).startsWith('on') ? () => () => {} : async () => ({})) });
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await page.render(React.createElement(AskPanel, { question: '배포 일정은?', spaceId: 4, status: { ...status }, me: { id: 1, name: '가온' }, context: null,
    onClose: () => { m.closed += 1; }, onOpenSource: (r) => m.opened.push(r.id), onNoticed: async (key) => { m.saved.push(key); save(m, key); } }));
  await settle();
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
  const one = (sel) => page.container.querySelectorAll(sel)[0];
  return Object.assign(m, {
    text: () => page.container.textContent,
    note: () => one('.ak-note')?.textContent || '',
    field: () => props(one('input')),
    answer: async (refs = []) => { await act(async () => tell({ id: `run-${m.asked.length}`, state: 'answer', text: '금요일이에요', refs, cards: [] })); },
    sources: () => page.container.querySelectorAll('.ak-src'),
    click: async (el) => { await act(async () => props(el).onClick({})); },
    press: async (label) => { await act(async () => { props(page.container.querySelectorAll('button').find((b) => b.textContent === label)).onClick({}); }); await settle(); },
    ask: async (q) => { await act(async () => props(one('input')).onChange({ target: { value: q } })); await act(async () => props(one('form')).onSubmit({ preventDefault() {} })); await settle(); },
  });
}

test('철회한 뒤 이어서 물으면 보내지 않고 처음 안내를 다시 보이며, [물어보기]를 누르면 그 안내의 값을 적고 그 질문을 물음', async (t) => {
  const p = await open(t);
  assert.deepEqual(p.asked, ['배포 일정은?']);
  await p.answer();
  p.noticed = false; // 폰에서 철회
  await p.ask('담당은?');
  assert.deepEqual(p.asked, ['배포 일정은?']);
  assert.match(p.note(), /^Codex에게 물어볼까요\?질문과 채널 메시지 등을 OpenAI로 보내/);
  assert.match(p.text(), /금요일이에요/, '앞의 답은 그대로');
  await p.press('물어보기');
  assert.deepEqual([p.saved, p.asked, p.note()], [['codex@2/plain'], ['배포 일정은?', '담당은?'], '']);
});

test('다시 뜬 안내를 닫으면 앞의 답은 두고 질문을 입력칸에 돌려놓음. 첫 질문이면 창을 닫음', async (t) => {
  const p = await open(t);
  await p.answer();
  p.noticed = false;
  await p.ask('담당은?');
  await p.press('취소');
  assert.deepEqual([p.note(), p.field().value, !!p.field().disabled, p.closed], ['', '담당은?', false, 0]);
  assert.match(p.text(), /금요일이에요/);
  await p.ask('담당은?');
  assert.match(p.note(), /물어볼까요/, '다시 물으면 안내부터');
  assert.deepEqual(p.asked, ['배포 일정은?']);
});

test('여는 사이 철회했거나 도구를 쓰는 에이전트로 바뀌었으면 지금 상태의 안내를 보임', async (t) => {
  const p = await open(t, { status: OK });
  await p.answer();
  Object.assign(p, { noticed: false, now: { ...OK, agent: { id: 'claude', name: 'Claude', maker: 'Anthropic', via: 'native' }, noticeKey: 'claude@2', assist: true } });
  await p.ask('담당은?');
  assert.match(p.note(), /^Claude에게 물어볼까요\?질문과 채널 메시지, 필요하면 사람 목록과 설정 등도 Anthropic으로 보내/);
  await p.press('물어보기');
  assert.deepEqual(p.saved, ['claude@2']);
});

test('동의를 저장하지 못하면 안내를 되풀이하지 않고 까닭을 알림', async (t) => {
  const p = await open(t, { status: { ...OK, noticed: false }, save: () => {} });
  await p.press('물어보기');
  assert.deepEqual([p.asked, p.note()], [[], '']);
  assert.match(p.text(), /처음 안내를 먼저 확인해 주세요/);
});

test('참고한 곳: 서비스 봇 글은 봇 이름, 사람의 봇 글은 별칭이나 "○○님의 봇". 표시가 없는 옛 줄은 이름 그대로 보이고 눌러서 열림(정함 174)', async (t) => {
  const p = await open(t);
  const ref = (id, more) => ({ id, roomId: 1, threadId: null, roomTitle: '배포 준비', authorName: '가온', createdAt: '2026-12-05T01:00:00Z', preview: `글 ${id}`, ...more });
  await p.answer([ref(1, { authorIsAi: true, svcName: '배포 알리미' }), ref(2, { authorIsAi: true }), ref(3), ref(4, { authorName: '' }), ref(5, { authorIsAi: true, authorBotAlias: '도우미' })]);
  const rows = p.sources();
  assert.deepEqual(rows.map((x) => x.querySelector('small').textContent.split(' · ')[0]).slice(0, 3), ['배포 알리미', '가온님의 봇', '가온']);
  assert.match(rows[4].textContent, /도우미 · /);
  assert.doesNotMatch(rows[3].textContent, /알 수 없/, '이름이 없는 줄은 예전처럼 비움');
  for (const row of rows) await p.click(row);
  assert.deepEqual(p.opened, [1, 2, 3, 4, 5]);
});
