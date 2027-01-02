// 폰 봇 화면의 실행 칸(Mac 봇 대화·봇 홈과 같게): 긴 답은 접지 않고 [전체 보기]로 실행 Mac 의 기록에서, 스스로 한 일은 "한 일"·둘러보기 제안·바뀐 기억과 [되돌리기],
// 실패·멈춘 마지막 일은 [다시 하기]. 시험 도구는 실제 화면(SvcBotChat)을 그려 누르고 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { SvcBotChat, forgetSvcBots } = await load('ui/SvcBots.jsx');
const BOT = { id: 1, name: '말벗', state: 'on', thisMac: true, hasHost: true, host: 'MacBook', platform: 'claude', places: 0, live: [], last: null };
const at = (min) => new Date(Date.parse('2026-12-24T03:00:00Z') + min * 60e3).toISOString();
const run = (id, o = {}) => ({ id, kind: 'chat', state: 'done', createdAt: at(id), startedAt: at(id), endedAt: at(id + 0.5), summary: { text: `답 ${id}`, ask: `글 ${id}` }, ...o });

function bench(runs, { thisMac = true, info = { svcRetry: true } } = {}) {
  const calls = [];
  const remote = {
    mac: { sid: 'm1', device: 'MacBook', online: true }, macs: [{ sid: 'm1', device: 'MacBook', online: true }], on() {}, off() {}, info: async () => info,
    svcBots: {
      newId: () => 'n1',
      open: async () => ({ bot: { ...BOT, thisMac }, runs, active: [], triggers: [], more: false }),
      runLog: async (botId, runId, o) => { calls.push(['runLog', botId, runId, !!o?.text]); return { stepCodes: ['@readLinks', '@tidyMemory'], text: o?.text ? `전체 답 ${runId} 끝까지` : undefined }; },
      retryRun: async (...a) => { calls.push(['retryRun', ...a]); return { runId: 99 }; },
      revertUpkeep: async (...a) => { calls.push(['revertUpkeep', ...a]); if (!a[2]) throw Object.assign(new Error('바뀜'), { code: 'changed_since' }); return { reverted: true }; },
    },
  };
  return { calls, room: quietRoom({ remote, serverUrl: 'https://a.example', user: { id: 7 } }) };
}

test('긴 답: 접지 않고, 앞부분만 담긴 답은 [전체 보기]로 실행 Mac 의 기록에서 받아 바꿔요', async (t) => {
  const long = Array.from({ length: 40 }, (_, i) => `줄 ${i}`).join('\n');
  const b = bench([run(1, { summary: { text: long, ask: '정리해 줘', cut: true } })]);
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  assert.ok(page.text().includes('줄 39'), '끝 줄까지 보여요');
  assert.equal(page.all('.svcb-fold').length, 0);
  assert.ok(!page.text().includes('실행한 Mac에서 볼 수 있어요'));
  assert.deepEqual(b.calls, [['runLog', 1, 1, false]], '내가 시킨 일도 한 일을 걸음만 읽어요(Mac 봇 홈과 같음, WP10)');
  await page.press('전체 보기');
  assert.deepEqual(b.calls.at(-1), ['runLog', 1, 1, true]);
  assert.ok(page.text().includes('전체 답 1 끝까지') && !page.text().includes('앞 '), '받은 전문으로 바꾸고 "앞 N자까지"는 지워요');
});

test('다른 Mac 이 도는 봇: 기록을 묻지 않고 Mac 과 같은 말로 알려요', async (t) => {
  const b = bench([run(1, { summary: { text: '가'.repeat(50), ask: '글', cut: true } })], { thisMac: false });
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  assert.ok(page.text().includes('전체는 실행한 Mac에서 볼 수 있어요'));
  assert.equal(page.button('전체 보기'), null);
  assert.deepEqual(b.calls, []);
});

test('스스로 한 일: 둘러보기 제안과 "한 일", 바뀐 기억과 [되돌리기](정리 뒤 바뀌었으면 한 번 더 물어요)', async (t) => {
  const b = bench([
    run(1, { kind: 'lookaround', summary: { text: '', look: { n: 1, checked: ['@repo'], suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터' }] } }, marks: { s0: 'asked' } }),
    run(2, { kind: 'upkeep', summary: { text: '', upkeep: { changed: true, summary: '겹친 줄을 합쳤어요', added: 1, removed: 1, lines: [{ t: '+', s: '새 줄' }, { t: '-', s: '옛 줄' }] } } }),
  ]);
  forgetSvcBots(); // 앞 시험이 같은 실행 번호의 기록을 받아 두었어요
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  const text = page.text();
  assert.ok(text.includes('살펴본 곳: 코드 저장소') && text.includes('테스트 늘리기') && text.includes('실패한 곳부터') && text.includes('시킴'));
  assert.ok(!text.includes('Mac에서 볼 수 있어요'));
  assert.ok(text.includes('새 줄') && text.includes('옛 줄'));
  assert.deepEqual(b.calls.filter((c) => c[0] === 'runLog').map((c) => [c[2], c[3]]).sort(), [[1, false], [2, false]], '한 일은 걸음만(전문은 받지 않음)');
  await page.press('한 일 2개');
  assert.ok(page.text().includes('연결·저장소를 읽음'));
  await page.press('기억 정리 되돌리기');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'revertUpkeep'), [['revertUpkeep', 1, 2, false]]);
  await page.press('되돌리기');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'revertUpkeep').at(-1), ['revertUpkeep', 1, 2, true], '물은 뒤 force 로');
});

test('[다시 하기]: 실패한 마지막 일에만 두고, 누르면 그 일을 다시 줄 세워요', async (t) => {
  const b = bench([run(1), run(2, { state: 'failed', error: 'run_error', summary: { ask: '배포해 줘' } })]);
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  assert.equal(page.all('.retry-btn').length, 1);
  await page.press('다시 하기');
  assert.deepEqual(b.calls.filter((c) => c[0] === 'retryRun'), [['retryRun', 1, 2]]);
});

test('[다시 하기]를 모르는 옛 Mac 이면(info.svcRetry 없음) 단추를 두지 않아요. 누른 뒤에야 실패하지 않게', async (t) => {
  const b = bench([run(1), run(2, { state: 'failed', error: 'run_error', summary: { ask: '배포해 줘' } })], { info: {} });
  const page = await phone(t);
  await page.open(SvcBotChat, { room: b.room, botId: 1, active: true, me: { id: 7 }, toast() {}, onBack() {} });
  assert.equal(page.all('.retry-btn').length, 0);
});
