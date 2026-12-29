// 폰 봇 화면의 [지금 하기]: 앞에 누른 것의 늦은 답이 새로 누른 번호를 지우지 않아요(지우면 답이 끊겼을 때 같은 번호로 다시 보내지 못해 두 번 돌아요).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { SvcBotChat } = await load('ui/SvcBots.jsx');
const { aiDraft } = await load('ui/aiDraft.js');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', live: [], last: null };

for (const [how, answer] of [['받았다는 답', (x) => x.ok({})], ['거절', (x) => x.no(Object.assign(new Error('바빠요'), { code: 'busy' }))]]) {
  test(`[지금 하기]를 다시 누른 뒤 앞의 것에 늦게 온 ${how}: 새 번호는 남고, 새 번호의 답에만 비워요`, async (t) => {
    const calls = [], on = {};
    let runs = [];
    const remote = {
      mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {},
      svcBots: {
        newId: () => `n${calls.length + 1}`,
        open: async () => ({ bot: BOT, runs, active: [], triggers: [], more: false }),
        runNow: (botId, askId) => new Promise((ok, no) => { calls.push({ askId, ok, no }); }),
      },
    };
    const room = quietRoom({ remote, on: (type, fn) => { (on[type] ||= []).push(fn); }, serverUrl: 'https://a.example', user: { id: 7 } });
    const page = await phone(t);
    await page.open(SvcBotChat, { room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
    const now = () => aiDraft(room, 7, 'svc:1').state.note?.now?.askId;
    const press = async () => { await page.press('더 보기'); await page.press('지금 하기'); };
    await press();
    assert.equal(now(), 'n1');
    runs = [{ id: 6, kind: 'manual', state: 'done', askId: 'n1', summary: { text: '했어요' } }]; // 답보다 먼저 실행 목록에 나타남
    await page.run(() => { for (const fn of on.foreground) fn(); });
    assert.equal(now(), undefined);
    await press();
    assert.deepEqual([now(), calls.map((x) => x.askId)], ['n2', ['n1', 'n2']]);
    await page.run(() => answer(calls[0]));
    assert.equal(now(), 'n2');
    await page.run(() => answer(calls[1]));
    assert.equal(now(), undefined);
  });
}
