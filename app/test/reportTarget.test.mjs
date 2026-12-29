// 신고를 보는 자리에서 사용 중지(소유자 결정 D-34의 19)와 회사 관리자의 바꾼 기록(20). Mac 화면. 폰은 mobile/test/report-target.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', ReportHistory: 'src/components/ReportHistory.jsx', noteConn: 'src/lib/appNotice.js#noteConn', useAuditLog: 'src/lib/auditLog.js#useAuditLog' });
const noop = () => {};
const report = (over = {}) => ({ id: 7, kind: 'message', reason: 'spam', status: 'new', version: 1, createdAt: '2026-12-20T00:00:00Z', reporterId: 3, reporterName: '윤서아', targetUserId: 5, targetName: '송태오', targetDeleted: false, targetStatus: 'active', canSuspend: true, roomId: 4, messageId: 120, bodyRev: 0, excerpt: '광고예요', note: '', resolutionNote: '', reviewerId: null, reviewerName: '', ...over });
const USER = 'POST /api/admin/users/5';
const SAVE = 'PATCH /api/admin/reports/7';
const STOP = 'POST /api/admin/reports/7/suspend';
const UNDO = 'POST /api/admin/reports/7/suspend/undo';
const FRESH = 'GET /api/admin/reports?before=8';
const ME = 1; // 화면을 보는 앱 관리자. 서버는 처리한 사람(reviewerId)을 신고에 적어 줘요
const lost = () => Object.assign(new Error('연결이 끊겼어요.'), { code: 'offline' });

// 서버 흉내: 신고 하나(items[0])를 들고 서버와 같은 규칙으로 답해요. server.now 를 바꾸면 다른 관리자가 처리한 것이에요
async function open(t, items, over = {}) {
  const server = { now: items[0], mark: 0 };
  const set = (x, reviewerId = 9) => { server.now = { ...server.now, reviewerId, ...x, version: server.now.version + 1 }; };
  const mine = (x) => set(x, ME);
  const list = () => ({ items: [server.now, ...items.slice(1)], next: null, overdue: 1 });
  const net = fakeApi({
    'GET /api/admin/reports': list, 'GET /api/admin/reports?status=dismissed': list, 'GET /api/admin/reports?status=reviewing': list,
    [FRESH]: () => ({ items: [server.now], next: null }),
    [USER]: (b) => { server.now = { ...server.now, targetStatus: b.status }; return { user: {} }; },
    [SAVE]: (b) => {
      if (b.version !== server.now.version) throw Object.assign(new Error('바뀜'), { code: 'report_version_changed', status: 409 });
      mine({ status: b.status, resolutionNote: b.resolutionNote });
      return { report: server.now, overdue: 0 };
    },
    [STOP]: (b) => {
      if (server.now.targetStatus === 'disabled' || b.version !== server.now.version) return { changed: false, report: server.now, overdue: 1 };
      mine({ status: 'resolved', resolutionNote: b.resolutionNote, targetStatus: 'disabled' });
      return { changed: true, report: server.now, overdue: 0, undo: (server.mark = 90) };
    },
    [UNDO]: (b) => {
      if (b.version !== server.now.version || b.undo !== server.mark) return { changed: false, report: server.now, overdue: 0 };
      mine({ status: b.status, targetStatus: 'active' });
      return { changed: true, report: server.now, overdue: 1 };
    }, ...over,
  });
  const said = [];
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api, me: ME, admin: true, onToast: (text, _x, tone, action) => said.push({ text, tone, action }) });
  await page.on('.rep-toggle', 'onClick');
  return { net, page, said, server, set, mine, sent: () => net.calls.filter(([k]) => [USER, SAVE, STOP, UNDO].includes(k)) };
}
const agree = (page) => page.run(() => page.propsOf(page.all('.modal button, button').filter((b) => b.textContent.startsWith('사용 중지') || b.textContent.startsWith('중지')).at(-1)).onClick({}));
const pick = (page, name) => page.run(() => page.propsOf(page.all('[role="radio"]').find((x) => x.textContent === name)).onClick({}));
const save = (page) => page.run(() => page.propsOf(page.all('form')[0]).onSubmit({ preventDefault() {} }));
const memo = (page) => page.propsOf(page.all('textarea')[0]).value;
const reread = async (page, name) => { await page.press(name); }; // 거르기 칩: 목록을 새로 읽음
const toggle = (page) => page.on('.rep-toggle', 'onClick');
const picked = (page) => page.all('[role="radio"]').find((x) => x.getAttribute('aria-checked') === 'true')?.textContent;

test('사용 중지: 사용자 관리와 같은 확인을 거쳐 중지하고, 적던 메모와 함께 신고를 처리 완료로 맞추며, 되돌리면 둘 다 돌아온다', async (t) => {
  const { net, page, said, sent } = await open(t, [report({ status: 'reviewing' }), report({ id: 6 }), report({ id: 5, targetUserId: 8, targetName: '한지민' })]);
  await page.type('textarea', '되풀이해서 올림');
  await page.press(/^사용 중지$/);
  assert.match(page.text(), /송태오님의 사용을 중지할까요\?.*바로 로그아웃돼요/);
  assert.match(page.all('button').find((x) => /^중지/.test(x.textContent)).className, /danger-solid/, '바로 로그아웃시키는 일이라 붉은 단추');
  assert.equal(net.count(USER), 0, '확인 전에는 보내지 않음');
  await agree(page);
  assert.deepEqual(sent(), [[STOP, { version: 1, resolutionNote: '되풀이해서 올림' }]], '사람과 신고를 한 요청으로');
  assert.match(page.text(), /송태오님의 메시지\(신고한 사람이 옮긴 글\)사용 중지프로필 보기다시 사용/);
  assert.equal(picked(page), '처리 완료');
  assert.match(said[0].text, /송태오님의 사용을 중지했어요/);
  await page.run(() => said[0].action.run());
  assert.deepEqual(sent().slice(1), [[UNDO, { version: 2, status: 'reviewing', undo: 90 }]]);
  assert.equal(picked(page), '검토 중');
  assert.equal(memo(page), '되풀이해서 올림');
  assert.doesNotMatch(page.text(), /다시 사용/);
  assert.equal(said.length, 1, '되돌린 것은 화면에 보여 알리지 않음');
});

test('H1. 다시 연 신고에는 지금 저장된 상태와 메모가 채워져요: 다른 관리자가 바꾼 때, 내가 다르게 저장한 때', async (t) => {
  await t.test('다른 관리자가 바꿈', async (t) => {
    const { page, set, sent } = await open(t, [report()]);
    await page.type('textarea', 'A의 메모');
    await page.press(/^사용 중지$/);
    await agree(page);
    set({ status: 'dismissed', resolutionNote: 'B가 살펴본 결과' });
    await reread(page, /^조치 없이 종료$/);
    await toggle(page);
    assert.deepEqual([picked(page), memo(page)], ['조치 없이 종료', 'B가 살펴본 결과']);
    assert.equal(page.propsOf(page.all('button').find((x) => x.textContent === '저장')).disabled, true, '고친 것이 없어 저장할 것도 없음');
    assert.equal(sent().length, 1);
  });
  await t.test('내가 다르게 저장', async (t) => {
    const { page, server } = await open(t, [report()]);
    await page.press(/^사용 중지$/);
    await agree(page);
    await page.type('textarea', '두 번째 메모');
    await pick(page, '검토 중');
    await save(page);
    assert.deepEqual([server.now.status, server.now.resolutionNote], ['reviewing', '두 번째 메모']);
    await toggle(page);
    await toggle(page);
    assert.deepEqual([picked(page), memo(page)], ['검토 중', '두 번째 메모']);
  });
});

test('H1. 저장하지 않은 메모는 접었다 펴도 남고, 그사이 다른 관리자가 저장했으면 알려요', async (t) => {
  const { page, set } = await open(t, [report()]);
  await page.type('textarea', '적던 메모');
  await pick(page, '처리 완료');
  await toggle(page);
  await toggle(page);
  assert.deepEqual([picked(page), memo(page)], ['접수', '적던 메모'], '상태는 저장된 것, 메모는 적던 것');
  assert.doesNotMatch(page.text(), /그사이/);
  await toggle(page);
  set({ status: 'reviewing', resolutionNote: 'B의 메모' });
  await reread(page, /^검토 중$/);
  await toggle(page);
  assert.deepEqual([picked(page), memo(page)], ['검토 중', '적던 메모']);
  assert.match(page.text(), /다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요\. 확인하고 다시 저장해 주세요\. 지금 저장된 메모: B의 메모/);
  await save(page);
  await toggle(page);
  await toggle(page);
  assert.equal(memo(page), '적던 메모');
  assert.doesNotMatch(page.text(), /그사이/, '저장하면 끝');
});

test('N6. 저장하는 사이 접었다 펴도 저장 중으로 보여 고치거나 또 보내지 않고, 끝나면 다른 관리자가 저장했다고 하지 않아요', async (t) => {
  let done;
  const { page, sent, said } = await open(t, [report()], { [SAVE]: (b) => new Promise((ok) => { done = () => ok({ report: report({ status: b.status, resolutionNote: b.resolutionNote, version: 2 }), overdue: 0 }); }) });
  await page.type('textarea', '내 메모');
  await pick(page, '검토 중');
  const send = () => page.run(() => { page.propsOf(page.all('form')[0]).onSubmit({ preventDefault() {} }); }); // 답을 기다리지 않음
  await send();
  await toggle(page);
  await toggle(page);
  assert.equal(page.propsOf(page.all('fieldset')[0]).disabled, true);
  assert.equal(page.propsOf(page.all('button').find((x) => x.textContent === '저장하는 중')).disabled, true);
  await send();
  assert.equal(sent().length, 1);
  await page.run(() => done());
  assert.deepEqual([picked(page), memo(page), page.propsOf(page.all('fieldset')[0]).disabled], ['검토 중', '내 메모', false]);
  assert.doesNotMatch(page.text(), /다른 관리자/);
  assert.deepEqual(said, [], '바뀐 상태는 줄에 보여 알림은 없음(S2M-05)');
  assert.match(page.all('.sr-only[role="status"]').map((x) => x.textContent).join(''), /^저장했어요 · /, '화면 읽기에는 알림');
});

test('R2. 내용은 그대로이고 판만 올랐으면 다른 관리자가 저장했다고 하지 않고, 저장은 한 번에 돼요', async (t) => {
  await t.test('목록을 다시 읽음', async (t) => {
    const { page, set } = await open(t, [report()]);
    await page.type('textarea', '적던 메모');
    set({}, null);
    await reread(page, /^검토 중$/);
    await toggle(page);
    assert.deepEqual([picked(page), memo(page)], ['접수', '적던 메모']);
    assert.doesNotMatch(page.text(), /다른 관리자/);
  });
  await t.test('저장하다 부딪힘', async (t) => {
    const { page, set, said, server, sent } = await open(t, [report()]);
    await page.type('textarea', '적던 메모');
    set({}, null);
    await save(page);
    assert.deepEqual(sent().map(([, b]) => b.version), [1, 2]);
    assert.deepEqual([server.now.version, server.now.resolutionNote, said.map((x) => x.text)], [3, '적던 메모', ['저장했어요 · 접수']]);
    assert.doesNotMatch(page.text(), /다른 관리자/);
  });
});

test('R3. 내가 저장한 것을 다른 관리자가 저장했다고 하지 않아요', async (t) => {
  await t.test('답도 다시 읽기도 끊긴 저장: 이어지면 말없이 새 값으로, 더 적은 메모는 둬요', async (t) => {
    const { noteConn } = mods;
    t.after(() => noteConn(true));
    let down = true;
    let f = null;
    f = await open(t, [report()], { [SAVE]: (b) => { f.mine({ status: b.status, resolutionNote: b.resolutionNote }); if (down) throw lost(); return { report: f.server.now, overdue: 0 }; }, [FRESH]: () => { if (down) throw lost(); return { items: [f.server.now], next: null }; } });
    await f.page.type('textarea', '내 메모');
    await pick(f.page, '검토 중');
    await f.page.run(() => noteConn(false));
    await save(f.page);
    await f.page.type('textarea', '내 메모에 더');
    down = false;
    await f.page.run(() => noteConn(true));
    assert.deepEqual([picked(f.page), memo(f.page), f.page.all('[role="alert"]').length], ['검토 중', '내 메모에 더', 0]);
    await save(f.page);
    assert.equal(f.server.now.resolutionNote, '내 메모에 더');
  });
  await t.test('앞서 저장한 것을 모른 채 상태만 바꿈: 한 번에 저장되고 앞 메모는 남아요', async (t) => {
    const { page, mine, server, said } = await open(t, [report()]);
    mine({ status: 'reviewing', resolutionNote: '앞서 저장한 메모' });
    await pick(page, '처리 완료');
    await save(page);
    assert.deepEqual([server.now.status, server.now.resolutionNote, said.map((x) => x.text)], ['resolved', '앞서 저장한 메모', []]);
    assert.deepEqual([picked(page), memo(page), page.all('[role="alert"]').length], ['처리 완료', '앞서 저장한 메모', 0]);
  });
  await t.test('앞서 저장한 메모를 모른 채 메모를 다르게 적음: 지우기 전에 앞 메모만 보여 줘요', async (t) => {
    const { page, mine, server } = await open(t, [report()]);
    mine({ status: 'reviewing', resolutionNote: '앞서 저장한 메모' });
    await page.type('textarea', '새 메모');
    await pick(page, '처리 완료');
    await save(page);
    assert.equal(server.now.resolutionNote, '앞서 저장한 메모');
    assert.deepEqual([picked(page), memo(page), page.all('[role="alert"]').map((x) => x.textContent)], ['처리 완료', '새 메모', ['지금 저장된 메모: 앞서 저장한 메모']]);
    await page.type('textarea', '앞서 저장한 메모');
    assert.equal(page.all('[role="alert"]').length, 0, '같아지면 빈 줄도 남지 않음');
    await page.type('textarea', '새 메모');
    await save(page);
    assert.deepEqual([server.now.status, server.now.resolutionNote], ['resolved', '새 메모']);
  });
  await t.test('다른 관리자의 메모를 못 본 채 내가 다른 기기에서 상태만 저장함: 목록을 다시 읽으면 그 메모를 보여 줘요', async (t) => {
    const { page, set, mine } = await open(t, [report()]);
    await page.type('textarea', '적던 메모');
    set({ resolutionNote: '모은 근거' });
    mine({ status: 'reviewing' });
    await reread(page, /^검토 중$/);
    await toggle(page);
    assert.deepEqual([memo(page), page.all('[role="alert"]').map((x) => x.textContent)], ['적던 메모', ['지금 저장된 메모: 모은 근거']]);
  });
  await t.test('답을 잃은 저장 뒤에 다시 고른 상태는 이어져도 남아요', async (t) => {
    const { noteConn } = mods;
    t.after(() => noteConn(true));
    let down = true;
    let f = null;
    f = await open(t, [report()], { [SAVE]: (b) => { f.mine({ status: b.status, resolutionNote: b.resolutionNote }); if (down) throw lost(); return { report: f.server.now, overdue: 0 }; }, [FRESH]: () => { if (down) throw lost(); return { items: [f.server.now], next: null }; } });
    await pick(f.page, '검토 중');
    await f.page.run(() => noteConn(false));
    await save(f.page);
    await pick(f.page, '처리 완료');
    down = false;
    await f.page.run(() => noteConn(true));
    assert.deepEqual([f.server.now.status, picked(f.page), f.page.all('[role="alert"]').length], ['reviewing', '처리 완료', 0]);
    await save(f.page);
    assert.equal(f.server.now.status, 'resolved');
  });
});

test('R5. 이어 읽는 사이 중지하면 늦게 온 줄에도 지금 상태가 보여요', async (t) => {
  let go;
  const gate = new Promise((ok) => { go = ok; });
  let f = null;
  const older = report({ id: 6, reason: 'harassment' });
  f = await open(t, [report()], { 'GET /api/admin/reports': () => ({ items: [f?.server.now || report()], next: 7, overdue: 0 }),
    'GET /api/admin/reports?before=7': async () => { const page = { items: [{ ...older, targetStatus: f.server.now.targetStatus }], next: null, overdue: 0 }; await gate; return page; } });
  await f.page.run(() => { f.page.propsOf(f.page.all('button').find((x) => x.textContent === '이전 신고 더 보기')).onClick({}); });
  await f.page.press(/^사용 중지$/);
  await agree(f.page);
  await f.page.run(() => go());
  await f.page.run(() => f.page.propsOf(f.page.all('.rep-toggle')[1]).onClick({}));
  assert.equal(f.page.all('.rep-toggle').length, 2);
  assert.ok(f.page.all('button').some((x) => x.textContent === '다시 사용'));
  assert.equal(f.page.all('button').some((x) => x.textContent === '사용 중지'), false);
});

test('M1. 이미 중지된 사람: 그 사실을 말하고 되돌리기가 없으며, 지금 상태를 보여 줘요', async (t) => {
  const { page, said, server, set } = await open(t, [report()]);
  set({ status: 'resolved', resolutionNote: 'B: 확인하고 중지함', targetStatus: 'disabled' });
  await page.press(/^사용 중지$/);
  await agree(page);
  assert.deepEqual(said.map((x) => [x.text, x.action]), [['송태오 님은 이미 사용이 중지돼 있어요.', undefined]]);
  assert.deepEqual([picked(page), memo(page), server.now.version], ['처리 완료', 'B: 확인하고 중지함', 2]);
  assert.match(page.text(), /다시 사용/);
});

test('M1. 그사이 다른 관리자가 신고를 처리했으면 중지하지 않았다고 말하고, 적던 메모는 둬요', async (t) => {
  const { page, said, set } = await open(t, [report()]);
  await page.type('textarea', '내 메모');
  await page.press(/^사용 중지$/);
  set({ status: 'dismissed', resolutionNote: '문제없음' });
  await agree(page);
  assert.deepEqual(said.map((x) => [x.text, x.action]), [['그사이 신고가 바뀌어 중지하지 않았어요.', undefined]]);
  assert.deepEqual([picked(page), memo(page)], ['조치 없이 종료', '내 메모']);
  assert.match(page.text(), /지금 저장된 메모: 문제없음/);
  assert.match(page.text(), /프로필 보기사용 중지/, '사람은 그대로 쓰는 중');
});

test('M1. 되돌리기 전에 다른 관리자가 다시 저장했으면 풀지 않고 지금 상태를 보여 줘요', async (t) => {
  const { page, said, set, server } = await open(t, [report()]);
  await page.press(/^사용 중지$/);
  await agree(page);
  set({ resolutionNote: 'B: 중지가 맞음, 확정' });
  await page.run(() => said[0].action.run());
  assert.equal(said.at(-1).text, '그사이 바뀐 것이 있어 되돌리지 않았어요.');
  assert.equal(server.now.targetStatus, 'disabled');
  assert.deepEqual([picked(page), memo(page)], ['처리 완료', 'B: 중지가 맞음, 확정']);
  assert.match(page.text(), /다시 사용/);
});

test('L4. 답만 끊기면 신고를 다시 읽어 바뀐 대로 보여 주고, 다시 읽지도 못하면 이어진 뒤에 읽어요', async (t) => {
  const cut = (table) => (b) => { table(b); throw lost(); };
  await t.test('중지됨, 답만 끊김', async (t) => {
    let f = null;
    f = await open(t, [report()], { [STOP]: cut((b) => f.mine({ status: 'resolved', resolutionNote: b.resolutionNote, targetStatus: 'disabled' })) });
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    assert.deepEqual(f.said.map((x) => [x.text, x.action]), [['송태오님의 사용을 중지했어요.', undefined]], '되돌릴 번호를 받지 못해 되돌리기는 없음');
    assert.equal(picked(f.page), '처리 완료');
    assert.match(f.page.text(), /다시 사용/);
  });
  await t.test('닿지 못함', async (t) => {
    const f = await open(t, [report()], { [STOP]: () => { throw lost(); } });
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    assert.deepEqual(f.said.map((x) => x.text), ['연결이 끊겼어요.']);
    assert.equal(picked(f.page), '접수');
  });
  await t.test('저장됨, 답만 끊김', async (t) => {
    let f = null;
    f = await open(t, [report()], { [SAVE]: cut((b) => f.mine({ status: b.status, resolutionNote: b.resolutionNote })) });
    await pick(f.page, '검토 중');
    await save(f.page);
    assert.deepEqual([f.said, picked(f.page)], [[], '검토 중']);
    assert.doesNotMatch(f.page.text(), /연결이 끊겼어요/);
  });
  await t.test('다시 읽지도 못함 → 이어지면 읽음', async (t) => {
    const { noteConn } = mods;
    t.after(() => noteConn(true));
    let down = true;
    let f = null;
    f = await open(t, [report()], { [STOP]: cut((b) => { f.mine({ status: 'resolved', resolutionNote: b.resolutionNote, targetStatus: 'disabled' }); }), [FRESH]: () => { if (down) throw lost(); return { items: [f.server.now], next: null }; } });
    await f.page.run(() => noteConn(false));
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    assert.equal(picked(f.page), '접수');
    down = false;
    await f.page.run(() => noteConn(true));
    assert.equal(picked(f.page), '처리 완료');
    assert.match(f.page.text(), /다시 사용/);
  });
});

test('중지할 수 없는 사람과 옛 서버에는 단추가 없고, 이미 중지된 사람은 다시 사용만 있다', async (t) => {
  for (const [over, want] of [[{ canSuspend: false }, null], [{ canSuspend: undefined, targetStatus: undefined }, null], [{ targetDeleted: true, targetUserId: null, targetName: '', canSuspend: false }, null], [{ targetStatus: 'disabled' }, '다시 사용']]) await t.test(JSON.stringify(over), async (t) => {
    const { page, sent } = await open(t, [report(over)]);
    assert.equal(page.all('button').filter((b) => b.textContent === '사용 중지').length, 0);
    assert.equal(page.all('button').some((b) => b.textContent === '다시 사용'), !!want, JSON.stringify(over));
    if (!want) return;
    await page.press(/^다시 사용$/);
    assert.deepEqual(sent(), [[USER, { status: 'active' }]], '신고는 건드리지 않음');
    assert.ok(page.all('button').some((b) => b.textContent === '사용 중지'));
  });
});

const userBase = { id: 1, name: '김하늘', email: 'boss@example.com', features: {} };
const orgOf = (over = {}) => ({ domain: 'example.com', isPublic: false, me: { orgAdmin: true, orgRole: 'sub', canAppoint: false }, settings: { autoApprove: false }, admins: [], members: [], ...over });
const openUsers = (page, props) => page.open(mods.Settings, { user: userBase, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], initialTab: 'users', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop, ...props });
const entry = (id) => ({ id, at: '2026-12-20T00:00:00Z', action: 'org.approve', text: `기록 ${id}번`, actorEmail: 'boss@example.com', targetEmail: 'a@example.com' });

test('L5. 새로 읽는 중에 이어 읽은 답은 새 목록에 붙이지 않아요(사이 줄이 빠지지 않게)', async (t) => {
  const answer = (path) => { const top = Number(/before=(\d+)/.exec(path)?.[1] || 201) - 1; return { entries: Array.from({ length: 50 }, (_, i) => ({ id: top - i })), next: top > 50 ? top - 49 : null }; };
  const hold = {};
  const api = async (_m, path) => { const r = answer(path); await hold[path]?.promise; return r; };
  let log;
  const page = await mac(t, mods, {});
  await page.open(() => { log = mods.useAuditLog(api, '/api/org/audit'); return null; }, {});
  await page.run(() => log.loadMore());
  const gaps = () => log.entries.filter((e, i) => i && log.entries[i - 1].id !== e.id + 1).length;
  assert.deepEqual([log.entries.length, gaps(), log.next], [100, 0, 101]);
  for (const path of ['/api/org/audit', '/api/org/audit?before=101']) hold[path] = Promise.withResolvers();
  await page.run(async () => {
    const top = log.reload();
    const more = log.loadMore();
    hold['/api/org/audit'].resolve();
    await top;
    await new Promise((r) => setTimeout(r, 5));
    hold['/api/org/audit?before=101'].resolve();
    await more;
  });
  assert.deepEqual([log.entries.length, gaps(), log.next, log.more], [50, 0, 151, '']);
  await page.run(() => log.loadMore());
  assert.deepEqual([log.entries.length, gaps()], [100, 0], '이어 읽기는 새 목록의 끝에서');
});

test('회사의 바꾼 기록: 최근 8건 → 펼치기 → 이어 읽기, 이어 읽지 못하면 그 자리에서 다시', async (t) => {
  let ok = false;
  const net = fakeApi({
    'GET /api/org/pending': { users: [] }, 'GET /api/org/audit': { entries: Array.from({ length: 50 }, (_, i) => entry(100 - i)), next: 51 },
    'GET /api/org/audit?before=51': () => { if (!ok) throw new Error('끊김'); return { entries: [entry(50), entry(49)], next: null }; },
  });
  const page = await mac(t, mods, { room: { api: net.api } });
  await openUsers(page, { org: orgOf({ audit: true }) });
  const rows = () => page.all('.audit-list')[0].querySelectorAll('li').length;
  assert.equal(rows(), 8);
  assert.match(page.text(), /바꾼 기록.*기록 100번처리한 사람 boss@example\.com · 대상 a@example\.com/);
  assert.equal(net.count('GET /api/admin/audit?limit=100'), 0);
  await page.press(/^이전 기록 더 보기$/);
  assert.equal(rows(), 50);
  await page.press(/^이전 기록 더 보기$/);
  assert.equal(rows(), 50, '실패해도 보던 것은 그대로');
  ok = true;
  await page.press(/다시 시도/);
  assert.equal(rows(), 52);
  assert.equal(page.all('button').some((b) => b.textContent === '이전 기록 더 보기'), false, '끝이면 단추가 없음');
  await page.press(/^접기$/);
  assert.equal(rows(), 8);
});

test('옛 서버의 회사 관리자에게는 바꾼 기록이 없고 읽지도 않는다', async (t) => {
  const net = fakeApi({ 'GET /api/org/pending': { users: [] } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await openUsers(page, { org: orgOf() });
  assert.equal(page.all('.audit-log').length, 0);
  assert.equal(net.calls.some(([k]) => k.includes('audit')), false);
});
