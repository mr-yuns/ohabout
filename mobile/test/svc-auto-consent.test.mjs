// 폰 봇 화면에서 자동 실행의 보내기 허용 묻기(D-52 · 정함 132): Mac 이 물어야 한다고 알려 준 것만, 봇에게 시킬 때와 같은 창으로 묻고, 답은 서버(허용)나 Mac(보내지 않기)에 닿아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { SvcBotChat, forgetSvcBots } = await load('ui/SvcBots.jsx');
const { default: AiConsentPrompt } = await load('ui/AiConsentPrompt.jsx');
const { triggerRows } = await load('ui/svcBots.js');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null };
const TRG = { id: 5, kind: 'schedule', state: 'on', action: 'ai', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, nextAt: '2026-12-28T00:00:00Z', text: '정리해 줘' };
const grant = (roomId = null) => ({ provider: 'claude', scope: 'service', roomId, version: 1 });
const rooms = [{ id: 50, title: '배포 준비', spaceId: 2 }];
const wait = (page, ms = 450) => page.run(() => new Promise((r) => setTimeout(r, ms)));

async function open(t, { fail = null, active = true, runs = [], live = [], ...o } = {}) {
  const w = { grants: o.grants || [], marks: !!o.marks, no: [], toasts: [], consent: 'consent' in o ? o.consent : [grant()], opens: 0, late: false, changed: [] };
  const remote = {
    mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on: (name, fn) => { if (name === 'svcBots') w.changed.push(fn); }, off() {},
    svcBots: {
      newId: () => 'n1', open: async () => { w.opens++; return { bot: BOT, runs, active: live, triggers: [TRG], more: false, consent: w.consent }; },
      noSend: async (botId, g) => { w.no.push([botId, g.provider, g.roomId]); w.consent = w.consent.filter((x) => x.roomId !== g.roomId); return { ok: true, ...(w.late ? { allowed: true } : {}) }; },
    },
  };
  const room = quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 }, epoch: 1, api: async (method, path, body) => {
    if (path !== '/api/me/ai-consents') return {};
    if (method === 'PUT') { if (fail) throw fail; const { allowed, ...g } = body; w.grants.push(g); w.consent = w.consent.filter((x) => x.roomId !== g.roomId); }
    return { grants: w.grants, ...(w.marks ? { auto: true } : {}) };
  } });
  const page = await phone(t);
  t.after(() => forgetSvcBots());
  const toast = (text) => w.toasts.push(text);
  const h = page.h;
  const View = ({ on }) => h('div', null, h(SvcBotChat, { room, botId: 1, active: on, me: { id: 7 }, rooms, toast, onBack() {} }), h(AiConsentPrompt, { room, userId: 7, rooms, spaces: [{ id: 2, name: '팀' }], toast }));
  await page.open(View, { on: active });
  w.page = page;
  const send = () => page.all('button').filter((b) => b.textContent.trim() === '보내기').at(-1); // 뒤의 입력칸에도 [보내기]가 있어요
  w.agree = async () => { for (let i = 0; i < 30 && page.propsOf(send()).disabled; i += 1) await wait(page, 50); await page.on(send(), 'onClick'); }; // 막 뜬 창의 단추는 잠깐 눌리지 않아요
  w.asking = () => /보낼까요/.test(page.text());
  return w;
}

test('봇 화면을 열면 묻고, 보내기를 누르면 허용을 저장해요. 같은 자리에서 다시 묻지 않아요', async (t) => {
  const w = await open(t);
  await wait(w.page);
  assert.match(w.page.text(), /Claude.*에 서비스 봇 자료를 보낼까요\?/);
  assert.match(w.page.text(), /자동 실행/);
  await w.agree();
  assert.deepEqual([w.grants, w.no], [[{ ...grant() }], []]);
  await wait(w.page);
  assert.equal(w.asking(), false);
  assert.ok(w.opens > 1, '바뀐 것을 다시 읽어요');
});

test('보내지 않기를 누르면 Mac 에 알려 그 자동 실행을 끄고, 채널의 것은 따로 물어요', async (t) => {
  const w = await open(t, { consent: [grant(), grant(50)] });
  await wait(w.page);
  await w.page.press('보내지 않기');
  assert.deepEqual([w.grants, w.no], [[], [[1, 'claude', null]]]);
  await wait(w.page, 900);
  assert.match(w.page.text(), /배포 준비의 서비스 봇 요청과 자동 실행/);
  await w.page.press('보내지 않기');
  assert.deepEqual(w.no.at(-1), [1, 'claude', 50]);
});

test('직접 시키는 일만 허용해 둔 사람에게는 자동 실행만 한 번 물어요(정함 149)', async (t) => {
  const w = await open(t, { marks: true, grants: [grant()], consent: [{ ...grant(), auto: true }] });
  await wait(w.page);
  assert.match(w.page.text(), /에 자동 실행 자료도 보낼까요\?/);
  await w.agree();
  assert.deepEqual(w.grants.at(-1), { ...grant(), auto: true });
  await wait(w.page);
  assert.equal(w.asking(), false);
});

test('폰에서 보내지 않기를 눌렀는데 그사이 다른 기기에서 허용했으면, 말없이 넘기지 않고 알리고 지금 상태를 다시 읽어요', async (t) => {
  const w = await open(t);
  await wait(w.page);
  w.late = true;
  const { opens } = w;
  await w.page.press('보내지 않기');
  await wait(w.page, 50);
  assert.deepEqual([w.no.length, w.toasts], [1, ['다른 기기에서 이미 허용했어요.']]);
  assert.ok(w.opens > opens);
});

test('저절로 뜬 물음은 뜨는 순간의 누름과 치던 글쇠를 받지 않아요. 같은 화면에서 봇이 쓰는 AI 가 바뀌면 다시 물어요', async (t) => {
  const w = await open(t);
  await wait(w.page);
  assert.ok(w.asking());
  const guard = w.page.all('.press-guard').at(-1);
  assert.ok(guard && w.page.propsOf(guard).onClickCapture, '누름을 가려요');
  await w.page.press('보내지 않기');
  w.consent = [{ provider: 'codex', scope: 'service', roomId: null, version: 1 }];
  await w.page.run(async () => { for (const fn of w.changed) fn({ changed: true }); });
  await wait(w.page, 900);
  assert.match(w.page.text(), /Codex.*보낼까요/);
});

test('묻는 사이 까닭이 없어지면 떠 있는 물음을 거두고, 새 AI 로 필요한 것만 다시 물어요', async (t) => {
  const w = await open(t);
  await wait(w.page);
  assert.match(w.page.text(), /Claude.*보낼까요/);
  const change = (consent) => { w.consent = consent; return w.page.run(async () => { for (const fn of w.changed) fn({ changed: true }); }); };
  await change([{ provider: 'codex', scope: 'service', roomId: null, version: 1 }]);
  await wait(w.page, 900);
  assert.match(w.page.text(), /Codex.*보낼까요/);
  assert.doesNotMatch(w.page.text(), /Claude.*보낼까요/);
  await change([]); // Mac 에서 먼저 정했어요
  await wait(w.page, 400);
  assert.equal(w.asking(), false);
  assert.deepEqual([w.grants, w.no, w.toasts], [[], [], []], '거둔 물음은 답이 아니에요');
  await change([grant()]); // 다시 정해야 하면 또 물어요
  await wait(w.page, 900);
  assert.match(w.page.text(), /Claude.*보낼까요/);
});

test('저장하지 못하면 알리고, 끄지도 허용하지도 않아요', async (t) => {
  const w = await open(t, { fail: Object.assign(new Error('끊김'), { code: 'offline' }) });
  await wait(w.page);
  await w.agree();
  assert.deepEqual([w.grants, w.no, w.toasts.length], [[], [], 1]);
});

for (const [why, o] of [['알려 주지 않는 옛 Mac', { consent: undefined }], ['물을 것이 없음', { consent: [] }], ['보고 있지 않은 화면', { active: false }]]) {
  test(`묻지 않아요: ${why}`, async (t) => {
    const w = await open(t, o);
    await wait(w.page);
    assert.equal(w.asking(), false);
  });
}

test('자동 실행 시트: 허용하지 않아 꺼진 것은 까닭을 보여요. 사람이 끈 것은 그대로', () => {
  const rows = triggerRows([{ ...TRG, state: 'paused', pausedBy: 'consent' }, { ...TRG, id: 6, state: 'paused' }, { ...TRG, id: 7, kind: 'github', state: 'paused', pausedBy: 'conn', events: { groups: ['ci_failed'] } }], '말벗');
  assert.deepEqual(rows.map((r) => [r.off, r.when]), [[true, '이 AI로 보내는 데 동의해야 해요.'], [true, '꺼져 있어요'], [true, '연결이 끊겨 멈췄어요']]);
});

// Mac 이 폰에 주는 실행 줄에는 봇 번호가 없어요(app/electron/remoteSvc.mjs runView)
const held = (roomId = null, extra = {}) => ({ id: 9, kind: 'schedule', state: 'running', triggerId: 5, roomId, createdAt: '2026-12-28T00:00:00Z', startedAt: '2026-12-28T00:00:00Z', ...extra });
const live = [{ runId: 9, botId: 1, kind: 'schedule', state: 'needs_owner' }];
test('닫은 물음은 기다리는 줄의 [보기]로 다시 열려요(정함 170). 답할 것이 없는 줄에는 단추가 없어요', async (t) => {
  const w = await open(t, { runs: [held()], live });
  await wait(w.page);
  assert.ok(w.asking());
  await w.page.on(w.page.all('[aria-label="닫기"]').at(-1), 'onClick');
  await wait(w.page, 900);
  assert.equal(w.asking(), false, '저절로는 다시 뜨지 않아요');
  assert.match(w.page.text(), /내 승인을 기다려요/);
  await w.page.press('보기');
  await wait(w.page, 50);
  assert.ok(w.asking());
  await w.agree();
  assert.equal(w.grants.length, 1);
  await wait(w.page);
  assert.equal(w.page.all('button').filter((b) => b.textContent.trim() === '보기').length, 0, '답한 뒤');
});
for (const [why, run] of [['다른 채널의 일', held(50)], ['사람이 시킨 일', held(null, { kind: 'manual' })]]) {
  test(`[보기] 없음: ${why}`, async (t) => {
    const w = await open(t, { runs: [run], live, active: false });
    assert.equal(w.page.all('button').filter((b) => b.textContent.trim() === '보기').length, 0);
  });
}
