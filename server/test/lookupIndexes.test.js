// 방의 첨부·판정 기록, 사람의 열쇠 요청, 회사(메일 도메인)의 사람 찾기에 쓰는 인덱스: 인덱스가 없던 예전 DB 를 열면 생기고(두 번 열어도 그대로),
// 서버의 조회가 그 인덱스를 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from '../src/db.js';

const INDEXES = ['artifacts_room', 'decisions_room', 'key_requests_user', 'users_domain'];
const plan = (db, sql, ...args) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(' | ');

test('예전 DB 를 열면 찾기 인덱스가 생기고 조회가 그 인덱스를 씀', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-indexes-'));
  try {
    const path = join(dir, 'rooms.db');
    let db = openDb(path);
    db.prepare(`INSERT INTO users (email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, created_at)
      VALUES ('a@corp.example', 'a', 'x', 'x', 1, 'x', 'x', 'x', 'x', '2026-01-01')`).run();
    db.exec(INDEXES.map((name) => `DROP INDEX ${name};`).join(' '));
    db.close();
    for (let i = 0; i < 2; i++) {
      db = openDb(path);
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
      for (const name of INDEXES) assert.ok(names.includes(name), name);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
      db.close();
    }
    db = openDb(path);
    assert.match(plan(db, 'SELECT * FROM artifacts a WHERE a.room_id = ? ORDER BY a.id', 1), /artifacts_room/);
    assert.match(plan(db, "SELECT * FROM decisions d WHERE d.room_id = ? AND d.outcome NOT IN ('superseded', 'closed') ORDER BY d.id", 1), /decisions_room/);
    assert.match(plan(db, 'SELECT kind, target_id, review FROM key_requests WHERE user_id = ?', 1), /key_requests_user/);
    assert.match(plan(db, "SELECT * FROM users WHERE status = 'active' AND substr(email, instr(email, '@') + 1) = ? ORDER BY name", 'corp.example'), /users_domain/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM users WHERE substr(email, instr(email, '@') + 1) = ?").get('corp.example').n, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
