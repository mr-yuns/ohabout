// 공식 사이트의 방문 수와 앱 다운로드 수를 날짜별로 세요. 세는 곳은 server.js 가 정해요(공식 주소로 온 요청만).
// DB(site_counts)에는 날짜·종류·수만 남겨요. 같은 사람인지는 그날의 난수로 IP·브라우저를 HMAC 한 값으로 보고,
// 그 값은 메모리에만 두었다가 날이 바뀌면 난수와 함께 버려요. DB·로그 어디에도 적지 않아요.
// 세다 실패해도 던지지 않아요: 페이지와 다운로드는 그대로 나가야 해요.
import { createHmac, randomBytes } from 'node:crypto';
import { isCrawler } from './ohabout-site/visitorLang.mjs';

export const SITE_COUNTS_SQL = `CREATE TABLE IF NOT EXISTS site_counts (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, kind)
) WITHOUT ROWID;`;

const DAY_MS = 24 * 60 * 60e3;
const VISIT_DAYS = 30;
const DOWNLOADS_PER_IP = 20; // 한 접속 주소가 하루에 올릴 수 있는 다운로드 수
const MIN_SHOWN = 100; // 이보다 작은 수는 보이지 않아요
/** 서울 날짜 'YYYY-MM-DD' (서머타임이 없어 늘 UTC+9) */
export const seoulDay = (ms) => new Date(ms + 9 * 60 * 60e3).toISOString().slice(0, 10);

// 사람이 연 것인지: 로봇과 브라우저의 미리 읽기를 빼요.
const byPerson = (req) => !isCrawler(req.headers['user-agent'])
  && !/prefetch|prerender/i.test(`${req.headers['sec-purpose'] ?? ''} ${req.headers.purpose ?? ''}`);

/** ipOf(req): 믿을 수 있는 접속 주소(server.js 의 ipKey). onError(e): 실패가 이어지는 동안 한 번만 불러요. maxSeen: 하루에 기억하는 사람 수의 위 끝 */
export function createSiteCounts({ db, now = Date.now, ipOf, onError = () => {}, maxSeen = 100_000, flushMs = 5000, cacheMs = 60e3 }) {
  const add = db.prepare(`INSERT INTO site_counts (day, kind, count) VALUES (?, ?, ?)
    ON CONFLICT (day, kind) DO UPDATE SET count = count + excluded.count`);
  const sums = db.prepare(`SELECT COALESCE(SUM(count) FILTER (WHERE kind = 'download'), 0) AS downloads,
    COALESCE(SUM(count) FILTER (WHERE kind = 'visit' AND day >= ?), 0) AS visits FROM site_counts`);
  const pending = new Map(); // '날짜 종류' → 아직 쓰지 않은 수
  let day = '', secret = null;
  const visitors = new Set(), downloaders = new Map();
  let shown = { downloads: 0, visits: 0 }, shownAt = null;
  let failing = false;

  const safely = (run) => {
    try { run(); } catch (e) { if (!failing) { failing = true; onError(e); } }
  };
  function today() {
    const d = seoulDay(now());
    if (d !== day) { day = d; secret = randomBytes(32); visitors.clear(); downloaders.clear(); }
    return d;
  }
  const mark = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest('base64url').slice(0, 22);
  const count = (kind) => { const key = `${day} ${kind}`; pending.set(key, (pending.get(key) ?? 0) + 1); };
  const flush = () => safely(() => {
    for (const [key, n] of pending) { add.run(...key.split(' '), n); pending.delete(key); }
    failing = false;
  });

  // 날이 바뀌면 오는 사람이 없어도 난수와 기억을 버리고, 모은 수를 몇 초마다 한꺼번에 써요.
  const timer = setInterval(() => { if (secret) today(); if (pending.size) flush(); }, flushMs);
  timer.unref();

  return {
    /** 사이트 페이지를 200 으로 준 GET. 같은 사람은 하루 한 번만 세요. */
    visit: (req) => safely(() => {
      if (req.method !== 'GET' || !byPerson(req) || (req.headers['sec-fetch-dest'] ?? 'document') !== 'document') return;
      today();
      if (visitors.size >= maxSeen) return;
      const who = mark(ipOf(req), String(req.headers['user-agent'] ?? '').slice(0, 512));
      if (visitors.has(who)) return;
      visitors.add(who);
      count('visit');
    }),
    /** 앱 파일을 보내기 시작할 때 불러요. 끝까지 보냈을 때만 세요. 앱의 자동 업데이트(X-Ohabout-Update)는 빼요. */
    download: (req, res) => safely(() => {
      if (req.method !== 'GET' || req.headers['x-ohabout-update'] || !byPerson(req)) return;
      const ip = ipOf(req); // 연결이 닫힌 뒤에는 주소를 알 수 없어 미리 읽어요
      res.once('close', () => safely(() => {
        if (!res.writableFinished) return;
        today();
        const who = mark(ip), n = downloaders.get(who) ?? 0;
        if (n >= DOWNLOADS_PER_IP || (!n && downloaders.size >= maxSeen)) return;
        downloaders.set(who, n + 1);
        count('download');
      }));
    }),
    /** 화면에 보일 수 { downloads, visits }. 0 이면 보이지 않아요. 잠깐(cacheMs) 기억해 요청마다 합하지 않아요. */
    shown() {
      const at = now();
      if (shownAt === null || Math.abs(at - shownAt) >= cacheMs) {
        shownAt = at;
        safely(() => {
          const total = sums.get(seoulDay(at - (VISIT_DAYS - 1) * DAY_MS));
          shown = Object.fromEntries(Object.entries(total).map(([kind, n]) => [kind, n >= MIN_SHOWN ? n : 0]));
        });
      }
      return shown;
    },
    flush,
    close() { clearInterval(timer); flush(); },
  };
}
