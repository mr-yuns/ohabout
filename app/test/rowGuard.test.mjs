// 이어서 누름 막기(lib/rowGuard.js): 처리한 줄이 사라진 자리로 올라온 다음 줄을 누르지 않게(PA7-38 · MR-29 · MR-32)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROW_GUARD_MAX_MS, ROW_GUARD_MS, rowGuard } from '../src/lib/rowGuard.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const click = (over = {}) => {
  const e = { detail: 1, clientX: 100, clientY: 200, target: {}, stopped: 0, preventDefault() { e.stopped += 1; }, stopPropagation() { e.stopped += 1; }, ...over };
  e.currentTarget ||= { contains: (x) => x === e.target };
  return e;
};

test('목록이 바뀐 때부터 잠깐 누름을 받지 않음: 서버 답이 늦어도 바뀐 순간이 기준', () => {
  let at = 0;
  const g = rowGuard({ now: () => at });
  assert.equal(g.click(click()), false, '바뀌기 전에는 그대로');
  at = 5000; // 답이 5초 걸려도
  g.changed();
  at += 300;
  const e = click({ clientY: 260 });
  assert.equal(g.click(e), true);
  assert.equal(e.stopped, 2, '단추까지 가지 않음');
  at = 5000 + ROW_GUARD_MS;
  assert.equal(g.click(click({ clientY: 300 })), false, '잠깐 뒤에는 다시 받음');
});

test('같은 자리를 이어서 누르면 더 막되 목록이 바뀐 때부터 정한 시간까지만, 다른 자리는 짧게만 막음', () => {
  let at = 0;
  const g = rowGuard({ now: () => at });
  assert.equal(g.click(click()), false, '첫 누름은 받음');
  at = 100; g.changed();
  for (const t of [450, 900, 1610, 100 + ROW_GUARD_MAX_MS - 1]) { at = t; assert.equal(g.click(click()), true, `${t}ms`); }
  at = 100 + ROW_GUARD_MAX_MS;
  assert.equal(g.click(click()), false, '그 뒤로는 이어 눌러도 받음');
  at = 5000; g.changed();
  at = 5300; assert.equal(g.click(click({ clientY: 260 })), true);
  at = 5000 + ROW_GUARD_MS; assert.equal(g.click(click({ clientY: 320 })), false, '다른 줄을 천천히 누르면 기다린 만큼만');
});

// 한 줄을 처리하면(누름이 받아지면) 서버 답만큼 뒤에 목록이 바뀌는 화면에서, 같은 자리를 일정하게 이어 누름
function press({ reply, every, times }) {
  let at = 0;
  const g = rowGuard({ now: () => at });
  const taken = [];
  const replies = [];
  for (let i = 0; i < times; i += 1) {
    const t = i * every;
    while (replies.length && replies[0] <= t) { at = replies.shift(); g.changed(); }
    at = t;
    if (!g.click(click())) { taken.push(i); replies.push(t + reply); }
  }
  return taken;
}
test('일정하게 이어 눌러도 끝없이 막히지 않고, 늦은 서버에서 세 번 이어 눌러도 한 사람만', () => {
  assert.deepEqual(press({ reply: 200, every: 700, times: 3 }), [0]);
  assert.deepEqual(press({ reply: 1000, every: 1500, times: 2 }), [0]);
  const taken = press({ reply: 300, every: 900, times: 20 });
  assert.deepEqual(taken, [0, 3, 6, 9, 12, 15, 18], '세 번에 한 번은 받음');
});

test('자판·화면 읽기로 누른 것과 목록에서 띄운 확인 창은 막지 않음', () => {
  const g = rowGuard({ now: () => 0 });
  g.changed();
  assert.equal(g.click(click({ detail: 0 })), false);
  assert.equal(g.click(click({ currentTarget: { contains: () => false } })), false);
});

test('줄이 사라지거나 단추가 바뀌는 목록이 모두 이 방법을 씀', () => {
  for (const p of ['app/src/dialogs/Settings.jsx', 'app/src/dialogs/ScheduleDialog.jsx', 'app/src/dialogs/SpaceDialogs.jsx', 'app/src/dialogs/RoomDialogs.jsx', 'app/src/dialogs/BookmarksDialog.jsx',
    'app/src/components/BotConsentSettings.jsx', 'app/src/components/MyStyleSettings.jsx', 'app/src/components/ConnectedServices.jsx',
    'mobile/src/ui/OrgAdmin.jsx', 'mobile/src/ui/AiConsentSettings.jsx', 'mobile/src/ui/BotMemory.jsx', 'mobile/src/ui/BrowseChannels.jsx', 'mobile/src/ui/Notices.jsx']) {
    const src = read(p);
    assert.match(src, /useRowGuard\(/, p);
    assert.match(src, /\{\.\.\.guard\}|guard=\{guard\}/, p);
  }
});

test('만든 봇 화면: 일이 시작되거나 끝나도 상관없는 단추는 막지 않게, 줄이 사라지는 묶음(지금 하는 일·트리거)에만 걸음', () => {
  const src = read('app/src/components/ServiceBotHome.jsx');
  assert.match(src, /<div className="svc-scroll">/, '화면 전체에는 걸지 않음');
  const live = src.slice(src.indexOf("title={t('bots.homeTab.now')}"), src.indexOf("title={t('bots.homeTab.results')}"));
  const trig = src.slice(src.indexOf("title={t('bots.homeTab.itself')}"));
  assert.match(live, /<div className="svc-card" \{\.\.\.liveGuard\}>\n            \{live\.map/);
  assert.match(trig, /<div className="svc-card" \{\.\.\.triggerGuard\}>\n            \{triggers\.map/);
  assert.equal(src.match(/\{\.\.\.\w*[gG]uard\}/g).length, 2);
  assert.match(src, /const liveGuard = useRowGuard\([^\n]*live\.map/);
  assert.match(src, /const triggerGuard = useRowGuard\([^\n]*triggers\.map/);
});

test('사용자 관리의 줄 값: 승인·다시 사용·해제·다시 보이기로 줄이 바뀌면 모두 달라짐', async () => {
  const { userRowsKey } = await import('../src/lib/org.js');
  const requests = [{ id: 1 }, { id: 2 }];
  const users = [{ id: 1, status: 'pending' }, { id: 5, status: 'disabled' }, { id: 6, status: 'active' }];
  const org = { admins: [{ id: 7, role: 'sub' }], members: [{ id: 7, role: 'sub' }, { id: 8, hidden: true }] };
  const base = userRowsKey(requests, users, org);
  assert.equal(userRowsKey(requests, users.map((u) => ({ ...u })), org), base, '같은 목록을 다시 읽은 것은 바뀐 것이 아님');
  for (const next of [
    userRowsKey(requests.slice(1), users, org),
    userRowsKey(requests, users.map((u) => (u.id === 5 ? { ...u, status: 'active' } : u)), org),
    userRowsKey(requests, users, { ...org, admins: [] }),
    userRowsKey(requests, users, { ...org, members: [{ id: 7, role: 'sub' }, { id: 8 }] }),
  ]) assert.notEqual(next, base);
  assert.equal(typeof userRowsKey(requests, users, null), 'string');
});
