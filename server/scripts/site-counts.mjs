// 공식 사이트의 다운로드·방문 수를 찍어요(100 미만이라 화면에 보이지 않는 수도 나와요). DB 는 읽기만 해요.
//   node server/scripts/site-counts.mjs <rooms.db 경로>
// 컨테이너 안에서 표준 입력으로도 돌리므로(server/deploy.md) 다른 파일을 불러오지 않아요.
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const path = process.argv[2];
if (!path || !existsSync(path)) {
  console.error('사용: node server/scripts/site-counts.mjs <rooms.db 경로>');
  process.exit(1);
}
const db = new DatabaseSync(path, { readOnly: true });
const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'site_counts'").get();
const rows = has ? db.prepare('SELECT day, kind, count FROM site_counts').all() : [];
db.close();

const sum = (kind, day) => rows.reduce((n, r) => n + (r.kind === kind && (!day || r.day === day) ? r.count : 0), 0);
// 서울 날짜로 오늘부터 30일
const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() + 9 * 3600e3 - i * 86400e3).toISOString().slice(0, 10));
console.log(`총 다운로드 ${sum('download')}`);
console.log(`최근 30일 방문 ${days.reduce((n, day) => n + sum('visit', day), 0)}`);
console.log('\n날짜        다운로드  방문');
for (const day of days) console.log(`${day}  ${String(sum('download', day)).padStart(8)}  ${String(sum('visit', day)).padStart(4)}`);
