// GitLab·Jira 연결(connectors/gitlab.js·jira.js, 서비스 봇 설계안 9절 PR 10)이 함께 쓰는 받기·내보내기 조각.
// GitHub(github.js)는 9단계 그대로 두고, 두 사람 단위 연결이 같은 일을 두 번 짜지 않게 여기 모았어요.
//   readBody·send·refuse     받기 주소의 본문 읽기(크기 한도, 읽은 조각은 0 으로 지움)와 JSON 답
//   createDeliveries         전달 번호·본문 지문 24시간 중복 거르기 + 최근 전달 20개(svc_ext_deliveries: 이벤트·결과 코드만)
//   createWaitNotes          부르기로 시작한 실행의 "기다려요" 답 글(4.4 "Mac이 꺼져 있을 때", svc_ext_calls): 1분 넘게 기다리면 달고, 시작·만료·멈춤에 고쳐 쓰고,
//                            결과 답은 그 글을 고쳐 써요(reply 가 waitPostOf 로 물어봄)
//   apiFetch                 공급자 API 부르기(10초, 실패는 { status, retryAfter? } 를 단 오류. 본문은 싣지 않음: 비밀값이 섞일 수 있어서)
import { keyedError } from '../keyedError.mjs';
export const EXT_SEEN_MS = 24 * 3600e3;
export const EXT_WAIT_AFTER_MS = 60e3;
export const WAIT_TEXT = '주인 Mac이 꺼져 있어 기다려요(최대 24시간). 실행이 시작되면 이 글을 고쳐 쓸게요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const START_TEXT = '실행을 시작했어요. 끝나면 이 글에 결과를 적을게요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const EXPIRED_TEXT = '실행하지 못했어요. 주인 Mac이 24시간 동안 받지 않았어요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)
export const CANCELLED_TEXT = '실행이 멈췄어요.'; // hangul-ok: GitHub·GitLab·Slack·Jira 같은 외부 시스템으로 보내는 글(이슈 본문·답글·웹훅 응답)

export const HOOK_SECRET_SHOW_MS = 10 * 60e3; // 손으로 만들 웹훅의 받기 비밀값을 보여 주는 시간(처음 보여 줄 때·새로 만들 때부터)
/**
 * 받기 비밀값을 보여 줄지(설계안 6.3 "주인 화면에 한 번만", 보안 검토 14번): 처음 보여 줄 때 10분 창을 열고 그 뒤로는 가려요.
 * 다시 보려면 비밀값을 새로 만들어요(POST …/secret 가 새 창을 열어요). 처음이면 연결의 잠근 값에 보여 줬다고 적어요.
 */
export function revealHookSecret(x, conn, s) {
  if (!conn || !s?.hookSecret) return false;
  const t = x.clock();
  if (s.hookSecretShown) return (Number(s.hookSecretUntil) || 0) > t;
  x.connect.saveConnection({
    id: conn.id, scope: 'user', ownerId: conn.owner_id, provider: conn.provider, baseUrl: conn.base_url, extAccount: conn.ext_account, label: conn.label, state: conn.state, expiresAt: conn.expires_at,
    secret: { ...s, hookSecretShown: true, hookSecretUntil: t + HOOK_SECRET_SHOW_MS },
  });
  return true;
}
/** 연결을 다시 저장할 때 "보여 줬음"을 이어 가요(토큰만 바꿨다고 옛 비밀값을 다시 보여 주지 않게) */
export const shownOf = (prev) => (prev?.hookSecretShown ? { hookSecretShown: true, hookSecretUntil: prev.hookSecretUntil || 0 } : {});

export const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
export const json = (text, fallback) => { try { return JSON.parse(text); } catch { return fallback; } };
export const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());

/** 본문 읽기. max 를 넘으면 null(읽은 조각은 지움) */
export async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) { for (const b of chunks) b.fill(0); return null; }
    chunks.push(c);
  }
  const body = Buffer.concat(chunks);
  for (const b of chunks) b.fill(0);
  return body;
}
export function send(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
export const refuse = (res, status, code, message) => send(res, status, { error: { code, message } });

/**
 * 공급자 API 부르기. 실패는 { status, retryAfter? } 를 단 오류. 429·Retry-After 는 svcConnect 내보내기 줄이 기다렸다 다시 해요.
 * → 답 JSON(없으면 null)
 */
export async function apiFetch(fetchImpl, url, { method = 'GET', headers = {}, body, label = '', clock = Date.now } = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 10e3);
  timer.unref?.();
  try {
    const res = await fetchImpl(url, {
      method, signal: ac.signal, redirect: 'error',
      headers: { Accept: 'application/json', 'User-Agent': 'ohabout-room-server', ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const data = text ? json(text, null) : null;
    if (!res.ok) {
      const e = keyedError('errors.ext_status', { label, status: res.status }, { status: res.status });
      const ra = res.headers.get('retry-after');
      const reset = Number(res.headers.get('ratelimit-reset') || res.headers.get('x-ratelimit-reset'));
      if (ra !== null && Number.isFinite(Number(ra))) e.retryAfter = Number(ra);
      else if (res.status === 429 && reset) e.retryAfter = Math.max(1, reset - Math.floor(clock() / 1000));
      if (res.status === 429 && e.retryAfter === undefined) e.retryAfter = 1;
      throw e;
    }
    return data;
  } catch (e) {
    if (e?.status) throw e;
    throw keyedError('errors.ext_unreachable', { label }, { status: 502 });
  } finally { clearTimeout(timer); }
}

/**
 * 전달 번호·본문 지문 24시간 중복 거르기와 최근 전달(svc_ext_deliveries). 연결마다 따로예요(보안 검토 6번: 두 사람이 같은 프로젝트·사이트를
 * 각자 이으면 같은 이벤트가 연결마다 오는데, 연결을 보지 않으면 두 번째 연결의 전달이 "중복"으로 버려졌어요). 표의 열쇠가 (공급자, 전달 번호)라
 * 전달 번호 칸에는 `<연결>:<번호>` 로 적고, 목록에는 번호만 보여요.
 */
export function createDeliveries(db, provider) {
  const q = {
    seen: db.prepare('SELECT 1 FROM svc_ext_deliveries WHERE provider = ? AND connection_id = ? AND (delivery = ? OR body_hash = ?) AND at > ? LIMIT 1'),
    add: db.prepare('INSERT OR REPLACE INTO svc_ext_deliveries (provider, delivery, connection_id, body_hash, event, status, result, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    set: db.prepare('UPDATE svc_ext_deliveries SET result = ? WHERE provider = ? AND delivery = ?'),
    list: db.prepare('SELECT * FROM svc_ext_deliveries WHERE provider = ? AND connection_id = ? ORDER BY at DESC, rowid DESC LIMIT ?'),
    purge: db.prepare('DELETE FROM svc_ext_deliveries WHERE provider = ? AND at < ?'),
    dropConn: db.prepare('DELETE FROM svc_ext_deliveries WHERE provider = ? AND connection_id = ?'),
  };
  const key = (connId, delivery) => `${Number(connId) || 0}:${delivery}`;
  return {
    seen: (connId, delivery, hash, since) => !!q.seen.get(provider, connId, key(connId, delivery), hash, since),
    add: (delivery, connId, hash, event, status, result, at) => q.add.run(provider, key(connId, delivery), connId, hash, clip(event, 100), status, clip(result, 100), at),
    result: (connId, delivery, result) => q.set.run(clip(result || 'ok', 100), provider, key(connId, delivery)),
    list: (connId, n = 20) => q.list.all(provider, connId, n).map((d) => ({ id: String(d.delivery).replace(/^\d+:/, ''), event: d.event, status: d.status, result: d.result, at: iso(d.at) })),
    last: (connId) => q.list.get(provider, connId, 1) || null,
    purge: (before) => q.purge.run(provider, before),
    dropConn: (connId) => q.dropConn.run(provider, connId),
  };
}

/**
 * "기다려요" 답 글(4.4). post(conn, target, body) → 글 번호, edit(conn, target, 글 번호, body).
 * 부르기가 대기열에 들어가면 add(runId, …). sweep 이 실행 상태를 보고 글을 달거나 고쳐 써요. reply 는 waitPostOf(runId) 가 있으면 그 글을 고쳐 써요.
 */
export function createWaitNotes({ provider, waitAfterMs = EXT_WAIT_AFTER_MS, post, edit, connOf }) {
  let x = null;
  let q = null;
  const tasks = new Set();
  const track = (p) => { tasks.add(p); p.then(() => tasks.delete(p), () => tasks.delete(p)); return p; };
  function attach(ctx) {
    x = ctx;
    q = {
      add: ctx.db.prepare('INSERT OR REPLACE INTO svc_ext_calls (run_id, provider, bot_id, connection_id, target, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      get: ctx.db.prepare('SELECT * FROM svc_ext_calls WHERE run_id = ? AND provider = ?'),
      live: ctx.db.prepare("SELECT * FROM svc_ext_calls WHERE provider = ? AND state IN ('queued', 'waiting', 'started')"),
      set: ctx.db.prepare("UPDATE svc_ext_calls SET state = ?, wait_post = CASE WHEN ? = '' THEN wait_post ELSE ? END WHERE run_id = ?"),
      dropBot: ctx.db.prepare('DELETE FROM svc_ext_calls WHERE provider = ? AND bot_id = ?'),
      dropConn: ctx.db.prepare('DELETE FROM svc_ext_calls WHERE provider = ? AND connection_id = ?'),
      purge: ctx.db.prepare('DELETE FROM svc_ext_calls WHERE provider = ? AND created_at < ?'),
    };
  }
  const add = (runId, botId, connId, target) => q.add.run(runId, provider, botId, connId, JSON.stringify(target || {}), 'queued', x.clock());
  /** 결과 답을 쓸 때: 기다려요 글이 있으면 그 번호(고쳐 씀) */
  const waitPostOf = (runId) => (runId ? q.get.get(runId, provider)?.wait_post || '' : '');
  const ended = (runId) => { if (runId) q.set.run('ended', '', '', runId); };
  function sweep(t) {
    if (!q) return;
    q.purge.run(provider, t - 3 * 24 * 3600e3);
    for (const c of q.live.all(provider)) {
      const run = x.svc.s$.run.get(c.run_id);
      const conn = connOf(c.connection_id);
      if (!run || !conn) { q.set.run('ended', '', '', c.run_id); continue; }
      const target = json(c.target, {});
      const write = (state, body, create = false) => {
        q.set.run(state, '', '', c.run_id);
        track((async () => {
          if (create) {
            const id = await post(conn, target, body);
            if (id) { q.set.run(state, String(id), String(id), c.run_id); x.connect.recordPost(provider, String(id), c.bot_id, c.run_id, c.connection_id); }
          } else if (c.wait_post) {
            await edit(conn, target, c.wait_post, body);
          }
        })().catch(() => {}));
      };
      if (c.state === 'queued' && run.state === 'waiting_mac' && t - c.created_at >= waitAfterMs) write('waiting', WAIT_TEXT, true);
      else if (c.state === 'queued' && run.state !== 'waiting_mac') q.set.run('started', '', '', c.run_id);
      else if (c.state === 'waiting' && ['running', 'needs_owner'].includes(run.state)) write('started', START_TEXT);
      else if (['waiting', 'started'].includes(c.state) && run.state === 'failed' && run.error === 'expired') write('ended', EXPIRED_TEXT);
      else if (['waiting', 'started'].includes(c.state) && run.state === 'cancelled') write('ended', CANCELLED_TEXT);
      else if (c.state === 'started' && ['done', 'failed'].includes(run.state) && !c.wait_post) q.set.run('ended', '', '', c.run_id);
    }
  }
  return {
    attach, add, waitPostOf, ended, sweep,
    dropBot: (botId) => q?.dropBot.run(provider, botId), dropConn: (connId) => q?.dropConn.run(provider, connId),
    idle: async () => { while (tasks.size) await Promise.all([...tasks]); },
  };
}
