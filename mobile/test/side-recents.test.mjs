// 왼쪽 목록의 네 묶음(ui/sideRecents.js): 채널·다이렉트 메시지·에이전트·서비스 봇마다 마지막으로 움직인 것부터.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SIDE_EACH, sideRecents } from '../src/ui/sideRecents.js';

const at = (h) => `2026-12-24T${String(h).padStart(2, '0')}:00:00.000Z`;
const room = (id, h, over = {}) => ({ id, title: `방${id}`, joined: true, unread: 0, mentions: 0, last: { createdAt: at(h) }, ...over });
const keys = (out) => out.map((g) => [g.kind, g.rows.map((x) => x.key)]);

test('종류마다 묶고, 묶음 안은 최근 것부터. 묶음 차례는 아래 탭과 같아요', () => {
  assert.deepEqual(keys(sideRecents({
    bots: [{ id: 7, name: '봇', last: { endedAt: at(9) } }],
    tasks: [{ key: 'a', at: Date.parse(at(3)) }, { key: 'b', at: Date.parse(at(5)) }],
    rooms: [room(1, 1), room(2, 4, { dm: { userId: 5 } }), room(3, 2)],
  })), [['channel', ['room:3', 'room:1']], ['dm', ['room:2']], ['ai', ['task:b', 'task:a']], ['svc', ['bot:7']]]);
});

test('빨간 숫자는 목록 줄과 같은 규칙: DM 은 안 읽은 수, 채널은 나를 부른 수. 새 글은 점, 알림 끈 방은 표시', () => {
  const [{ rows: [ch] }, { rows: [dm] }] = sideRecents({ rooms: [room(1, 2, { unread: 4, mentions: 1, muted: true }), room(2, 1, { dm: {}, unread: 3 })] });
  assert.deepEqual([ch.n, ch.fresh, ch.muted, dm.n, dm.fresh, dm.muted], [1, true, true, 3, true, false]);
});

test('들어가 있지 않은 방·보관한 방·작업, 새로 만든 빈 작업은 빼고, 빈 묶음은 두지 않아요. 받기 전(null)이어도 괜찮아요', () => {
  assert.deepEqual(sideRecents({
    rooms: [room(1, 1, { joined: false }), room(2, 1, { archived: true })],
    tasks: [{ key: 'a', at: 1, archived: true }, { key: 'b', at: 1, fresh: true }],
  }), []);
  assert.deepEqual(sideRecents({ rooms: null, tasks: null, bots: null }), []);
});

test('봇의 때는 하는 중 > 끝난 때 > 만든 때, 일한 적 없는 봇은 맨 아래', () => {
  const [{ rows }] = sideRecents({ bots: [
    { id: 4 },
    { id: 1, active: [{ startedAt: at(9) }], last: { endedAt: at(1) } },
    { id: 2, last: { endedAt: at(8), createdAt: at(1) } },
    { id: 3, last: { createdAt: at(7) } },
  ] });
  assert.deepEqual(rows.map((x) => [x.row.id, x.at]), [[1, Date.parse(at(9))], [2, Date.parse(at(8))], [3, Date.parse(at(7))], [4, 0]]);
});

test('한 묶음은 다섯 줄까지(나머지는 아래 탭의 목록에서)', () => {
  const rooms = Array.from({ length: 12 }, (_, i) => room(i + 1, i));
  assert.equal(SIDE_EACH, 5);
  assert.equal(sideRecents({ rooms })[0].rows.length, 5);
  assert.equal(sideRecents({ rooms }, 3)[0].rows.length, 3);
});
