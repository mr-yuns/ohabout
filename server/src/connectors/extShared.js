// GitLab·Jira 연결(connectors/gitlab.js·jira.js, 서비스 봇 설계안 9절 PR 10)이 함께 쓰는 받기·내보내기 조각.
// GitHub(github.js)는 9단계 그대로 두고, 두 사람 단위 연결이 같은 일을 두 번 짜지 않게 여기 모았어요.
//   readBody·send·refuse     받기 주소의 본문 읽기(크기 한도, 읽은 조각은 0 으로 지움)와 JSON 답
//   createDeliveries         전달 번호·본문 지문 24시간 중복 거르기 + 최근 전달 20개(svc_ext_deliveries: 이벤트·결과 코드만)
//   createWaitNotes          부르기로 시작한 실행의 "기다려요" 답 글(4.4 "Mac이 꺼져 있을 때", svc_ext_calls): 1분 넘게 기다리면 달고, 시작·만료·멈춤에 고쳐 쓰고,
//                            결과 답은 그 글을 고쳐 써요(reply 가 waitPostOf 로 물어봄)
//   reachable                지금도 닿는 곳만 골라요(제목을 보이기 전에. 바깥이 늦으면 오래 기다리지 않아요)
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

// 본문 읽기(max 를 넘으면 null). 넘어도 연결을 끊지 않아 refuseTooLarge 가 413 을 보낼 수 있어요
export { readHookBody as readBody } from '../svcTriggers.js';
export function send(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
export const refuse = (res, status, code, message) => send(res, status, { error: { code, message } });

export const HOOK_RESEND_MAX = 3; // 웹훅을 고치는 사이 고른 것이나 비밀값이 또 바뀌면 지금 값으로 다시 보내는 횟수
/** 바깥 서비스가 그 일을 거절했는지(토큰이 끊겼거나, 권한이 없거나, 보이지 않음) */
export const refusedBy = (e) => [401, 403, 404].includes(e?.status);
/**
 * 바깥에 만든 우리 웹훅을 모두 지워요: 적어 둔 번호(hookId)의 것과, 만든 답을 잃어 번호를 모르는 것(find 가 받는 주소로 찾은 것).
 *   lost: 번호를 모르지만 만들어졌을 수 있음 · free(): 지워도 되는지. 하나마다 바로 앞에서 봐요 · erased(id): 지운 바로 뒤
 * → 남은 것(남았을 수 있는 것)의 번호들. 번호를 모르면 '?'
 */
export async function eraseHooks({ hookId = '', lost = false, find, erase, free = () => true, erased = async () => {} }) {
  let found = null;
  try { found = await find(); } catch (e) {
    // 보지도 못하는 토큰이면 지울 수도 없어요. 이때의 404 는 웹훅이 없다는 뜻이 아니에요
    if (refusedBy(e) || e?.down || e?.status === 409) return hookId ? [hookId] : lost ? ['?'] : [];
  }
  const left = !found && !hookId && lost ? ['?'] : [];
  for (const id of new Set([hookId, ...(found || [])].filter(Boolean))) {
    if (!free()) break; // 그사이 다른 봇이 골랐으면 남은 것은 그쪽이 이어 써요
    try { await erase(id); } catch (e) { if (e?.status !== 404) { left.push(id); continue; } }
    await erased(id);
  }
  return left;
}

export const REACH_WAIT_MS = 3000; // 제목을 보이기 전에 권한을 다시 묻는 답을 기다리는 시간
/**
 * names 가운데 지금도 닿는 곳만. 바깥이 늦으면 REACH_WAIT_MS 까지만 기다리고 그때까지 확인한 것만 돌려줘요(모르면 보이지 않는 쪽).
 *   check(name) → true 면 닿음 · late(): 늦게라도 닿는다고 나와 다시 그릴 것이 있을 때
 */
export async function reachable(names, check, late = () => {}, waitMs = REACH_WAIT_MS) {
  const ok = new Set();
  const all = Promise.all(names.map(async (name) => { if (await check(name).catch(() => false) === true) ok.add(name); }));
  let timer;
  await Promise.race([all, new Promise((r) => { timer = setTimeout(r, waitMs); })]);
  clearTimeout(timer);
  const out = new Set(ok);
  void all.then(() => { if (ok.size > out.size) late(); });
  return out;
}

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
    throw keyedError('errors.ext_unreachable', { label }, { status: 502, down: ac.signal.aborted ? 'slow' : 'net' });
  } finally { clearTimeout(timer); }
}
/**
 * 뒤에서 하나씩 읽는 줄. 열쇠(연결·설치)마다 따로 서고, 부른 쪽은 기다리지 않아요. gapMs 간격으로 읽다가 한도(429)에 걸리면
 * 그 서비스가 말한 만큼(한 시간까지) 쉬었다 그 일부터 이어서 해요. 다른 실패는 그 일만 버려요. 같은 이름의 일은 줄에 한 번만 서요.
 * later(ms, fn): 공급자의 타이머(닫으면 지워짐) · track(promise): 하고 있는 일로 적기
 */
export function createReadLine({ gapMs, later, track }) {
  const lines = new Map(); // 열쇠 → { jobs: Map(이름 → { run, tries }), busy }
  let stopped = false;
  async function pump(key) {
    const line = lines.get(key);
    while (line.jobs.size && !stopped) {
      const [name, job] = line.jobs.entries().next().value;
      let wait = gapMs;
      try { await job.run(); line.jobs.delete(name); } catch (e) {
        job.tries += 1;
        if (e?.status === 429 && job.tries < 3) wait = Math.min(Math.max(Number(e.retryAfter) || 60, 1), 3600) * 1000;
        else line.jobs.delete(name);
      }
      if (wait && line.jobs.size && !stopped) return later(wait, () => pump(key));
    }
    lines.delete(key);
    return undefined;
  }
  return {
    add(key, name, run) {
      if (stopped) return;
      const line = lines.get(key) || { jobs: new Map() };
      if (!line.jobs.has(name)) line.jobs.set(name, { run, tries: 0 });
      if (!lines.has(key)) { lines.set(key, line); track(Promise.resolve().then(() => pump(key))); }
    },
    stop: () => { stopped = true; lines.clear(); },
  };
}
/** 열린 PR 을 채울 때 읽는 쪽 수(한 쪽 100개) */
export const PR_FILL_PAGES = 3;
/** 병합 가능한지 아직 모르는 채 채운 PR(svc_gh_pr_state.mergeable). 처음 알게 된 값은 바탕으로만 삼고 "충돌이 생겼다"고 알리지 않아요 */
export const MERGE_UNSEEN = -1;

/**
 * 연결을 확인하다 실패한 까닭(MA6b-12). 사람이 할 일이 서로 달라서 나눠요: 값을 고치기 · 주소를 고치기 · 잠시 기다리기.
 * refused: 토큰을 받지 않았다는 그 서비스의 글 · wrong: 주소를 고치라는 그 서비스의 글(주소를 묻지 않는 창이면 없음)
 */
export function checkFailKey(e, { refused, wrong = '' }) {
  if (e?.status === 401 || e?.status === 403) return refused;
  if (e?.status === 429) return 'errors.ext_busy';
  if (e?.down === 'slow') return 'errors.ext_slow';
  if (e?.down === 'net' || e?.status === 404 || (e?.status >= 300 && e?.status < 400)) return wrong || 'errors.ext_net';
  return 'errors.ext_down';
}

/** 외부 서비스가 답을 주지 않았는지(끊김·시간 초과·5xx): 쓴 것이 올라갔는지 알 수 없어요. 4xx 는 거절이라 올라가지 않았어요 */
export const unanswered = (e) => !(e?.status >= 400 && e.status < 500);
/**
 * 앞서 보낸 답 찾기: 답마다 그 실행의 링크가 들어 있어요. marks: 찾을 링크들(없으면 찾지 않음), list(): 원본의 글들(오래된 것부터),
 * mine(글): 봇·앱 계정이 쓴 글인지(남도 그 링크를 적을 수 있어요).
 * → 그 글 또는 null. 목록을 볼 수 없다고 거절하면 null(누른 사람이 정한 대로 써요), 답이 없으면 던져요(다음에 다시 찾아요).
 */
export async function sentBefore(marks, mine, list) {
  if (!marks?.length) return null;
  const rows = await list().catch((e) => { if (unanswered(e) || e.status === 429 || Number.isFinite(e.retryAfter)) throw e; return []; });
  const at = new RegExp(`(?:${marks.map((m) => m.replace(/[^\w\s]/g, '\\$&')).join('|')})(?!\\d)`);
  return (Array.isArray(rows) ? rows : []).find((r) => mine(r) && at.test(JSON.stringify(r))) || null;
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
