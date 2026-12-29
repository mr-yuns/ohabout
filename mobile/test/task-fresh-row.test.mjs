// 작업 화면을 연 뒤에 시작한 일도 [삭제]·[보관] 확인이 말해요(열 때 받은 줄로 묻지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join, line, mac } from './support/twoMacs.mjs';
import { till } from './support/till.mjs';
import { heldTimers } from '../../app/test/support/heldTimers.mjs';

const { SoloChat } = await load('ui/HomeAi.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const KEY = 'solo:claude:k1';

async function open(t, locale) {
  const s = await phone(t, locale); const a = mac('a', { device: 'MacBook', key: KEY, log: [line('a0', '첫 요청', 'me'), line('a1', '답')] });
  const make = s.doc.createElement.bind(s.doc); // 칩의 글자 폭을 재는 캔버스
  s.doc.createElement = (tag, ...x) => Object.assign(make(tag, ...x), tag === 'canvas' ? { getContext: () => ({ measureText: (v) => ({ width: v.length * 8 }) }) } : {});
  const p = join(RemoteAi, [a]); const room = quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 }, rooms: [], aiDrafts: null });
  const act = async (fn) => { await s.run(fn); for (let i = 0; i < 6; i += 1) await s.settle(); };
  await s.open(SoloChat, { room, sKey: KEY, ai: 'claude', name: '장바구니', cwd: '/w', mac: a.sid, row: { key: KEY, ai: 'claude', name: '장바구니', at: 1 }, me: { id: 7 }, toast() {}, onBack() {} }); await act(() => {});
  t.after(() => s.run(() => new Promise((ok) => { setTimeout(ok, 400); }))); // 시트가 닫히며 움직이는 것까지
  const click = (label) => act(() => { void s.propsOf(s.button(label)).onClick({ preventDefault() {}, stopPropagation() {} }); });
  return { s, a, act, click, text: () => s.doc.body.textContent.replace(/\n/g, ' '), deleted: () => a.asked.filter(([op]) => op === 'solo.manage') };
}

for (const [locale, info, remove, says] of [['ko', '작업 정보', '삭제', /하던 일과 백그라운드 작업 2개가 멈춰요/], ['en', 'Task info', 'Delete', /2 background tasks/]]) {
  test(`연 뒤에 일을 시작한 작업의 [삭제]는 지금 멈추는 것을 말해요(${locale})`, async (t) => {
    const v = await open(t, locale);
    v.a.row = { busy: true, bgTasks: 2 };
    await v.click(info); await v.click(remove);
    assert.match(v.text(), says); assert.deepEqual(v.deleted(), []);
  });
}

test('Mac 이 답하지 않아도 [삭제] 확인은 1.5초 안에 알고 있던 줄로 떠요', async (t) => {
  const v = await open(t, 'ko');
  v.a.dead = true;
  await v.click('작업 정보');
  const wait = heldTimers(t, 1500);
  await v.click('삭제');
  assert.deepEqual([wait.size, /삭제할까요/.test(v.text())], [1, false], 'Mac 의 답을 1.5초만 기다림');
  await v.act(() => { wait.fire(); });
  await till(() => /삭제할까요/.test(v.text()), '확인');
});

for (const label of ['삭제', '보관']) {
  test(`[${label}]: 누르고 기다리는 동안 시트에 그 줄이 도는 표시로 남고 다른 줄은 잠기며, 시트를 닫으면 그만둬요`, async (t) => {
    const v = await open(t, 'ko'), item = (x) => v.s.all('.sheet-item').find((b) => b.textContent.trim() === x);
    v.a.dead = true; v.a.row = { busy: true };
    await v.click('작업 정보'); await v.click(label);
    assert.deepEqual([v.s.propsOf(item(label))['aria-busy'], item(label).querySelectorAll('.spin').length, v.s.propsOf(item('이름 바꾸기')).disabled], [true, 1, true]);
    assert.doesNotMatch(v.text(), /할까요/);
    await v.click('닫기'); await v.act(() => new Promise((ok) => { setTimeout(ok, 1700); }));
    assert.doesNotMatch(v.text(), /할까요/, '닫은 뒤에는 묻지 않음'); assert.deepEqual(v.deleted(), []);
  });
}
