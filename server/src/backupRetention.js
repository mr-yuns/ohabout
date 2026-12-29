import { lstatSync, readdirSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';

const DAY_MS = 864e5;
const DAILY = /^rooms-(\d{4}-\d{2}-\d{2})\.db(-(wal|shm|journal))?$/;
const GONE = /^[A-Za-z0-9_-]{1,100}\.gone-(\d{4}-\d{2}-\d{2})$/;
const DEPLOYED = /^(pre-deploy|failed)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(?:-[2-9]|-[1-9][0-9]+)?$/;
const DEPLOY_FILES = [
  'online-snapshot.db', 'online-snapshot.db-wal', 'online-snapshot.db-shm', 'online-snapshot.db-journal',
  'rooms.db', 'rooms.db-wal', 'rooms.db-shm', 'rooms.db-journal', 'rooms.db.signup-grant.key',
  'rooms.db.svc-secret.key', 'rooms.db.svc-secret.key.next',
];
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

export function backupDateMs(day) {
  const text = `${day}T00:00:00.000Z`;
  const ms = Date.parse(text);
  return Number.isFinite(ms) && new Date(ms).toISOString() === text ? ms : NaN;
}

export function pruneDailyBackups(root, day, keepDays) {
  const today = backupDateMs(day);
  let lastAt = null;
  for (const item of readdirSync(root, { withFileTypes: true })) {
    const match = DAILY.exec(item.name);
    if (!item.isFile() || !match) continue;
    const date = backupDateMs(match[1]);
    if (today - date >= keepDays * DAY_MS) rmSync(join(root, item.name), { force: true });
    else if (!match[2] && date <= today && (!lastAt || match[1] > lastAt)) lastAt = match[1];
  }
  return lastAt;
}

export function pruneGoneBackups(root, day, keepDays) {
  if (!stat(root)?.isDirectory()) return 0;
  const today = backupDateMs(day);
  let removed = 0;
  for (const room of readdirSync(root, { withFileTypes: true })) {
    if (!room.isDirectory() || !/^[1-9][0-9]{0,15}$/.test(room.name)) continue;
    const path = join(root, room.name);
    for (const item of readdirSync(path, { withFileTypes: true })) {
      const match = GONE.exec(item.name);
      if (!item.isFile() || !match || !(today - backupDateMs(match[1]) >= keepDays * DAY_MS)) continue;
      rmSync(join(path, item.name), { force: true });
      removed += 1;
    }
    try { rmdirSync(path); } catch (error) { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error; }
  }
  return removed;
}

export function pruneDeploymentBackups(root, { now = Date.now(), keepDays }) {
  if (!Number.isSafeInteger(keepDays) || keepDays <= 0) throw new Error('배포 사본 보존 기간은 1일 이상이어야 해요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  if (!stat(root)?.isDirectory()) throw new Error('배포 사본 폴더를 확인해 주세요.'); // hangul-ok: 운영자용 설정 오류·로그·내부 오류(요청한 사람에게 보이지 않음)
  const snapshots = readdirSync(root, { withFileTypes: true }).flatMap((item) => {
    const match = DEPLOYED.exec(item.name);
    if (!item.isDirectory() || !match) return [];
    const [, kind, year, month, day, hour, minute, second] = match;
    const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
    const date = Date.parse(iso);
    return Number.isFinite(date) && date <= now && new Date(date).toISOString() === iso ? [{ name: item.name, kind, date }] : [];
  }).sort((a, b) => b.date - a.date || b.name.localeCompare(a.name, 'en', { numeric: true }));
  let retained = 0;
  let removed = 0;
  for (const snapshot of snapshots) {
    const inRange = now - snapshot.date < keepDays * DAY_MS;
    if (inRange && (snapshot.kind === 'failed' || retained++ < 10)) continue;
    const dir = join(root, snapshot.name);
    for (const name of DEPLOY_FILES) {
      const file = join(dir, name);
      if (!stat(file)?.isFile()) continue;
      rmSync(file, { force: true });
      removed += 1;
    }
    try { rmdirSync(dir); } catch (error) { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error; }
  }
  return removed;
}
