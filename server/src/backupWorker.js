// 매일 백업을 서버의 이벤트 루프 밖(작업 스레드)에서 만듭니다. 큰 DB 에서는 사본을 뜨는 데 수 초~수십 초가 걸려,
// 같은 스레드에서 하면 그동안 모든 요청·소켓이 멈추기 때문입니다(server.js 의 backupNow 가 부름).
// 1. 같은 DB 파일을 따로 연 연결로 온전한 사본을 뜹니다(VACUUM INTO: 서버가 쓰는 중에도 한 시점의 사본. WAL 이라 서버의 쓰기를 막지 않음).
//    서버가 대화의 원본을 보관하므로(docs/e2ee-design.md 0절) 사본에도 글의 잠긴 본문이 그대로 들어갑니다(잠긴 값이라 방 열쇠 없이는 읽을 수 없음).
// 2. 사본의 무결성을 확인하고(PRAGMA integrity_check), 맞을 때만 제 이름으로 옮깁니다.
// 3. 첨부 폴더를 <백업 폴더>/files/<방>/<파일 번호> 로 맞춥니다(backupFiles). 첨부는 한 번 쓰면 바뀌지 않아 새 파일만 복사합니다.
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, constants, copyFileSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, rmdirSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pruneDailyBackups, pruneGoneBackups } from './backupRetention.js';

const { dbPath, tmp, file, filesDir = '', filesBackup = '', day = '', keepDays = 14, minFree = 0, create = true } = workerData;

const FILE_ID = /^[A-Za-z0-9_-]{1,100}$/;

// 첨부 백업. 새 사본을 만들었으면 사본 DB, 다시 확인할 때는 현재 DB에 내용이 남은 첨부를 기준으로 합니다.
// - 백업에 없는(또는 크기가 다른) 파일만 복사합니다. 디스크 여유(minFree)가 모자라면 거기서 멈추고 알립니다.
// - 줄이 사라진 파일(글을 지움, 방을 삭제함, 1:1 대화를 둘 다 나감)은 바로 지우지 않고 이름에 .gone-<날짜> 를 붙여 두었다가
//   keepDays 일 뒤에 지웁니다(그 날 수만큼의 DB 사본이 그 파일을 가리킬 수 있어서). 되돌릴 때는 꼬리를 떼면 됩니다.
function backupFiles(rows) {
  const out = { copied: 0, marked: 0, removed: 0, error: '' };
  mkdirSync(filesBackup, { recursive: true, mode: 0o700 });
  if (!lstatSync(filesBackup).isDirectory()) throw new Error('첨부 백업 폴더를 확인해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  // DB 의 파일 번호·방 번호를 경로에 붙이기 전에 모양을 확인합니다(번호가 아닌 값으로 백업 폴더 밖을 읽거나 쓰지 않게).
  const files = rows.filter((f) => typeof f.id === 'string' && FILE_ID.test(f.id) && Number.isSafeInteger(f.room_id) && f.room_id > 0);
  const live = new Set(files.map((f) => `${f.room_id}/${f.id}`));
  for (const f of files) {
    const src = join(filesDir, String(f.room_id), f.id);
    const dir = join(filesBackup, String(f.room_id));
    const dst = join(dir, f.id);
    let size;
    // 심볼릭 링크는 따라가지 않습니다(보통 파일만 복사).
    try { const st = lstatSync(src); if (!st.isFile() || !lstatSync(dirname(src)).isDirectory()) continue; size = st.size; } catch { continue; } // 사본을 뜬 뒤에 지워진 파일
    const folder = lstatSync(dir, { throwIfNoEntry: false });
    if (folder && !folder.isDirectory()) continue;
    try { const st = lstatSync(dst); if (st.isFile() && st.size === size) continue; if (!st.isFile()) rmSync(dst, { force: true }); } catch {}
    let free = Infinity;
    try { const st = statfsSync(filesBackup); free = st.bavail * st.bsize; } catch {}
    if (free < size + minFree) { out.error = '디스크 여유가 모자라 첨부 백업을 끝내지 못했어요.'; break; } // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const part = `${dst}.tmp`;
    rmSync(part, { force: true });
    copyFileSync(src, part, constants.COPYFILE_EXCL);
    chmodSync(part, 0o600);
    renameSync(part, dst);
    out.copied += 1;
  }
  for (const room of readdirSync(filesBackup, { withFileTypes: true })) {
    if (!room.isDirectory() || !/^[1-9][0-9]{0,15}$/.test(room.name)) continue;
    const dir = join(filesBackup, room.name);
    const names = readdirSync(dir);
    for (const name of names) {
      const p = join(dir, name);
      if (!lstatSync(p, { throwIfNoEntry: false })?.isFile()) continue;
      if (name.endsWith('.tmp') && FILE_ID.test(name.slice(0, -4))) {
        rmSync(p, { force: true });
      } else if (FILE_ID.test(name) && !live.has(`${room.name}/${name}`)) {
        renameSync(p, `${p}.gone-${day}`);
        out.marked += 1;
      }
    }
    try { rmdirSync(dir); } catch {} // 빈 폴더만 지워집니다.
  }
  return out;
}

function run() {
  const lastAt = pruneDailyBackups(dirname(file), day, keepDays);
  const expiredFiles = filesBackup ? pruneGoneBackups(filesBackup, day, keepDays) : 0;
  const src = new DatabaseSync(dbPath);
  let rows = [];
  try {
    src.exec('PRAGMA busy_timeout = 10000');
    if (create) {
      const size = src.prepare('PRAGMA page_count').get().page_count * src.prepare('PRAGMA page_size').get().page_size;
      const free = statfsSync(dirname(file));
      if (free.bavail * free.bsize < size + minFree) throw new Error('디스크 여유가 모자라 백업을 만들지 않았어요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
      src.prepare('VACUUM INTO ?').run(tmp);
    } else if (filesDir && filesBackup) {
      rows = src.prepare('SELECT id, room_id, size FROM files WHERE size > 0').all();
    }
  } finally {
    src.close();
  }
  if (create) {
    chmodSync(tmp, 0o600);
    const copy = new DatabaseSync(tmp);
    let check;
    try {
      check = copy.prepare('PRAGMA integrity_check').all().map((r) => r.integrity_check).join('; ');
      if (check === 'ok') rows = copy.prepare('SELECT id, room_id, size FROM files WHERE size > 0').all();
    } finally {
      copy.close();
    }
    if (check !== 'ok') {
      rmSync(tmp, { force: true });
      return { ok: false, check: 'failed', error: `백업 사본의 무결성 확인에 실패했어요: ${check.slice(0, 200)}` }; // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
    }
    renameSync(tmp, file);
  }
  // DB 사본은 이미 제자리에 있습니다. 첨부 백업이 실패해도 DB 사본은 남기고 실패만 알립니다.
  let files = null;
  if (filesDir && filesBackup && day) {
    try { files = backupFiles(rows); } catch (e) { files = { copied: 0, marked: 0, removed: 0, error: String(e?.message || e).slice(0, 300) }; }
    files.removed += expiredFiles;
  }
  return { ok: true, check: create ? 'ok' : undefined, lastAt: create ? day : lastAt, files };
}

try {
  parentPort.postMessage(run());
} catch (e) {
  rmSync(tmp, { force: true });
  parentPort.postMessage({ ok: false, error: String(e?.message || e).slice(0, 300) });
}
