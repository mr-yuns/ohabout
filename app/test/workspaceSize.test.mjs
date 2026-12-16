// 3a-1 마지막 검토에서 넘어온 것(3a-2 C2·C3): 작업 공간 크기는 메인 프로세스를 막지 않고 나눠 세고(잠시 보관, 세는 중이면 "계산 중"),
// 남은 작업 폴더 [모두 지우기]는 일부가 실패해도 나머지를 지우고 실패 개수·까닭을 알려요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Workspaces, countBytes } from '../electron/workspace.mjs';
import { WS_TEXT, discardAllText } from '../core/workspaceText.mjs';

function tree(base, dirs = 40, files = 60) {
  for (let d = 0; d < dirs; d += 1) {
    const dir = join(base, 'node_modules', `p${d}`);
    mkdirSync(dir, { recursive: true });
    for (let f = 0; f < files; f += 1) writeFileSync(join(dir, `f${f}.js`), 'x'.repeat(10));
  }
}

test('크기 세기는 이벤트 루프를 막지 않고(세는 동안 타이머가 돎), 링크를 따라가지 않고, 상한을 넘으면 more', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-size-')));
  try {
    tree(base, 40, 60); // 2,400 파일 × 10바이트
    symlinkSync('/usr', join(base, 'usr-link'));
    let ticks = 0;
    const timer = setInterval(() => { ticks += 1; }, 0);
    const started = Date.now();
    const r = await countBytes(base, { chunk: 50 });
    clearInterval(timer);
    assert.ok(r.bytes >= 24000 && r.bytes < 24000 + 4096, `링크를 따라가지 않음(${r.bytes})`);
    assert.ok(ticks > 3, `세는 동안 다른 일이 돌았어요(${ticks}번, ${Date.now() - started}ms)`);
    assert.equal((await countBytes(base, { limit: 100 })).more, true);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('작업 공간 크기: 처음에는 "계산 중"을 바로 돌려주고, 다 세면 알리고 보관한 값을 쓰며, 오래되면 뒤에서 다시 세요', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wsize-')));
  let now = 1_000_000;
  const sized = [];
  try {
    const ws = new Workspaces({ root: () => join(base, 'ws'), server: () => 's', userId: () => 1, now: () => now, onSized: (id) => sized.push(id) });
    const home = ws.dirOf(2);
    mkdirSync(join(home, 'repo'), { recursive: true });
    writeFileSync(join(home, 'workspace.json'), JSON.stringify({ roomId: 2, id: 'a1b2c3d4e5f60718', mode: 'direct', folder: base, cwd: base, createdAt: 'x', sessions: {} }));
    writeFileSync(join(home, 'repo', 'big.bin'), Buffer.alloc(5000));
    const t0 = Date.now();
    const first = ws.size(2);
    assert.ok(Date.now() - t0 < 200, '바로 돌려줌');
    assert.deepEqual(first, { bytes: 0, sizing: true });
    await ws.sizes.get(2).pending;
    assert.deepEqual(sized, [2], '다 세면 알림');
    const second = ws.size(2);
    assert.ok(!second.sizing && second.bytes >= 5000, '보관한 값');
    assert.equal(ws.sizes.get(2).pending, null, '보관 시간 안에는 다시 세지 않음');
    // 보관 시간이 지나면 보관한 값을 주면서 뒤에서 다시 세요("계산 중"으로 비우지 않음)
    now += 60e3;
    writeFileSync(join(home, 'repo', 'more.bin'), Buffer.alloc(3000));
    const third = ws.size(2);
    assert.ok(!third.sizing && third.bytes === second.bytes);
    assert.ok(ws.sizes.get(2).pending, '뒤에서 다시 셈');
    await ws.sizes.get(2).pending;
    assert.ok(ws.size(2).bytes >= 8000);
    // 닫고 다시 연 작업 공간(다른 id)은 옛 값을 쓰지 않음
    writeFileSync(join(home, 'workspace.json'), JSON.stringify({ roomId: 2, id: 'ffffffffffffffff', mode: 'direct', folder: base, cwd: base, createdAt: 'y', sessions: {} }));
    assert.equal(ws.size(2).sizing, true);
    await ws.sizes.get(2).pending;
    // 작업 공간을 닫으면 그 방의 크기 기억도 지워요(닫은 방이 쌓이지 않게)
    assert.ok(ws.sizes.has(2));
    const closed = await ws.close(2, { force: true });
    assert.equal(closed.closed, true);
    assert.equal(ws.sizes.has(2), false, '닫은 방의 크기 기억이 남지 않음');
    // 화면 문구(Mac·폰 같음)
    assert.equal(WS_TEXT.sizing, '크기 계산 중');
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('[모두 지우기]: 하나가 실패해도 나머지를 지우고 실패 개수·이름·까닭을 돌려주며, 알림 글에 함께 적어요', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-dall-')));
  try {
    const ws = new Workspaces({ root: () => join(base, 'ws'), server: () => 's', userId: () => 1 });
    for (const id of [3, 4, 5]) { const h = ws.dirOf(id); mkdirSync(h, { recursive: true }); writeFileSync(join(h, 'junk'), 'x'); } // 읽지 못하는 작업 공간 폴더(broken) 셋
    const real = ws.discard.bind(ws);
    ws.discard = async (id, o) => {
      if (id === 4) throw Object.assign(new Error('작업 공간을 준비하거나 닫는 중이에요.'), { friendly: true });
      return real(id, o);
    };
    const r = await ws.discardAll({ nameOf: (x) => `방 ${x.roomId}` });
    assert.equal(r.closed, 2);
    assert.deepEqual(r.failed, [{ roomId: 4, name: '방 4', why: '작업 공간을 준비하거나 닫는 중이에요.' }]);
    assert.deepEqual(ws.leftovers().map((x) => x.roomId), [4], '실패한 것만 남음');
    const t = discardAllText(r);
    assert.equal(t.error, true);
    assert.equal(t.text, '남은 작업 폴더 2개를 삭제했어요. 1개는 삭제하지 못했어요. ‘방 4’: 작업 공간을 준비하거나 닫는 중이에요.');
    assert.deepEqual(discardAllText({ closed: 3, failed: [] }), { text: '남은 작업 폴더 3개를 삭제했어요.', error: false });
    assert.match(discardAllText({ closed: 0, failed: [{ name: 'a', why: '' }] }).text, /^1개는 삭제하지 못했어요\. ‘a’: 까닭을 알 수 없어요\.$/);
    assert.doesNotMatch(t.text, /\(을\)|\(를\)/);
  } finally { rmSync(base, { recursive: true, force: true }); }
});
