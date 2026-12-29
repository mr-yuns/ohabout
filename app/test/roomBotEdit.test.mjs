// 입장 인사·매크로를 두 사람이 함께 고칠 때(D-24): 엇갈렸다는 말로 사람에게 다시 하라고 하지 않고, 겹치지 않으면 앱이 새 판으로 저장해요.
// 같은 칸을 다른 사람이 먼저 고쳤을 때만 알리고, 쓰던 글은 그대로 남아요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { macroPatch, macroRebase, roomBotApi, typing } from '../src/lib/roomMacros.js';
import { mountMini } from './support/miniDom.mjs';

const workDir = fs.mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-room-bot-edit-'));
after(() => fs.rmSync(workDir, { recursive: true, force: true }));

const stale = () => Object.assign(new Error('엇갈림'), { code: 'room_bot_stale' });
const server = (item) => {
  const calls = [];
  const api = async (method, path, body) => {
    calls.push([method, body]);
    if (method === 'GET') return { bot: { on: true }, items: [{ ...item }] };
    if (body.baseRev !== item.rev) throw stale();
    const { baseRev, ...patch } = body;
    Object.assign(item, patch, { rev: item.rev + 1 });
    return { bot: { on: true }, items: [{ ...item }] };
  };
  return { calls, api: roomBotApi(api, 7), item };
};
const seen = { id: 3, rev: 1, kind: 'join', on: true, mode: 'text', text: '어서 오세요' };

test('다른 사람이 다른 칸을 바꿨으면 새 판으로 바로 저장해요', async () => {
  const s = server({ ...seen, rev: 2, on: false });
  const out = await s.api.editItem(seen, { text: '반가워요' });
  assert.deepEqual([out.items[0].text, out.items[0].on, out.items[0].rev], ['반가워요', false, 3]);
  assert.deepEqual(s.calls.map(([m]) => m), ['PATCH', 'GET', 'PATCH']);
});

test('다른 사람이 이미 같은 값으로 바꿨으면 그대로 끝나요', async () => {
  const s = server({ ...seen, rev: 2, on: false });
  const out = await s.api.editItem(seen, { on: false });
  assert.equal(out.items[0].on, false);
  assert.deepEqual(s.calls.map(([m]) => m), ['PATCH', 'GET']);
});

test('같은 칸을 다른 사람이 먼저 고쳤으면 덮어쓰지 않고 알려요', async () => {
  const s = server({ ...seen, rev: 2, text: '환영해요' });
  await assert.rejects(s.api.editItem(seen, { text: '반가워요' }), { code: 'room_bot_stale' });
  assert.equal(s.item.text, '환영해요');
  const gone = roomBotApi(async (method) => { if (method === 'GET') return { bot: {}, items: [] }; throw stale(); }, 7);
  await assert.rejects(gone.editItem(seen, { text: '반가워요' }), { code: 'room_bot_stale' });
  const down = roomBotApi(async () => { throw Object.assign(new Error('끊김'), { code: 'offline' }); }, 7);
  await assert.rejects(down.editItem(seen, { text: '반가워요' }), { code: 'offline' });
});

test('같은 칸을 그사이 두 번 고쳐도 내가 고친 칸이 아니면 저장하고, 쓰기 시작한 뒤 남이 만든 문구는 덮지 않아요', async () => {
  let races = 1;
  const item = { ...seen, rev: 2, on: false };
  const busy = roomBotApi(async (method, path, body) => {
    if (method === 'GET') { const out = { bot: {}, items: [{ ...item }] }; if (races-- > 0) item.rev += 1; return out; } // 읽은 뒤 또 바뀜
    if (body.baseRev !== item.rev) throw stale();
    const { baseRev, ...patch } = body; Object.assign(item, patch, { rev: item.rev + 1 });
    return { bot: {}, items: [{ ...item }] };
  }, 7);
  assert.equal((await busy.editItem(seen, { text: '반가워요' })).items[0].text, '반가워요');

  const made = (text) => roomBotApi(async (method) => { if (method === 'GET') return { bot: {}, items: [{ ...seen, text }] }; throw Object.assign(new Error('있음'), { code: 'room_bot_item_exists' }); }, 7);
  await assert.rejects(made('남이 쓴 인사').saveText('join', null, '내 인사'), { code: 'room_bot_item_exists' });
  assert.equal((await made('같은 인사').saveText('join', null, '같은 인사')).items[0].text, '같은 인사');
});

test('봇 이름: 고치기 시작한 때와 달라졌으면 덮지 않아요', async () => {
  const bot = { name: '배포봇' };
  const api = roomBotApi(async (method, path, body) => { if (method === 'PATCH') Object.assign(bot, body); return { bot: { ...bot }, items: [] }; }, 7);
  await assert.rejects(api.setName('', '알림봇'), { code: 'room_bot_stale' });
  assert.equal(bot.name, '배포봇');
  assert.equal((await api.setName('배포봇', '알림봇')).bot.name, '알림봇');
  assert.equal((await api.setName('', '알림봇')).bot.name, '알림봇', '이미 같은 이름');
});

test('봇 이름: 읽고 쓰는 짧은 틈에 바뀌어도 덮지 않아요. 이름이 아니라 다른 것이 바뀌었으면 다시 읽어 저장해요', async () => {
  const race = (between) => {
    const bot = { name: '', rev: 4 };
    return [bot, roomBotApi(async (method, path, body) => {
      if (method === 'GET') { const out = { bot: { ...bot }, items: [] }; between(bot); return out; }
      if (body.baseRev !== bot.rev) throw stale();
      bot.name = body.name; bot.rev += 1;
      return { bot: { ...bot }, items: [] };
    }, 7)];
  };
  const [named, a] = race((bot) => { if (bot.rev === 4) Object.assign(bot, { name: '배포봇', rev: 5 }); });
  await assert.rejects(a.setName('', '알림봇'), { code: 'room_bot_stale' });
  assert.equal(named.name, '배포봇');
  const [, b] = race((bot) => { if (bot.rev === 4) bot.rev = 5; });
  assert.equal((await b.setName('', '알림봇')).bot.name, '알림봇');
  const [, c] = race((bot) => { bot.rev += 1; });
  await assert.rejects(c.setName('', '알림봇'), { code: 'room_bot_stale' }, '끝없이 되풀이하지 않음');
});

test('고치는 사이 그 인사 항목이 지워졌으면 새로 만들어 저장해요. 켜고 끈 것은 그대로, 그새 남이 만든 것은 덮지 않아요', async () => {
  const gone = (items = []) => {
    const added = [];
    return [added, roomBotApi(async (method, path, body) => {
      if (method === 'GET') return { bot: {}, items };
      if (method === 'PATCH') throw Object.assign(new Error('없음'), { code: 'no_room_bot_item' });
      if (items.length) throw Object.assign(new Error('있음'), { code: 'room_bot_item_exists' });
      added.push(body);
      return { bot: {}, items: [{ ...body, id: 8, rev: 1 }] };
    }, 7)];
  };
  const [added, api] = gone();
  assert.equal((await api.saveText('join', { ...seen, on: false }, '반가워요')).items[0].text, '반가워요');
  assert.deepEqual(added, [{ kind: 'join', on: false, text: '반가워요' }]);
  await assert.rejects(gone([{ ...seen, id: 8, text: '남이 쓴 인사' }])[1].saveText('join', seen, '반가워요'), { code: 'room_bot_item_exists' });
});

test('열 수 없던 글을 새로 쓰는 사이 남이 고쳤으면 덮지 않고 알려요. 켜고 끄는 것은 그대로 저장해요', async () => {
  const shut = { id: 3, rev: 1, kind: 'join', on: true, mode: 'text', locked: 'failed' };
  const s = server({ ...shut, rev: 2 });
  await assert.rejects(s.api.editItem(shut, { text: '내 인사' }), { code: 'room_bot_stale' });
  assert.equal(s.item.text, undefined);
  assert.equal((await s.api.editItem(s.item, { text: '내 인사' })).items[0].text, '내 인사', '알고 다시 저장하면 내 글로');
  const t2 = server({ ...shut, rev: 2 });
  assert.equal((await t2.api.editItem(shut, { on: false })).items[0].on, false);
});

test('매크로: 내가 바꾼 칸만 보내고, 엇갈린 뒤에는 바꾸지 않은 칸만 새 값으로 따라가요', () => {
  const from = { id: 9, rev: 1, name: '배포', desc: '배포 안내', text: '원래 글', mode: 'text', on: true };
  const v = { name: '배포', desc: '내 설명', text: '원래 글', mode: 'text', on: true };
  assert.deepEqual(macroPatch(from, v), { desc: '내 설명' });
  assert.deepEqual(macroRebase(from, { ...from, rev: 2, desc: '남의 설명', text: '남의 글', on: false }, v), { name: '배포', desc: '내 설명', text: '남의 글', mode: 'text', on: false });
  assert.deepEqual(macroPatch({ ...from, locked: true, name: undefined, desc: undefined, text: undefined }, v), { name: '배포', desc: '내 설명', text: '원래 글' }, '열 수 없던 항목은 글 칸을 모두 새로');
  assert.deepEqual(typing(null, '새 글', '처음'), { typed: '새 글', from: '처음' });
  assert.deepEqual(typing({ typed: '새 글', from: '처음' }, '더 쓴 글', '남이 바꾼 글'), { typed: '더 쓴 글', from: '처음' }, '기준은 쓰기 시작한 때 그대로');
  assert.equal(typing({ typed: '새 글', from: '처음' }, '처음', '남이 바꾼 글'), null, '도로 돌려놓으면 고친 것이 없음');
});

test('Mac 화면: 쓰는 동안 다른 관리자가 저장한 글을 말없이 덮지 않고, 매크로는 바꾼 칸만 보내요', async (t) => {
  const listeners = new Set();
  const store = { bot: { on: true, name: '', rev: 1, canEdit: true }, items: [{ ...seen }, { id: 9, rev: 1, kind: 'macro', on: true, mode: 'text', name: '배포', desc: '배포 안내', text: '원래 글' }] };
  const calls = [];
  const copy = () => structuredClone(store);
  const room = {
    onEvent: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    api: async (method, path, body) => {
      calls.push([method, path, body]);
      if (method === 'GET') return copy();
      const it = store.items.find((x) => path.endsWith(`/items/${x.id}`));
      if (it) { if (body.baseRev !== it.rev) throw stale(); const { baseRev, ...patch } = body; Object.assign(it, patch, { rev: it.rev + 1 }); }
      return copy();
    },
  };
  const outfile = join(workDir, 'RoomBotSettings.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/RoomBotSettings.jsx', import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl' } });
  const { default: RoomBotSection } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const frames = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame }; // 움직임은 그리지 않아요
  Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame() {} });
  t.after(() => Object.assign(globalThis, { requestAnimationFrame: frames.raf, cancelAnimationFrame: frames.caf }));
  const { doc, render, view } = await mountMini(t, act);
  Object.assign(view, { room, dispatchEvent() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps$'))];
  const all = (sel) => doc.body.querySelectorAll(sel); // 매크로를 고치는 창은 화면 밖(body)에 떠요
  const press = (label, n = 0) => act(async () => { const b = all('button').filter((x) => x.textContent.startsWith(label))[n]; assert.ok(b, `${label} 단추`); await props(b).onClick({}); await new Promise((r) => setTimeout(r, 20)); }); // [저장]은 요청이 끝나기를 기다리지 않고 돌아와요
  const type = (sel, value, n = 0) => act(async () => props(all(sel)[n]).onChange({ target: { value } }));
  const other = async (id, patch) => { const it = store.items.find((x) => x.id === id); Object.assign(it, patch, { rev: it.rev + 1 }); await act(async () => { for (const fn of listeners) fn({ type: 'event', roomId: 7, event: 'room.bot.changed' }); }); };
  await render(React.createElement(RoomBotSection, { roomId: 7 }));

  // 입장 인사: 내가 쓰는 동안 남이 저장 → 알림을 받아 화면이 새 판을 읽었어도, 첫 [저장]은 덮지 않고 알려요. 쓰던 글은 그대로
  await type('textarea', '내 인사');
  await other(3, { text: '남의 인사' });
  await press('저장');
  assert.equal(store.items[0].text, '남의 인사');
  assert.equal(all('[role="alert"]')[0].textContent, '저장하면 다른 사람이 방금 바꾼 내용이 지금 쓴 것으로 바뀌어요.');
  assert.equal(props(all('textarea')[0]).value, '내 인사');
  await press('저장'); // 알고 다시 누르면 내 글로
  assert.equal(store.items[0].text, '내 인사');
  assert.equal(all('[role="alert"]').length, 0);

  // 매크로: 설명만 고쳤으면 남이 바꾼 글은 그대로
  await act(async () => { const row = all('button').find((x) => x.getAttribute('aria-label') === '수정 /배포'); props(row).onClick({}); });
  const at = all('input').findIndex((x) => props(x).id === 'rb-m9-desc');
  await type('input', '내 설명', at);
  await other(9, { text: '남의 글' });
  await press('저장', all('button').filter((x) => x.textContent.startsWith('저장')).length - 1); // 창 안의 [저장]은 화면의 것 뒤에 있어요
  assert.deepEqual([store.items[1].desc, store.items[1].text], ['내 설명', '남의 글']);
  assert.deepEqual(Object.keys(calls.findLast(([m, p]) => m === 'PATCH' && p.endsWith('/items/9'))[2]).sort(), ['baseRev', 'desc']);
});

test('Mac·폰 화면 모두 고치기 시작한 때의 항목으로 견줘요(지금 목록에서 다시 찾지 않음)', () => {
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const form = read('../src/lib/roomBotForm.js'); // 견주고 저장하는 일은 두 화면이 함께 써요
  assert.match(form, /\(from \? api\.editItem\(from, v\) : api\.addItem\(/);
  assert.match(form, /saveOne\(k, \(from, text\) => api\.saveText\(k, from, text\)\)/);
  assert.match(form, /saveOne\('name', \(from, name\) => api\.setName\(from, name\)\)/);
  assert.match(form, /fn\(draft\[k\]\.from, sent\)/);
  for (const p of ['../src/components/RoomBotSettings.jsx', '../../mobile/src/ui/RoomBotSettings.jsx']) {
    const screen = read(p);
    assert.doesNotMatch(screen, /list\.find\(\(x\) => x\.id === editing\.id\)/, p);
    assert.match(screen, /onSave=\{form\.saveMacro\}/, p);
    assert.match(screen, /const patch = from \? macroPatch\(from, v\) : v;/, p);
    assert.match(screen, /await onSave\(from, patch\)/, p);
    assert.match(screen, /macroRebase\(from, now, v\)/, p);
  }
});
