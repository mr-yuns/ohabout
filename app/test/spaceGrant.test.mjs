import test from 'node:test';
import assert from 'node:assert/strict';
import { exactGrant, hasGrant, readGrants, requireGrants, spaceEligible } from '../src/lib/botConsent.js';

const room = { id: 87, spaceId: 17, dm: false };
const grant = { provider: 'codex', scope: 'workspace', roomId: 87, version: 1 };
const space = { provider: 'codex', scope: 'workspace', spaceId: 17, version: 1 };
const saved = { ...space, roomIds: [87, 88] };

test('workspace-wide permissions cover only matching server-listed channels and scope', () => {
  for (const scope of ['workspace', 'bot', 'service', 'game']) {
    const g = { ...grant, scope };
    const list = [{ ...saved, scope }];
    assert.equal(spaceEligible(g, room), true);
    for (const patch of [{ dm: true }, { archived: true }, { spaceId: null }, { id: 67 }]) assert.equal(spaceEligible(g, { ...room, ...patch }), false);
    assert.equal(hasGrant(list, g), true);
    assert.equal(hasGrant(list, { ...g, roomId: 88 }), true);
    assert.equal(exactGrant(list, g), false);
    for (const patch of [{ roomId: 89 }, { roomId: null }, { provider: 'claude' }, { scope: 'ask' }, { version: 0 }]) {
      assert.equal(hasGrant(list, { ...g, ...patch }), false);
    }
  }
  assert.equal(hasGrant([{ ...saved, scope: 'context' }], { ...grant, scope: 'context' }), true, '봇을 부를 때 워크스페이스 전체로 함께 허용한 내 글');
  assert.equal(spaceEligible({ ...grant, scope: 'context' }, room), false, '내 글만 따로 묻는 창은 고른 대화 하나');
  assert.equal(hasGrant([{ ...saved, scope: 'ask' }], { ...grant, scope: 'ask' }), false);
  assert.equal(exactGrant([saved], space), true);
  assert.equal(exactGrant([saved], { ...space, spaceId: 18 }), false);
});

test('selecting a workspace stores no derived channels and rechecks access before sending', async () => {
  const writes = [];
  const api = async (method, path, data) => {
    if (method === 'GET') return { grants: [] };
    writes.push(data);
    return { grants: data.allowed ? [saved] : [] };
  };
  const current = () => true;
  const choose = () => ({ spaceId: 17 });
  assert.equal(await requireGrants(api, [grant], choose, current), true);
  await readGrants(api, { ...saved, allowed: false });
  assert.deepEqual(writes, [true, false].map(allowed => ({ ...space, allowed })));
  assert.equal(await requireGrants(api, [{ ...grant, scope: 'context' }], choose, current), false);
  assert.equal(await requireGrants(api, [{ ...grant, scope: 'service', roomId: null }], choose, current), false);
  assert.equal(writes.length, 2);
  await assert.rejects(requireGrants(api, [{ ...grant, roomId: 42 }], choose, current), /missing_ai_consent/);
});
