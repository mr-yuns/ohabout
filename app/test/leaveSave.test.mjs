// 칸을 떠날 때 저장하는 입력칸이 적던 채로 사라질 때(단축키·알림으로 다른 대화로 가거나 옆 칸이 닫힘): 떠난 것과 같이 저장해요(정함 163).
// 설정의 조사 한도·키워드는 settingsQa, 담당 역할·단계 이름은 stageWindow, 서비스 봇은 serviceBotSettings, 강조색은 accentPickerCommit 시험에 있어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { i18nFor } from '../core/i18n/index.mjs';
import { spacesAfterMembers, spacesAfterSave } from '../src/lib/spaces.js';

const { t: ko } = i18nFor('ko');
const mods = await loadMac({
  MyRoleRow: 'src/components/InfoPanel.jsx#MyRoleRow', Draft: 'src/components/Message.jsx#AiDecisionDraft', Space: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog',
  RoomHeader: 'src/components/Room.jsx#RoomHeader', SessionBar: 'src/components/WorkspacePanel.jsx#SessionBar', RenameInput: 'src/components/Home.jsx#RenameInput', saveAllLeft: 'src/lib/leaveSave.js#saveAllLeft',
});
const noop = () => {};
const failure = (status, message = '실패했어요.') => Object.assign(new Error(message), { status, code: status ? 'x' : 'offline' });
// 떠난 뒤에 실패하면: 내보내졌거나 없어진 것(403·404)은 이미 나온 알림을 덮지 않고, 다른 까닭은 말해요
const FAILS = [[403, false], [404, false], [409, true], [0, true]];

async function roleRow(t, fail = null) {
  const sent = [];
  const said = [];
  const page = await mac(t, mods, { room: { api: async (method, url, body) => { sent.push([method, url, body.role]); if (fail) throw fail; return {}; }, agentOn: async () => null } });
  await page.open(mods.MyRoleRow, { room: { id: 7, archived: false }, me: { userId: 5, role: '기획', ai: 'claude' }, onToast: (text) => said.push(text) });
  await page.press(ko('room.info.myRole'));
  await page.press(ko('room.dlg.typeOwn'));
  return { page, sent, said, field: () => page.all('input')[0] };
}

test('내 역할: 직접 적던 채로 옆 칸이 닫히면 저장한다', async (t) => {
  const { page, sent, field } = await roleRow(t);
  await page.type(field(), '보안 담당');
  await page.draw(null);
  assert.deepEqual(sent, [['POST', '/api/rooms/7/join', '보안 담당']]);
});

test('내 역할: Esc 는 그만두기라 닫혀도 저장하지 않는다', async (t) => {
  const { page, sent, field } = await roleRow(t);
  await page.type(field(), '보안 담당');
  await page.on(field(), 'onKeyDown', { key: 'Escape' });
  await page.draw(null);
  assert.deepEqual(sent, []);
});

test('판정 초안의 메모: 적던 채로 다른 대화로 가도 한 번 저장하고, 고치지 않았으면 보내지 않는다', async (t) => {
  const saved = [];
  const page = await mac(t, mods, { room: { aiTaskEdit: async (roomId, id, patch) => { saved.push([roomId, id, patch]); } } });
  const draw = () => page.open(mods.Draft, { m: { id: 3, roomId: 7, meta: {} }, ctx: {}, draft: { id: 'd1', result: { outcome: 'approve', decisionNote: '그대로 진행' }, rounds: [] }, kind: 'decision', busy: false, setBusy() {}, onSent() {} });
  await draw();
  await page.draw(null);
  assert.deepEqual(saved, [], '보기만 했으면');
  await draw();
  await page.type('.decision-ai-note', '금요일까지');
  await page.draw(null);
  assert.deepEqual(saved, [[7, 'd1', { decisionNote: '금요일까지' }]]);
  await draw();
  await page.type('.decision-ai-note', '월요일까지');
  await page.on('.decision-ai-note', 'onBlur');
  await page.draw(null);
  assert.equal(saved.length, 2, '떠나며 저장한 것은 다시 보내지 않음');
});

test('내 역할: 내보내져서 저장하지 못한 것은 알리지 않고, 다른 까닭은 알린다', async (t) => {
  for (const [status, tell] of FAILS) await t.test(`${status || '연결 끊김'}`, async (t) => {
    const { page, sent, said, field } = await roleRow(t, failure(status));
    await page.type(field(), '보안 담당');
    await page.draw(null);
    assert.equal(sent.length, 1);
    assert.deepEqual(said, tell ? [ko('room.info.roleFailed')] : []);
  });
  await t.test('채널에 있는 동안의 403', async (t) => {
    const { page, said, field } = await roleRow(t, failure(403));
    await page.type(field(), '보안 담당');
    await page.on(field(), 'onBlur');
    assert.deepEqual(said, [ko('room.info.roleFailed')]);
  });
});

const SPACE = { id: 3, name: '가나다 팀', description: '', canManage: true, canStages: true, supportsSettingsPatch: true, memberCount: 1, org: '', defaultStages: [{ id: 'a', label: '첫 단계', roles: ['기획'] }, { id: 'b', label: '다음 단계' }] };
// 서버처럼 고친 값이 든 워크스페이스를 돌려줘요. 목록은 list() 를 불러야 새로 와요
const saved = async ({ expected, ...body }) => ({ space: { ...SPACE, ...body } });
async function spaceDialog(t, patch = saved, space = SPACE, props = {}) {
  const sent = [];
  const said = [];
  let closed = 0;
  const page = await mac(t, mods, { room: { api: async (method, url, body) => { if (method !== 'PATCH') return { members: [], rooms: [] }; sent.push(body); return patch(body); } } });
  const list = (now) => page.open(mods.Space, { space: now, user: { id: 1, email: 'a@b.c' }, online: new Set(), onClose: () => { closed += 1; }, onToast: (text) => said.push(text), onChanged: noop, ...props });
  await list(space);
  return { page, sent, said, list, closed: () => closed, name: '#space-edit-name', desc: '#space-edit-desc', leave: () => page.draw(null), blur: () => page.on('.space-save-box', 'onBlur', { currentTarget: { contains: () => false }, relatedTarget: null }) };
}
const NO_NAME = ko('errors.bad_name_4');
const CLASH = ko('space.dlg.conflictBy', { label: ko('space.field.name') });
const partly = (message) => ko('space.save.partial', { fields: ko('space.field.description'), message });

test('워크스페이스 설정: 이름·설명을 적던 채로 창이 사라져도(⌘K·⌘N·⌘,·다른 채널) 닫을 때와 같이 한 번 저장한다', async (t) => {
  const w = await spaceDialog(t);
  await w.page.type(w.name, '새 이름');
  await w.page.type(w.desc, '새 설명');
  await w.leave();
  assert.deepEqual(w.sent, [{ name: '새 이름', description: '새 설명', expected: { name: '가나다 팀', description: '' } }]);
  assert.deepEqual(w.said, []);
});

test('워크스페이스 설정: 고치지 않았거나 저장할 수 없는 값이면 보내지 않는다', async (t) => {
  for (const [what, act] of [['보기만', async () => {}], ['빈 이름', (w) => w.page.type(w.name, '  ')], ['띄어쓰기만 다름', (w) => w.page.type(w.name, '가나다 팀 ')]]) await t.test(what, async (t) => {
    const w = await spaceDialog(t);
    await act(w);
    await w.leave();
    assert.deepEqual(w.sent, []);
  });
});

test('워크스페이스 설정: 칸을 떠나며 저장했거나 [닫기]로 저장한 것은 창이 사라질 때 다시 보내지 않는다', async (t) => {
  await t.test('칸을 떠남', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, '새 이름');
    await w.page.on('.space-save-box', 'onBlur', { currentTarget: { contains: () => false }, relatedTarget: null });
    await w.leave();
    assert.equal(w.sent.length, 1);
  });
  await t.test('저장하는 중', async (t) => {
    let done;
    const w = await spaceDialog(t, () => new Promise((ok) => { done = ok; }));
    await w.page.type(w.name, '새 이름');
    await w.page.on('.space-save-box', 'onBlur', { currentTarget: { contains: () => false }, relatedTarget: null });
    await w.leave();
    await w.page.run(() => done({}));
    assert.equal(w.sent.length, 1);
  });
  await t.test('[닫기]', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, '새 이름');
    await w.page.press(ko('common.close'));
    assert.equal(w.closed(), 1);
    await w.leave();
    assert.equal(w.sent.length, 1);
  });
});

test('워크스페이스 설정: 떠난 뒤의 실패는 알림으로 말하고, 워크스페이스에서 빠진 것(403·404)이면 말하지 않는다', async (t) => {
  for (const [status, tell] of FAILS) await t.test(`${status || '연결 끊김'}`, async (t) => {
    const w = await spaceDialog(t, async () => { throw failure(status, '저장하지 못한 까닭'); });
    await w.page.type(w.name, '새 이름');
    await w.leave();
    assert.deepEqual(w.said, tell ? ['저장하지 못한 까닭'] : []);
  });
});

test('워크스페이스 설정: 이름을 저장할 수 없는 채로 떠나도 고친 설명은 저장하고, 저장하지 못한 까닭을 알린다', async (t) => {
  await t.test('이름을 비움', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, ' ');
    await w.page.type(w.desc, '새 설명');
    await w.blur();
    assert.deepEqual(w.sent, [], '머물러 있는 동안에는 고칠 때까지 기다려요');
    await w.leave();
    assert.deepEqual(w.sent, [{ description: '새 설명', expected: { description: '' } }]);
    assert.deepEqual(w.said, [partly(NO_NAME)]);
  });
  await t.test('다른 관리자와 겹침', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, '내 이름');
    await w.page.type(w.desc, '새 설명');
    await w.list({ ...SPACE, name: '동료 이름' });
    await w.leave();
    assert.deepEqual(w.sent, [{ description: '새 설명', expected: { description: '' } }]);
    assert.deepEqual(w.said, [partly(CLASH)]);
  });
  await t.test('보내는 사이 다른 관리자가 고침(409)', async (t) => {
    const w = await spaceDialog(t, async (body) => { if ('name' in body) throw Object.assign(failure(409, '그사이 바뀜'), { code: 'space_settings_changed', detail: { space: { ...SPACE, name: '동료 이름' } } }); return saved(body); });
    await w.page.type(w.name, '내 이름');
    await w.page.type(w.desc, '새 설명');
    await w.leave();
    assert.deepEqual(w.sent.map(({ expected, ...x }) => x), [{ name: '내 이름', description: '새 설명' }, { description: '새 설명' }]);
    assert.deepEqual(w.said, [partly(CLASH)]);
  });
  await t.test('이미 있는 이름(409)', async (t) => {
    const w = await spaceDialog(t, async (body) => { if ('name' in body) throw Object.assign(failure(409, '이미 있는 이름이에요.'), { code: 'space_exists' }); return saved(body); });
    await w.page.type(w.name, '옆 팀');
    await w.page.type(w.desc, '새 설명');
    await w.leave();
    assert.deepEqual(w.sent.map(({ expected, ...x }) => x), [{ name: '옆 팀', description: '새 설명' }, { description: '새 설명' }]);
    assert.deepEqual(w.said, [partly('이미 있는 이름이에요.')]);
  });
  await t.test('보낼 수 있는 칸이 없으면 까닭만', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, '');
    await w.leave();
    assert.deepEqual([w.sent, w.said], [[], [`${ko('nav.app.saveFailed')} ${NO_NAME}`]]);
  });
  await t.test('워크스페이스에서 빠져서 닫힌 것이면 그 알림을 덮지 않음', async (t) => {
    const w = await spaceDialog(t, saved, SPACE, { stillIn: () => false });
    await w.page.type(w.name, '');
    await w.leave();
    assert.deepEqual(w.said, []);
  });
  await t.test('사라진다는 물음에서 [닫기]를 고르면 저장도 알림도 없음', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.name, '');
    await w.page.type(w.desc, '새 설명');
    await w.page.press(ko('common.close'));
    const ask = w.page.all('.confirm')[0];
    assert.ok(ask, '물음이 뜸');
    await w.page.on([...ask.querySelectorAll('button')].find((b) => b.textContent.trim() === ko('common.close')), 'onClick');
    assert.equal(w.closed(), 1);
    await w.leave();
    assert.deepEqual([w.sent, w.said], [[], []]);
  });
});

test('워크스페이스 설정: 저장한 뒤 목록이 오기 전에 이어서 고쳐도 내 앞선 저장과 겹쳤다고 보지 않는다', async (t) => {
  await t.test('이어서 고침', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.desc, '첫 글');
    await w.blur();
    await w.page.type(w.desc, '둘째 글');
    await w.list({ ...SPACE, description: '첫 글' }); // 이제야 목록이 옴
    assert.equal(w.page.all('.flow-task-conflict').length, 0);
    await w.leave();
    assert.deepEqual(w.sent, [{ description: '첫 글', expected: { description: '' } }, { description: '둘째 글', expected: { description: '첫 글' } }]);
    assert.deepEqual(w.said, []);
  });
  await t.test('저장하는 사이 고친 채 떠남', async (t) => {
    let done;
    const w = await spaceDialog(t, (body) => (body.description === '첫 글' ? new Promise((ok) => { done = () => ok(saved(body)); }) : saved(body)));
    await w.page.type(w.desc, '첫 글');
    await w.blur();
    await w.page.type(w.desc, '둘째 글');
    await w.leave();
    await w.page.run(() => done());
    assert.deepEqual(w.sent.at(-1), { description: '둘째 글', expected: { description: '첫 글' } });
    assert.equal(w.sent.length, 2);
  });
  await t.test('다른 관리자가 고친 것은 그대로 겹침', async (t) => {
    const w = await spaceDialog(t);
    await w.page.type(w.desc, '첫 글');
    await w.blur();
    await w.page.type(w.desc, '둘째 글');
    await w.list({ ...SPACE, description: '동료 글' });
    assert.equal(w.page.all('.flow-task-conflict').length, 1);
  });
});

test('워크스페이스 설정: 저장이 가는 중에 끄거나 떠나도 나머지를 한 번만 저장하고, 저장하지 못한 까닭을 한 번만 알린다', async (t) => {
  const taken = () => Object.assign(failure(409, '이미 있는 이름이에요.'), { code: 'space_exists' });
  const clash = () => Object.assign(failure(409, '그사이 바뀜'), { code: 'space_settings_changed', detail: { space: { ...SPACE, name: '동료 이름' } } });
  for (const [what, why, told] of [['이미 있는 이름', taken, '이미 있는 이름이에요.'], ['다른 관리자와 겹침', clash, CLASH]]) {
    const going = async (t) => {
      let answer, first = true;
      const w = await spaceDialog(t, (body) => { if ('name' in body) { if (!first) throw why(); first = false; return new Promise((ok, no) => { answer = () => no(why()); }); } return saved(body); });
      await w.page.type(w.name, '옆 팀');
      await w.page.type(w.desc, '새 설명');
      await w.blur();
      return { ...w, answer: () => w.page.run(() => answer()), fields: () => w.sent.map(({ expected, ...x }) => Object.keys(x).join()) };
    };
    await t.test(`${what} · 끄기·창 닫기`, async (t) => {
      const w = await going(t);
      let left;
      await w.page.run(() => { left = mods.saveAllLeft(); });
      await w.answer();
      assert.equal(await left, 1, '이름은 저장하지 못함');
      assert.equal(w.fields().at(-1), 'description');
      assert.equal(w.fields().filter((x) => x === 'description').length, 1);
      assert.deepEqual(w.said, []);
      if (why === taken) assert.match(w.page.text(), /이미 있는 이름이에요/, '창에 까닭이 남음');
    });
    await t.test(`${what} · 떠남`, async (t) => {
      const w = await going(t);
      await w.leave();
      await w.answer();
      assert.deepEqual(w.fields(), ['name,description', 'description']);
      assert.deepEqual(w.said, [partly(told)]);
    });
  }
});

test('워크스페이스 설정: 저장한 뒤 목록이 오기 전에 구성원이 바뀌어도 칸이 저장 앞의 값으로 돌아가지 않는다', async (t) => {
  const w = await spaceDialog(t);
  await w.page.type(w.desc, '첫 글');
  await w.blur();
  await w.list({ ...SPACE, memberCount: 0 });
  assert.equal(w.page.all(w.desc)[0].value, '첫 글');
  await w.page.type(w.desc, '둘째 글');
  await w.list({ ...SPACE, memberCount: 2 });
  await w.leave();
  assert.deepEqual(w.sent.at(-1), { description: '둘째 글', expected: { description: '첫 글' } });
  assert.deepEqual(w.said, []);
});

test('워크스페이스 설정: 저장한 뒤 새 목록이 왔으면, 다른 관리자가 앞의 값으로 되돌린 것도 그대로 보인다', async (t) => {
  const w = await spaceDialog(t);
  await w.page.type(w.desc, '첫 글');
  await w.blur();
  await w.list({ ...SPACE, description: '첫 글' });
  await w.list({ ...SPACE });
  assert.equal(w.page.all(w.desc)[0].value, '');
});

test('워크스페이스 목록: 저장한 답을 바로 넣어, 곧 구성원이 바뀌어도 저장 앞의 값이 다시 나타나지 않는다', () => {
  const other = { id: 4, name: '옆 팀' };
  const list = spacesAfterSave([SPACE, other], { ...SPACE, name: '새 이름', defaultStages: null, stagesCustom: false, memberCount: 99, canManage: false });
  assert.deepEqual(list, [{ ...SPACE, name: '새 이름', defaultStages: null, stagesCustom: false }, other]);
  assert.equal(spacesAfterMembers(list, { spaceId: 3, memberCount: 2 })[0].name, '새 이름');
});

test('워크스페이스 설정: 기본 단계의 담당 역할을 적던 채로 창이 사라져도 함께 저장한다', async (t) => {
  const w = await spaceDialog(t);
  await w.page.type(w.name, '새 이름');
  await w.page.press(ko('presets.editor.fix'));
  await w.page.on(w.page.all('.stage-roles-btn')[0], 'onClick');
  await w.page.type(w.page.all('.roles-input')[0].querySelector('input'), '디자이');
  w.page.all('.roles-input')[0].querySelector('input').value = '디자이너'; // 한글을 조합하는 중
  await w.leave();
  assert.equal(w.sent.length, 1);
  assert.equal(w.sent[0].name, '새 이름');
  assert.deepEqual(w.sent[0].defaultStages.map((s) => s.roles || []), [['기획', '디자이너'], []]);
});

async function header(t, fail = null, answer = async () => ({})) {
  const sent = [];
  const said = [];
  const page = await mac(t, mods, { room: { api: async (method, url, body) => { sent.push([method, url, body]); if (fail) throw fail; return answer(); } } });
  const room = { id: 7, title: '배포 준비', kind: 'discussion', visibility: 'private' };
  await page.open(mods.RoomHeader, { snap: { room, me: { userId: 1 }, members: [], messages: [] }, user: { id: 1 }, info: room, online: new Set(), onPanel: noop, onRoomAction: noop, onToast: (text) => said.push(text) });
  await page.press(ko('chat.room.more')); // 좁은 머리 줄에서는 [더 보기] 안에 있어요
  await page.press(ko('chat.room.rename'));
  return { page, sent, said, field: () => page.all('.room-title-input')[0] };
}

test('채널 이름: 적던 채로 다른 채널로 가면 한 번 저장하고, Esc·빈 이름·그대로인 이름은 보내지 않는다', async (t) => {
  await t.test('적던 채', async (t) => {
    const w = await header(t);
    await w.page.type(w.field(), '배포 점검');
    await w.page.draw(null);
    assert.deepEqual(w.sent, [['PATCH', '/api/rooms/7', { title: '배포 점검' }]]);
  });
  for (const [what, act] of [['Esc', async (w) => { await w.page.type(w.field(), '배포 점검'); await w.page.on(w.field(), 'onKeyDown', { key: 'Escape' }); }], ['빈 이름', (w) => w.page.type(w.field(), ' ')], ['그대로', async () => {}]]) {
    await t.test(what, async (t) => { const w = await header(t); await act(w); await w.page.draw(null); assert.deepEqual(w.sent, []); });
  }
  await t.test('칸을 떠난 뒤', async (t) => {
    const w = await header(t);
    await w.page.type(w.field(), '배포 점검');
    await w.page.on(w.field(), 'onBlur');
    await w.page.draw(null);
    assert.equal(w.sent.length, 1);
  });
  await t.test('Enter: 저장하는 동안 칸이 잠기며 포커스가 빠져나가도 한 번만', async (t) => {
    let done;
    const w = await header(t, null, () => new Promise((ok) => { done = ok; }));
    await w.page.type(w.field(), '배포 점검');
    await w.page.run(() => { w.page.propsOf(w.field()).onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: {} }); });
    await w.page.run(() => { w.page.propsOf(w.field()).onBlur(); });
    await w.page.draw(null);
    await w.page.run(() => done({}));
    assert.equal(w.sent.length, 1);
  });
  await t.test('Enter 로 저장하지 못했으면 칸을 떠날 때 다시 보냄', async (t) => {
    const w = await header(t, failure(0));
    await w.page.type(w.field(), '배포 점검');
    await w.page.on(w.field(), 'onKeyDown', { key: 'Enter' });
    await w.page.on(w.field(), 'onBlur');
    assert.equal(w.sent.length, 2);
  });
  for (const [status, tell] of FAILS) await t.test(`실패 ${status || '연결 끊김'}`, async (t) => {
    const w = await header(t, failure(status, '바꾸지 못한 까닭'));
    await w.page.type(w.field(), '배포 점검');
    await w.page.draw(null);
    assert.deepEqual(w.said, tell ? ['바꾸지 못한 까닭'] : []);
  });
});

test('내 AI 대화 이름: 적던 채로 채널을 옮기면 옮기기 전 채널의 대화에 저장하고, 지금 채널의 이름은 바꾸지 않는다', async (t) => {
  const sent = [];
  const kept = [];
  const page = await mac(t, mods, { room: { aiRenameSession: async (...a) => { sent.push(a); return { name: a[2] }; } } });
  const draw = (roomId, name, on = true) => (on ? page.open(mods.SessionBar, { roomId, ai: 'claude', session: { has: true, name }, onSaved: (x) => kept.push(x), onToast: noop, onDone: noop }) : page.draw(null));
  await draw(7, '앞 대화');
  await page.type('.ai-session-input', '배포 이야기');
  await draw(8, '옆 대화');
  await draw(8, '', false);
  assert.deepEqual([sent, kept], [[[7, 'claude', '배포 이야기']], []]);
  await draw(7, '앞 대화');
  await page.type('.ai-session-input', '다른 이름');
  await page.on('.ai-session-input', 'onKeyDown', { key: 'Escape' });
  await draw(7, '', false);
  assert.equal(sent.length, 1, 'Esc 는 그만두기');
});

test('내 AI 대화 이름: Enter 로 저장하는 동안 칸이 잠기며 포커스가 빠져나가도 한 번만 보낸다', async (t) => {
  const sent = [];
  let done;
  const page = await mac(t, mods, { room: { aiRenameSession: (...a) => { sent.push(a); return new Promise((ok) => { done = () => ok({ name: a[2] }); }); } } });
  await page.open(mods.SessionBar, { roomId: 7, ai: 'claude', session: { has: true, name: '앞 대화' }, onSaved: noop, onToast: noop, onDone: noop });
  await page.type('.ai-session-input', '배포 이야기');
  await page.run(() => { page.propsOf(page.all('.ai-session-input')[0]).onKeyDown({ key: 'Enter', preventDefault() {}, nativeEvent: {} }); });
  await page.run(() => { page.propsOf(page.all('.ai-session-input')[0]).onBlur(); });
  await page.run(() => done());
  assert.equal(sent.length, 1);
});

test('작업 이름: 적던 채로 칸이 사라지면 칸을 연 그 작업에 한 번 저장한다', async (t) => {
  const saved = [];
  const page = await mac(t, mods);
  const draw = (id, initial = '앞 작업') => page.open(mods.RenameInput, { initial, onSave: (v, how) => saved.push([id, v, how]), onCancel: () => saved.push([id, null]) });
  await draw('a');
  await page.type('.ai-session-input', '새 이름');
  await draw('b'); // 같은 자리의 작업이 바뀜: 다시 그려진 다음에 칸이 사라져요
  await page.draw(null);
  assert.deepEqual(saved, [['a', '새 이름', { blur: true }]]);
  await draw('a');
  await page.draw(null);
  assert.equal(saved.length, 1, '고치지 않았으면');
  await draw('a');
  await page.type('.ai-session-input', '새 이름');
  await page.on('.ai-session-input', 'onKeyDown', { key: 'Escape' });
  await page.draw(null);
  assert.deepEqual(saved.at(-1), ['a', null], 'Esc 는 그만두기');
  assert.equal(saved.length, 2);
});
