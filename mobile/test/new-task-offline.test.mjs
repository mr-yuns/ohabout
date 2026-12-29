// 새 작업 시트를 쓰는 중에 Mac 이 꺼져도 시트와 글이 그대로 남고 까닭만 보이는지, 다시 켜지면 이어 쓸 수 있는지(전체 QA 6②).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '@core/index.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';

const { default: HomeAi } = await load('ui/HomeAi.jsx');
const { GRACE_MS } = await load('ui/connNotice.js');
const tick = () => new Promise((r) => setTimeout(r, 30));

async function writing(t, rows) {
  const p = await phone(t);
  const make = p.doc.createElement; // 작은 문서의 폴더 고르기 칸에는 options 가 없어요
  p.doc.createElement = (tag) => { const el = make(tag); if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') }); return el; };
  const remote = Object.assign(new Emitter(), {
    macs: rows, phoneUseOff: false, picked: null, solo: { list: async () => [] }, approvals: { list: async () => [] },
    pickMac(sid) { this.picked = sid; this.emit('macs', this.macs); }, returnMac() { this.picked = null; this.emit('macs', this.macs); },
    info: async () => ({ ais: [{ id: 'claude', name: 'Claude Code', label: 'Claude Code', ok: true, choices: [{ id: 'm1', name: 'Opus 4.5' }], last: {} }], folders: [], defaultFolder: '/w' }),
  });
  Object.defineProperty(remote, 'mac', { get() { return this.macs.find((m) => m.online && (!this.picked || m.sid === this.picked)) || null; } });
  const set = (macs, more = {}) => p.run(async () => { Object.assign(remote, { macs, ...more }); remote.emit('macs', remote.macs); await tick(); });
  const room = quietRoom({ remote, epoch: 1, user: { id: 7, name: '지우' } });
  await p.open(HomeAi, { room, toast() {}, active: true, onOpen() {} });
  await p.run(tick);
  await p.press('새 작업');
  const box = () => p.all('textarea').find((el) => p.propsOf(el).className?.includes('task-compose'));
  assert.ok(box(), '시트가 열림');
  await p.type(box(), '로그인 화면 고쳐 줘');
  await p.settle();
  assert.equal(p.propsOf(p.button('작업 시작')).disabled, false);
  return { p, box, set, remote, button: () => p.propsOf(p.button('작업 시작')) };
}
const A = { sid: 'mac1', device: 'MacBook', online: true, lastSeen: '' };
const B = { sid: 'mac2', device: 'iMac', online: true, lastSeen: '' };

test('쓰는 중에 Mac 이 꺼지면 시트는 그대로 있고 시작만 잠겨요', async (t) => {
  const { p, box, set } = await writing(t, [A]);
  await set([{ ...A, online: false }]);
  await p.run(() => new Promise((r) => setTimeout(r, GRACE_MS + 100))); // 짧은 끊김은 켜진 것으로 봐요(useMacs)
  assert.ok(box(), '시트가 사라지지 않음');
  assert.equal(p.propsOf(box()).value, '로그인 화면 고쳐 줘');
  assert.equal(p.propsOf(p.button('작업 시작')).disabled, true);
  assert.match(p.text(), /Mac 꺼짐/);
  await set([A]);
  await p.run(tick);
  assert.equal(p.propsOf(box()).value, '로그인 화면 고쳐 줘');
  assert.equal(p.propsOf(p.button('작업 시작')).disabled, false);
});

test('쓰는 중에 Mac 에서 폰 사용을 꺼도 시작이 잠겨요', async (t) => {
  const { p, box, set, button } = await writing(t, [A]);
  await set([A], { phoneUseOff: true });
  await p.run(() => new Promise((r) => setTimeout(r, GRACE_MS + 100)));
  assert.equal(p.propsOf(box()).value, '로그인 화면 고쳐 줘');
  assert.equal(button().disabled, true);
  assert.match(p.text(), /폰 사용 꺼짐/);
  await set([A], { phoneUseOff: false });
  assert.equal(button().disabled, false);
});

test('Mac 이 두 대일 때 쓰던 Mac 만 꺼져도 시트를 닫거나 다른 Mac 으로 바꾸지 않고, 닫은 뒤 새로 열면 켜진 Mac 에서 써요', async (t) => {
  const { p, box, set, button } = await writing(t, [A, B]);
  await set([{ ...A, online: false }, B]);
  await p.run(tick);
  assert.equal(p.propsOf(box())?.value, '로그인 화면 고쳐 줘');
  assert.equal(button().disabled, true);
  assert.match(p.text(), /Mac 꺼짐/);
  await p.press('닫기');
  await p.run(() => new Promise((r) => setTimeout(r, 450)));
  await p.press('새 작업');
  await p.settle();
  assert.equal(p.propsOf(box()).value, '로그인 화면 고쳐 줘');
  assert.equal(button().disabled, false);
});

test('쓰는 중에 다른 Mac 이 깨어나도 쓰던 Mac 으로 이어 쓰고, 닫으면 자동으로 돌아가요', async (t) => {
  const { p, box, set, remote, button } = await writing(t, [A]);
  await set([B, A]); // 자동은 이제 B
  await p.settle();
  assert.equal(p.propsOf(box()).value, '로그인 화면 고쳐 줘');
  assert.equal(remote.mac.sid, 'mac1');
  assert.equal(button().disabled, false);
  assert.doesNotMatch(p.text(), /Mac 꺼짐/);
  await p.press('닫기');
  await p.run(() => new Promise((r) => setTimeout(r, 450)));
  assert.equal(remote.picked, null);
  assert.equal(remote.mac.sid, 'mac2');
});
