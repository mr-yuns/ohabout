// 화면을 찍으며 본 작은 것들(MR-23): 아직 하지 않는 일을 하는 중이라 적지 않고, 도는 일은 지난 시간을 그대로 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Message: 'src/components/Message.jsx', RefereeBand: 'src/components/WorkspacePanel.jsx#RefereeBand' });

test('게임에 사람을 모으는 동안에는 "심판 중"이 보이지 않고, 시작하면 보여요', async (t) => {
  const s = await mac(t, mods);
  const at = async (id, status) => {
    const game = { id, type: 'liar', status, phase: 'hint', referee: { userId: 1 } };
    await s.open(mods.RefereeBand, { key: id, snap: { messages: [{ id, meta: { game: { title: '점심 내기' } }, game }] }, userId: 1 });
    await s.settle();
    return s.text();
  };
  assert.equal(await at(1, 'open'), '');
  assert.match(await at(2, 'running'), /심판 중/);
  assert.equal(await at(3, 'done'), '');
});

for (const locale of ['ko', 'en']) {
  test(`채널의 봇 카드: 도는 동안 지난 시간이 초까지 흘러요("방금"에 멈추지 않음, ${locale})`, async (t) => {
    const s = await mac(t, mods, { locale });
    const tr = createI18n(locale).t;
    const m = { id: 40, roomId: 7, bodyRev: 1, kind: 'chat', body: tr('notes.svc.card.running', { step: '' }), l10n: { key: 'notes.svc.card.running', params: { step: '' } }, authorId: 1, authorName: '나', authorIsAi: true, createdAt: new Date().toISOString(), reactions: [], meta: { svcBot: { id: 5, name: '리뷰 봇', run: 9, card: true } } };
    const at = async (ms) => {
      const ctx = { user: { id: 1, name: '나' }, roomId: 7, members: [], canPost: true, online: () => true, msgs: () => [], onToast() {}, svc: { runs: new Map([[9, { id: 9, startedAt: new Date(Date.now() - ms).toISOString() }]]) } };
      await s.open(mods.Message, { key: `m${ms}`, m, ctx });
      await s.settle();
      return s.text();
    };
    const took = async (ms, ...any) => { const got = await at(ms); assert.ok(any.some((v) => got.includes(tr('bots.homeTab.took', { took: v }))), got); };
    const say = (min, sec) => (locale === 'ko' ? `${min ? `${min}분 ` : ''}${sec}초` : `${min ? `${min}m ` : ''}${sec}s`);
    await took(35_000, say(0, 35), say(0, 36));
    await took(100_000, say(1, 40), say(1, 41));
    assert.ok(!(await at(35_000)).includes(tr('time.justNow')));
  });
}
