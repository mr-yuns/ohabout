// 채널 작업 공간으로 옮긴 작업이 그 채널에서 일하거나 내 답을 기다리는 동안 홈의 '오늘 끝난 작업'으로 세어지지 않는지: 실제 실행부의 목록 줄 → 폰이 받는 줄 → 홈 숫자(Mac·폰). 실제 AI 는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startLoop, tick } from './support/loopHarness.mjs';
import { loadMac, mac } from './support/macScreen.mjs';
import { slimRow } from '../electron/remoteAi.mjs';
import * as board from '../src/lib/homeBoard.js';

const mods = await loadMac({ HomeBoard: 'src/components/HomeBoard.jsx#default' });
const withAsks = (rows, asks) => (board.withRoomAsks ? board.withRoomAsks(rows, asks) : rows);
const none = { codex: [], codexArchived: [], elsewhere: new Set() };

test('채널에서 도는 작업은 일하는 중으로, 백그라운드 작업만 남으면 그 수와 함께, 다 끝나야 "오늘 끝난 작업"으로 셈', async () => {
  const s = startLoop({ crons: [], desk: true });
  try {
    await s.openDesk();
    s.orch.store.rooms ||= () => [[1, s.orch.store.room(1)]]; // 가짜 저장소에는 방 목록이 없어요
    await s.orch.chat(1, '첫 말');
    const q = s.made.at(-1);
    let lists = 0;
    s.orch.on('soloList', () => { lists += 1; });
    const mine = () => s.orch.solo.rowsOf({ ...none, claude: [{ ai: 'claude', id: q.sid, name: '정리', cwd: '/w', at: Date.now() }] }).find((r) => r.channel);
    const see = () => { const row = mine(), phone = slimRow(row, { channels: true }); return { 돎: !!phone.busy, 뒤만: !!phone.bgOnly, 뒤: phone.bgTasks || 0, 때: (phone.busyAt || 0) > 0, Mac: board.doneRows({ rows: [row] }).length, 폰: board.doneRows({ rows: [phone] }).length, 옛폰: slimRow(row) }; };
    const rest = { 돎: false, 뒤만: false, 뒤: 0, 때: false, Mac: 1, 폰: 1, 옛폰: null };
    assert.deepEqual(see(), rest);
    s.state.hold = true;
    const n = q.prompts, asked = s.orch.chat(1, '정리해 줘');
    for (let i = 0; i < 100 && q.prompts === n; i += 1) await tick();
    assert.ok(lists > 0, '돌기 시작하면 목록을 다시 보냄');
    assert.deepEqual(see(), { 돎: true, 뒤만: false, 뒤: 0, 때: true, Mac: 0, 폰: 0, 옛폰: null });
    const agent = { task_id: 'a', tool_use_id: 'tool-a', description: '점검' };
    q.emit({ type: 'system', subtype: 'task_started', ...agent, task_type: 'local_agent', is_backgrounded: true });
    q.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'a', task_type: 'local_agent', description: '점검' }] });
    await q.finish();
    await asked;
    await tick(60);
    assert.deepEqual(see(), { 돎: true, 뒤만: true, 뒤: 1, 때: false, Mac: 0, 폰: 0, 옛폰: null });
    await tick(600); // 작업판은 모아서 알려요
    lists = 0;
    q.emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
    q.emit({ type: 'system', subtype: 'task_notification', ...agent, status: 'completed', summary: '' });
    await tick(1200);
    assert.deepEqual(see(), rest);
    assert.ok(lists > 0, '뒤에서 하던 일이 끝나도 목록을 다시 보냄');
  } finally { s.done(); }
});

test('차례가 끝난 뒤에도 채널에서 내 답을 기다리는 작업은 끝난 것으로 세지 않음(Mac·폰의 요청 모양). 다른 채널·다른 에이전트·서비스 봇의 요청은 상관없음', () => {
  const rows = [{ key: 'solo:codex:a', ai: 'codex', at: Date.now(), channel: { roomId: 7, workspace: true } }, { key: 'solo:codex:b', ai: 'codex', at: Date.now() - 1 }];
  const done = (...asks) => board.doneRows({ rows: withAsks(rows, asks) }).map((r) => r.key.at(-1)).join('');
  assert.deepEqual([
    done(), done({ id: 1, roomId: 7, ai: 'codex', choice: true }), done({ id: 1, scope: { kind: 'room', roomId: 7 }, ai: 'codex', kind: 'choice' }),
    done({ id: 1, roomId: 8, ai: 'codex' }), done({ id: 1, roomId: 7, ai: 'claude' }), done({ id: 1, roomId: 7, ai: 'codex', svcBot: { botId: 3 } }), done({ id: 1, scope: { kind: 'solo', key: 'x' }, ai: 'codex' }),
    done({ id: 1, roomId: 7, ai: 'codex', context: { kind: 'chat' } }), done({ id: 1, roomId: 7, ai: 'codex', context: { kind: 'question', asker: '동료' } }), done({ id: 1, roomId: 7, ai: 'codex', kind: 'mentionReply' }), // 동료의 질문을 조사하거나 그 답을 올리는 일은 내 작업이 아님
  ], ['ab', 'b', 'b', 'ab', 'ab', 'ab', 'ab', 'b', 'ab', 'ab']);
});

test('Mac 홈의 숫자 카드: 채널에서 내 답을 기다리는 작업은 세지 않고, 답하면 셈', async (t) => {
  const rows = [{ key: 'solo:codex:a', ai: 'codex', name: '정리', cwd: '/w', at: Date.now(), channel: { roomId: 7, title: '제품', workspace: true } }];
  const page = await mac(t, mods, { room: { soloList: async () => ({ rows, home: '/w' }), checkAi: async () => ({ codex: { installed: true, loggedIn: true } }) } });
  const n = async (roomApprovals) => { await page.open(mods.HomeBoard, { roomApprovals }); await page.run(() => tick(400)); return page.all('[data-board-stat="done"]')[0].textContent; };
  assert.doesNotMatch(await n([{ id: 1, roomId: 7, ai: 'codex', choice: true }]), /정리/);
  assert.match(await n([]), /정리/);
});
