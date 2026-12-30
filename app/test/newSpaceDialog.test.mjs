// 새 워크스페이스: 위 막대 메뉴의 단추와 창을 그려서 눌러 봐요(누구에게 보이는지, 어디 아래에 만들 수 있는지, 처음 구성원을 어디서 찾는지).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ SpaceSwitcher: 'src/components/SpaceSwitcher.jsx', NewSpaceDialog: 'src/dialogs/SpaceDialogs.jsx#NewSpaceDialog' });
globalThis.Node ??= { DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_PRECEDING: 2 }; // 창을 내릴 때 겹친 차례를 물어봐요
const lobby = { id: 1, name: '전체', isDefault: true, memberCount: 9 };
const team = { id: 2, name: '가온', org: 'acme.example', canManage: true, memberCount: 3 };
const own = { id: 3, name: '모임', org: '', canManage: true, memberCount: 2 };
const features = { createSpaces: true };
const worker = { id: 7, email: 'w@acme.example', domain: 'acme.example', features };
const limited = { ...worker, companyOnly: true };
const boss = { ...worker, orgAdmin: true };

test('메뉴의 [새 워크스페이스]: 전체 워크스페이스뿐인 일반 사용자에게도 보이고, 옛 서버와 만들 곳이 없는 회사 전용 계정에는 없음', async (t) => {
  for (const [what, user, spaces, shown] of [
    ['일반 사용자', worker, [lobby], true], ['개인 메일', { id: 8, email: 'p@mail.example', domain: 'mail.example', features }, [lobby], true], ['회사 관리자', boss, [lobby], true],
    ['옛 서버의 일반 사용자', { ...worker, features: {} }, [lobby, team], false], ['옛 서버의 회사 관리자', { ...boss, features: undefined }, [lobby], true],
    ['회사 전용, 관리하는 곳 없음', limited, [{ ...team, canManage: false }], false], ['회사 전용, 관리하는 곳 있음', limited, [team], true],
  ]) await t.test(what, async (t) => {
    const s = await mac(t, mods);
    let made = 0;
    await s.open(mods.SpaceSwitcher, { space: spaces[0], spaces, user, onSwitch() {}, onCreate: () => { made += 1; }, onSettings() {} });
    await s.press(/^워크스페이스/);
    assert.equal(!!s.button(/새 워크스페이스/), shown, what);
    if (shown) { await s.press(/새 워크스페이스/); assert.equal(made, 1, what); }
  });
});

async function dialog(t, user, spaces, parentId = null) {
  const net = fakeApi({ 'POST /api/spaces': (b) => ({ space: { id: 9, ...b } }) });
  const s = await mac(t, mods, { room: { api: net.api } });
  const made = [];
  await s.open(mods.NewSpaceDialog, { user, spaces, parentId, pickParent: true, onClose() {}, onCreated: (space) => made.push(space) });
  await s.run(() => new Promise((r) => { setTimeout(r, 200); })); // 처음 구성원 찾기는 잠깐 뒤에 보내요
  const finds = () => net.calls.filter(([k]) => k.startsWith('GET /api/users')).at(-1)?.[0];
  const create = async () => { await s.type('#space-name', '새 모임'); await s.press(/^만들기/); return net.calls.find(([k]) => k === 'POST /api/spaces')[1]; };
  return { s, finds, create, made, project: () => /여러 회사가 참여하는/.test(s.text()) };
}

test('일반 사용자의 창(맨 위): 처음 값이 맨 위이고 모두에서 찾으며, 여러 회사 프로젝트 칸은 없음', async (t) => {
  const v = await dialog(t, worker, [lobby, team]);
  assert.deepEqual([v.finds(), v.project()], ['GET /api/users?q=&spaceId=1', false]);
  assert.deepEqual(await v.create(), { name: '새 모임', description: '', project: false });
  assert.equal(v.made.length, 1);
});

test('일반 사용자의 창(회사 워크스페이스 아래): 같은 회사에서만 찾고, 여러 회사 프로젝트 칸은 없음', async (t) => {
  const v = await dialog(t, worker, [lobby, team, own], 2);
  assert.deepEqual([v.finds(), v.project()], ['GET /api/users?q=', false]);
  assert.equal((await v.create()).parentId, 2);
});

test('일반 사용자의 창(회사 것이 아닌 워크스페이스 아래): 모두에서 찾음', async (t) => {
  assert.equal((await dialog(t, worker, [lobby, team, own], 3)).finds(), 'GET /api/users?q=&spaceId=1');
});

test('회사 관리자의 창은 지금 그대로: 같은 회사에서 찾고, 상위가 있으면 여러 회사 프로젝트 칸이 있음', async (t) => {
  const v = await dialog(t, boss, [lobby, team], 2);
  assert.deepEqual([v.finds(), v.project()], ['GET /api/users?q=', true]);
});

test('회사 관리자의 창(맨 위): 같은 회사에서 찾음', async (t) => {
  assert.equal((await dialog(t, boss, [lobby, team])).finds(), 'GET /api/users?q=');
});

test('회사 전용 계정의 창: 맨 위가 없고 관리하는 첫 워크스페이스 아래로 만듦', async (t) => {
  const v = await dialog(t, limited, [{ ...team, id: 4, name: '나래', canManage: false }, team]);
  await v.s.press(/가온/);
  assert.equal(!!v.s.button(/맨 위/), false);
  assert.equal((await v.create()).parentId, 2);
});
