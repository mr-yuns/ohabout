// 대규모 목록(페이징 설계 4.3)의 응답 시간·크기와 접속 알림 비용을 잽니다. 임시 DB 에 scale-fixture 자료를 넣고 실제 서버(createRoomServer)에 HTTP·WebSocket 으로 묻습니다.
//   node --no-warnings scripts/bench-paging.mjs [--scale 1] [--ws 2000] [--toggles 100] [--rounds 3] [--paged 1] [--json out.json]
//   --toggles 0 이면 접속 알림을 재지 않아요. --paged 0 이면 쪽 받기 경로(P2 이후)를 재지 않아요(그 전 서버를 잴 때).
//   --p4 0 이면 P4 의 새 경로(접속자 쪽·spaces?members=0)를 재지 않아요(그 전 서버를 잴 때).
// 운영 서버·운영 DB 는 건드리지 않습니다(임시 폴더에 만들고 끝나면 지웁니다).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { openDb, sessionKey } from '../src/db.js';
import { createRoomServer } from '../src/server.js';
import { fillScale, sessionsFor } from './scale-fixture.mjs';

const WebSocket = createRequire(import.meta.url)('ws');
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? fallback : process.argv[i + 1]; };
const scale = Number(arg('scale', 1));
const wsCount = Number(arg('ws', 2000));
const toggles = Number(arg('toggles', 100));
const rounds = Number(arg('rounds', 3));
const jsonOut = arg('json', '');
const paged = arg('paged', '1') !== '0';
const p4 = arg('p4', '1') !== '0';

const stats = (times) => {
  const s = [...times].sort((a, b) => a - b);
  const at = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: at(0.5), p95: at(0.95), max: s.at(-1), avg: s.reduce((a, b) => a + b, 0) / s.length };
};
const fmt = (x) => (x >= 100 ? x.toFixed(0) : x.toFixed(1));
const results = [];
const report = (name, st, extra = '') => {
  results.push({ name, ...st, extra });
  console.log(`${name}: p50 ${fmt(st.p50)}ms, p95 ${fmt(st.p95)}ms, 최대 ${fmt(st.max)}ms (n=${st.n})${extra ? `, ${extra}` : ''}`);
};

const dir = mkdtempSync(join(tmpdir(), 'ohabout-bench-paging-'));
let srv;
const sockets = [];
try {
  const path = join(dir, 'scale.db');
  let t0 = performance.now();
  let db = openDb(path, { privateProfiles: false });
  const info = fillScale(db, { scale });
  const sample = [...info.heavy, ...Array.from({ length: 16 }, (_, i) => 5 + Math.floor((i * (Math.min(info.users, 2000) - 5)) / 16))];
  const wsUsers = Array.from({ length: Math.min(wsCount, info.users) }, (_, i) => i + 1);
  const tokens = sessionsFor(db, [...new Set([...sample, ...wsUsers])], sessionKey);
  const counts = db.prepare(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM rooms WHERE kind != 'dm') AS channels,
    (SELECT COUNT(*) FROM rooms WHERE kind = 'dm') AS dms, (SELECT COUNT(*) FROM messages) AS messages, (SELECT COUNT(*) FROM members) AS members`).get();
  db.close();
  console.log(`자료(scale ${scale}): 사용자 ${counts.users}, 채널 ${counts.channels}, DM ${counts.dms}, 글 ${counts.messages}, 방 구성원 줄 ${counts.members} (넣는 데 ${Math.round(performance.now() - t0)}ms)`);

  srv = createRoomServer({ dbPath: path, privateProfiles: false, rateLimit: false, backupDir: '', presenceAwayMs: 0, presencePerMin: 1e9, purgeEmptyRooms: false,
    dueCheckMs: 3600e3, sessionCheckMs: 3600e3, watchMs: 3600e3, gitlabTickMs: 3600e3, requestLog: 'off' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const get = async (p, uid) => {
    const res = await fetch(base + p, { headers: { 'X-Room-Proto': '3', Authorization: `Bearer ${tokens.get(uid)}` } });
    const text = await res.text();
    if (res.status !== 200) throw new Error(`${p} ${res.status} ${text.slice(0, 200)}`);
    return text;
  };
  const measure = async (name, path, users) => {
    for (const u of users) await get(path(u), u); // 데우기(캐시 채우기)
    const times = [];
    let bytes = 0;
    for (let r = 0; r < rounds; r++) {
      for (const u of users) {
        t0 = performance.now();
        bytes += (await get(path(u), u)).length;
        times.push(performance.now() - t0);
      }
    }
    report(name, stats(times), `평균 ${Math.round(bytes / times.length / 1024)}KB`);
  };

  // 1) 열쇠 목록: 방 1,000개 넘게 든 사람(많이 든 사람)과 보통 사람
  await measure(`/api/keys 많이 든 사람(${info.heavy.length}명)`, () => '/api/keys', info.heavy);
  await measure('/api/keys 보통 사람(16명)', () => '/api/keys', sample.slice(info.heavy.length));
  // 2) 접속자 목록 members=1(전체 워크스페이스 보기, 회사 워크스페이스 보기)
  await measure('/api/online?members=1&all=1', () => '/api/online?members=1&all=1', sample);
  await measure('/api/online?members=1&spaceId=회사', () => `/api/online?members=1&spaceId=${info.company}`, info.heavy);
  if (p4) {
    // 접속자 쪽 받기(설계 H1·6장): 첫 쪽(30명 + onlineIds)과 둘째 쪽(30명)
    for (const [name, q] of [['all=1', 'all=1'], ['spaceId=회사', `spaceId=${info.company}`]]) {
      const who = name === 'all=1' ? sample : info.heavy;
      const nexts = new Map();
      for (const u of who) nexts.set(u, JSON.parse(await get(`/api/online?members=1&${q}&limit=30`, u)).next);
      await measure(`/api/online?members=1&${name}&limit=30 첫 쪽`, () => `/api/online?members=1&${q}&limit=30`, who);
      await measure(`/api/online?members=1&${name}&limit=30 둘째 쪽`, (u) => `/api/online?members=1&${q}&limit=30&cursor=${encodeURIComponent(nexts.get(u))}`, who.filter((u) => nexts.get(u)));
    }
  }
  // 공간 목록(설계 H2): memberIds·hiddenIds 를 싣는 예전 응답과 members=0
  await measure('/api/spaces', () => '/api/spaces', sample);
  if (p4) await measure('/api/spaces?members=0', () => '/api/spaces?members=0', sample);
  // 3) 방 목록
  await measure('/api/rooms 많이 든 사람', () => '/api/rooms', info.heavy);
  await measure('/api/rooms 보통 사람', () => '/api/rooms', sample.slice(info.heavy.length));
  if (paged) {
    // 방 목록 쪽 받기(설계 H4a·6장): 첫 쪽(30개 + 함께 싣는 방 + counts)과 둘째 쪽(30개)
    const nexts = new Map();
    for (const u of sample) nexts.set(u, JSON.parse(await get('/api/rooms?limit=30&counts=1', u)).next);
    const withNext = sample.filter((u) => nexts.get(u));
    await measure('/api/rooms?limit=30&counts=1 많이 든 사람', () => '/api/rooms?limit=30&counts=1', info.heavy);
    await measure('/api/rooms?limit=30&counts=1 보통 사람', () => '/api/rooms?limit=30&counts=1', sample.slice(info.heavy.length));
    await measure(`/api/rooms?limit=30&cursor= 둘째 쪽(${withNext.length}명)`, (u) => `/api/rooms?limit=30&cursor=${encodeURIComponent(nexts.get(u))}`, withNext);
  }
  // 4) 5,000명 채널 스냅샷
  await measure('/api/rooms/:id 5,000명 채널 스냅샷', () => `/api/rooms/${info.big[0]}`, sample.slice(0, 8));

  if (toggles > 0 && wsCount > 0) await presenceBench();
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ scale, ws: wsCount, toggles, rounds, counts, results }, null, 2));
  async function presenceBench() {
  // 5) 접속 알림: 소켓 wsCount 개를 열고, 한 사람의 접속 표시를 toggles 번 바꿔 받는 사람 고르기 + 보내기 시간을 재요.
  t0 = performance.now();
  // 한꺼번에 붙으면 듣기 대기열(macOS 기본 128)이 넘쳐 끊기므로 100개씩 붙어요.
  const connect = (uid) => new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.got = 0;
    s.on('message', (m) => {
      const msg = JSON.parse(m);
      if (msg.type === 'hello') resolve(s);
      if (msg.type === 'presence' && msg.userId === 1 && s.waiter) s.waiter(msg);
    });
    s.on('error', reject);
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token: tokens.get(uid), proto: 3 })));
  });
  const opened = [];
  for (let i = 0; i < wsUsers.length; i += 100) opened.push(...await Promise.all(wsUsers.slice(i, i + 100).map(connect)));
  sockets.push(...opened);
  console.log(`소켓 ${opened.length}개 연결 (${Math.round(performance.now() - t0)}ms)`);
  await new Promise((r) => setTimeout(r, 300)); // 붙을 때의 접속 알림이 지나가게
  // 접속한 사람이 많을 때의 접속자 목록(예전 전체 목록과 첫 쪽: 첫 쪽에는 접속 중 번호 onlineIds 가 실려요).
  // 서버는 연결을 2,000개까지만 받아요(server.maxConnections). 소켓이 그만큼이면 HTTP 요청이 끊기므로 --ws 1900 이하일 때만 재요.
  if (opened.length <= 1900) {
    await measure(`/api/online?members=1&all=1 (접속 ${opened.length})`, () => '/api/online?members=1&all=1', sample);
    if (p4) await measure(`/api/online?members=1&all=1&limit=30 첫 쪽(접속 ${opened.length})`, () => '/api/online?members=1&all=1&limit=30', sample);
  }
  const mover = opened[0]; // 1번 사용자
  const firsts = [];
  const lasts = [];
  let got = 0;
  for (let i = 0; i < toggles; i++) {
    const away = i % 2 === 0;
    const want = opened.length; // 1번은 전체 워크스페이스 + 회사 워크스페이스라 소켓을 연 모든 사람과 공간을 함께 써요(본인 포함)
    const done = new Promise((resolve) => {
      let n = 0;
      let first = 0;
      const start = performance.now();
      for (const s of opened) {
        s.waiter = (msg) => {
          if (msg.online === away) return;
          s.waiter = null;
          n += 1;
          if (n === 1) first = performance.now() - start;
          if (n === want) resolve({ first, last: performance.now() - start, n });
        };
      }
      mover.send(JSON.stringify({ type: 'presence', away }));
    });
    const out = await Promise.race([done, new Promise((r) => setTimeout(() => r(null), 10e3))]);
    if (!out) throw new Error('presence 사건을 다 받지 못함');
    firsts.push(out.first);
    lasts.push(out.last);
    got += out.n;
  }
  report(`접속 알림 첫 받는 사람까지(소켓 ${opened.length})`, stats(firsts), '≈ 서버의 받는 사람 고르기 + 보내기');
  report(`접속 알림 모두 받을 때까지(소켓 ${opened.length})`, stats(lasts), `바뀜 한 번에 사건 ${Math.round(got / toggles)}개`);
  }
} finally {
  for (const s of sockets) s.terminate();
  if (srv) await srv.close();
  rmSync(dir, { recursive: true, force: true });
}
