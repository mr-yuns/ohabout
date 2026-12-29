import { createHash, createHmac } from 'node:crypto';
import { chmodSync, lstatSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { matchesSignupProof } from './signupProof.js';
import { eraseAccountData } from './db.js';

function digest(secret, purpose, fields) {
  return createHmac('sha256', secret).update(JSON.stringify(['ohabout/account-deletion/v1', purpose, ...fields])).digest('hex');
}

// 계정 번호를 복원 뒤 재사용해도 이전 요청으로 새 계정이 지워지지 않게 합니다.
export function deletionIdentity(secret, serverId, user) {
  return digest(secret, 'account', [serverId, user.id, user.email, user.created_at]);
}

export function deletionReceipt(secret, requestId, sessionDigest) {
  return digest(secret, 'receipt', [requestId, sessionDigest]);
}

export const feedbackExportProof = (secret, id, url, origin) => digest(secret, 'feedback-origin', [id, url, origin]);

export const authorDeletionText = (serverId, userId, requestId) => JSON.stringify(['ohabout/account-deletion/sign/v1', serverId, userId, requestId]);
export const authorDeletionLookup = (serverId, userId, signPublicKey) => createHash('sha256')
  .update(JSON.stringify(['ohabout/account-deletion/lookup/v1', serverId, userId, signPublicKey])).digest('hex');

export const deletionJournalPath = (dbPath) => dbPath === ':memory:' ? dbPath : join(dirname(dbPath), `account-deletions-${basename(dbPath)}.sqlite`);

export function recoverAccountDeletions(db, journal, serverId, proofKey) {
  const lookup = db.prepare("SELECT * FROM users WHERE id = ? AND status != 'deleted'");
  let largest = 0;
  for (const record of journal.records()) {
    largest = Math.max(largest, record.user_id);
    const user = lookup.get(record.user_id);
    if (user && matchesSignupProof(record.account, deletionIdentity(proofKey, serverId, user))) {
      eraseAccountData(db, user.id, record.requested_at, proofKey);
    }
  }
  if (largest) {
    const raised = db.prepare("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'users'").run(largest);
    if (!raised.changes) db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('users', ?)").run(largest);
  }
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('account_deletion_journal', '1')").run();
}

export function openAccountDeletionJournal(dbPath, serverId, { enabled, required, proofKey }) {
  // 배포 스크립트가 복원하는 rooms.db* 바깥에 둡니다.
  const memory = dbPath === ':memory:';
  const path = deletionJournalPath(dbPath);
  const existing = memory ? null : lstatSync(path, { throwIfNoEntry: false });
  if (!existing && required) throw new Error('계정 삭제 기록 파일을 먼저 복원해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!existing && !enabled) return null;
  if (existing && !existing.isFile()) throw new Error('계정 삭제 기록은 일반 파일이어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!proofKey || !serverId) throw new Error('계정 삭제 기록을 확인할 서버 키가 필요해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)

  const journal = new DatabaseSync(path);
  try {
    if (!memory) chmodSync(path, 0o600);
    journal.exec(`PRAGMA busy_timeout = 3000; PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS account_deletion_server (id TEXT NOT NULL PRIMARY KEY, key_proof TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS account_deletion_requests (
        request_id TEXT NOT NULL PRIMARY KEY, user_id INTEGER NOT NULL, account TEXT NOT NULL,
        receipt TEXT NOT NULL, requested_at TEXT NOT NULL, author_lookup TEXT, author_signature TEXT
      );
      CREATE TABLE IF NOT EXISTS account_deletion_feedback (
        request_id TEXT NOT NULL, feedback_id INTEGER NOT NULL, issue_url TEXT NOT NULL,
        state TEXT NOT NULL, next_at INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '',
        origin_proof TEXT NOT NULL DEFAULT '', legacy_attempts INTEGER NOT NULL DEFAULT 0,
        attachments_checked INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (request_id, feedback_id)
      );
      CREATE TABLE IF NOT EXISTS account_deletion_unverified_lookups (
        lookup TEXT NOT NULL PRIMARY KEY
      );
      CREATE INDEX IF NOT EXISTS account_deletion_feedback_due ON account_deletion_feedback (state, next_at)`);
    const columns = journal.prepare('PRAGMA table_info(account_deletion_requests)').all().map(({ name }) => name);
    if (!columns.includes('author_lookup')) journal.exec('ALTER TABLE account_deletion_requests ADD COLUMN author_lookup TEXT');
    if (!columns.includes('author_signature')) journal.exec('ALTER TABLE account_deletion_requests ADD COLUMN author_signature TEXT');
    const feedbackColumns = new Set(journal.prepare('PRAGMA table_info(account_deletion_feedback)').all().map(({ name }) => name));
    if (!feedbackColumns.has('origin_proof')) journal.exec("ALTER TABLE account_deletion_feedback ADD COLUMN origin_proof TEXT NOT NULL DEFAULT ''");
    if (!feedbackColumns.has('legacy_attempts')) journal.exec('ALTER TABLE account_deletion_feedback ADD COLUMN legacy_attempts INTEGER NOT NULL DEFAULT 0');
    if (!feedbackColumns.has('attachments_checked')) journal.exec('ALTER TABLE account_deletion_feedback ADD COLUMN attachments_checked INTEGER NOT NULL DEFAULT 0');
    journal.exec('CREATE UNIQUE INDEX IF NOT EXISTS account_deletion_author_lookup ON account_deletion_requests (author_lookup) WHERE author_lookup IS NOT NULL');
    const keyProof = digest(proofKey, 'server', [serverId]);
    const bound = journal.prepare('SELECT id, key_proof FROM account_deletion_server').get();
    if (existing && !bound) throw new Error('계정 삭제 기록의 서버 정보를 복원해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (bound && bound.id !== serverId) throw new Error('계정 삭제 기록의 서버 번호가 현재 DB와 달라요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (bound && !matchesSignupProof(bound.key_proof, keyProof)) throw new Error('계정 삭제 기록을 확인할 서버 키가 일치하지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (!bound) journal.prepare('INSERT INTO account_deletion_server (id, key_proof) VALUES (?, ?)').run(serverId, keyProof);
    const select = journal.prepare('SELECT * FROM account_deletion_requests WHERE request_id = ?');
    const insert = journal.prepare('INSERT INTO account_deletion_requests (request_id, user_id, account, receipt, requested_at, author_lookup, author_signature) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const exportCopy = journal.prepare('INSERT INTO account_deletion_feedback (request_id, feedback_id, issue_url, state, reason, origin_proof, legacy_attempts) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const due = journal.prepare("SELECT * FROM account_deletion_feedback WHERE state = 'queued' AND next_at <= ? ORDER BY next_at, feedback_id LIMIT 20");
    const outstanding = journal.prepare("SELECT 1 FROM account_deletion_feedback WHERE state != 'removed' LIMIT 1");
    const finish = journal.prepare(`UPDATE account_deletion_feedback SET state = ?, next_at = ?, reason = ?,
      issue_url = CASE WHEN ?1 = 'removed' THEN '' ELSE issue_url END,
      origin_proof = CASE WHEN ?1 = 'removed' THEN '' ELSE origin_proof END WHERE request_id = ? AND feedback_id = ?`);
    const checkAttachments = journal.prepare("UPDATE account_deletion_feedback SET attachments_checked = 1 WHERE request_id = ? AND feedback_id = ? AND state = 'queued'");
    const authorProof = journal.prepare('SELECT user_id AS userId, request_id AS requestId, author_signature AS signature FROM account_deletion_requests WHERE author_lookup = ? AND author_signature IS NOT NULL');
    const addUnverified = journal.prepare('INSERT OR IGNORE INTO account_deletion_unverified_lookups (lookup) VALUES (?)');
    const hasUnverified = journal.prepare('SELECT 1 FROM account_deletion_unverified_lookups WHERE lookup = ?');
    return {
      get: (id) => select.get(id),
      add(id, userId, identity, receipt, at, author, signature, exports, previousLookups) {
        journal.exec('BEGIN IMMEDIATE');
        try {
          insert.run(id, userId, identity, receipt, at, author, signature);
          for (const lookup of previousLookups) if (lookup !== author) addUnverified.run(lookup);
          for (const item of exports) {
            const known = !!item.issue_url;
            exportCopy.run(id, item.id, item.issue_url, known ? 'queued' : 'manual', known ? '' : 'unknown_destination',
              item.originProof || '', item.issue_tries ?? 0);
          }
          journal.exec('COMMIT');
        } catch (error) {
          try { journal.exec('ROLLBACK'); } catch {}
          throw error;
        }
      },
      authorProof: (lookup) => authorProof.get(lookup),
      hasUnverifiedLookup: (lookup) => !!hasUnverified.get(lookup),
      dueExternalErasure: (time) => due.all(time),
      hasExternalErasure: () => !!outstanding.get(),
      confirmExternalAttachments: (entry) => checkAttachments.run(entry.request_id, entry.feedback_id),
      finishExternalErasure: (entry, state, reason, nextAt = 0) => finish.run(state, nextAt, reason, entry.request_id, entry.feedback_id),
      records: () => journal.prepare('SELECT * FROM account_deletion_requests ORDER BY rowid').iterate(),
      close: () => journal.close(),
    };
  } catch (error) {
    journal.close();
    throw error;
  }
}
