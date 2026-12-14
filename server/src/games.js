// 대화방 게임 틀(서버). 게임 카드 = 방 본문의 일반 글 한 편, 게임 번호 = 그 글 번호(arch.md 3절).
// 게임 상태(종류·참가자·단계·수·점수·역할)는 서버 평문이에요(사용자 확정). 사람이 쓴 글자(제목 등)는 잠긴 본문에만 있어요.
// 규칙은 종류별 모듈(./games/<종류>.mjs, app/core/games 의 사본)로 꽂고, 무작위는 씨앗 약속·공개로 해요(./games/random.mjs).
//
// 표: games(카드 하나의 상태) · game_players(참가자·자리) · game_moves(수 기록, 다시 계산에 씀) · game_secrets(사람별 비밀)
// 비밀(game_secrets)은 그 사람의 GET /games/:g 와 game.private 로만 나가요. 글(messages)·글 이벤트·알림(push)·기록(logLine)에 넣지 않아요.
//
// API(모두 방 구성원만, 보관된 방은 읽기만)
//   POST /api/rooms/:r/messages + meta.game        카드 만들기 = 게임 만들기(server.js postMessage 가 checkCreate·insert 를 부름)
//   GET  /api/rooms/:r/games?before=&limit=        모아 보기 목록(공개 상태, 새것부터)
//   GET  /api/rooms/:r/games/:g                    공개 상태 + 내 몫(mine: { view, secrets })
//   POST /api/rooms/:r/games/:g/join | leave       참가·나가기(모집 중에만 참가, 진행 중 나가면 규칙 모듈 onLeave).
//                                                  정원이 차면 바로 시작하는 종류(오목 startWhenFull)는 join 에 { salt }, 지정한 상대(invitees)만 참가
//   POST /api/rooms/:r/games/:g/start { salt }     시작(모집을 맡은 사람·심판, games/index.mjs canStartGame). 연 사람이 [나가기]로 빠지면 남은 첫 참가자가 맡아요.
//                                                  시작한 사람의 앱이 salt 를 보태요
//   POST /api/rooms/:r/games/:g/move { turnSeq, kind, data?, clientId? }  수 두기(turnSeq 가 지금 값과 달라야 409 stale_turn)
//   POST /api/rooms/:r/games/:g/cancel             취소(만든 사람·방을 만든 사람). 씨앗 공개
//   POST /api/rooms/:r/games/:g/end                여기서 끝내기(만든 사람·심판, 진행·멈춤 중)
//   GET  /api/games/clock                          서버 시각(구슬 경주 재생을 모든 화면이 같은 순간에 맞추는 시간 맞추기, 앱이 여러 번 재서 가장 짧은 왕복을 씀)
// AI 심판(5단계 말놀이, app/core/games/judge.mjs). 심판 = games.referee_id 의 사람(그 사람의 Mac 이 AI 를 돌려요)
//   GET  /api/rooms/:r/games/:g/job                심판만: 지금 기다리는 일 { job: { id, task, input } | null }. input 에는 정답 같은 서버만 아는 내용이 들어가요
//   POST /api/rooms/:r/games/:g/judge { job, verdict, data? }   심판만: 판정(accept·reject·unsure). 멈춘 판이면 이어 가요
//   POST /api/rooms/:r/games/:g/hidden { job, data }            심판만: 출제(문제·정답). 서버만 알고 응답·이벤트로 되돌려 보내지 않아요
//   POST /api/rooms/:r/games/:g/referee { userId }              멈춘 판: [심판 바꾸기](참가자·만든 사람). 같은 일을 새 심판에게 다시 보내요
//   POST /api/rooms/:r/games/:g/human                           멈춘 판: [사람끼리 판정](참가자·만든 사람)
//   GET  /api/me/games/jobs                        내가 심판인 게임에서 기다리는 일(심판 Mac 이 켜지거나 다시 연결될 때 밀린 일을 찾음)
//   POST /api/rooms/:r/games/:g/judge-claim { job, device, release? }  심판만: 이 Mac 이 일을 맡아요(arch.md 4.3). 같은 주인의 다른 Mac 이 45초 안에 먼저 맡았으면 409 job_claimed.
//                                                  한 주인의 Mac 이 여러 대 켜져 있어도 판정·출제·진행 일은 한 대만 AI 를 돌려요. judge·hidden 에 device 를 붙이면 맡은 Mac 만 받아요.
//                                                  맡은 일은 AI 를 한 번 돌린 것으로 세요(game_judge_runs, 판정 한도).
//   POST /api/rooms/:r/games/commit                바로 시작하는 게임(참가자를 정함·돌림판)을 올리기 전에 씨앗 약속 { commit, seedHash, expiresAt } 을 받아요.
//                                                  앱은 그 뒤에 salt 를 만들어 meta.game.commit 과 함께 올려요(서버가 salt 를 보고 씨앗을 고를 수 없게). 한 번만, 1분 안에 써요.
//                                                  약속 번호가 없으면 409 bad_commit(옛 앱), 쓸 수 없으면(만료·재시작·이미 씀) 409 commit_expired(앱이 새 약속·새 salt 로 한 번 다시)
//   심판 판정 상한(judge.mjs): 한 게임 안에서 심판 주인의 AI 실행 수(200)를 세요(맡기, 맡기 없이 온 옛 앱의 판정·출제). 판이 끝없이 돌지 않게 하는 장치예요.
//     넘으면 일을 보내지 않고(game.judge·…/job·jobs·맡기·판정 모두 DB 기준으로 다시 봐서 서버를 다시 켜도 같음) 곧 멈춤(pause.reason 'limit'). soft 일(진행 멘트)은 멈추지 않고 보내지만 않아요.
//     예전의 시간당 판정 한도(설정 gameReferee.hourly)는 없앴어요. 남이 부른 판정은 사용 기록(bot_calls 'referee')에만 남아요.
//   심판 허용 = 그 대화의 "다른 사람이 내 봇 부르기"(대화 값 → 설정 bot.others → 옛 gameReferee.allow, userSettings.mjs botOthersOf):
//     일을 낼 때·맡을 때·판정을 받을 때마다 다시 봐요. 꺼져 있으면 일을 보내지 않고 곧 멈춤(pause.reason 'denied').
//     심판을 그 자리에 정한 사람이 심판 본인이면(판을 연 사람이 자기 봇을 고름, 멈춘 판에서 자기 봇으로 바꿈) 해당 없어요.
//   심판이 채널에서 빠지면(나가기·공간에서 빠짐) 일을 보낼 수 없어 멈춰요(pause.reason 'gone'). 그 사람이 참가자였으면 나감으로 처리해요(onMemberRemoved).
// 모집 상태의 저절로 하는 일(규칙 모듈 openTtlMs·openAutoStartMs): 구슬 경주 준비 카드 30분 → 취소, 가위바위보 2명이 모인 뒤 15초 → 시작(마지막 참가자의 salt).
// 모집·멈춤 상태로 30분 동안 아무 일이 없으면(참가·수·판정 등 마지막 기록부터) 저절로 취소해요(cancel_reason 'idle', 카드에 까닭을 보여요).
//   심판 일이 새로 생기면 심판에게 game.judge { gameId, jobId, task } 를 보내요(입력은 GET …/job 으로만).
//   45초 안에 판정이 없으면 마감에서 멈춤(paused). 일을 낼 때 심판 Mac 이 꺼져 있으면 3초 뒤 바로 멈춰요(수 기록 data.refereeOff).
// 이벤트: game.updated(카드를 받을 수 있는 방 구성원 모두, 공개 상태) · game.private(본인만, { gameId, v, view, secrets }) · game.judge(심판만)
import crypto from 'node:crypto';
import { advance, canStartGame, COMMIT_RE, gameAuthors, gameModule, GAMES_PER_ROOM, LIVE_STATUSES, SALT_RE, seedHashOf, seedRevealed } from './games/index.mjs';
import { HELD_PAUSES, JUDGE_GAME_MAX, JUDGE_MS } from './games/judge.mjs';
import { makeRand } from './games/random.mjs';
import { botOthersOf } from './userSettings.mjs';
import { createI18n } from './i18n/index.mjs';

// hangul-ok-start: SQL comments inside the table definitions (developer notes, never shown)
export const GAME_TABLES_SQL = `
-- 대화방 게임(app/core/games). 카드 글 하나가 게임 하나예요(message_id). 씨앗(seed)은 끝나거나 취소될 때만 밖으로 나가요(그 전에는 seed_hash 만).
CREATE TABLE IF NOT EXISTS games (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT NOT NULL,
  phase TEXT,
  created_by INTEGER NOT NULL REFERENCES users(id),
  referee_id INTEGER REFERENCES users(id),
  referee_ai TEXT,
  config TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT '{}',
  hidden TEXT,            -- 서버만 아는 내용(퀴즈 문제·정답 등). 출제한 심판 주인의 화면에도 보내지 않고, 끝나면 공개해요
  hidden_at_start TEXT,   -- 시작할 때의 hidden(끝난 뒤 다시 계산에 씀)
  start_players TEXT,
  turn_seq INTEGER NOT NULL DEFAULT 0,
  deadline_at TEXT,
  seed_hash TEXT NOT NULL,
  seed TEXT NOT NULL,
  salt TEXT,
  v INTEGER NOT NULL DEFAULT 1,
  result TEXT,
  cancel_reason TEXT,     -- 저절로 취소한 까닭('idle': 모집·멈춤 상태로 30분 동안 아무 일이 없음). 사람이 취소하면 비어 있어요
  created_at TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS games_room ON games(room_id, message_id);
CREATE INDEX IF NOT EXISTS games_deadline ON games(deadline_at) WHERE deadline_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS game_players (
  game_id INTEGER NOT NULL REFERENCES games(message_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  seat INTEGER NOT NULL,
  joined_at TEXT NOT NULL,
  left_at TEXT,
  PRIMARY KEY (game_id, user_id)
);
CREATE INDEX IF NOT EXISTS game_players_user ON game_players(user_id);
-- 수 기록: 번호·좌표·선택만(평문). kind: move(사람의 수)·deadline(마감)·leave(진행 중 나감)·end(여기서 끝내기)
CREATE TABLE IF NOT EXISTS game_moves (
  game_id INTEGER NOT NULL REFERENCES games(message_id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  user_id INTEGER,
  kind TEXT NOT NULL,
  data TEXT,
  client_id TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, seq)
);
CREATE UNIQUE INDEX IF NOT EXISTS game_moves_client ON game_moves(game_id, user_id, client_id) WHERE client_id IS NOT NULL;
-- 심판 판정 한도: 심판 주인의 지난 1시간 판정·출제 수를 세요(games.js overLimit)
CREATE INDEX IF NOT EXISTS game_moves_judge ON game_moves(user_id, created_at) WHERE kind IN ('verdict', 'hidden');
-- 심판 Mac 이 맡은 일(= AI 를 돌린 일) 한 줄. 판정 한도는 맡을 때 세요(판정을 보내지 않아도 AI 는 돌았으므로). 같은 일을 다시 맡아도 한 번만
CREATE TABLE IF NOT EXISTS game_judge_runs (
  game_id INTEGER NOT NULL REFERENCES games(message_id) ON DELETE CASCADE,
  job_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, job_id, user_id)
);
CREATE INDEX IF NOT EXISTS game_judge_runs_user ON game_judge_runs(user_id, created_at);
-- 사람별 비밀(역할·제시어 같은 것). 그 user_id 에게만 줘요.
CREATE TABLE IF NOT EXISTS game_secrets (
  game_id INTEGER NOT NULL REFERENCES games(message_id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  slot TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (game_id, user_id, slot)
);
`;
// hangul-ok-end

/** 옛 DB 에 새 열을 더해요(db.js 가 GAME_TABLES_SQL 뒤에 불러요) */
export function migrateGameTables(db) {
  if (!db.prepare('PRAGMA table_info(games)').all().some((c) => c.name === 'cancel_reason')) db.exec('ALTER TABLE games ADD COLUMN cancel_reason TEXT');
}

const TIMER_MAX = 2 ** 31 - 1;
const canonicalChanged = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
const MOVE_RATE = { count: 30, ms: 10e3 }; // 한 사람의 게임 행동 속도 제한(글 속도 제한과 따로)
const REFEREE_OFF_GRACE_MS = 3000; // 심판 Mac 이 꺼져 있으면 이만큼 기다렸다가 멈춰요(바로 켜지는 경우)
const JUDGE_BODY_MAX = 20000;
const RESUMING = new Set(['verdict', 'hidden', 'human', 'referee']); // 멈춘 판을 다시 진행 중으로 돌리는 사건
const LIST_LIMIT = 50;
const IDLE_MS = 30 * 60e3; // 모집·멈춤 상태로 이만큼 아무 일이 없으면 저절로 취소
const COMMIT_MS = 60e3; // 씨앗 약속을 쓸 수 있는 시간
const COMMIT_PER_USER = 20; // 한 사람이 동시에 들고 있을 수 있는 약속 수

// 규칙 모듈의 안내 문구(…Problem)는 번역 함수를 마지막 인자로 받아요. 오류는 응답을 쓸 때 요청의 언어로 다시 만들어요(HttpError.textFor).
const i18nByLocale = new Map();
const trFor = (locale) => {
  const loc = locale || 'ko';
  let i = i18nByLocale.get(loc);
  if (!i) i18nByLocale.set(loc, (i = createI18n(loc)));
  return i.t;
};

export function createGames(d) {
  const { db, gameAllowed, tx, now, HttpError, auth, visibleRoom, requireMember, requireWritable, canRead, readersOf, sendTo, afterCommit, isDm, q, logLine, errInfo, rateLimit, CLIENT_ID_RE, notifyGameTurn = null, macOnline = null, recordBotCalls = null } = d;
  /** 규칙 모듈의 안내 문구로 오류를 만들어요(문제가 없으면 null). make(tr): 번역 함수 tr 로 만든 문구 */
  const problemError = (status, code, make) => {
    const text = make(trFor('ko'));
    if (!text) return null;
    const e = new HttpError(status, code, text);
    e.textFor = (locale) => make(trFor(locale)) || text;
    return e;
  };
  const g$ = {
    game: db.prepare('SELECT * FROM games WHERE message_id = ?'),
    insert: db.prepare(`INSERT INTO games (message_id, room_id, type, status, phase, created_by, referee_id, referee_ai, config, state, seed_hash, seed, created_at)
      VALUES (?, ?, ?, 'open', NULL, ?, ?, ?, ?, '{}', ?, ?, ?)`),
    save: db.prepare(`UPDATE games SET status = ?, phase = ?, state = ?, start_players = COALESCE(?, start_players), turn_seq = ?, deadline_at = ?, salt = COALESCE(?, salt),
      v = v + 1, result = ?, started_at = COALESCE(?, started_at), ended_at = ? WHERE message_id = ?`),
    saveHidden: db.prepare('UPDATE games SET hidden = ?, hidden_at_start = COALESCE(?, hidden_at_start) WHERE message_id = ?'),
    players: db.prepare('SELECT user_id, seat FROM game_players WHERE game_id = ? AND left_at IS NULL ORDER BY seat'),
    player: db.prepare('SELECT * FROM game_players WHERE game_id = ? AND user_id = ?'),
    addPlayer: db.prepare(`INSERT INTO game_players (game_id, user_id, seat, joined_at) VALUES (?, ?, (SELECT COALESCE(MAX(seat), -1) + 1 FROM game_players WHERE game_id = ?), ?)
      ON CONFLICT(game_id, user_id) DO UPDATE SET left_at = NULL, seat = excluded.seat, joined_at = excluded.joined_at`),
    dropPlayer: db.prepare('DELETE FROM game_players WHERE game_id = ? AND user_id = ?'),
    leftPlayer: db.prepare('UPDATE game_players SET left_at = ? WHERE game_id = ? AND user_id = ?'),
    bump: db.prepare('UPDATE games SET v = v + 1 WHERE message_id = ?'),
    nextSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM game_moves WHERE game_id = ?'),
    addMove: db.prepare('INSERT INTO game_moves (game_id, seq, user_id, kind, data, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    moves: db.prepare('SELECT seq, user_id, kind, data FROM game_moves WHERE game_id = ? ORDER BY seq'),
    moveByClient: db.prepare('SELECT seq FROM game_moves WHERE game_id = ? AND user_id = ? AND client_id = ?'),
    putSecret: db.prepare(`INSERT INTO game_secrets (game_id, user_id, slot, value, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(game_id, user_id, slot) DO UPDATE SET value = excluded.value`),
    secretsOf: db.prepare('SELECT slot, value FROM game_secrets WHERE game_id = ? AND user_id = ?'),
    liveInRoom: db.prepare(`SELECT COUNT(*) AS n FROM games g JOIN messages m ON m.id = g.message_id WHERE g.room_id = ? AND m.deleted = 0 AND g.status IN ('open', 'running', 'paused')`),
    list: db.prepare(`SELECT g.* FROM games g JOIN messages m ON m.id = g.message_id WHERE g.room_id = ? AND m.deleted = 0 AND g.message_id < ? ORDER BY g.message_id DESC LIMIT ?`),
    ofIds: db.prepare('SELECT * FROM games WHERE message_id IN (SELECT value FROM json_each(?))'),
    playersOfIds: db.prepare('SELECT game_id, user_id, seat FROM game_players WHERE left_at IS NULL AND game_id IN (SELECT value FROM json_each(?)) ORDER BY game_id, seat'),
    deadlines: db.prepare("SELECT message_id, deadline_at FROM games WHERE deadline_at IS NOT NULL AND status = 'running'"),
    myRunning: db.prepare(`SELECT g.* FROM games g JOIN game_players p ON p.game_id = g.message_id AND p.user_id = ? AND p.left_at IS NULL
      JOIN messages m ON m.id = g.message_id WHERE g.status = 'running' AND m.deleted = 0`),
    myJudging: db.prepare(`SELECT g.* FROM games g JOIN messages m ON m.id = g.message_id WHERE g.referee_id = ? AND g.status IN ('running', 'paused') AND m.deleted = 0`),
    setReferee: db.prepare('UPDATE games SET referee_id = ?, referee_ai = ? WHERE message_id = ?'),
    joinedAt: db.prepare('SELECT joined_at FROM game_players WHERE game_id = ? AND left_at IS NULL ORDER BY joined_at'),
    setSalt: db.prepare('UPDATE games SET salt = ? WHERE message_id = ?'),
    // AI 실행 수 = 맡은 일 + 맡기 없이 온 판정·출제(옛 앱). 같은 일을 맡고 판정까지 보내도 한 번이에요.
    judgedGame: db.prepare(`SELECT (SELECT COUNT(*) FROM game_judge_runs WHERE game_id = ?1 AND user_id = ?2)
      + (SELECT COUNT(*) FROM game_moves m WHERE m.game_id = ?1 AND m.user_id = ?2 AND m.kind IN ('verdict', 'hidden')
        AND NOT EXISTS (SELECT 1 FROM game_judge_runs r WHERE r.game_id = m.game_id AND r.user_id = m.user_id AND r.job_id = json_extract(m.data, '$.job'))) AS n`),
    runOf: db.prepare('SELECT 1 AS ok FROM game_judge_runs WHERE game_id = ? AND job_id = ? AND user_id = ?'),
    addRun: db.prepare('INSERT OR IGNORE INTO game_judge_runs (game_id, job_id, user_id, created_at) VALUES (?, ?, ?, ?)'),
    hiddenBy: db.prepare("SELECT user_id FROM game_moves WHERE game_id = ? AND kind = 'hidden' ORDER BY seq DESC LIMIT 1"),
    activity: db.prepare('SELECT client_id FROM message_client_receipts WHERE first_id = ? AND user_id = ? AND room_id = ?'),
    lastReferee: db.prepare("SELECT user_id FROM game_moves WHERE game_id = ? AND kind = 'referee' ORDER BY seq DESC LIMIT 1"),
    liveOfRoom: db.prepare("SELECT * FROM games WHERE room_id = ? AND status IN ('open', 'running', 'paused') ORDER BY message_id"),
    idsOfRoom: db.prepare('SELECT message_id FROM games WHERE room_id = ?'),
    waitingRows: db.prepare("SELECT * FROM games WHERE status IN ('open', 'paused')"),
    setCancelReason: db.prepare('UPDATE games SET cancel_reason = ? WHERE message_id = ?'),
    // 마지막으로 무슨 일이 있었던 때: 만든 때·시작한 때·마지막 수(판정·멈춤·나감 포함)·마지막 참가
    lastActive: db.prepare(`SELECT MAX(x) AS at FROM (SELECT created_at AS x FROM games WHERE message_id = ?1 UNION ALL SELECT started_at FROM games WHERE message_id = ?1
      UNION ALL SELECT MAX(created_at) FROM game_moves WHERE game_id = ?1 UNION ALL SELECT MAX(joined_at) FROM game_players WHERE game_id = ?1)`),
  };
  const timers = new Map();
  const moveTimes = new Map();
  // 한 주인의 여러 Mac 가운데 일을 맡은 Mac: 게임 번호 → { jobId, device, until }. 맡기는 판정 마감(45초)만큼 유효해요(서버를 다시 켜면 비어요: 늦게 온 판정은 stale_job 으로 걸러져요).
  const claims = new Map();
  // 씨앗 약속(바로 시작하는 게임): 약속 번호 → { seed, userId, roomId, until }. 한 번 쓰면 지워요(서버를 다시 켜면 비어요: 앱이 다시 받아요).
  const pledges = new Map();
  let movesSweptAt = 0;

  const parse = (text, fallback) => { try { return text ? JSON.parse(text) : fallback; } catch { return fallback; } };
  const isoAfter = (ms) => new Date(Date.now() + ms).toISOString();
  const playersOf = (gameId) => g$.players.all(gameId).map((p) => p.user_id);
  const live = (row) => LIVE_STATUSES.includes(row.status);
  const reveal = (row) => row.status === 'ended' || row.status === 'cancelled';
  const ctxOf = (row) => ({ config: parse(row.config, {}), players: playersOf(row.message_id), phase: row.phase, state: parse(row.state, {}), hidden: parse(row.hidden, null) });

  /** 모두에게 보이는 상태(글자 없음). withLog: 끝·취소 뒤 공정성 확인에 쓸 수 기록까지 */
  function gameOut(row, players = g$.players.all(row.message_id), { withLog = false } = {}) {
    const mod = gameModule(row.type);
    const state = parse(row.state, {});
    const ids = players.map((p) => p.user_id);
    const g = { config: parse(row.config, {}), players: ids, phase: row.phase, state };
    return {
      id: row.message_id, roomId: row.room_id, type: row.type, status: row.status, phase: row.phase, v: row.v, turnSeq: row.turn_seq,
      deadline: row.deadline_at || null, createdBy: row.created_by, referee: row.referee_id ? { userId: row.referee_id, ai: row.referee_ai || null } : null,
      ...(live(row) && state.job && !consentingAuthors(row, { ...g, hidden: parse(row.hidden, null) }) ? { consentRequired: true } : {}),
      config: g.config, state: mod ? mod.publicView(state) : {}, waiting: row.status === 'running' && mod ? mod.waiting(g) : [],
      players: players.map((p) => ({ userId: p.user_id, seat: p.seat })), min: mod?.minPlayers ?? 1, max: mod?.maxPlayers ?? 1, simultaneous: !!mod?.simultaneous,
      seedHash: row.seed_hash, ...(row.salt ? { salt: row.salt } : {}),
      // 씨앗은 종류별 때에 공개(기본: 끝·취소, 구슬 경주: 출발 때). 서버만 아는 내용(hidden)은 끝·취소 때만.
      ...(seedRevealed(mod, row.status, row.started_at) ? { seed: row.seed, startPlayers: parse(row.start_players, null) } : {}),
      ...(reveal(row) && row.hidden_at_start ? { hiddenAtStart: parse(row.hidden_at_start, null) } : {}),
      ...(reveal(row) && withLog ? { moves: g$.moves.all(row.message_id).map((m) => ({ seq: m.seq, userId: m.user_id, kind: m.kind, data: parse(m.data, null) })) } : {}),
      result: parse(row.result, null), createdAt: row.created_at, startedAt: row.started_at || null, endedAt: row.ended_at || null,
      ...(row.status === 'cancelled' && row.cancel_reason ? { cancelReason: row.cancel_reason } : {}),
      // 모집 상태에서 서버가 저절로 할 일(구슬 경주 30분 취소, 가위바위보 15초 시작): { kind: 'cancel'|'start', at }
      ...(row.status === 'open' && openDue(row) ? { auto: openDue(row) } : {}),
    };
  }
  /** 모집 상태에서 저절로 할 일과 그 시각(규칙 모듈 openTtlMs·openAutoStartMs). 없으면 null */
  function openDue(row) {
    const mod = gameModule(row.type);
    if (!mod || row.status !== 'open') return null;
    if (mod.openTtlMs) return { kind: 'cancel', at: new Date(Date.parse(row.created_at) + mod.openTtlMs).toISOString() };
    if (mod.openAutoStartMs) {
      // 최소 인원이 모인 순간(지금 참가자 가운데 minPlayers 번째로 들어온 시각)부터 셈해요. 사람이 빠져 모자라면 다시 모일 때까지 없어요.
      const times = g$.joinedAt.all(row.message_id).map((r) => Date.parse(r.joined_at));
      if (times.length < mod.minPlayers) return null;
      return { kind: 'start', at: new Date(times[mod.minPlayers - 1] + mod.openAutoStartMs).toISOString() };
    }
    return null;
  }
  function mineOf(row, userId) {
    const mod = gameModule(row.type);
    const secrets = Object.fromEntries(g$.secretsOf.all(row.message_id, userId).map((s) => [s.slot, parse(s.value, null)]));
    const view = mod?.privateView(parse(row.state, {}), userId, secrets) ?? null;
    return { view, secrets };
  }

  /** server.js decorate: 글 목록에 붙일 공개 상태(Map: 글 번호 → 상태) */
  function outsFor(ids) {
    const rows = g$.ofIds.all(JSON.stringify(ids));
    if (!rows.length) return new Map();
    const players = new Map();
    for (const p of g$.playersOfIds.all(JSON.stringify(rows.map((r) => r.message_id)))) (players.get(p.game_id) || players.set(p.game_id, []).get(p.game_id)).push(p);
    return new Map(rows.map((r) => [r.message_id, gameOut(r, players.get(r.message_id) || [])]));
  }

  // 바뀐 상태 알리기(트랜잭션 안이면 커밋 뒤에 나감). 공개 상태는 카드를 받을 수 있는 사람 모두에게, 내 몫은 참가자 본인에게만.
  // waitingBefore: 바뀌기 전에 행동을 기다리던 사람. 새로 기다리게 된 사람에게만 "내 차례" 알림을 보내요.
  // quiet: 공개 상태가 바뀌지 않은 일(마피아 밤 행동처럼 비밀만 바뀜)이라 game.updated 를 보내지 않아요(밤 행동이 몇 번·언제 있었는지 새지 않게).
  function announce(gameId, { privateTo = null, waitingBefore = null, quiet = false } = {}) {
    const row = g$.game.get(gameId);
    if (!row) return;
    const out = gameOut(row);
    if (notifyGameTurn && waitingBefore) {
      const room = q.room.get(row.room_id);
      for (const id of out.waiting) if (!waitingBefore.includes(id)) afterCommit(() => notifyGameTurn(id, room, gameId, row.type));
    }
    if (!quiet) for (const id of readersOf(row.room_id, gameId)) sendTo(id, { type: 'event', roomId: row.room_id, event: 'game.updated', data: out });
    const targets = privateTo || out.players.map((p) => p.userId);
    for (const id of targets) {
      const mine = mineOf(row, id);
      if (mine.view == null && !Object.keys(mine.secrets).length) continue;
      sendTo(id, { type: 'event', roomId: row.room_id, event: 'game.private', data: { gameId, v: row.v, ...mine } });
    }
    afterCommit(() => schedule(gameId, waitAt(row)));
  }
  /** 공개 상태가 같은지(판 번호 v 는 빼고 견줘요) */
  const samePublic = (a, b) => !canonicalChanged({ ...a, v: 0 }, { ...b, v: 0 });

  // 규칙 모듈의 단계 결과를 표에 적어요. kind 가 있으면 수 기록에도 남겨요(다시 계산에 씀).
  function commit(row, ev, { userId = null, data = null, clientId = null, salt = null } = {}) {
    const mod = gameModule(row.type);
    const ctx = ctxOf(row);
    const publicBefore = gameOut(row);
    const waitingBefore = row.status === 'running' ? mod.waiting(ctx) : [];
    const jobBefore = ctx.state?.job?.id ?? null;
    const recorded = ev.kind !== 'start';
    const seq = recorded ? g$.nextSeq.get(row.message_id).n : 0;
    const rand = makeRand({ seed: row.seed, salt: salt ?? row.salt ?? '', gameId: row.message_id, step: seq });
    const next = advance(mod, ctx, ev, rand);
    const at = now();
    if (recorded) g$.addMove.run(row.message_id, seq, userId, ev.kind, data == null ? null : JSON.stringify(data), clientId, at);
    if (ev.kind === 'leave') g$.leftPlayer.run(at, row.message_id, userId);
    const ended = !!next.result;
    // 멈춤: 심판이 45초 안에 답하지 않음(규칙 모듈의 pause). 멈춘 판은 판정·출제·사람끼리 판정·심판 바꾸기로 다시 진행 중이 돼요.
    // 나감 같은 다른 일로 기다리던 심판 일이 없어져도(끝말잇기에서 판정 받던 사람이 나감) 진행 중으로 돌려요(멈춘 채 차례만 바뀐 판이 남지 않게).
    const pendingJob = !!next.state?.job && !next.state.job.soft;
    const resumed = row.status === 'paused' && !ended && !next.pause && (RESUMING.has(ev.kind) || !pendingJob);
    const status = ended ? 'ended' : next.pause ? 'paused' : ev.kind === 'start' || resumed ? 'running' : row.status;
    // 차례 번호: 모두 한꺼번에 두는 게임은 단계가 바뀔 때만, 차례가 있는 게임은 바뀔 때마다 올라가요.
    // 사람끼리 판정의 표는 단계가 그대로면 올리지 않아요(차례가 있는 게임에서 한 사람의 표가 다른 사람의 표를 stale_turn 으로 막지 않게).
    const voteOnly = ev.kind === 'move' && ev.move?.kind === 'vote' && next.phase === row.phase;
    const windowChanged = ev.kind === 'start' || ended || next.phase !== row.phase || (!mod.simultaneous && !voteOnly);
    // 새 심판 일(또는 심판을 바꿔 같은 일을 다시 보냄): 심판 Mac 이 꺼져 있으면 45초를 다 기다리지 않고 잠깐 뒤 멈춰요.
    const jobAfter = status === 'running' ? next.state?.job?.id ?? null : null;
    const jobIssued = jobAfter != null && (jobAfter !== jobBefore || ev.kind === 'referee' || row.status === 'paused');
    const current = g$.game.get(row.message_id);
    const refereeId = current.referee_id;
    // 일을 보내지 않을 까닭(판정 한도·심판 허용 꺼짐·심판이 채널을 나감): 있으면 game.judge 없이 잠깐 뒤 마감에서 멈춰요. soft 일은 보내지만 않아요.
    const held = jobIssued && refereeId ? jobBlocked(current, { ...ctx, ...next }) : null;
    if (jobIssued) claims.delete(row.message_id);
    // soft 일(마피아 진행 멘트)은 기다리지 않아요: 심판 Mac 이 꺼져 있어도 단계 마감을 당기지 않아요(진행자가 없어도 게임은 서버 시간표대로).
    const offline = jobIssued && !next.state.job.soft && (held || (macOnline && refereeId && !macOnline(refereeId)));
    let deadline = ended || status === 'paused' ? null : offline ? isoAfter(REFEREE_OFF_GRACE_MS)
      : next.deadlineMs ? isoAfter(next.deadlineMs) : next.keepDeadline ? row.deadline_at : null;
    // 멈춘 판을 다시 진행하는데 마감이 없으면(멈춘 동안은 마감이 없음) 지금 단계의 길이로 다시 걸어요.
    if (resumed && !deadline) deadline = isoAfter(mod.turnMsOf?.({ type: row.type, phase: next.phase, state: next.state, config: ctx.config }) || mod.turnMs || JUDGE_MS);
    g$.save.run(status, next.phase, JSON.stringify(next.state), ev.kind === 'start' ? JSON.stringify(ctx.players) : null,
      row.turn_seq + (windowChanged ? 1 : 0), deadline, salt, ended ? JSON.stringify(next.result) : row.result,
      ev.kind === 'start' ? at : null, ended ? at : row.ended_at, row.message_id);
    if (canonicalChanged(ctx.hidden, next.hidden) || ev.kind === 'start') g$.saveHidden.run(next.hidden == null ? null : JSON.stringify(next.hidden), ev.kind === 'start' && ctx.hidden != null ? JSON.stringify(ctx.hidden) : null, row.message_id);
    for (const [uid, slots] of Object.entries(next.secrets || {})) {
      for (const [slot, value] of Object.entries(slots || {})) g$.putSecret.run(row.message_id, Number(uid), String(slot), JSON.stringify(value), at);
    }
    if (ended || status === 'paused') claims.delete(row.message_id);
    // 공개 상태가 그대로면(마피아 밤 행동) 모두에게 알리지 않고, 비밀 칸이 바뀐 사람에게만 내 몫을 보내요.
    const quiet = !ended && status === row.status && samePublic(publicBefore, gameOut(g$.game.get(row.message_id)));
    announce(row.message_id, { waitingBefore, quiet, privateTo: quiet ? Object.keys(next.secrets || {}).map(Number) : null });
    // 심판에게 "판정할 일이 있어요"(입력은 GET …/job 으로만 받아요. 이벤트에는 번호와 종류만)
    if (jobIssued && refereeId && !held) notifyJudge(current, next.state.job);
    return g$.game.get(row.message_id);
  }

  // ── 만들기(postMessage 가 글을 넣기 전에 checkCreate, 넣은 뒤 insert)

  /** meta.game 을 확인하고 넣을 계획을 돌려줘요. 서버는 글자를 모르니 번호·설정만 봐요. */
  function checkCreate(room, user, raw, { members }) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new HttpError(400, 'bad_game', 'errors.bad_game_2');
    const mod = gameModule(raw.type);
    if (!mod) throw new HttpError(400, 'bad_game', 'errors.bad_game_3');
    if (isDm(room) && !mod.dmOk) throw new HttpError(400, 'game_not_in_dm', 'errors.game_not_in_dm');
    const configError = problemError(400, 'bad_game', (tr) => mod.configProblem(raw.config, tr));
    if (configError) throw configError;
    if (g$.liveInRoom.get(room.id).n >= GAMES_PER_ROOM) throw new HttpError(409, 'too_many_games', 'errors.too_many_games', undefined, { gamesPerRoom: GAMES_PER_ROOM });
    const byId = new Map(members.map((m) => [m.user_id, m]));
    let players = null;
    // 참가자를 정해 동의 없이 바로 시작하는 것은 바로 결정 게임만(주사위·제비뽑기·돌림판). 그 밖은 모집 카드로 올려 각자 [참가]해요.
    if (raw.players !== undefined && !mod.directStart && !mod.autoStart) throw new HttpError(400, 'bad_game', 'errors.bad_game_4', undefined, { name: mod.name, type: mod.type });
    // 바로 시작하는 혼자 게임(돌림판): 참가자를 정하지 않으면 올린 사람이 돌리는 사람이에요. 앱이 보탠 salt 는 아래에서 확인해요.
    if (mod.autoStart && raw.players === undefined) raw = { ...raw, players: [user.id] };
    if (raw.players !== undefined) {
      if (!Array.isArray(raw.players) || !raw.players.every((id) => Number.isSafeInteger(id) && id > 0)) throw new HttpError(400, 'bad_game', 'errors.bad_game_5');
      players = [...new Set(raw.players)];
      if (players.length < mod.minPlayers || players.length > mod.maxPlayers) throw new HttpError(400, 'bad_game', 'errors.bad_game_6', undefined, { name: mod.name, type: mod.type, minPlayers: mod.minPlayers, maxPlayers: mod.maxPlayers });
      if (players.some((id) => byId.get(id)?.user_status !== 'active')) throw new HttpError(400, 'bad_game', 'errors.bad_game_7', undefined, { room });
      if (typeof raw.salt !== 'string' || !SALT_RE.test(raw.salt)) throw new HttpError(400, 'bad_salt', 'errors.bad_salt');
    }
    // 지정한 상대(오목 config.opponent): 이 채널의 활성 구성원이고 올린 사람이 아니어야 해요. 그 사람만 참가할 수 있어요(join).
    for (const id of mod.invitees?.(mod.cleanConfig(raw.config)) || []) {
      if (id === user.id) throw new HttpError(400, 'bad_game', 'errors.bad_game_8');
      if (byId.get(id)?.user_status !== 'active') throw new HttpError(400, 'bad_game', 'errors.bad_game_9', undefined, { room });
    }
    let referee = null;
    if (raw.referee !== undefined && raw.referee !== null) {
      if (mod.referee === 'none') throw new HttpError(400, 'bad_game', 'errors.bad_game_10', undefined, { name: mod.name, type: mod.type });
      referee = refereeOf(raw.referee, user.id, byId, room);
    } else if (mod.referee === 'required') throw new HttpError(400, 'bad_game', 'errors.bad_game_11');
    // 심판을 고를 수 있는 종류(라이어·마피아): 심판(진행자) AI 가 있는지와 그 주인을 서버가 설정에 적어요(앱이 보낸 값은 쓰지 않아요).
    // 규칙 모듈은 config.ai 일 때만 심판 일을 내고, 라이어는 지목된 사람이 심판 주인이면 AI 판정을 부르지 않아요(config.referee).
    const config = mod.referee === 'optional' ? mod.cleanConfig({ ...(raw.config || {}), ai: !!referee, referee: referee?.userId ?? null }) : mod.cleanConfig(raw.config);
    // 바로 시작: 앱이 salt 를 만들기 전에 받은 씨앗 약속(commit)으로 만들어요. 서버가 salt 를 보고 씨앗을 고를 수 없게 약속을 먼저 줘요.
    const seed = players ? takePledge(raw.commit, user.id, room.id) : null;
    return { mod, type: mod.type, config, players, salt: players ? raw.salt : null, referee, seed };
  }
  /**
   * 씨앗 약속을 꺼내요(한 번만, 올린 사람·방이 같고 만료 전).
   * 약속 번호를 아예 보내지 않은 요청(약속을 받지 않는 옛 앱)은 409 bad_commit 으로 새 버전을 안내해요.
   * 번호는 왔지만 쓸 수 없으면(만료·서버 재시작으로 사라짐·이미 씀·남의 약속) 409 commit_expired: 새 앱은 약속을 새로 받아 한 번 저절로 다시 해요.
   */
  function takePledge(id, userId, roomId) {
    prunePledges();
    if (typeof id !== 'string') throw new HttpError(409, 'bad_commit', 'errors.bad_commit');
    const p = COMMIT_RE.test(id) ? pledges.get(id) : null;
    if (!p || p.userId !== userId || p.roomId !== roomId) throw new HttpError(409, 'commit_expired', 'errors.commit_expired');
    pledges.delete(id);
    return p.seed;
  }
  function prunePledges() {
    const t = Date.now();
    for (const [k, p] of pledges) if (p.until <= t) pledges.delete(k);
  }
  // 심판: 이 방의 활성 구성원의 봇(그 방에서 봇이 쉬지 않음). 남의 봇은 그 사람이 이 대화에서 "다른 사람이 내 봇 부르기"를 켰을 때만(기본 켜짐).
  function refereeOf(id, selfId, byId, room) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'bad_game', 'errors.bad_game_12');
    const m = byId.get(id);
    if (!m || m.user_status !== 'active' || !m.ai || m.ai === 'none') throw new HttpError(409, 'referee_unavailable', 'errors.referee_unavailable');
    if (id !== selfId && !refereeAllowed(m)) throw new HttpError(409, 'referee_off', 'errors.referee_off', undefined, { room });
    return { userId: id, ai: m.ai };
  }
  function notifyJudge(row, job) {
    afterCommit(() => sendTo(row.referee_id, { type: 'event', roomId: row.room_id, event: 'game.judge',
      data: { gameId: row.message_id, roomId: row.room_id, jobId: job.id, task: job.task } }));
  }

  function requiredAuthors(row, ctx) {
    const hiddenBy = ctx.hidden ? g$.hiddenBy.get(row.message_id)?.user_id : null;
    const ids = gameAuthors({ ...ctx, type: row.type, createdBy: row.created_by, hiddenBy });
    if (!ids || !row.referee_id) return null;
    if (ctx.state.job.task.startsWith('make_')) {
      const card = q.message.get(row.message_id);
      if (!card || card.deleted) return null;
      if (card.author_is_ai) {
        // Activity cards are separate messages from the reply containing botRequestBy.
        const receipt = g$.activity.get(row.message_id, row.created_by, row.room_id);
        const activity = /^ai-activity-(\d+)-(\d+)-(\d+)$/.exec(receipt?.client_id);
        if (!activity || Number(activity[3]) !== row.created_by || !Number.isSafeInteger(Number(activity[1]))) return null;
        const source = q.message.get(Number(activity[1]));
        const mentions = parse(source?.meta, {})?.aiMentions;
        if (!source || source.room_id !== row.room_id || source.deleted || source.body_rev !== Number(activity[2])
            || !Array.isArray(mentions) || !mentions.includes(row.created_by)) return null;
        ids.push(source.author_id);
      }
    }
    return [...new Set([row.referee_id, ...ids])];
  }

  function consentingAuthors(row, ctx) {
    const ids = requiredAuthors(row, ctx);
    return ids?.every((id) => gameAllowed(row.room_id, row.referee_ai, id)) ? ids : null;
  }

  function onGameConsent(userId, roomId, provider, allowed) {
    for (const row of g$.liveOfRoom.all(roomId)) {
      if (row.referee_ai !== provider || row.status === 'open') continue;
      const ctx = ctxOf(row);
      const job = ctx.state.job;
      if (!job) continue;
      const ids = requiredAuthors(row, ctx);
      if (!ids?.includes(userId) || !ids.every((id) => id === userId || gameAllowed(roomId, provider, id))) continue;
      g$.bump.run(row.message_id);
      announce(row.message_id, { privateTo: [] });
      if (!allowed) claims.delete(row.message_id);
      else if (!HELD_PAUSES.includes(ctx.state.pause?.reason) && !jobBlocked(row, ctx)) notifyJudge(row, job);
    }
  }

  function jobBlocked(row, ctx = ctxOf(row), authors = consentingAuthors(row, ctx)) {
    const job = ctx.state.job;
    const ref = row.referee_id;
    if (!job || !ref) return null;
    const member = q.member.get(row.room_id, ref);
    if (!member) return { gone: true };
    if (appointedBy(row) !== ref && !refereeAllowed(member)) return { denied: true };
    if (!authors) return { consent: true };
    if (g$.runOf.get(row.message_id, job.id, ref)) return null;
    const over = overLimit(ref, row.message_id);
    return over ? { over } : null;
  }
  /** 마감 사건에 남길 까닭(규칙 모듈 pauseFor) */
  const heldData = (b) => (b?.over ? { overLimit: b.over } : b?.denied ? { refereeDenied: true } : b?.gone ? { refereeGone: true } : null);
  // row: 게임 줄(그 방의 종류로 "이 채널"/"이 다이렉트 메시지", 방을 못 찾으면 종류 없는 말)
  const heldError = (b, row) => (b.consent ? new HttpError(409, 'consent_required', 'errors.game_consent_required')
    : b.over ? new HttpError(409, 'judge_limit', 'errors.judge_limit')
    : b.denied ? new HttpError(409, 'referee_off', 'errors.referee_off_2', undefined, { room: q.room.get(row.room_id) }) : new HttpError(409, 'referee_gone', 'errors.referee_gone', undefined, { room: q.room.get(row.room_id) }));
  /** 지금 심판을 그 자리에 정한 사람: 마지막 [심판 바꾸기]를 한 사람, 없으면 판을 연 사람 */
  const appointedBy = (row) => g$.lastReferee.get(row.message_id)?.user_id ?? row.created_by;
  /**
   * 남이 정한 심판을 받는지: 그 대화의 "다른 사람이 내 봇 부르기"(기본 켜짐). member 는 심판 주인의 구성원 줄(user_id·bot_others).
   * 대화 값 → 설정 bot.others → 봇 설정이 없는 옛 사용자는 gameReferee.allow 차례로 읽어요.
   */
  function refereeAllowed(member) {
    const setting = (key) => parse(q.userSetting.get(member.user_id, key)?.value, null);
    return botOthersOf(member.bot_others, setting('bot'), setting('gameReferee')) !== 'off';
  }
  /** 판정 상한을 넘었는지: 이 게임에서 이 사람의 판정·출제 수. 넘었으면 { per: 'game', max }(시간당 한도는 없음) */
  function overLimit(userId, gameId) {
    if (g$.judgedGame.get(gameId, userId).n >= JUDGE_GAME_MAX) return { per: 'game', max: JUDGE_GAME_MAX };
    return null;
  }
  /** 글을 넣은 뒤(같은 트랜잭션): 게임 줄을 만들고, 참가자를 정해 둔 게임이면 바로 시작해요. */
  function insert(messageId, room, user, plan) {
    const seed = plan.seed || crypto.randomBytes(32).toString('hex');
    g$.insert.run(messageId, room.id, plan.type, user.id, plan.referee?.userId ?? null, plan.referee?.ai ?? null, JSON.stringify(plan.config), seedHashOf(seed), seed, now());
    // 모집 게임은 연 사람이 첫 참가자예요("모집 중 1/10"). 따로 [참가]를 누르지 않아도 모이면 바로 [시작]할 수 있어요(빠지려면 [나가기]).
    if (!plan.players) {
      g$.addPlayer.run(messageId, user.id, messageId, now());
      // 모집 상태에서 저절로 할 일(구슬 경주 30분 취소, 30분 동안 아무 일이 없으면 취소)의 타이머를 걸어요.
      afterCommit(() => { const r = g$.game.get(messageId); if (r) schedule(messageId, waitAt(r)); });
      return;
    }
    for (const id of plan.players) g$.addPlayer.run(messageId, id, messageId, now());
    commit(g$.game.get(messageId), { kind: 'start' }, { salt: plan.salt });
  }

  // ── 글을 지우면 게임도 취소(씨앗 공개)
  function onMessageDeleted(messageId) {
    const row = g$.game.get(messageId);
    if (!row || !live(row)) return;
    cancelRow(row);
  }
  /** 취소(씨앗 공개). reason: 저절로 취소한 까닭('idle'), 사람이 취소하면 없음 */
  function cancelRow(row, reason = null) {
    g$.save.run('cancelled', row.phase, row.state, null, row.turn_seq + 1, null, null, row.result, null, now(), row.message_id);
    if (reason) g$.setCancelReason.run(reason, row.message_id);
    claims.delete(row.message_id);
    announce(row.message_id);
  }
  /** 구성원이 채널에서 빠지면(나가기·공간에서 빠짐, server.js removeMember): 모집·진행·멈춤 판에서 나감으로, 심판이면 기다리던 일을 멈춤으로 */
  function onMemberRemoved(roomId, userId) {
    for (const r of g$.liveOfRoom.all(roomId)) {
      let row = r;
      if (playersOf(row.message_id).includes(userId)) {
        // 모집 판은 [나가기]와 같아요(연 사람이 빠지면 남은 첫 참가자가 맡아요, gameHost). 진행·멈춤 판은 규칙 모듈의 onLeave.
        if (row.status === 'open') {
          g$.dropPlayer.run(row.message_id, userId);
          g$.bump.run(row.message_id);
          announce(row.message_id);
        } else row = commit(row, { kind: 'leave', userId }, { userId });
      }
      // 심판이 빠짐: 기다리던 심판 일이 있으면 바로 멈춰요(다른 단계면 다음 일을 낼 때 'gone' 으로 멈춰요).
      const job = row.status === 'running' && row.referee_id === userId ? parse(row.state, {})?.job : null;
      if (job && !job.soft) commit(row, { kind: 'deadline', data: { refereeGone: true } }, { data: { refereeGone: true } });
    }
  }
  /** 방을 지우기 전에(server.js deleteRoom): 그 방 게임의 타이머·맡기를 메모리에서 지워요 */
  function onRoomDeleted(roomId) {
    for (const { message_id: id } of g$.idsOfRoom.all(roomId)) {
      clearTimeout(timers.get(id));
      timers.delete(id);
      claims.delete(id);
    }
  }

  // ── 경로
  function gameFor(req, id, gid, { write = true } = {}) {
    const user = auth(req);
    const roomId = Number(id);
    const room = visibleRoom(roomId, user.id);
    const member = requireMember(roomId, user.id);
    if (write) requireWritable(roomId);
    const row = g$.game.get(Number(gid));
    const msg = row && q.message.get(row.message_id);
    if (!row || row.room_id !== roomId || !msg || !canRead(msg, user.id)) throw new HttpError(404, 'no_game', 'errors.no_game');
    if (write && msg.deleted) throw new HttpError(409, 'deleted', 'errors.deleted_3');
    return { user, room, member, row, mod: gameModule(row.type), msg };
  }
  function checkMoveRate(userId) {
    if (!rateLimit) return;
    const t = Date.now();
    // 오래된 사람 줄은 잠깐마다 지워요(행동한 적 있는 사람이 메모리에 쌓이지 않게)
    if (t - movesSweptAt > MOVE_RATE.ms) {
      movesSweptAt = t;
      for (const [id, list] of moveTimes) if (!list.length || t - list[list.length - 1] >= MOVE_RATE.ms) moveTimes.delete(id);
    }
    const list = (moveTimes.get(userId) || []).filter((x) => t - x < MOVE_RATE.ms);
    if (list.length >= MOVE_RATE.count) throw new HttpError(429, 'too_fast', 'errors.too_fast_18');
    list.push(t);
    moveTimes.set(userId, list);
  }
  const reply = (gameId, userId) => {
    const row = g$.game.get(gameId);
    return { game: gameOut(row, undefined, { withLog: true }), mine: mineOf(row, userId) };
  };
  const canControl = (row, userId) => row.created_by === userId || row.referee_id === userId;

  const routes = (R) => [
    R('GET', '/api/rooms/(\\d+)/games', (req, b, [id], url) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      const before = Number(url?.searchParams?.get('before')) || Number.MAX_SAFE_INTEGER;
      const limit = Math.min(Math.max(Number(url?.searchParams?.get('limit')) || 20, 1), LIST_LIMIT);
      const rows = g$.list.all(roomId, before, limit + 1);
      const visible = rows.slice(0, limit).filter((r) => canRead(q.message.get(r.message_id), user.id));
      return { games: visible.map((r) => gameOut(r)), hasMore: rows.length > limit };
    }),
    R('GET', '/api/rooms/(\\d+)/games/(\\d+)', (req, b, [id, gid]) => {
      const { user, row } = gameFor(req, id, gid, { write: false });
      return reply(row.message_id, user.id);
    }),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/join', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      if (row.status !== 'open') throw new HttpError(409, 'game_started', 'errors.game_started');
      const players = playersOf(row.message_id);
      if (!players.includes(user.id)) {
        if (players.length >= mod.maxPlayers) throw new HttpError(409, 'game_full', 'errors.game_full', undefined, { maxPlayers: mod.maxPlayers });
        const invited = mod.invitees?.(parse(row.config, {})) || [];
        if (invited.length && !invited.includes(user.id)) throw new HttpError(403, 'not_invited', 'errors.not_invited');
        // 정원이 차면 바로 시작하는 종류(오목): 마지막으로 들어온 사람의 앱이 salt 를 보태요(씨앗 해시는 이미 약속됨).
        const full = mod.startWhenFull && players.length + 1 >= mod.maxPlayers;
        if (full && (typeof b?.salt !== 'string' || !SALT_RE.test(b.salt))) throw new HttpError(400, 'bad_salt', 'errors.bad_salt_2');
        g$.addPlayer.run(row.message_id, user.id, row.message_id, now());
        // 모집 뒤 저절로 시작하는 종류(가위바위보 15초): 마지막으로 들어온 사람의 앱이 보탠 salt 를 시작 때 써요(씨앗 해시는 이미 약속됨).
        if (mod.openAutoStartMs && typeof b?.salt === 'string' && SALT_RE.test(b.salt)) g$.setSalt.run(b.salt, row.message_id);
        if (full) commit(g$.game.get(row.message_id), { kind: 'start' }, { salt: b.salt });
        else {
          g$.bump.run(row.message_id);
          announce(row.message_id);
        }
      }
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/leave', (req, b, [id, gid]) => tx(() => {
      const { user, row } = gameFor(req, id, gid);
      const playing = playersOf(row.message_id).includes(user.id);
      if (!playing) throw new HttpError(409, 'not_player', 'errors.not_player');
      if (row.status === 'open') {
        g$.dropPlayer.run(row.message_id, user.id);
        g$.bump.run(row.message_id);
        announce(row.message_id);
      } else if (row.status === 'running' || row.status === 'paused') commit(row, { kind: 'leave', userId: user.id }, { userId: user.id });
      else throw new HttpError(409, 'game_over', 'errors.game_over');
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/start', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      if (row.status !== 'open') throw new HttpError(409, 'game_started', 'errors.game_started');
      // 시작은 모집을 맡은 사람(연 사람, 빠졌으면 남은 첫 참가자)과 심판 주인(화면 [시작]과 같은 규칙, games/index.mjs canStartGame)
      if (!canStartGame(gameOut(row), user.id)) throw new HttpError(403, 'not_game_owner', 'errors.not_game_owner');
      if (typeof b?.salt !== 'string' || !SALT_RE.test(b.salt)) throw new HttpError(400, 'bad_salt', 'errors.bad_salt_3');
      const n = playersOf(row.message_id).length;
      if (n < mod.minPlayers) throw new HttpError(409, 'not_enough_players', 'errors.not_enough_players', undefined, { minPlayers: mod.minPlayers });
      commit(row, { kind: 'start' }, { salt: b.salt });
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/move', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      const clientId = typeof b?.clientId === 'string' && CLIENT_ID_RE.test(b.clientId) ? b.clientId : null;
      // 같은 clientId 로 다시 보내면(연결이 끊겨 다시 보냄) 한 번만 둔 것으로 보고 지금 상태를 돌려줘요.
      if (clientId && g$.moveByClient.get(row.message_id, user.id, clientId)) return { ...reply(row.message_id, user.id), repeated: true };
      checkMoveRate(user.id);
      if (row.status !== 'running') throw (row.status === 'open' ? new HttpError(409, 'game_not_started', 'errors.game_not_started') : new HttpError(409, 'game_over', 'errors.game_over_2'));
      if (!Number.isSafeInteger(b?.turnSeq) || b.turnSeq !== row.turn_seq) throw new HttpError(409, 'stale_turn', 'errors.stale_turn', { game: gameOut(row) });
      if (row.deadline_at && Date.parse(row.deadline_at) <= Date.now()) throw new HttpError(409, 'deadline_passed', 'errors.deadline_passed', { game: gameOut(row) });
      const move = { kind: typeof b?.kind === 'string' ? b.kind.slice(0, 32) : '', ...(b?.data !== undefined ? { data: b.data } : {}) };
      if (JSON.stringify(move).length > 2000) throw new HttpError(400, 'bad_move', 'errors.bad_move');
      const cur = ctxOf(row);
      const moveError = problemError(409, 'bad_move', (tr) => mod.moveProblem(cur, move, user.id, tr));
      if (moveError) throw moveError;
      commit(row, { kind: 'move', move, userId: user.id }, { userId: user.id, data: move, clientId });
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/cancel', (req, b, [id, gid]) => tx(() => {
      const { user, room, row } = gameFor(req, id, gid);
      if (row.created_by !== user.id && room.created_by !== user.id) throw new HttpError(403, 'not_game_owner', 'errors.not_game_owner_2', undefined, { room });
      if (!live(row)) throw new HttpError(409, 'game_over', 'errors.game_over_3');
      lockedRun(row);
      cancelRow(row);
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/end', (req, b, [id, gid]) => tx(() => {
      const { user, row } = gameFor(req, id, gid);
      // 멈춘 판의 [여기서 끝내기]는 참가자도 할 수 있어요(심판 Mac 이 꺼져 만든 사람만 기다리지 않게).
      const pausedPlayer = row.status === 'paused' && playersOf(row.message_id).includes(user.id);
      if (!canControl(row, user.id) && !pausedPlayer) throw new HttpError(403, 'not_game_owner', 'errors.not_game_owner_3');
      if (row.status !== 'running' && row.status !== 'paused') throw new HttpError(409, 'game_over', 'errors.game_over_4');
      lockedRun(row);
      commit(row, { kind: 'end' }, { userId: user.id });
      return reply(row.message_id, user.id);
    })),
    // ── AI 심판(5단계)
    R('GET', '/api/rooms/(\\d+)/games/(\\d+)/job', (req, b, [id, gid]) => {
      const { user, row, mod } = gameFor(req, id, gid, { write: false });
      if (row.referee_id !== user.id) throw new HttpError(403, 'not_referee', 'errors.not_referee');
      const ctx = ctxOf(row);
      // 보내지 않을 일(판정 한도·심판 허용 꺼짐·심판이 채널을 나감)은 심판 Mac 에도 주지 않아요(밀린 일 찾기·다시 연결·서버 재시작으로 돌지 않게, DB 기준).
      const pending = live(row) && row.status !== 'open' && ctx.state?.job;
      const authors = pending && consentingAuthors(row, ctx);
      const job = pending && !HELD_PAUSES.includes(ctx.state.pause?.reason) && !jobBlocked(row, ctx, authors) ? pending : null;
      // selfAppointed: 심판 본인이 이 자리에 자기 AI 를 정함(판을 연 사람 등). Mac 은 심판 허용이 꺼져 있어도 이때는 AI 를 돌려요.
      return { gameAuthors: job ? authors : [], consentRequired: !!pending && !authors,
        job: job ? { id: job.id, task: job.task, input: mod.jobInput?.(ctx) ?? null } : null, status: row.status, ai: row.referee_ai || null, selfAppointed: appointedBy(row) === user.id };
    }),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/judge', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      refereeJob(row, user, b);
      const held = jobBlocked(row);
      if (held) throw heldError(held, row);
      const ev = { kind: 'verdict', job: b.job, verdict: b.verdict, data: b.data ?? null };
      if (!mod.verdictProblem) throw new HttpError(409, 'bad_verdict', 'errors.bad_verdict_3');
      const cur = ctxOf(row);
      const verdictError = problemError(409, 'bad_verdict', (tr) => mod.verdictProblem(cur, ev, tr));
      if (verdictError) throw verdictError;
      commit(row, ev, { userId: user.id, data: { job: b.job, verdict: b.verdict, data: b.data ?? null } });
      return { game: gameOut(g$.game.get(row.message_id)) };
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/hidden', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      refereeJob(row, user, b);
      const held = jobBlocked(row);
      if (held) throw heldError(held, row);
      if (!mod.hiddenProblem) throw new HttpError(409, 'bad_hidden', 'errors.bad_hidden');
      const cur = ctxOf(row);
      const hiddenError = problemError(409, 'bad_hidden', (tr) => mod.hiddenProblem(cur, b.data, tr));
      if (hiddenError) throw hiddenError;
      // 출제 내용은 수 기록(game_moves)에 남겨 끝난 뒤 다시 계산에 써요. 끝나기 전에는 밖으로 나가지 않아요(moves 는 끝·취소 뒤에만).
      commit(row, { kind: 'hidden', job: b.job, data: b.data }, { userId: user.id, data: { job: b.job, data: b.data } });
      // 응답에도 출제 내용을 싣지 않아요(심판 Mac 주인 화면·기록에 남지 않게): 공개 상태만.
      return { game: gameOut(g$.game.get(row.message_id)) };
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/referee', (req, b, [id, gid]) => tx(() => {
      const { user, room, row, mod } = gameFor(req, id, gid);
      pausedControl(row, user);
      const byId = new Map(q.members.all(room.id).map((m) => [m.user_id, m]));
      const ref = refereeOf(b?.userId, user.id, byId, room);
      // 숨김 출제 게임(퀴즈·초성·스무고개): 정답이 새 심판의 Mac 으로 가므로 참가자의 AI 는 고를 수 없어요(처음부터 주인이 참가하는 판은 그대로).
      if (mod.hiddenByReferee && playersOf(row.message_id).includes(ref.userId)) throw new HttpError(409, 'referee_is_player', 'errors.referee_is_player');
      g$.setReferee.run(ref.userId, ref.ai, row.message_id);
      commit(g$.game.get(row.message_id), { kind: 'referee' }, { userId: user.id, data: { userId: ref.userId } });
      return reply(row.message_id, user.id);
    })),
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/human', (req, b, [id, gid]) => tx(() => {
      const { user, row, mod } = gameFor(req, id, gid);
      pausedControl(row, user);
      if (!mod.humanProblem) throw new HttpError(409, 'no_human', 'errors.no_human');
      const cur = ctxOf(row);
      const humanError = problemError(409, 'no_human', (tr) => mod.humanProblem(cur, tr));
      if (humanError) throw humanError;
      commit(row, { kind: 'human' }, { userId: user.id });
      return reply(row.message_id, user.id);
    })),
    // 심판 Mac 이 일을 맡아요: 한 주인의 Mac 이 여러 대여도 한 대만 AI 를 돌려요(arch.md 4.3). release 면 놓아요(실패·그만둠).
    R('POST', '/api/rooms/(\\d+)/games/(\\d+)/judge-claim', (req, b, [id, gid]) => {
      const { user, row } = gameFor(req, id, gid);
      refereeJob(row, user, b);
      const device = typeof b?.device === 'string' ? b.device.slice(0, 80) : '';
      if (!device) throw new HttpError(400, 'bad_claim', 'errors.bad_claim');
      const cur = claims.get(row.message_id);
      const mine = cur && cur.jobId === b.job && cur.device === device;
      if (b.release === true) {
        if (mine) claims.delete(row.message_id);
        return { ok: true };
      }
      // 한도·심판 허용·채널 구성원을 DB 기준으로 다시 봐요(서버를 다시 켜도 같음). 이미 맡은 일은 한도로 막지 않아요.
      const held = jobBlocked(row);
      if (held) throw heldError(held, row);
      if (cur && cur.jobId === b.job && cur.device !== device && cur.until > Date.now()) throw new HttpError(409, 'job_claimed', 'errors.job_claimed');
      pruneClaims();
      claims.set(row.message_id, { jobId: b.job, device, until: Date.now() + JUDGE_MS });
      // 맡은 일 = AI 를 돌리는 일: 판정 상한에 여기서 세요(판정을 보내지 않고 놓아도 셈). 같은 일을 다시 맡으면 한 번만.
      // 남이 정한 심판이면 심판 주인의 봇 사용 기록에도 남겨요(kind 'referee', 부른 사람 = 심판을 정한 사람).
      if (g$.addRun.run(row.message_id, b.job, user.id, now()).changes && appointedBy(row) !== user.id) recordBotCalls?.(row.room_id, appointedBy(row), row.message_id, [user.id], 'referee');
      return { ok: true };
    }),
    // 바로 시작하는 게임의 씨앗 약속: 앱이 salt 를 만들기 전에 받아요(arch.md 3.2, 서버가 salt 를 보고 씨앗을 고를 수 없게)
    R('POST', '/api/rooms/(\\d+)/games/commit', (req, b, [id]) => {
      const user = auth(req);
      const roomId = Number(id);
      visibleRoom(roomId, user.id);
      requireMember(roomId, user.id);
      requireWritable(roomId);
      prunePledges();
      if ([...pledges.values()].filter((p) => p.userId === user.id).length >= COMMIT_PER_USER) throw new HttpError(429, 'too_fast', 'errors.too_fast_19');
      const seed = crypto.randomBytes(32).toString('hex');
      const commit = crypto.randomBytes(16).toString('hex');
      const until = Date.now() + COMMIT_MS;
      pledges.set(commit, { seed, userId: user.id, roomId, until });
      return { commit, seedHash: seedHashOf(seed), expiresAt: new Date(until).toISOString() };
    }),
    R('GET', '/api/me/games/jobs', (req) => ({ jobs: jobsFor(auth(req).id) })),
    R('GET', '/api/games/clock', (req) => { auth(req); return { now: Date.now() }; }),
  ];
  // 심판의 판정·출제: 이 게임의 심판이고, 진행·멈춤 중이고, 지금 기다리는 일 번호와 같아야 해요.
  function refereeJob(row, user, b) {
    if (row.referee_id !== user.id) throw new HttpError(403, 'not_referee', 'errors.not_referee_2');
    if (row.status !== 'running' && row.status !== 'paused') throw new HttpError(409, 'game_over', 'errors.game_over_5');
    if (!Number.isSafeInteger(b?.job)) throw new HttpError(400, 'bad_verdict', 'errors.bad_verdict');
    if (JSON.stringify(b).length > JUDGE_BODY_MAX) throw new HttpError(400, 'bad_verdict', 'errors.bad_verdict_2');
    if (b.provider !== undefined && b.provider !== row.referee_ai) throw heldError({ consent: true }, row);
    const job = parse(row.state, {})?.job;
    if (!job || job.id !== b.job) throw new HttpError(409, 'stale_job', 'errors.stale_job');
    // 다른 Mac 이 맡은 일이면 받지 않아요(device 를 붙인 판정·출제만 견줘요. 옛 앱은 device 없이 보내요).
    const claim = claims.get(row.message_id);
    if (typeof b.device === 'string' && claim && claim.jobId === b.job && claim.device !== b.device.slice(0, 80) && claim.until > Date.now()) throw new HttpError(409, 'job_claimed', 'errors.job_claimed');
  }
  // 멈춘 판의 [심판 바꾸기]·[사람끼리 판정]: 참가자나 만든 사람만
  function pausedControl(row, user) {
    if (row.status !== 'paused') throw new HttpError(409, 'not_paused', 'errors.not_paused');
    if (row.created_by !== user.id && !playersOf(row.message_id).includes(user.id)) throw new HttpError(403, 'not_player', 'errors.not_player_2');
  }
  function jobsFor(userId) {
    const out = [];
    for (const row of g$.myJudging.all(userId)) {
      const st = parse(row.state, {});
      const job = st?.job;
      if (!job || HELD_PAUSES.includes(st.pause?.reason) || jobBlocked(row)) continue;
      try { visibleRoom(row.room_id, userId); } catch { continue; }
      out.push({ roomId: row.room_id, gameId: row.message_id, jobId: job.id, task: job.task, status: row.status });
    }
    return out;
  }

  // 시작하면 결과가 이미 정해지는 종류(구슬 경주)는 출발 뒤 취소·여기서 끝내기를 막아요(글을 지우면 카드와 함께 사라져요).
  function lockedRun(row) {
    if (gameModule(row.type)?.lockedRun && row.status === 'running') throw new HttpError(409, 'game_started', 'errors.game_started_2');
  }

  function turnsFor(userId) {
    const out = [];
    for (const row of g$.myRunning.all(userId)) {
      const msg = q.message.get(row.message_id);
      try { visibleRoom(row.room_id, userId); } catch { continue; }
      if (!msg || !canRead(msg, userId)) continue;
      const game = gameOut(row);
      if (game.waiting.includes(userId)) out.push(game);
    }
    return out;
  }

  // ── 마감 타이머: 메모리에 게임마다 하나. 서버를 켤 때 deadline_at 이 있는 진행 중 게임을 다시 걸어요(재시작에도 이어짐).
  function schedule(gameId, at) {
    clearTimeout(timers.get(gameId));
    timers.delete(gameId);
    if (!at) return;
    const delay = Math.min(Math.max(Date.parse(at) - Date.now(), 0), TIMER_MAX);
    const timer = setTimeout(() => fire(gameId), delay);
    timer.unref?.();
    timers.set(gameId, timer);
  }
  function fire(gameId) {
    timers.delete(gameId);
    try {
      tx(() => {
        const row = g$.game.get(gameId);
        if (row?.status === 'open') { fireOpen(row); return; }
        if (row?.status === 'paused') { fireIdle(row); return; }
        if (!row || row.status !== 'running' || !row.deadline_at) return;
        // 크게 미룬 타이머(24일 넘음)는 다시 걸어요.
        if (Date.parse(row.deadline_at) > Date.now() + 5) { afterCommit(() => schedule(gameId, row.deadline_at)); return; }
        // 심판 일이 남은 마감이면 그때 심판 Mac 이 꺼져 있었는지 수 기록에 남겨요(멈춤 안내 "Mac 꺼짐", 다시 계산도 같은 값).
        // 일을 보내지 않을 까닭(판정 한도·심판 허용 꺼짐·심판이 나감)이 있으면 그 까닭을 남겨요(DB 기준이라 서버를 다시 켜도 같아요).
        const job = parse(row.state, {})?.job;
        const held = job && !job.soft ? heldData(jobBlocked(row)) : null;
        const data = held || (job && !job.soft && row.referee_id && macOnline && !macOnline(row.referee_id) ? { refereeOff: true } : null);
        commit(row, { kind: 'deadline', data }, { data });
      });
    } catch (e) {
      logLine('error', 'game_deadline_failed', { game: gameId, err: errInfo(e) });
    }
  }
  // 모집 상태의 저절로 할 일: 때가 되면 취소(구슬 경주) 또는 시작(가위바위보), 30분 동안 아무 일이 없으면 취소. 아직이면 다시 걸어요.
  function fireOpen(row) {
    const due = openDue(row);
    if (due && Date.parse(due.at) <= Date.now() + 5) {
      if (due.kind === 'cancel') { cancelRow(row, 'idle'); return; }
      // 시작: 마지막 참가자의 salt(없으면 서버가 만든 값)
      const salt = row.salt && SALT_RE.test(row.salt) ? row.salt : crypto.randomBytes(16).toString('hex');
      commit(row, { kind: 'start' }, { salt });
      return;
    }
    fireIdle(row);
  }
  // 모집·멈춤 상태로 30분 동안 아무 일이 없으면 저절로 취소(씨앗 공개, 카드에 까닭). 아직이면 다시 걸어요.
  function fireIdle(row) {
    const at = idleAt(row);
    if (at && Date.parse(at) <= Date.now() + 5) { cancelRow(row, 'idle'); return; }
    afterCommit(() => schedule(row.message_id, waitAt(row)));
  }
  /** 모집·멈춤 상태의 저절로 취소 시각(마지막으로 무슨 일이 있었던 때 + 30분) */
  function idleAt(row) {
    if (row.status !== 'open' && row.status !== 'paused') return null;
    const at = Date.parse(g$.lastActive.get(row.message_id)?.at || row.created_at);
    return new Date((Number.isFinite(at) ? at : Date.now()) + IDLE_MS).toISOString();
  }
  /** 다음에 타이머를 걸 시각: 진행 중이면 마감, 모집이면 저절로 할 일과 30분 취소 가운데 먼저, 멈춤이면 30분 취소 */
  function waitAt(row) {
    if (row.status === 'running') return row.deadline_at || null;
    if (row.status !== 'open' && row.status !== 'paused') return null;
    return [row.status === 'open' ? openDue(row)?.at : null, idleAt(row)].filter(Boolean).sort()[0] ?? null;
  }
  function pruneClaims() {
    const t = Date.now();
    for (const [k, c] of claims) if (c.until <= t) claims.delete(k);
  }
  function restoreTimers() {
    for (const r of g$.deadlines.all()) schedule(r.message_id, r.deadline_at);
    for (const r of g$.waitingRows.all()) schedule(r.message_id, waitAt(r));
  }
  function close() {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    claims.clear();
    pledges.clear();
    moveTimes.clear();
  }
  /** 시험용: 메모리에 든 것의 크기(취소·끝·방 삭제 뒤 쌓이지 않는지 봄) */
  const memoryStats = () => ({ claims: claims.size, timers: timers.size, moveTimes: moveTimes.size, pledges: pledges.size });

  /**
   * 게임 카드 스레드에 쓸 수 있는지(server.js 글 올리기가 불러요). 문제가 있으면 오류 사전 키(errors.game_thread_closed…, HttpError 가 요청의 언어로 풀어요), 없으면 null.
   * 마피아 진행 중: 낮 토론은 살아 있는 참가자만(쓰러진 사람·구경하는 사람은 읽기만), 밤에는 아무도 쓰지 않아요. 끝나면 누구나.
   */
  function threadProblem(rootId, userId) {
    const row = g$.game.get(rootId);
    if (!row || row.type !== 'mafia' || (row.status !== 'running' && row.status !== 'paused')) return null;
    const state = parse(row.state, {});
    if (!playersOf(row.message_id).includes(userId) || !(state.alive || []).includes(userId)) return 'errors.game_thread_closed';
    if (String(row.phase || '').startsWith('night-')) return 'errors.game_thread_closed_2';
    return null;
  }

  return { onGameConsent, checkCreate, insert, outsFor, onMessageDeleted, onMemberRemoved, onRoomDeleted, routes, restoreTimers, close, gameOut, refereeAllowed, turnsFor, jobsFor, threadProblem, memoryStats };
}
