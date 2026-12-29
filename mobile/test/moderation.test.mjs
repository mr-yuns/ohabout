import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDraft, messageRequest } from '../src/ui/roomDraft.js';
import { Content } from '@core/content.mjs';
import { getLocale, setLocale, t } from '@core/i18n/index.mjs';

test('blocked posts show the reason on the phone and cannot be retried past the check', async (ctx) => {
  const prev = getLocale();
  ctx.after(() => setLocale(prev));
  let requests = 0;
  const vault = { me: { userId: 1 }, beforeApi: (_m, _p, body) => body, currentRoomKey: () => ({}) };
  const content = new Content({ vault, api: () => { requests++; } });
  for (const lang of ['en', 'ko']) {
    setLocale(lang);
    const draft = roomDraft({ epoch: 1 }, 1, 2);
    const deliver = (item) => content.request('POST', '/api/rooms/2/messages', item.body);
    draft.edit({ text: '너 그냥 죽어' });
    await draft.post((fields, cid) => ({ cid, body: messageRequest({ ...fields, clientId: cid }, { meId: 1, dm: true }) }), deliver);
    const [item] = draft.snapshot().outbox;
    assert.equal(item.code, 'blocked_harassment');
    assert.equal(item.error, t('core.moderation.blocked_harassment'));
    await draft.retry(item.cid, deliver);
    assert.equal(draft.snapshot().outbox[0].tries, 2);
    assert.equal(draft.snapshot().outbox[0].error, item.error);
    draft.discard(item.cid);
    assert.equal(draft.snapshot().outbox.length, 0);
  }
  assert.equal(requests, 0);
});
