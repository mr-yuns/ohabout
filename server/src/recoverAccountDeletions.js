import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { deletionJournalPath, openAccountDeletionJournal, recoverAccountDeletions } from './accountDeletion.js';
import { drainAccountDeletionFiles, openDb } from './db.js';
import { signupProofKey } from './signupProof.js';

function state(dbPath) {
  const journal = lstatSync(deletionJournalPath(dbPath), { throwIfNoEntry: false });
  if (journal) {
    if (!journal.isFile()) throw new Error('계정 삭제 기록은 일반 파일이어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    return 'required';
  }
  if (!existsSync(dbPath)) return 'legacy';
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const meta = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
    if (!meta) return 'legacy';
    const used = db.prepare("SELECT 1 FROM meta WHERE key = 'account_deletion_journal'").get();
    if (used) throw new Error('계정 삭제 기록 파일을 먼저 복원해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    return 'legacy';
  } finally {
    db.close();
  }
}

export function applyAccountDeletionRecovery(dbPath, { fileRoot = join(dirname(dbPath), 'files'), feedbackRoot = join(dirname(dbPath), 'feedback') } = {}) {
  if (state(dbPath) !== 'required' || !existsSync(dbPath)) throw new Error('복원할 DB와 최신 계정 삭제 기록 파일이 필요해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const proofKey = signupProofKey(dbPath, { create: false });
  if (!proofKey) throw new Error('계정 삭제 기록을 확인할 원래 서버 키가 필요해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const db = openDb(dbPath, { privateProfiles: true });
  let journal;
  try {
    const serverId = db.prepare("SELECT value FROM meta WHERE key = 'server_id'").get()?.value;
    journal = openAccountDeletionJournal(dbPath, serverId, { required: true, proofKey });
    recoverAccountDeletions(db, journal, serverId, proofKey);
    const files = drainAccountDeletionFiles(db, fileRoot, feedbackRoot);
    if (files.pending) throw new Error('삭제할 첨부 정리를 마치지 못했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  } finally {
    journal?.close();
    db.close();
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const mode = process.argv[2];
    const dbPath = process.env.ROOM_DB || '/data/rooms.db';
    if (mode === '--capability') console.log('account-deletion-recovery-v1');
    else if (mode === '--state') console.log(state(dbPath));
    else if (mode === '--apply') {
      applyAccountDeletionRecovery(dbPath, { fileRoot: process.env.ROOM_FILES || undefined });
      console.log('계정 삭제 기록과 첨부 정리를 반영했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    } else throw new Error('사용할 옵션은 --capability, --state, --apply 중 하나예요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
