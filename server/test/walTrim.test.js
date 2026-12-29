// 매시간 정리의 WAL 비우기(보안 검토 2026-12-23): 지운 내용이 WAL 의 옛 쪽에 남지 않게 비우되, 크게 자란 WAL 을 비우느라 서버가 멈추지 않아요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import workers from 'node:worker_threads';
import { syncBuiltinESMExports } from 'node:module';
import { createRoomServer } from '../src/server.js';

const MB = 1024 * 1024;
const world = (name, fn, { backups = false, ...opts } = {}) => test(name, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wal-trim-'));
  const dbPath = join(dir, 'rooms.db');
  const srv = createRoomServer({ dbPath, rateLimit: false, requestLog: 'off', backupDir: backups ? join(dir, 'backups') : '', ...opts });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  let open = true;
  const close = async () => { if (open) { open = false; await srv.close(); } };
  srv.db.exec('PRAGMA wal_autocheckpoint = 0; CREATE TABLE filler (v BLOB)');
  const wal = () => statSync(`${dbPath}-wal`).size;
  const grow = (mb) => { for (let n = 0; n < mb; n += 1) srv.db.prepare('INSERT INTO filler VALUES (randomblob(?))').run(MB); };
  try { await fn({ srv, dir, dbPath, wal, grow, close }); } finally { await close(); rmSync(dir, { recursive: true, force: true }); }
});

world('작은 WAL 은 정리하면서 바로 비워요', async ({ srv, wal, grow }) => {
  grow(2);
  assert.ok(wal() > 2 * MB);
  srv.purge();
  assert.equal(wal(), 0);
});

world('큰 WAL 은 서버 밖(작업 스레드)에서 옮긴 뒤 잘라요. 그동안 쓴 것도 남아요', async ({ srv, wal, grow }) => {
  grow(40);
  srv.purge();
  assert.ok(wal() > 40 * MB, '정리가 끝날 때까지 서버가 기다리지 않아요');
  srv.purge(); // 겹쳐 불러도 하나만
  srv.db.prepare('INSERT INTO filler VALUES (?)').run('옮기는 사이 쓴 줄');
  await srv.walIdle();
  assert.equal(wal(), 0);
  assert.deepEqual({ ...srv.db.prepare('SELECT COUNT(*) AS n, MAX(CASE WHEN typeof(v) = \'text\' THEN v END) AS last FROM filler').get() }, { n: 41, last: '옮기는 사이 쓴 줄' });
});

world('큰 WAL 을 옮기는 중에 서버를 꺼도 자료가 그대로예요', async ({ srv, dbPath, grow, close }) => {
  grow(40);
  srv.purge();
  await close();
  const db = new DatabaseSync(dbPath);
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM filler').get().n, 40);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { db.close(); }
});

for (const [size, mb] of [['작은', 2], ['큰', 20]]) {
  world(`${size} WAL 을 다른 쪽이 읽는 중이라 자르지 못했으면 기록하고, 다음 정리를 기다리지 않고 한 번 더 해요`, async ({ srv, dbPath, wal, grow }) => {
    const { error } = console;
    const busy = [];
    console.error = (line) => { if (String(line).includes('wal_trim_busy')) busy.push(JSON.parse(line)); };
    const reader = new DatabaseSync(dbPath);
    const until = async (ok) => { for (let i = 0; i < 500 && !ok(); i += 1) await new Promise((r) => setTimeout(r, 10)); assert.ok(ok()); };
    const read = () => { reader.exec('BEGIN'); reader.prepare('SELECT COUNT(*) FROM filler').get(); };
    try {
      read();
      grow(mb);
      srv.purge();
      await until(() => busy.length === 1);
      assert.ok(wal() > mb * MB);
      reader.exec('COMMIT');
      await until(() => wal() === 0);
      // 그때도 읽는 중이면 다음 정리까지 두어요(계속 다시 하지 않음)
      read();
      grow(mb);
      srv.purge();
      await until(() => busy.length === 3);
      await new Promise((r) => setTimeout(r, 700));
      assert.deepEqual(busy.map((x) => [x.level, x.again]), [['warn', true], ['warn', true], ['warn', false]]);
    } finally { console.error = error; reader.close(); }
  }, { walRetryMs: 200 });
}

// WAL 을 옮기는 작업 스레드만 고장 낸 채로 fn 을 해요(백업의 작업 스레드는 그대로)
async function broken(make, fn) {
  const { Worker } = workers;
  const { error } = console;
  const lines = [];
  workers.Worker = function FakeWorker(url, opts) { return String(url).endsWith('/walWorker.js') ? make(Worker) : new Worker(url, opts); };
  syncBuiltinESMExports();
  console.error = (line) => lines.push(String(line));
  try { await fn(); } finally { workers.Worker = Worker; syncBuiltinESMExports(); console.error = error; }
  return lines;
}
for (const [how, make] of [
  ['바로 실패해도', () => { throw new Error('no thread'); }],
  ['도중에 죽어도', (Worker) => new Worker('throw new Error("dead")', { eval: true })],
]) {
  world(`WAL 을 옮기는 일이 ${how} 기록을 남기고, 비우기와 백업을 이어 가요`, async ({ srv, dir, wal, grow }) => {
    await srv.backupNow(); // 켤 때 하는 백업이 끝나기를 기다려요
    rmSync(join(dir, 'backups'), { recursive: true, force: true });
    grow(20);
    const lines = await broken(make, async () => { srv.purge(); await srv.walIdle(); });
    assert.equal(lines.filter((x) => x.includes('wal_move_failed')).length, 1);
    assert.equal(wal(), 0);
    const copies = () => { try { return readdirSync(join(dir, 'backups')).filter((x) => /\d$|\.db$/.test(x)).length; } catch { return 0; } };
    for (let i = 0; i < 300 && !copies(); i += 1) await new Promise((r) => setTimeout(r, 20));
    assert.ok(copies(), '정리가 백업까지 이어 가요');
    grow(20); // 다음 정리에서는 다시 작업 스레드가 옮겨요
    srv.purge();
    assert.ok(wal() > 20 * MB);
    await srv.walIdle();
    assert.equal(wal(), 0);
  }, { backups: true });
}

world('정리하다 한 줄이 지워지지 않아도 나머지 줄과 다음 정리, WAL 비우기와 백업을 이어 가요', async ({ srv, dir, wal, grow }) => {
  await srv.backupNow();
  rmSync(join(dir, 'backups'), { recursive: true, force: true });
  const old = '2020-01-01T00:00:00.000Z';
  srv.db.exec(`PRAGMA foreign_keys = OFF;
    INSERT INTO files (id, room_id, size, uploaded_by, created_at) VALUES ('stuck', 1, 1, 1, '${old}'), ('stuck2', 1, 1, 1, '${old}'), ('later', 1, 1, 1, '${old}'), ('last', 1, 1, 1, '${old}');
    INSERT INTO bot_calls (owner_id, caller_id, room_id, message_id, kind, at) VALUES (1, 1, 1, 1, 'ask', '${old}');
    CREATE TRIGGER stuck BEFORE DELETE ON files WHEN OLD.id LIKE 'stuck%' BEGIN SELECT RAISE(ABORT, 'stuck row'); END`);
  grow(2);
  const lines = await broken(null, async () => { srv.purge(); });
  assert.deepEqual(srv.db.prepare('SELECT id FROM files ORDER BY id').all().map((x) => x.id), ['stuck', 'stuck2']);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls').get().n, 0);
  assert.equal(wal(), 0);
  const failed = lines.filter((x) => x.includes('purge_failed')).map((x) => JSON.parse(x));
  assert.deepEqual(failed.map((x) => [x.step, x.failed, !!x.err]), [['stale_files', 2, true]], '실패한 정리마다 한 줄, 몇 줄이 실패했는지 함께');
  const copies = () => { try { return readdirSync(join(dir, 'backups')).filter((x) => /\d$|\.db$/.test(x)).length; } catch { return 0; } };
  for (let i = 0; i < 300 && !copies(); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.ok(copies(), '백업까지 이어 가요');
}, { backups: true });
