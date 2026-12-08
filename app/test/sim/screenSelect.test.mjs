// Real-window check of the sim screen reader on a fixture DOM (app/scripts/sim/screen.mjs): the re-review action in the pick bar is reached by
// the same path a person takes: hover-only message tool (more) -> menu item (select) -> row clicks -> pick bar. The page is a small stand-in
// built with the app's own class names and labels, so the app build is not needed. macOS: node --test test/sim/screenSelect.test.mjs
// (not in the default npm test glob).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, until } from '../../scripts/electronHarness.mjs';
import { readScreen, act } from '../../scripts/sim/screen.mjs';
import { createI18n } from '../../core/i18n/index.mjs';

const { t } = createI18n('ko');
let h;
let ui;

const fixture = (labels) => `(() => {
  const L = ${JSON.stringify(labels)};
  document.body.innerHTML = '';
  document.body.style.cssText = 'margin:0;font:14px sans-serif';
  const room = document.createElement('div');
  room.innerHTML = '<header class="room-header"><h1>Lunch allergens</h1></header><div id="list"></div><div id="foot"></div>';
  document.body.append(room);
  const list = room.querySelector('#list');
  const foot = room.querySelector('#foot');
  let picking = false; const picked = new Set();
  for (const [id, who, text] of [[1, 'Test Owner', 'refund policy changed'], [2, 'Test Owner', 'ship on Friday']]) {
    const row = document.createElement('div');
    row.className = 'msg'; row.dataset.mid = String(id); row.style.cssText = 'padding:12px;border-bottom:1px solid #ccc;position:relative';
    row.innerHTML = '<div class="msg-body">' + who + ' ' + text + '</div><div class="msg-actions" style="position:static;display:flex;opacity:1;transform:none;margin:0"></div>';
    const more = document.createElement('button');
    more.dataset.act = 'more'; more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-label', L.moreOf.replace('{who}', who)); more.textContent = '...';
    row.querySelector('.msg-actions').append(more);
    more.addEventListener('click', () => {
      document.querySelector('[role=menu]')?.remove();
      const menu = document.createElement('div');
      menu.setAttribute('role', 'menu'); menu.style.cssText = 'position:fixed;left:40px;top:120px;background:#fff;border:1px solid #888;padding:6px;z-index:9';
      const item = document.createElement('button');
      item.setAttribute('role', 'menuitem'); item.textContent = L.select;
      item.addEventListener('click', () => { menu.remove(); picking = true; draw(); });
      menu.append(item); document.body.append(menu);
    });
    row.addEventListener('click', (e) => { if (!picking || e.target === more) return; picked.has(id) ? picked.delete(id) : picked.add(id); draw(); });
    list.append(row);
  }
  function draw() {
    foot.innerHTML = '';
    if (!picking) return;
    const bar = document.createElement('div');
    bar.className = 'pick-bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', L.pickBar); bar.style.cssText = 'padding:10px';
    const mk = (name) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = name; if (picked.size === 0) b.setAttribute('aria-disabled', 'true'); return b; };
    bar.append(Object.assign(document.createElement('span'), { textContent: L.count.replace('{n}', picked.size) }), mk(L.review), mk(L.cancel));
    foot.append(bar);
    for (const r of list.children) r.style.background = picked.has(Number(r.dataset.mid)) ? '#def' : '';
  }
})()`;

before(async () => {
  h = await createHarness({ prefix: 'ohabout-sim-select-', serverOptions: { rateLimit: false } });
  await h.writeFakes();
  await h.startServer();
  ui = await h.openClient('p1', { fillMode: 'replace', firstLine: true, cdpTimeout: 30000 });
  await until(async () => { await ui.read('document.body.innerHTML'); return true; }, 'window page ready', 60000);
  await ui.read(fixture({
    moreOf: t('chat.msg.moreOf', { who: '{who}' }), select: t('misc.msg.pick'), pickBar: t('chat.room.pickBar'),
    count: t('chat.room.pickCount', { count: '{n}' }), review: t('flow.review.pickAction'), cancel: t('common.cancel'),
  }));
}, { timeout: 120000 });

after(async () => { await h?.cleanup(); });

const named = (screen, role, name) => screen.controls.find((c) => c.role === role && c.name === name);

test('screen lists 다시 검토 after entering select mode via the hover tool (fixture DOM)', { timeout: 60000 }, async () => {
  let s = await readScreen(ui);
  assert.ok(!named(s, 'button', t('flow.review.pickAction')), 'the re-review action is not on screen before select mode');
  const more = s.controls.find((c) => c.role === 'button' && c.name.includes(t('chat.msg.more')) && c.name.includes('refund policy'));
  assert.ok(more, `hover-only more tool listed: ${JSON.stringify(s.controls.map((c) => c.name))}`);
  assert.deepEqual(await act(ui, { type: 'click', ref: more.ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return x.controls.some((c) => c.role === 'menuitem' && c.name === t('misc.msg.pick')) && x; }, 'select menu item listed');
  assert.deepEqual(await act(ui, { type: 'click', ref: s.controls.find((c) => c.role === 'menuitem' && c.name === t('misc.msg.pick')).ref }, s), { ok: true });
  s = await until(async () => { const x = await readScreen(ui); return named(x, 'button', t('flow.review.pickAction')) && x; }, 'pick bar with the re-review action');
  assert.match(s.text, new RegExp(t('chat.room.pickCount', { count: '0' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});
