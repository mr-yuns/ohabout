// 워크스페이스 삭제(S2P-14·15): 확인은 한 번에(남은 채널 수를 함께), 되살리는 곳을 바로 말하고, 지운 본인에게는 "구성원이 아니어서 닫았어요"라고 하지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';
import { createI18n } from '../core/i18n/index.mjs';

const mods = await loadMac({ SpaceSettingsDialog: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog', OrgSpaces: 'src/dialogs/Settings.jsx#OrgSpaces' });
const noop = () => {};
const DEL = 'POST /api/spaces/3/delete';
const user = { id: 1, name: '나', email: 'me@example.com' };

async function open(t, { space = {}, members = {}, answer = () => ({ ok: true }) } = {}) {
  const sp = { id: 3, name: '임시팀', org: 'example.com', canManage: true, canDelete: true, memberCount: 1, ...space };
  const net = fakeApi({ 'GET /api/spaces/3/members': { space: { ...sp, ...members }, members: [{ id: 1, name: '나', spaceAdmin: true }] }, 'GET /api/spaces/3/orphan-rooms': { rooms: [] }, [DEL]: answer });
  const s = await mac(t, mods, { room: { api: net.api } });
  const did = [];
  await s.open(mods.SpaceSettingsDialog, { space: sp, user, online: new Set(), initialAsk: 'delete', onClose: noop, onToast: noop, onChanged: noop, onLeaving: () => did.push('leaving'), onLeaveFailed: () => did.push('failed'), onLeft: () => did.push('left') });
  await s.settle();
  return { s, did, ask: () => s.all('.confirm-card').map((x) => x.textContent).join('|'), sent: () => net.calls.filter(([k]) => k === DEL).map(([, b]) => b), yes: () => s.press(/^삭제⌘↵$/) };
}

test('채널이 남아 있으면 처음 창에서 그 수까지 말하고, 한 번에 삭제한다', async (t) => {
  const { ask, sent, yes, did } = await open(t, { space: { roomCount: 1 }, members: { roomCount: 2 } });
  assert.match(ask(), /임시팀’ 워크스페이스를 삭제할까요\?.*채널 2개/, '창을 열 때 다시 받은 수');
  assert.match(ask(), /설정 › 회사에서 되살릴 수 있어요/);
  await yes();
  assert.deepEqual(sent(), [{ confirm: true, rooms: 2 }], '창이 말한 수를 함께 보내, 그사이 늘었으면 서버가 다시 묻게');
  assert.deepEqual(did, ['leaving', 'left']);
  assert.equal(ask(), '');
});

test('채널이 없으면 수를 말하지 않고, 되살릴 화면이 없는 워크스페이스에는 되살린다는 말도 하지 않는다', async (t) => {
  const { ask, sent, yes } = await open(t, { space: { roomCount: 0, org: '' } });
  assert.doesNotMatch(ask(), /채널|되살릴/);
  await yes();
  assert.deepEqual(sent(), [{ confirm: false, rooms: 0 }]);
});

test('수를 모르거나(옛 서버) 그사이 채널이 생겼으면, 서버가 알려 준 수로 한 번 더 묻는다', async (t) => {
  const left = Object.assign(new Error('채널이 2개 남아 있어요.'), { code: 'has_rooms' });
  const { ask, sent, yes, did } = await open(t, { answer: (b) => { if (b.confirm !== true) throw left; return { ok: true }; } });
  await yes();
  assert.match(ask(), /그래도 삭제할까요\?.*채널이 2개 남아 있어요/);
  await yes();
  assert.deepEqual(sent(), [{ confirm: false, rooms: 0 }, { confirm: true }]);
  assert.deepEqual(did, ['leaving', 'failed', 'leaving', 'left']);
});

test('처음 창이 말한 수보다 채널이 늘었을 때만 한 번 더 묻고, 그때는 그대로 삭제한다', async (t) => {
  const left = Object.assign(new Error('채널이 3개 남아 있어요.'), { code: 'has_rooms' });
  const { ask, sent, yes } = await open(t, { space: { roomCount: 2 }, members: { roomCount: 2 }, answer: (b) => { if (b.rooms < 3) throw left; return { ok: true }; } });
  await yes();
  assert.match(ask(), /채널이 3개 남아 있어요/);
  await yes();
  assert.deepEqual(sent(), [{ confirm: true, rooms: 2 }, { confirm: true }]);
  assert.equal(ask(), '');
});

test('설정 › 회사에서 지워도 같다: 첫 창에 채널 수, 그사이 늘었을 때만 한 번 더', async (t) => {
  let many = false;
  const net = fakeApi({ 'GET /api/org/spaces': { spaces: [{ id: 3, name: '임시팀', roomCount: 2, memberCount: 1, admins: [] }] }, [DEL]: (b) => { if (many && b.rooms < 3) throw Object.assign(new Error('채널이 3개 남아 있어요.'), { code: 'has_rooms' }); return { ok: true }; } });
  const s = await mac(t, mods, { room: { api: net.api } });
  await s.open(mods.OrgSpaces, { onToast: noop, onSpaceLeaving: noop });
  await s.settle();
  const ask = () => s.all('.confirm-card').map((x) => x.textContent).join('|');
  const sent = () => net.calls.filter(([k]) => k === DEL).map(([, b]) => b);
  await s.press(/^삭제$/);
  assert.match(ask(), /채널 2개도 함께 닫혀요/);
  await s.press(/^삭제⌘↵$/);
  assert.deepEqual([sent(), ask()], [[{ confirm: true, rooms: 2 }], '']);
  many = true;
  await s.press(/^삭제$/);
  await s.press(/^삭제⌘↵$/);
  assert.match(ask(), /그래도 삭제할까요\?.*채널이 3개 남아 있어요/);
  await s.press(/^삭제⌘↵$/);
  assert.deepEqual([sent().slice(1), ask()], [[{ confirm: true, rooms: 2 }, { confirm: true }], '']);
});

test('영어 확인 글: 채널 수에 맞춘 말', () => {
  const { t } = createI18n('en');
  const ask = (p) => t('space.dlg.askDelete', { name: 'Temp', ...p });
  assert.match(ask({ rooms: 1, restore: true }), /^Delete "Temp"\?\n1 channel will close too.*Settings › Company\.$/);
  assert.match(ask({ rooms: 3 }), /3 channels will close too/);
  assert.doesNotMatch(ask({ rooms: 0 }), /channel|restore/);
});

test('내가 지우거나 나간 워크스페이스의 채널이 닫힐 때는 까닭을 알리지 않는다(설정 › 회사에서 지워도)', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /leavingRoom\.current !== id && !leftSpaces\.current\.has\(gone\?\.spaceId\)\) \{\s+const text = tNow\('nav\.app\.notMember'/);
  assert.match(app, /if \(!leftSpaces\.current\.has\(selected\)\) notify\(tNow\('nav\.app\.spaceGone'/);
  assert.match(app, /if \(!told && !leftSpaces\.current\.has\(open\.spaceId\)\) notify\(tNow\('nav\.app\.placeGone'/);
  const settings = fs.readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8');
  assert.match(settings, /if \(kind === 'delete'\) onSpaceLeaving\?\.\(sp\.id, true\);/);
});
