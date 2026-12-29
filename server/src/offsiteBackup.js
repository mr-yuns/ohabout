// 운영 호스트에서 실행합니다. GnuPG의 무결성 검증이 끝난 뒤에만 별도 복원 폴더를 만듭니다.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, constants, copyFileSync, createWriteStream, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { deletionJournalPath } from './accountDeletion.js';
import { applyAccountDeletionRecovery } from './recoverAccountDeletions.js';

const DB = 'rooms.db';
const KEY = DB + '.signup-grant.key';
const JOURNAL = basename(deletionJournalPath(DB));
const fileId = /^[A-Za-z0-9_-]{1,100}$/;
const env = { ...process.env, LC_ALL: 'C' };

function file(path, size) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile() || (size !== undefined && size !== stat.size)) throw new Error('필요한 사본 파일이 없거나 크기가 다릅니다.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  return stat;
}

function privateFile(path, size) {
  if (file(path, size).mode & 0o077) throw new Error('복구 키 파일의 권한을 600으로 제한해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
}

function keyFile(path) {
  privateFile(path);
  const stat = file(path);
  if (stat.size !== 64 && stat.size !== 65) throw new Error('암호화 키는 32바이트 난수를 16진수로 저장한 파일이어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!/^[a-f0-9]{64}\n?$/.test(readFileSync(path, 'utf8'))) throw new Error('암호화 키 파일 형식이 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
}

function withDb(path, fn) {
  file(path);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 10000');
    return fn(db);
  } finally { db.close(); }
}

function snapshot(src, dst) {
  withDb(src, (db) => db.prepare('VACUUM INTO ?').run(dst));
  chmodSync(dst, 0o600);
}

function integrity(db) {
  if (db.prepare('PRAGMA integrity_check').all().some((row) => row.integrity_check !== 'ok')) {
    throw new Error('백업 DB의 무결성 확인에 실패했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
}

function inventory(path) {
  return withDb(path, (db) => {
    integrity(db);
    const journal = !!db.prepare("SELECT 1 FROM meta WHERE key = 'account_deletion_journal'").get();
    const assets = db.prepare(`SELECT 'files' AS kind, room_id AS owner, id, size FROM files
      UNION ALL SELECT 'feedback' AS kind, feedback_id AS owner, id, size FROM feedback_files`).all();
    for (const row of assets) {
      if (!Number.isSafeInteger(row.owner) || row.owner < 1 || typeof row.id !== 'string' || !fileId.test(row.id) ||
        !Number.isSafeInteger(row.size) || row.size < 1) {
        throw new Error('백업 DB의 첨부 식별자 또는 크기가 맞지 않아요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
      }
    }
    return { journal, assets };
  });
}

function assetPath(root, { kind, owner, id }) {
  return join(root, kind, String(owner), id);
}

function checkAsset(root, row) {
  const path = assetPath(root, row);
  for (const dir of [join(root, row.kind), dirname(path)]) {
    if (!lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('첨부 폴더가 없거나 일반 디렉터리가 아닙니다.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  file(path, row.size);
  return path;
}

const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;

async function copyAsset(source, staged, row) {
  const from = checkAsset(source, row);
  const to = assetPath(staged, row);
  const input = await open(from, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const before = await input.stat();
    if (!before.isFile() || before.size !== row.size || !sameFile(before, file(from, row.size))) {
      throw new Error('백업 도중 첨부의 상태가 바뀌었어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    await pipeline(input.createReadStream({ autoClose: false }), createWriteStream(to, { flags: 'wx', mode: 0o600 }));
    const after = await input.stat();
    if (!sameFile(after, before) || !sameFile(after, file(from, row.size))) throw new Error('백업 도중 첨부의 상태가 바뀌었어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    file(to, row.size);
  } finally {
    await input.close();
  }
}

function gpgArgs(key, home) {
  return ['--no-options', '--homedir', home, '--batch', '--no-tty', '--no-symkey-cache',
    '--pinentry-mode', 'loopback', '--passphrase-file', key];
}

async function verifiedChild(child, message) {
  const [code] = await once(child, 'close');
  if (code !== 0) throw new Error(message);
}

async function encryptTree(staged, archive, key, home) {
  const tar = spawn('tar', ['-C', staged, '-cf', '-', '.'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  const gpg = spawn('gpg', [...gpgArgs(key, home), '--cipher-algo', 'AES256', '--compress-algo', 'none', '--output', archive, '--symmetric'],
    { env, stdio: ['pipe', 'ignore', 'ignore'] });
  // 파일을 만드는 동안에는 외부 경로에 이름을 공개하지 않습니다.
  const results = await Promise.allSettled([
    verifiedChild(tar, '백업 파일을 묶지 못했어요.'), // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    verifiedChild(gpg, '백업 파일을 암호화하지 못했어요.'), // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    pipeline(tar.stdout, gpg.stdin),
  ]);
  if (results.some((result) => result.status === 'rejected')) throw new Error('백업 자료를 묶거나 암호화하지 못했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  chmodSync(archive, 0o600);
}

function exportPaths(source, destination) {
  const outputParent = realpathSync(dirname(destination));
  const input = realpathSync(source);
  const distance = relative(input, outputParent);
  if (!distance || (!distance.startsWith(`..${sep}`) && distance !== '..')) throw new Error('외부 사본은 서버 데이터 폴더 밖에 저장해야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (lstatSync(destination, { throwIfNoEntry: false })) throw new Error('같은 이름의 백업 파일이 이미 있어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  return { input, outputParent };
}

async function create(source, destination, key, home) {
  const { input, outputParent } = exportPaths(source, destination);
  const staged = mkdtempSync(join(tmpdir(), 'ohabout-offsite-input-'));
  const publication = mkdtempSync(join(outputParent, '.ohabout-offsite-'));
  try {
    snapshot(join(input, DB), join(staged, DB));
    const { journal, assets } = inventory(join(staged, DB));
    privateFile(join(input, KEY), 32);
    copyFileSync(join(input, KEY), join(staged, KEY));
    if (journal || lstatSync(join(input, JOURNAL), { throwIfNoEntry: false })) snapshot(join(input, JOURNAL), join(staged, JOURNAL));
    for (const row of assets) await copyAsset(input, staged, row);
    const encrypted = join(publication, 'backup.tar.gpg');
    await encryptTree(staged, encrypted, key, home);
    linkSync(encrypted, destination);
    return assets.length;
  } finally {
    rmSync(publication, { recursive: true, force: true });
    rmSync(staged, { recursive: true, force: true });
  }
}

function exportDeletionJournal(source, destination, key, home) {
  const { input, outputParent } = exportPaths(source, destination);
  const staged = mkdtempSync(join(tmpdir(), 'ohabout-offsite-journal-'));
  const publication = mkdtempSync(join(outputParent, '.ohabout-offsite-'));
  try {
    const journal = join(staged, JOURNAL);
    snapshot(join(input, JOURNAL), journal);
    withDb(journal, integrity);
    const encrypted = join(publication, 'journal.gpg');
    execFileSync('gpg', [...gpgArgs(key, home), '--cipher-algo', 'AES256', '--compress-algo', 'none', '--output', encrypted, '--symmetric', journal],
      { env, stdio: 'ignore' });
    chmodSync(encrypted, 0o600);
    linkSync(encrypted, destination);
  } finally {
    rmSync(publication, { recursive: true, force: true });
    rmSync(staged, { recursive: true, force: true });
  }
}

function validateEntries(archive) {
  const list = (args) => execFileSync('tar', [...args, archive], { env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trimEnd().split('\n');
  const names = list(['-tf']);
  const types = list(['-tvf']);
  const seen = new Set();
  if (names.length !== types.length) throw new Error('백업의 파일 목록을 확인할 수 없어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  for (const [i, raw] of names.entries()) {
    const name = raw.replace(/^\.\//, '').replace(/\/$/, '');
    const allowed = types[i].startsWith('d')
      ? !name || /^(files|feedback)(\/[1-9]\d{0,15})?$/.test(name)
      : types[i].startsWith('-') && ([DB, KEY, JOURNAL].includes(name) || /^(files|feedback)\/[1-9]\d{0,15}\/[A-Za-z0-9_-]{1,100}$/.test(name));
    if (!allowed || seen.has(name)) throw new Error('백업에 허용하지 않는 파일 항목이 있어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    seen.add(name);
  }
}

function decrypt(archive, target, key, home) {
  file(archive);
  try {
    execFileSync('gpg', [...gpgArgs(key, home), '--output', target, '--decrypt', archive], { env, stdio: 'ignore' });
  } catch { throw new Error('백업을 복호화하지 못했어요. 암호화 키와 사본을 확인해 주세요.'); } // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
}

function ensureJournalExtends(saved, newer) {
  withDb(newer, integrity);
  if (!existsSync(saved)) return;
  withDb(saved, (embedded) => withDb(newer, (latest) => {
    integrity(embedded);
    const older = () => new Error('백업보다 이전 삭제 기록이에요. 최신 암호화 삭제 기록을 사용해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    const hasTable = (db, name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name);
    const find = latest.prepare('SELECT * FROM account_deletion_requests WHERE request_id = ?');
    for (const row of embedded.prepare('SELECT * FROM account_deletion_requests').iterate()) {
      const match = find.get(row.request_id);
      if (!match || ['user_id', 'account', 'receipt', 'requested_at'].some((name) => match[name] !== row[name]) ||
          ['author_lookup', 'author_signature'].some((name) => row[name] && match[name] !== row[name])) {
        throw older();
      }
    }
    if (hasTable(embedded, 'account_deletion_feedback')) {
      const findFeedback = hasTable(latest, 'account_deletion_feedback') && latest.prepare(
        'SELECT * FROM account_deletion_feedback WHERE request_id = ? AND feedback_id = ?');
      for (const row of embedded.prepare('SELECT * FROM account_deletion_feedback').iterate()) {
        const match = findFeedback?.get(row.request_id, row.feedback_id);
        if (!match || (row.state === 'removed' && match.state !== 'removed') ||
            (row.attachments_checked === 1 && match.attachments_checked !== 1)) throw older();
      }
    }
    if (hasTable(embedded, 'account_deletion_unverified_lookups')) {
      const findLookup = hasTable(latest, 'account_deletion_unverified_lookups') && latest.prepare(
        'SELECT 1 FROM account_deletion_unverified_lookups WHERE lookup = ?');
      for (const { lookup } of embedded.prepare('SELECT lookup FROM account_deletion_unverified_lookups').iterate()) {
        if (!findLookup?.get(lookup)) throw older();
      }
    }
  }));
}

function restore(archive, destination, key, home, latestJournal) {
  file(archive);
  if (lstatSync(destination, { throwIfNoEntry: false })) throw new Error('복원은 아직 없는 폴더에만 할 수 있어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const temp = mkdtempSync(join(dirname(destination), '.ohabout-restore-'));
  const payload = join(temp, 'payload.tar');
  const staged = join(temp, 'state');
  try {
    decrypt(archive, payload, key, home);
    validateEntries(payload);
    mkdirSync(staged, { mode: 0o700 });
    execFileSync('tar', ['--no-same-owner', '--no-same-permissions', '-C', staged, '-xf', payload], { env, stdio: 'ignore' });
    const db = join(staged, DB);
    const { journal, assets } = inventory(db);
    privateFile(join(staged, KEY), 32);
    const embedded = join(staged, JOURNAL);
    if (!latestJournal && (journal || existsSync(embedded))) throw new Error('복원 전에 최신 삭제 기록의 암호화 사본을 함께 지정해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    if (journal) file(embedded);
    for (const row of assets) checkAsset(staged, row);
    if (latestJournal) {
      const newer = join(temp, JOURNAL);
      decrypt(latestJournal, newer, key, home);
      ensureJournalExtends(embedded, newer);
      copyFileSync(newer, embedded);
      applyAccountDeletionRecovery(db);
    }
    const remaining = latestJournal ? inventory(db).assets.length : assets.length;
    // 배포 복귀와 같은 번호 여유를 확보해 기존 기기 사본이 새 글·방과 충돌하지 않게 합니다.
    const restoredDb = new DatabaseSync(db);
    try { restoredDb.exec('UPDATE sqlite_sequence SET seq = seq + 1000000'); }
    finally { restoredDb.close(); }
    mkdirSync(destination, { mode: 0o700 });
    try { renameSync(staged, destination); } catch (error) { rmdirSync(destination); throw error; }
    return remaining;
  } finally { rmSync(temp, { recursive: true, force: true }); }
}

const [mode, input, output, key, option, latestJournal, ...extra] = process.argv.slice(2);
let home;
try {
  if (!['create', 'restore', 'journal'].includes(mode) || !input || !output || !key || extra.length ||
      (option && (mode !== 'restore' || option !== '--deletion-journal' || !latestJournal))) {
    throw new Error('사용법: node src/offsiteBackup.js create|restore|journal <원본> <새 사본 경로> <암호화 키 파일> [--deletion-journal <암호화 기록>]'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
  keyFile(resolve(key));
  // macOS의 긴 TMPDIR 아래에 둔 Unix 소켓 경로는 GnuPG가 열지 못할 수 있습니다.
  home = mkdtempSync('/tmp/ohabout-gpg-');
  const args = [resolve(input), resolve(output), resolve(key), home];
  if (mode === 'journal') {
    exportDeletionJournal(...args);
    console.log('삭제 기록 암호화 사본을 저장했어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  } else {
    const count = await (mode === 'create' ? create : restore)(...args, latestJournal && resolve(latestJournal));
    console.log(`${mode === 'create' ? '암호화 백업' : '별도 폴더 복원'} 완료 · 첨부 ${count}개`); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (home) {
    spawnSync('gpgconf', ['--homedir', home, '--kill', 'gpg-agent'], { env, stdio: 'ignore', timeout: 5000 });
    rmSync(home, { recursive: true, force: true });
  }
}
