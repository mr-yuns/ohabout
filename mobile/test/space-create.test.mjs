// iPhone 의 워크스페이스 만들기: 누구에게 단추가 보이는지, 만들기 시트가 무엇을 보내는지(Mac 과 같은 규칙, app/src/lib/spaceMenu.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';

const { SpaceSwitcher } = await load('ui/Home.jsx');
const { mayCreateSpace } = await load('ui/workspace.js');
const lobby = { id: 1, name: '전체', isDefault: true };
const team = { id: 2, name: '가온', org: 'acme.example', canManage: true };
const features = { createSpaces: true };
const worker = { id: 7, name: '나', domain: 'acme.example', features };
const limited = { ...worker, companyOnly: true };

async function screen(t, { user, spaces, org = null }) {
  const net = fakeApi({ 'POST /api/spaces': (b) => ({ space: { id: 9, ...b } }) });
  const s = await phone(t);
  const make = s.doc.createElement.bind(s.doc);
  s.doc.createElement = (tag, ...x) => { // 작은 문서의 고르는 칸에는 options 가 없어요
    const el = make(tag, ...x);
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') });
    return el;
  };
  const picked = [];
  await s.open(SpaceSwitcher, { c: { user, org, spaces, space: spaces[0], rooms: [], room: { api: net.api }, setSpace: (id) => picked.push(id), refreshAll: async () => {}, toast() {} } });
  const wait = () => s.run(() => new Promise((r) => { setTimeout(r, 200); })); // 처음 구성원 찾기는 잠깐 뒤에 보내요
  return { s, net, picked, wait, sent: () => net.calls.find(([k]) => k === 'POST /api/spaces')?.[1], finds: () => net.calls.filter(([k]) => k.startsWith('GET /api/users')).at(-1)?.[0] };
}

test('단추가 보이는 조건: 전체뿐인 일반 사용자도 보이고, 옛 서버의 일반 사용자와 만들 곳이 없는 회사 전용 계정은 아님', async (t) => {
  const admin = { me: { orgAdmin: true } };
  for (const [what, c, shown] of [
    ['일반 사용자', { user: worker, spaces: [lobby] }, true], ['옛 서버', { user: { ...worker, features: {} }, spaces: [lobby] }, false], ['옛 서버의 회사 관리자', { user: { id: 7 }, org: admin, spaces: [lobby] }, true],
    ['회사 전용', { user: limited, spaces: [{ ...team, canManage: false }] }, false], ['회사 전용, 관리하는 곳 있음', { user: limited, spaces: [team] }, true],
  ]) await t.test(what, async (t) => {
    assert.equal(mayCreateSpace(c), shown, what);
    const v = await screen(t, c);
    assert.equal(v.s.all('.big-sub-btn').length, shown ? 1 : 0, what);
    if (!shown) return;
    await v.s.on('.big-sub-btn', 'onClick');
    assert.equal(!!v.s.button(/새 워크스페이스/), true, what);
  });
  await t.test('옛 서버의 일반 사용자, 워크스페이스가 둘이면 고르기만', async (t) => {
    const v = await screen(t, { user: { ...worker, features: {} }, spaces: [lobby, team] });
    await v.s.on('.big-sub-btn', 'onClick');
    assert.deepEqual([!!v.s.button(/가온/), v.s.all('.ws-new').length], [true, 0], v.s.all('button').map((b) => b.textContent).join(' | '));
  });
});

test('일반 사용자가 맨 위에 만들기: 모두에서 찾고, 여러 회사 프로젝트 칸은 없고, 만든 곳으로 옮김', async (t) => {
  const v = await screen(t, { user: worker, spaces: [lobby] });
  await v.s.on('.big-sub-btn', 'onClick');
  await v.s.press(/새 워크스페이스/);
  await v.wait();
  assert.equal(v.finds(), 'GET /api/users?q=&limit=30&spaceId=1');
  assert.equal(v.s.all('.ws-project').length, 0);
  await v.s.type('input', '새 모임');
  await v.s.press('만들기');
  assert.deepEqual([v.sent(), v.picked], [{ name: '새 모임', description: '', project: false }, [9]]);
});

test('회사 전용 계정이 만들기: 맨 위(없음)를 고를 수 없고 관리하는 워크스페이스 아래로', async (t) => {
  const v = await screen(t, { user: limited, spaces: [{ ...team, id: 4, name: '나래', canManage: false }, team] });
  await v.s.on('.big-sub-btn', 'onClick');
  await v.s.press(/새 워크스페이스/);
  await v.wait();
  assert.deepEqual(v.s.all('option').map((o) => o.textContent), ['가온']);
  assert.equal(v.finds(), 'GET /api/users?q=&limit=30');
  await v.s.type('input', '하위');
  await v.s.press('만들기');
  assert.equal(v.sent().parentId, 2);
});
