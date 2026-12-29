// 가입 증명을 거둔 까닭(다 받아서 마침·폐기)을 예전 서버가 남긴 자료에서도 가려요(server/src/db.js 의 done_at).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';

test('예전 서버가 거둔 가입 증명: 열쇠를 다 받은 때와 같으면 마친 것이고, 폐기한 것은 그대로 폐기한 것이다', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'signup-grant-')), 'room.db');
  openDb(path).close();
  const old = new DatabaseSync(path);
  old.exec('PRAGMA foreign_keys = OFF; ALTER TABLE signup_default_grants DROP COLUMN done_at');
  const got = '2026-12-01T00:00:00.000Z', later = '2026-12-02T00:00:00.000Z';
  const grant = old.prepare("INSERT INTO signup_default_grants (user_id, space_id, public_key, sign_public_key, proof, issued_at, revoked_at) VALUES (?, 1, 'p', 's', 'x', ?, ?)");
  const key = old.prepare("INSERT INTO space_keys (space_id, version, user_id, wrapped, created_by, sig, created_at) VALUES (1, 1, ?, 'w', 1, 'sig', ?)");
  for (const [id, revoked] of [[101, got], [102, later], [103, null], [104, later]]) grant.run(id, got, revoked);
  for (const id of [101, 102, 103]) key.run(id, got); // 104 는 받은 적이 없음
  old.close();
  for (let i = 0; i < 2; i += 1) {
    const db = openDb(path);
    assert.deepEqual(db.prepare('SELECT user_id, revoked_at, done_at FROM signup_default_grants ORDER BY user_id').all().map((r) => ({ ...r })), [
      { user_id: 101, revoked_at: got, done_at: got },
      { user_id: 102, revoked_at: later, done_at: null },
      { user_id: 103, revoked_at: null, done_at: null },
      { user_id: 104, revoked_at: later, done_at: null },
    ]);
    db.close();
  }
});
