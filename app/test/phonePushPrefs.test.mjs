// 설정 › 알림 › 폰 알림: 에이전트 두 칸과 서비스 봇 한 칸(D-50). 서비스 봇 칸은 그 기능을 쓰는 계정에만, 그 칸을 모르는 옛 서버에서는 없어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';

// 시험을 적기 전에 묶어요: 앞의 시험이 묶는 사이 모두 끝나면 파일이 끝난 것으로 보고 묶은 폴더를 지워, 뒤의 시험이 통째로 돌지 못해요
const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx' });

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const cut = (from, to) => { const at = main.indexOf(from); assert.ok(at > 0, from); return main.slice(at, main.indexOf(to, at)); };

/** 메인의 두 손잡이를 진짜 코드 그대로 돌려요 */
function hands({ serviceBots, server }) {
  const table = {};
  const sent = [];
  const conn = { api: async (method, path, body) => { sent.push([method, path, body]); Object.assign(server, body || {}); return { prefs: { ...server } }; } };
  new Function('handle', 'needUser', 'conn', 'orchestrator', 'localError', 't', cut('const phonePushOf', 'let notifyTestAt'))(
    (name, fn) => { table[name] = fn; }, () => {}, conn, { me: { features: { serviceBots } } }, (m) => new Error(m), (k) => k);
  return { get: table['push:agentPrefs'], set: table['push:setAgentPrefs'], sent };
}

test('메인: 서비스 봇 칸은 기능을 쓰는 계정이고 서버가 그 칸을 알 때만. 켜고 끄기는 그 값만 보내요', async () => {
  const on = hands({ serviceBots: true, server: { enabled: true, svcBots: true } });
  assert.deepEqual(await on.get(), { agentDone: true, agentNeedsYou: true, enabled: true, svcBots: true });
  assert.deepEqual(await on.set({ svcBots: false }), { agentDone: true, agentNeedsYou: true, enabled: true, svcBots: false });
  assert.deepEqual(on.sent.at(-1), ['PATCH', '/api/me/push-prefs', { svcBots: false }]);
  await assert.rejects(on.set({ svcBots: 'no', enabled: false }), '모양이 틀린 값과 이 화면에 없는 칸은 보내지 않아요');
  assert.deepEqual(await hands({ serviceBots: false, server: { svcBots: true } }).get(), { agentDone: true, agentNeedsYou: true, enabled: true });
  assert.deepEqual(await hands({ serviceBots: true, server: {} }).get(), { agentDone: true, agentNeedsYou: true, enabled: true }, '옛 서버');
});

const LABEL = '서비스 봇이 확인을 기다리거나 멈추면';
const noop = () => {};
async function open(t, first, save = async (patch) => ({ ...first, ...patch })) {
  const page = await mac(t, mods, { room: { agentPushPrefs: async () => first, setAgentPushPrefs: save } });
  await page.open(mods.Settings, { user: { id: 1, name: '김하늘', email: 'u1@example.com', features: {} }, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], initialTab: 'notify', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop });
  await page.settle?.();
  return { page, at: () => page.all('[role="switch"]').find((x) => x.getAttribute('aria-label') === LABEL) };
}

const base = { agentDone: true, agentNeedsYou: true, enabled: true };
test('화면: 서비스 봇 칸을 끄면 그 값만 저장해요', async (t) => {
  const sent = [];
  const { page, at } = await open(t, { ...base, svcBots: true }, async (patch) => { sent.push(patch); return { ...base, svcBots: true, ...patch }; });
  assert.equal(at().getAttribute('aria-checked'), 'true');
  await page.run(() => page.propsOf(at()).onClick({ currentTarget: at(), preventDefault: noop, stopPropagation: noop }));
  await page.settle?.();
  assert.deepEqual(sent, [{ svcBots: false }]);
  assert.equal(at().getAttribute('aria-checked'), 'false');
});

test('화면: 폰 알림이 꺼져 있으면 흐리게', async (t) => {
  const { page, at } = await open(t, { ...base, enabled: false, svcBots: true });
  assert.equal(page.propsOf(at()).disabled, true);
});

test('화면: 메인이 값을 주지 않으면(옛 서버·서비스 봇을 쓰지 않는 계정) 칸도 없어요', async (t) => {
  const { page, at } = await open(t, base);
  assert.equal(at(), undefined);
  assert.ok(page.all('[role="switch"]').some((x) => x.getAttribute('aria-label') === '에이전트가 나를 기다리면'), '에이전트 칸은 그대로');
});
