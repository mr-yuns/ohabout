import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureClosedTab, restoreClosedTab } from '../src/lib/closedSessionTabs.js';
import { reduceSessionDesk } from '../src/lib/useSessionDesk.js';
import { savedDesk } from '../src/lib/sessionDeskStorage.js';
import { initialDesk, sessionDesk } from '../src/lib/sessionDesk.js';

const ids = ['a', 'b', 'c', 'd'].map(s => 'solo:claude:' + s);
const [a,b,c,d] = ids;
const chat = id => ({ id, kind: 'chat' });
const act = (s, type, opts) => sessionDesk(s,{ type, ...opts });
function desk() {
  let s = act(initialDesk(), 'open', { tab: chat(a) });
  for (const id of [b,c]) s = act(s, 'open', { tab: chat(id) });
  s = act(s,'drop',{ id:a, source:'tab', target:{ pane:0, zone:'left' } });
  return act(s,'resize',{ path:'', ratio:.32 });
}

test('실수로 닫은 칸의 이전 위치와 비율 및 다른 모든 탭을 복원한다', () => {
  const s=desk(), record=captureClosedTab(s,a);
  const after=act(s,'close',{id:a}), restored=restoreClosedTab(after,record);
  assert.deepEqual(restored,s);
  assert.equal(restoreClosedTab(restored,record).tabs.length,3);
});

test('사이에 다른 칸을 분할했으면 현재 작업을 보존하고 탭을 원래 순서에 넣는다', () => {
  const s=desk(), record=captureClosedTab(s,a);
  let after=act(s,'close',{id:a});
  after=act(after,'open',{tab:chat(d)});
  after=act(after,'drop',{id:b,source:'tab',target:{pane:0,zone:'bottom'}});
  const restored=restoreClosedTab(after,record);
  assert.deepEqual(restored.tabs.map(t=>t.id),[a,b,c,d]);
  const expectedPanes = [...after.panes];
  expectedPanes[after.activePane] = a;
  assert.deepEqual(restored.panes, expectedPanes);
  assert.equal(restored.direction, after.direction);
  assert.equal(restored.ratio, after.ratio);
});

test('종료한 터미널은 입력·출력·작업 경로를 기록하지 않고 재실행 전의 탭으로 복원한다', () => {
  const previous={id:'11111111-0000-4000-8000-000000000001',kind:'terminal',mode:'shell',scope:null,label:'셸',cwd:'/private/data'};
  const s=act(initialDesk(),'open',{tab:previous}), record=captureClosedTab(s,previous.id);
  assert.equal(record.tab.kind,'ended');
  assert.ok(!JSON.stringify(record).includes('/private/data'));
  assert.deepEqual(restoreClosedTab(act(s,'close',{id:previous.id}),record).tabs,[record.tab]);
  assert.equal(captureClosedTab(initialDesk(),'missing'),null);
});

test('최근 닫은 목록은 창과 계정의 현재 실행에만 보관하고 20개를 넘지 않습니다', () => {
  let state = { key: 'owner', desk: initialDesk(), closed: [] };
  const change = action => { state = reduceSessionDesk(state, { key: 'owner', action }); };
  for (let i=0; i<23; i++) {
    const tab = chat('solo:claude:recent-'+i);
    change({ type: 'open', tab }); change({ type: 'close', id: tab.id, remember: true });
  }
  assert.equal(state.closed.length, 20);
  assert.equal(state.closed[0].tab.id, 'solo:claude:recent-3');
  assert.deepEqual(savedDesk(state.desk).tabs, []);
  const record = state.closed.at(-1);
  assert.equal(reduceSessionDesk(state, { key: 'new-user', action: { type: 'restoreClosed', record } }), state);
  change({ type: 'close', id: record.tab.id, forget: true });
  change({ type: 'restoreClosed', record });
  assert.equal(state.desk.tabs.length, 0);
  change({ type: 'open', tab: state.closed.at(-1).tab });
  assert.equal(state.closed.length, 18);
  change({ type: 'reset' });
  assert.deepEqual(state.closed, []);
});
