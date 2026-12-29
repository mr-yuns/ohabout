// DB 쓰기 내구성: 본 DB 는 WAL + synchronous=NORMAL(커밋마다 fsync 하지 않음, 소유자 결정 2026-12-17)이고
// 체크포인트는 SQLite 기본 자동(1000쪽), 커진 WAL 파일은 64MB 로 줄임. 꼭 남아야 하는 쓰기(서버 보관 열쇠 교체)는
// 그동안만 FULL 로 하고 끝나면 NORMAL 로 돌아옴.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDb } from '../src/db.js';
import { rotateSvcSecretKey } from '../src/svcSeal.js';

const NORMAL = 1;
const pragma = (db, name) => Object.values(db.prepare(`PRAGMA ${name}`).get())[0];

test('본 DB 는 WAL + synchronous NORMAL, 자동 체크포인트와 WAL 크기 상한이 있음', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-durability-'));
  try {
    const path = join(dir, 'rooms.db');
    const db = openDb(path);
    assert.equal(pragma(db, 'journal_mode'), 'wal');
    assert.equal(pragma(db, 'synchronous'), NORMAL);
    assert.equal(pragma(db, 'wal_autocheckpoint'), 1000);
    assert.equal(pragma(db, 'journal_size_limit'), 64 * 1024 * 1024);
    // 체크포인트가 돌아 WAL 이 비워짐(쓰기가 모두 본 파일로 옮겨짐)
    db.exec('CREATE TABLE durability_probe (v TEXT); INSERT INTO durability_probe VALUES (\'a\');');
    const cp = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    assert.equal(cp.busy, 0);
    assert.equal(cp.log, 0);
    db.close();
    // 다시 열어도 같은 설정이고 쓴 값이 남아 있음
    const again = openDb(path);
    assert.equal(pragma(again, 'synchronous'), NORMAL);
    assert.equal(again.prepare('SELECT v FROM durability_probe').get().v, 'a');
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('메모리 DB 도 열림(시험·도구용)', () => {
  const db = openDb(':memory:');
  assert.equal(pragma(db, 'synchronous'), NORMAL);
  db.close();
});

test('서버 보관 열쇠 교체는 그동안만 FULL 로 쓰고 끝나면 NORMAL 로 돌아옴', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-durability-'));
  try {
    const path = join(dir, 'rooms.db');
    const db = openDb(path);
    const seen = [];
    const exec = db.exec.bind(db);
    db.exec = (sql) => { if (/^BEGIN/.test(sql)) seen.push(pragma(db, 'synchronous')); return exec(sql); };
    rotateSvcSecretKey(db, path);
    db.exec = exec;
    assert.deepEqual(seen, [2]); // FULL
    assert.equal(pragma(db, 'synchronous'), NORMAL);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
