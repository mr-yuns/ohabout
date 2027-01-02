// 처음 쓰는 폴더 등을 폰에서 묻기: Mac 이 confirm_needed 로 돌려보낸 요청을 승인하면 그 표를 실어 다시 보내요(bridge/remote.js #orAgree, src/ui/UsePrompt.jsx).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { folderOptions } from '../src/ui/aiState.js';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = 'a'.repeat(24);
const mark = (c) => c.repeat(64);

/** 폰의 다리 하나. mac(op, args): Mac 이 할 답. 물음마다 yes 로 답해요 */
function phone(mac, yes) {
  const asked = [], seen = [];
  const remote = new RemoteAi({
    authorizeAi: () => true, me: () => ME, timeoutMs: 2000, confirmUse: async (q) => { asked.push(q); return yes; },
    send: (m) => {
      const { op, args } = openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
      if (op !== 'consent.preflight') seen.push([op, args]);
      const reply = op === 'consent.preflight' ? { ok: true, value: { provider: 'claude' } } : mac(op, args);
      setTimeout(() => {
        const s = sealToSelf({ t: 'result', re: m.id, ...reply }, ME, { dir: 'm2p', from: 'mac-dev' });
        remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC, body: s.body });
      }, 0);
      return true;
    },
  });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: '2026-12-01T00:00:00Z' }] });
  return { remote, asked, seen };
}
const need = (m, more) => ({ ok: false, error: { code: 'confirm_needed', message: '먼저', key: 'notes.local.solo.sendOnMacFirst', params: { mark: m, ...more } } });

test('보내기: 폴더, 이어서 열린 작업을 묻고 승인한 표를 실어 같은 요청을 다시 보내요. 취소면 cancelled', async () => {
  const mac = (op, a) => (a.agree === mark('b') ? { ok: true, value: { queued: true } } : a.agree === mark('a') ? need(mark('b'), { ask: 'elsewhere' }) : need(mark('a'), { ask: 'folder', name: 'work' }));
  const yes = phone(mac, true);
  assert.deepEqual(await yes.remote.solo.send('claude:k1', '이어서', { askId: 'ask-12345678' }), { queued: true });
  assert.deepEqual(yes.asked.map((q) => q.ask), ['folder', 'elsewhere']);
  assert.deepEqual(yes.seen.map(([op, a]) => [op, a.text, a.askId, a.agree]), [undefined, mark('a'), mark('b')].map((m) => ['solo.send', '이어서', 'ask-12345678', m]));
  const no = phone(mac, false);
  await assert.rejects(no.remote.solo.send('claude:k1', '이어서'), { code: 'cancelled' });
  assert.equal(no.seen.length, 1);
  const stuck = phone(() => need(mark('a'), { ask: 'folder' }), true);
  await assert.rejects(stuck.remote.solo.send('claude:k1', '이어서'), { code: 'confirm_needed' }, '승인했는데 같은 것을 또 물으면 끝없이 묻지 않음');
  assert.equal(stuck.asked.length, 1);
});

test('분기·새 작업·변경 사항도 같은 물음을 거치고, 취소하면 아무 일도 하지 않아요', async () => {
  const mac = (op, a) => (op === 'review.list' && !a.ask ? { ok: true, value: { none: true, why: 'unconfirmed' } } : a.agree === mark('a') ? { ok: true, value: op === 'review.list' ? { git: true, files: [] } : { key: 'claude:new' } } : need(mark('a'), { ask: 'folder', name: 'work' }));
  const yes = phone(mac, true);
  assert.equal(await yes.remote.solo.fork('claude:k1'), 'claude:new');
  assert.equal(await yes.remote.solo.start('claude', '/work'), 'claude:new');
  assert.equal((await yes.remote.review.list({ kind: 'solo', key: 'claude:k1' }, { scope: 'uncommitted' })).git, true);
  const no = phone(mac, false);
  assert.equal(await no.remote.solo.fork('claude:k1'), '');
  await assert.rejects(no.remote.solo.start('claude', '/work'), { code: 'cancelled' });
  for (let i = 0; i < 2; i += 1) assert.deepEqual(await no.remote.review.list({ kind: 'solo', key: 'claude:k1' }, { scope: 'uncommitted' }), { none: true, why: 'unconfirmed' });
  assert.equal(no.asked.length, 3, '취소한 작업의 변경 사항은 다시 묻지 않음');
  no.remote.reset();
  assert.equal(no.remote.notViewed.size, 0, '다음 계정은 다시 물음');
});

test('폴더 목록: 내 작업이 있던 폴더도 뒤에 보이고 겹치지 않아요', () => {
  assert.deepEqual(folderOptions({ defaultFolder: '/a', folders: ['/a', '/b'], askFolders: ['/b', '/c'] }).map((o) => o.value), ['', '/b', '/c']);
});

test('묻는 창: Mac 확인 창과 같은 글·단추이고 승인만 true', async (t) => {
  const doc = fakePage(t);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: UsePrompt } = await server.ssrLoadModule('/src/ui/UsePrompt.jsx');
  const { createRoot } = await import('react-dom/client');
  const room = { epoch: 1 };
  const root = createRoot(doc.body.appendChild(doc.createElement('div')));
  await act(async () => root.render(React.createElement(UsePrompt, { room })));
  const buttons = () => findAll(doc.body, (n) => n.tagName === 'BUTTON' && /\bbtn\b/.test(n.getAttribute('class') || ''));
  let answer;
  const ask = (q) => act(async () => { room.askUse(q).then((x) => { answer = x; }); });
  const press = (label) => act(async () => { await propsOf(buttons().find((b) => b.textContent === label)).onClick({}); });
  await ask({ ask: 'folder', name: 'work', warn: '', dir: '', servers: 'repo', n: 1, more: 0 });
  assert.match(doc.body.textContent, /‘work’ 폴더에서 에이전트를 쓸까요\?.*폴더의 MCP 서버\(repo\)도 사용해요\./s);
  assert.deepEqual(buttons().map((b) => b.textContent), ['거절', '승인']);
  await press('승인');
  assert.equal(answer, true);
  await ask({ ask: 'home' });
  assert.match(doc.body.textContent, /홈 폴더 전체에서 에이전트를 쓸까요\?/);
  await press('거절');
  assert.equal(answer, false);
  await ask({ ask: 'elsewhere' });
  assert.match(doc.body.textContent, /이 작업을 여기서 이어 갈까요\?/);
  await act(async () => root.unmount());
  assert.deepEqual([answer, room.askUse], [false, undefined]);
});

test('에이전트 작업 가져오기: Mac 창의 물음을 표로 묻고, 이어서 남은 되풀이는 "옮기기"로 물어 같은 요청을 다시 보내요. 취소면 null', async () => {
  const mac = (op, a) => {
    if (op !== 'ws.adoptSession') return { ok: true, value: {} };
    if (a.agree !== mark('c')) return need(mark('c'), { ask: 'adopt', how: 'move', kind: 'channel', name: '결제 정리' });
    if (a.stopRepeats !== true) return { ok: false, error: { code: 'repeats_left', message: '되풀이', key: 'session.repeats.left', params: { n: 2 } } };
    return { ok: true, value: { workspace: { has: true } } };
  };
  const yes = phone(mac, true);
  const stopsAsked = [];
  yes.remote.confirmRepeats = async (n, jobs, what) => { stopsAsked.push([n, jobs, what]); return true; };
  assert.deepEqual(await yes.remote.ws.adoptSession(5, 'claude', 'claude:s1'), { has: true });
  assert.deepEqual(yes.asked.map((q) => [q.ask, q.how]), [['adopt', 'move']]);
  assert.deepEqual(stopsAsked, [[2, 0, 'move']]);
  assert.deepEqual(yes.seen.filter(([op]) => op === 'ws.adoptSession').map(([, a]) => [a.agree || '', a.stopRepeats === true, a.repeats]), [['', false, undefined], [mark('c'), false, undefined], [mark('c'), true, 2]]);
  const no = phone(mac, false);
  assert.equal(await no.remote.ws.adoptSession(5, 'claude', 'claude:s1'), null, '물음에서 취소');
  const later = phone(mac, true);
  later.remote.confirmRepeats = async () => false;
  assert.equal(await later.remote.ws.adoptSession(5, 'claude', 'claude:s1'), null, '되풀이 물음에서 취소');
});

test('가져오기 물음의 글: Mac 확인 창(ai:adoptSession)과 같은 문장·같은 단추(ko·en)', async (t) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { askText } = await server.ssrLoadModule('/src/ui/UsePrompt.jsx');
  const { createI18n } = await server.ssrLoadModule('/@fs' + fileURLToPath(new URL('../../app/core/i18n/index.mjs', import.meta.url)));
  const ko = createI18n('ko').t, en = createI18n('en').t;
  assert.equal(askText(ko, { ask: 'adopt', how: 'move', kind: 'channel', name: '결제 정리' }), '‘결제 정리’ 작업을 이 채널의 작업 공간으로 옮길까요?');
  assert.equal(askText(ko, { ask: 'adopt', how: 'move', kind: 'dm', name: '', jobs: 3, repeats: 1 }), '‘이름 없는 작업’ 작업을 이 다이렉트 메시지의 작업 공간으로 옮길까요? 백그라운드 작업 3개와 되풀이 1개가 멈춰요.');
  assert.equal(askText(ko, { ask: 'adopt', how: 'folder', kind: 'channel', folder: 'shop', servers: 'db', n: 1 }), '이 채널의 작업 폴더를 ‘shop’ 폴더로 바꿀까요? 이 작업을 쓰던 폴더예요. 내용이 답으로 공유될 수 있어요. 폴더의 MCP 서버(db)도 사용해요.');
  assert.match(askText(ko, { ask: 'adopt', how: 'folder', kind: 'channel', folder: 'shop', warn: 'home', dir: 'Documents', unsure: 1 }), /~\/Documents 전체예요\. 개인 파일도 답으로 공유될 수 있어요\. 백그라운드 작업이나 되풀이가 멈출 수 있어요\.$/);
  const enText = askText(en, { ask: 'adopt', how: 'move', kind: 'channel', name: 'Checkout' });
  assert.match(enText, /Checkout/);
  assert.doesNotMatch(enText, /[가-힣]/);
});
