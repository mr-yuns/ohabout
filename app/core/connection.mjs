// 방 서버 연결: HTTP API 와 실시간 이벤트(WebSocket)를 맡습니다(방 핵심: Electron·Node 전용 API 를 쓰지 않음).
// Mac 은 메인 프로세스의 fetch·WebSocket 으로 보냅니다. 브라우저 화면에서 보내는 것이 아니라서 Origin 헤더가 실리지 않습니다
// (방 서버는 http(s):// 로 시작하는 Origin 이 실린 요청을 거절합니다). 폰 앱은 생성자에 fetch·WebSocket 을 넘길 수 있습니다
// (넘기지 않으면 그때그때 전역의 fetch·WebSocket 을 씁니다). 소켓 인증은 첫 메시지라서 브라우저 WebSocket 으로도 됩니다.
import { Emitter } from './events.mjs';
import { sameOrigin } from './apiPath.mjs';
import { getLocale, koT } from './i18n/index.mjs';

export class ApiError extends Error {
  // detail: 서버가 안내에 쓰라고 덧붙인 정보(예: 누가 언제 비밀번호를 재설정했는지)
  constructor(status, code, message, detail) {
    super(message);
    this.status = status;
    this.code = code;
    if (detail) this.detail = detail;
  }
}

/** 서버가 '그것은 없어요·볼 수 없어요'라고 답했는지(지워짐·나간 채널). 서버 오류·끊김과 갈라, 못 읽은 것을 '삭제됐어요'로 보이지 않게 할 때 써요. */
export const goneError = (e) => [403, 404, 410].includes(e?.status);

// 통신 판 번호: 방 서버가 이 앱이 무엇을 아는 앱인지 가리는 데 씁니다.
// 3: 종단간 암호화를 아는 앱(비밀번호 대신 로그인용 값으로 로그인, 공간·방 열쇠). 방 서버는 이보다 낮은 번호의 앱을 받지 않고 업데이트를 알립니다.
export const ROOM_PROTO = '3';

// 앱이 직접 쓰는 안내 오류: message 는 한국어 그대로(옛 호출자·기록), key 로 화면(Mac 창·폰)이 보는 사람의 언어로 그려요(core.api.*·core.conn.*).
const keyed = (status, code, key, detail) => Object.assign(new ApiError(status, code, koT(key), detail), { key });

// /api/health 응답이 ohabout 방 서버의 것인지 봅니다(서버는 product: 'ohabout' 을 줍니다).
export function isRoomServer(health) {
  return !!health && typeof health === 'object' && health.ok === true && health.product === 'ohabout';
}
// 자주 그대로 다시 받는 목록(GET): 서버가 준 ETag 와 본문을 기억했다가 If-None-Match 로 묻고, 바뀌지 않았으면(304) 기억한 본문을 씁니다(받는 양만 줄고 내용은 같음).
// ETag 를 주지 않는 옛 서버에는 묻지 않습니다(그래서 폰의 CORS 미리 묻기도 예전과 같음).
// '/api/spaces?members=0'·'/api/rooms?dmSpaces=1': 앱 화면의 공간·방 목록(설계 H2). 쪽을 모르는 옛 서버는 매개변수를 무시하고 예전 응답을 줘요.
// '/api/rooms?dmSpaces=1&limit=30&counts=1': 방 목록 첫 쪽(설계 H4c, lib/roomFeed.js). 사건마다 다시 받으니 바뀌지 않았으면 304 로 받아요.
const ETAG_PATHS = new Set(['/api/me/bookmarks', '/api/rooms', '/api/rooms?archived=1', '/api/rooms?dmSpaces=1', '/api/rooms?dmSpaces=1&limit=30&counts=1', '/api/spaces', '/api/spaces?members=0', '/api/keys', '/api/keys?people=0', '/api/my-threads/unread', '/api/my-threads?limit=30', '/api/my-turn']);
const RETRY_MAX_MS = 5000;
const PRESENCE_BATCH_MAX = 20000; // 접속 알림 묶음 하나에서 풀 사건 수(넘는 것은 버려요. 서버는 받는 사람과 함께 쓰는 사람만 담음)
// 다시 붙기 간격에 0.5~1.5배를 곱해 흩뜨립니다(서버를 다시 켤 때 십여 개 앱이 같은 순간에 몰려 붙지 않게). 흩뜨린 뒤에도 이 값을 넘지 않습니다.
const RETRY_CAP_MS = 7500;
export const jitter = (ms, random = Math.random) => Math.round(ms * (0.5 + random()));
// 조용히 끊긴 연결(닫힘 신호 없이 죽은 소켓) 알아채기: 방 서버가 /api/health 에 wsBeat 를 주면 박자(beatMs)마다 살펴요.
// - 지난 박자 안에 무엇이든 받았으면 살아 있으니 확인 신호를 보내지 않아요(받는 것이 많을 때 보내는 양을 줄임).
//   다만 PING_EVERY_MS 동안 한 번도 보내지 않았으면 보내요(확인 신호에 실린 자리 비움 값으로 서버가 놓친 presence 를 바로잡게).
// - 조용하면 { type: 'ping' } 을 보내고 서버는 { type: 'pong' } 으로 답해요. 확인 신호 두 번에 연달아 답이 없으면 그 소켓을 버리고 다시 붙어요
//   (한 번 늦은 답으로 끊지 않음). 마지막으로 받은 뒤 조용해진 것을 보는 데 박자 1~2번, 답 없는 확인 신호 두 번에 박자 2번이라
//   죽은 소켓을 알아채는 데 박자의 3~4배가 걸려요: Mac 5초 → 15~20초, 폰 7초 → 21~28초.
//   폰은 배터리를 아끼려고 박자를 길게 둬요(PHONE_BEAT_MS, 앱이 앞에 있을 때만 소켓이 열려 있음).
// - QUIET_MS 동안 아무것도 받지 못한 경우도 같아요(확인 신호를 보내지 못한 때의 안전장치).
const QUIET_MS = 60e3;
const BEAT_MS = 5e3;
export const PHONE_BEAT_MS = 7e3;
const PING_EVERY_MS = 30e3;
const MISSED_PONGS = 2;
// 오래 못 붙으면(서버가 오래 내려가 있음) 간격을 늘려 서버가 돌아온 순간 몰리지 않게 해요: 12번째 시도부터 약 15초, 24번째부터 약 30초.
// 창이 앞에 오거나(Mac) 끊긴 채로 사람이 앱을 만지면 다음 차례를 기다리지 않고 바로 붙어 보고(reconnectNow), 앱이 앞에 오거나(폰) 인터넷이 돌아와도 바로 붙어요(networkBack).
const LONG_FAILS = 12;
const LONG_WAIT_MS = 15e3;
const LONGER_FAILS = 24;
const LONGER_WAIT_MS = 30e3;
const HANDSHAKE_MS = 10000;
// 살아 있는지 바로 확인(checkAlive): 확인 신호를 보내고 이만큼 안에 아무것도 오지 않으면 죽은 소켓으로 보고 새로 붙어요.
export const CHECK_MS = 2500;
const NETWORK_BACK_GAP_MS = 3000; // 와이파이가 오락가락해 online 이 잇달아 와도 방금 새로 시작한 연결을 또 버리지 않게
// 끊긴 채로 앱을 계속 쓰는 사람: 처음 만졌을 때는 바로, 그래도 못 붙으면 만질 때마다가 아니라 마지막 시도에서 이만큼 지난 뒤에만 앞당겨요.
// 만졌다고 늘어난 간격(retry)을 처음으로 돌리지 않아요. 한동안(NOW_CALM_MS) 만지지 않다가 돌아오면 다시 바로예요.
const NOW_GAP_MS = [0, 5e3, 10e3, 20e3, 30e3];
const NOW_CALM_MS = 60e3;
// 내 계정의 연결이 너무 많아 막힌 동안(4408, 기다리는 시간은 앱이 정한 것) 창·앱이 앞에 오면: 안 쓰는 창을 닫고 온 것일 수 있어 한 번 바로 붙어 봐요. 창을 자꾸 오가도 이 사이를 둬요.
const FRONT_LIMITED_MS = 30e3;
// 붙어 있는데 읽기(GET)만 실패하면(서버 오류·시간 초과) 짧게 쉬었다가 두 번까지 스스로 다시 읽고, 그래도 안 되면 실패를 돌려줘요.
// 쉬는 시간에 0.5~1.5배를 곱해, 한꺼번에 실패한 여러 화면이 같은 순간에 다시 몰리지 않게 해요. 권한 없음·없는 자료(4xx)처럼 다시 해도 같은 것은 바로 돌려줘요.
// 보내기·만들기·지우기·승인(GET 이 아닌 것)은 두 번 될 수 있어 스스로 다시 하지 않아요.
const REREAD_MS = [600, 1500];
const REREAD_STATUS = new Set([500, 503, 504]); // 502 는 서버가 바깥 서비스(GitLab·Jira 등)의 답을 알리는 데 써서 다시 해도 같아요(앞단이 준 502 는 본문이 JSON 이 아니라 server_busy 로 옴)
const rest = (ms, signal) => new Promise((resolve) => {
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});
// 서버가 "지금은 받지 않아요"라고 닫은 경우에는 바로 다시 붙지 않고 간격을 늘려 가며 천천히 다시 붙습니다.
// - 4408: 같은 계정으로 열린 연결이 이미 너무 많음 → 1분, 2분, 4분, 길게는 5분 간격
// - 1013: 같은 접속 주소에서 인증 전 연결이 너무 많음 → 5초, 10초, 20초, 길게는 1분 간격
const TOO_MANY_WAIT_MS = 60e3;
const TOO_MANY_MAX_MS = 5 * 60e3;
const BUSY_WAIT_MS = 5e3;
const BUSY_MAX_MS = 60e3;
// 서버가 쉬운 말로 알려 주지 않은 오류 코드: 안내 문구는 사전 core.conn.code.<코드>
const CODE_MESSAGE = new Set(['upload_limited', 'too_many_pending', 'storage_full', 'file_too_large', 'too_fast', 'bad_content_type', 'cross_site', 'bad_host']);
// 서버가 준 글이 있으면 그대로(서버가 요청 언어로 씀), 없으면 코드의 안내나 fallbackKey 의 안내
const failure = (status, code, message, fallbackKey, detail) => (message && message !== code
  ? new ApiError(status, code, message, detail)
  : keyed(status, code, CODE_MESSAGE.has(code) ? `core.conn.code.${code}` : fallbackKey, detail));

export class Connection extends Emitter {
  constructor({ quietMs = QUIET_MS, beatMs = BEAT_MS, handshakeMs = HANDSHAKE_MS, random = Math.random, fetch: fetchImpl = null, WebSocket: socketImpl = null } = {}) {
    super();
    this.fetchImpl = fetchImpl;
    this.socketImpl = socketImpl;
    this.random = random;
    this.quietMs = quietMs;
    this.beatMs = beatMs;
    this.beatTimer = null;
    this.handshakeMs = handshakeMs;
    this.handshakeTimer = null;
    this.manualRetry = null;
    this.lastSeen = 0; // 이 소켓으로 마지막으로 무언가를 받은 시각
    this.serverUrl = '';
    this.token = '';
    this.device = ''; // 소켓 인증에 싣는 기기 이름(configure 로 정함)
    this.away = false; // 이 기기가 자리를 비웠는지(setAway 로 정함). 서버의 접속 표시에 쓰고, 다시 붙을 때 인증에 함께 실어요.
    this.ws = null;
    this.retry = 0;
    this.retryTimer = null;
    this.closedByUs = true;
    this.connected = false;
    this.everConnected = false; // 이 주소로 한 번이라도 붙었는지(끊겼을 때 안내 문구를 고르는 데 씁니다)
    this.connecting = false; // 소켓을 붙이기 전 서버 정보를 읽는 중
    this.connectAttempt = 0; // 오래 걸린 health 확인이 사용자가 누른 새 연결을 덮어쓰지 않게 합니다.
    this.health = null; // 마지막으로 읽은 /api/health (암호화 여부, 서버 경고 등)
    this.slow = 0; // 서버가 받지 않아(4408·1013) 천천히 다시 붙은 횟수
    this.limitedUntil = 0; // 이 시각까지는 "지금 다시 연결"도 기다립니다
    this.turnAt = 0; // 막혀서(4408) 정해 둔 다음 차례. 그 전에 먼저 붙어 본 것이 또 막혀도 이 차례를 지켜요(먼저 해 본 탓에 더 늦게 붙지 않게)
    this.checkTimer = null; // checkAlive 의 답을 기다리는 중
    this.networkBackAt = 0; // 마지막으로 인터넷이 돌아왔다고 새로 붙은 시각
    this.networkBackTimer = null; // 방금 시작한 연결을 조금 더 기다려 보는 중
    this.triedAt = 0; // 마지막으로 붙어 보기 시작한 시각
    this.nowTries = 0; // 사람이 만져서 앞당긴 횟수(붙으면 0)
    this.nowAt = 0; // 마지막으로 사람이 만졌다고 들은 시각
    // 실시간 연결의 지금 상태. 한 번도 붙지 못한 채 시작한 경우에도 화면이 "연결 안 됨"과 이유를 보여 줄 수 있게 합니다.
    //   status: idle(로그인 전·끊음) · connecting(붙는 중) · connected · waiting(못 붙어서 다시 붙기를 기다리는 중)
    //   reason: offline(서버에 닿지 않음) · closed(붙었다 끊김) · limited(같은 계정으로 너무 많이 열림) · busy(서버가 연결을 더 받지 못함)
    //           · unavailable(서버 앞단이 5xx 를 줌: 서버가 잠시 응답하지 않음)
    this.state = { status: 'idle', reason: '', retryAt: 0 };
    this.inflight = new Map(); // 지금 받는 중인 같은 GET(주소·토큰·언어·시간 제한·세대·경로)을 하나로 합침
    // 세대 번호: 쓰기 요청(보낼 때와 끝날 때)과 소켓으로 받은 알림마다 올려요. 같은 세대의 GET 끼리만 합쳐서,
    // 바뀐 뒤에 보낸 GET 이 바뀌기 전에 떠난 GET 의 답(옛 내용)을 받지 않게 해요(latestListRead 는 마지막 요청이 새 내용이라고 봐요).
    this.gen = 0;
    this.etags = new Map(); // ETAG_PATHS 의 마지막 응답: 키 → { etag, text }
  }

  // 주입받은 것이 없으면 부를 때의 전역 값을 씁니다(시험이 전역 fetch 를 바꿔 끼우는 경우도 따름).
  #fetch(url, init) {
    return (this.fetchImpl || globalThis.fetch)(url, init);
  }

  setState(status, reason = '', wait = 0) {
    const next = { status, reason, retryAt: wait ? Date.now() + wait : 0 };
    if (next.status === this.state.status && next.reason === this.state.reason && !wait) return;
    this.state = next;
    this.emit('state', next);
  }

  configure({ serverUrl, token, device }) {
    if (typeof device === 'string') this.device = device.slice(0, 60);
    if (serverUrl !== undefined) {
      const next = serverUrl.replace(/\/+$/, '');
      if (next !== this.serverUrl) this.everConnected = false;
      this.serverUrl = next;
    }
    if (token !== undefined) {
      if (token !== this.token) this.etags.clear();
      this.token = token;
    }
  }

  // cache: ETAG_PATHS 의 GET 이면 { etag, text } 칸(this.etags 의 값). 받아 둔 ETag 로 묻고, 304 면 받아 둔 본문을, 200 이면 새 ETag 와 본문을 적어요.
  async request(base, method, path, body, timeout, signal, token = this.token, retried = false, cache = null) {
    // 경로를 이어 붙인 주소가 방 서버가 아닌 다른 호스트를 가리키면(로그인 토큰이 엉뚱한 곳으로 가면) 보내지 않습니다.
    if (typeof path !== 'string' || !path.startsWith('/') || !sameOrigin(base, base + path)) throw keyed(0, 'bad_input', 'core.api.badPath');
    let res;
    const startedAt = Date.now();
    // 이 요청이 물은 ETag·본문을 따로 잡아 둬요: 겹친 다른 요청(다른 세대)이 같은 칸을 바꿔도 304 에는 내가 물은 판의 본문을 돌려줘요.
    // seq 는 보낸 차례: 먼저 보낸 요청의 200 이 나중에 와도, 더 늦게 보낸 요청이 이미 적은 칸을 옛 본문으로 덮지 않아요.
    const asked = cache ? { etag: cache.etag, text: cache.text } : null;
    const seq = cache ? (cache.sent = (cache.sent || 0) + 1) : 0;
    try {
      res = await this.#fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, 'Accept-Language': getLocale(), 'Content-Language': getLocale(), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(asked?.etag ? { 'If-None-Match': asked.etag } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout),
      });
    } catch (e) {
      if (e?.name === 'AbortError') throw e;
      // 쉬던 연결(keep-alive)을 다시 쓰는 순간 서버가 그 연결을 닫으면 브라우저가 요청(CORS 사전 확인 포함)을 다시 보내지 않고 실패로 끝내요
      // (폰에서 로그인 뒤 잠시 쉬었다 연 첫 채널이 "연결이 끊겨 있어요", 배포 전 확인 F). 읽기 요청(GET·HEAD)은 한 번만 바로 다시 보내요.
      // 다시 보내는 요청은 처음 정한 시간 안에서 남은 만큼만 기다려요(늦게 실패해도 모두 합쳐 timeout 을 넘지 않게). 남은 시간이 너무 짧으면 다시 보내지 않아요.
      const left = timeout - (Date.now() - startedAt);
      // 다시 보낼 때는 받아 둔 ETag 를 묻지 않아요(서버를 옛 판으로 되돌려 미리 묻기가 If-None-Match 를 받지 않는 경우에도 받게).
      if (cache && seq >= (cache.wrote || 0)) Object.assign(cache, { etag: '', text: '', wrote: seq });
      if (!retried && left >= 500 && e?.name !== 'TimeoutError' && !signal?.aborted && (method === 'GET' || method === 'HEAD')) return this.request(base, method, path, body, left, signal, token, true, cache);
      throw keyed(0, 'offline', this.everConnected ? 'core.conn.disconnected' : 'core.conn.unreachable');
    }
    if (res.status === 304 && asked?.text) {
      try { return JSON.parse(asked.text); } catch {}
    }
    let json = null;
    let cut = false;
    try {
      if (cache) {
        const text = await res.text();
        json = JSON.parse(text);
        const etag = res.ok ? res.headers?.get?.('etag') : null;
        if (seq >= (cache.wrote || 0)) Object.assign(cache, etag && json && typeof json === 'object' ? { etag, text, wrote: seq } : { etag: '', text: '', wrote: seq });
      } else {
        json = await res.json();
      }
    } catch (e) {
      cut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
    }
    // 응답을 받다가 시간이 넘었거나, 앞단(프록시)이 5xx 를 돌려준 경우: 주소 문제가 아니라 서버가 잠시 답하지 못하는 것입니다.
    if (cut || ((json === null || typeof json !== 'object') && res.status >= 500)) throw keyed(res.status, 'server_busy', 'core.conn.busy');
    // 방 서버가 아닌 곳(다른 웹 서버 등)이 답한 경우
    if (json === null || typeof json !== 'object') throw keyed(res.status, 'not_room_server', 'core.conn.notRoomServer');
    if (json.error?.code === 'update_required') this.emit('outdated'); // 서버가 이 판의 앱을 더 받지 않음: 화면이 업데이트할 곳을 보여 줘요
    if (!res.ok) {
      const error = failure(res.status, json.error?.code || 'not_room_server', json.error?.message, 'core.conn.notRoomServer', json.error?.detail);
      const retryAfter = res.status === 429 ? Number(res.headers?.get?.('retry-after')) : 0; // 다시 해도 되는 때(초)
      if (retryAfter > 0) error.retryAfter = retryAfter;
      throw error;
    }
    return json;
  }

  /** 읽기는 되는 상태인지: 붙어 있거나, 다른 기기의 연결이 많아 실시간 연결만 막힌(limited) 상태. */
  get readable() { return this.connected || this.state.reason === 'limited'; }

  // 읽기 한 번: 붙어 있는데 읽기만 실패하면 REREAD_MS 만큼 쉬었다가 스스로 다시 읽어요. 끊겨 있으면 바로 실패를 돌려줘요(다시 붙으면 화면이 스스로 다시 읽음, lib/appNotice.js).
  // 다시 읽기는 처음 정한 시간 안에서만 해요. 시간이 다 돼서 실패한 것은 한 번만, 처음 시간의 절반까지 더 기다려요.
  async #reread(send, { timeout, signal }) {
    const until = Date.now() + timeout;
    for (let tries = 0, left = timeout; ; tries += 1) {
      try {
        return await send(left, tries > 0);
      } catch (e) {
        const late = Date.now() >= until - 50;
        if (tries >= REREAD_MS.length || (late && tries) || signal?.aborted || !this.readable) throw e;
        if (!(['offline', 'server_busy'].includes(e?.code) || REREAD_STATUS.has(e?.status) || (e?.code === 'download_failed' && e.status >= 500))) throw e;
        await rest(jitter(REREAD_MS[tries], this.random), signal);
        left = late ? timeout / 2 : until - Date.now();
        if (left < 500 || signal?.aborted || !this.readable) throw e;
      }
    }
  }

  // token: 이 요청에만 쓰는 로그인 토큰
  // 같은 GET(주소·토큰·경로가 같고 signal 이 없음)이 이미 오가는 중이면 새로 보내지 않고 그 답을 함께 받아요(받는 쪽마다 따로 사본).
  // 합치는 것은 같은 세대(사이에 쓰기 요청·소켓 알림이 없음), 같은 언어(서버가 요청 언어로 글을 씀), 같은 시간 제한(부른 쪽마다 정한 만큼 기다림)일 때만이에요.
  api(method, path, body, { timeout = 20000, signal, token } = {}) {
    if (method !== 'GET' || body !== undefined || signal) {
      if (method === 'GET' || method === 'HEAD') return this.#reread((left, again) => this.request(this.serverUrl, method, path, body, left, signal, token, again), { timeout, signal });
      // 쓰기 요청: 보낼 때와 끝날 때 세대를 올려요(보내는 동안 떠난 GET 은 바뀌기 전 내용일 수 있어서 끝난 뒤의 GET 과 합치지 않음).
      this.gen++;
      const done = () => { this.gen++; };
      const sent = this.request(this.serverUrl, method, path, body, timeout, signal, token);
      sent.then(done, done);
      return sent;
    }
    const locale = getLocale();
    const base = `${this.serverUrl}\n${token ?? this.token}\n${locale}\n${path}`;
    const key = `${base}\n${timeout}\n${this.gen}`;
    const live = this.inflight.get(key);
    if (live) {
      live.followers++;
      return live.promise.then((json) => structuredClone(json));
    }
    let cache = null;
    if (ETAG_PATHS.has(path)) {
      cache = this.etags.get(base);
      if (!cache) this.etags.set(base, (cache = { etag: '', text: '' }));
    }
    const entry = { followers: 0, promise: null };
    entry.promise = this.#reread((left, again) => this.request(this.serverUrl, method, path, body, left, signal, token, again, cache), { timeout }).finally(() => {
      if (this.inflight.get(key) === entry) this.inflight.delete(key);
    });
    this.inflight.set(key, entry);
    // 함께 받는 쪽이 있으면 처음 부른 쪽도 사본을 받아요(한쪽이 고쳐도 다른 쪽의 답이 바뀌지 않게).
    return entry.promise.then((json) => (entry.followers ? structuredClone(json) : json));
  }

  // 첨부 파일 올리기: 본문은 앱이 파일마다 새 열쇠로 잠근 내용입니다. 이름과 종류는 보내지 않습니다(글 안에 잠가 넣습니다).
  // headers: 더 싣는 헤더(개선 요청 첨부의 이름 X-File-Name 등)
  async upload(path, bytes, headers = {}) {
    let res;
    try {
      res = await this.#fetch(this.serverUrl + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'Accept-Language': getLocale(), 'Content-Language': getLocale(), Authorization: `Bearer ${this.token}`, ...headers },
        body: bytes,
        signal: AbortSignal.timeout(5 * 60e3),
      });
    } catch {
      throw keyed(0, 'offline', 'core.conn.uploadOffline');
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) throw failure(res.status, json?.error?.code || 'upload_failed', json?.error?.message, 'core.conn.uploadFailed');
    return json;
  }

  // 개선 요청 첨부(평문: 서버 관리자가 읽는 이미지·동영상). 주소가 /api/feedback/<번호>/files 로 고정돼 있어 방 첨부 주소로는 보낼 수 없습니다.
  feedbackUpload(feedbackId, bytes, name) {
    return this.upload(`/api/feedback/${feedbackId}/files`, bytes, { 'X-File-Name': encodeURIComponent(name) });
  }
  feedbackDownload(feedbackId, fileId) {
    return this.download(`/api/feedback/${feedbackId}/files/${fileId}`);
  }

  // 폰이 내 Mac 에 넘긴 에이전트 첨부(잠긴 바이트, docs/remote-ai.md '서버로 보내기'). 주소가 /api/me/drops 로 고정된 전용 통로이고,
  // 푸는 열쇠는 원격 메시지(내 공개 열쇠로 잠김)에만 있어요. 받은 뒤 지우기는 api('DELETE', …)로.
  // max: 받을 잠긴 바이트의 상한(폰이 알린 크기 + 28). 서버가 알린 길이가 넘거나 없으면 본문을 읽지 않고 끊어요(서버를 믿지 않아도 메모리를 채우지 못하게)
  dropDownload(id, max) {
    if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) return Promise.reject(keyed(400, 'bad_request', 'core.conn.downloadFailed'));
    return this.#reread((left) => this.#download(`/api/me/drops/${id}`, left, max), { timeout: 5 * 60e3 });
  }

  // 첨부 파일 받기(잠긴 채로). 읽기라서 붙어 있는데 실패하면 스스로 다시 받아요.
  download(path) {
    return this.#reread((left) => this.#download(path, left), { timeout: 5 * 60e3 }); // 다시 받기까지 모두 합쳐 정한 시간 안에서
  }

  async #download(path, timeout, max = 0) {
    let res;
    try {
      res = await this.#fetch(this.serverUrl + path, { headers: { 'Accept-Language': getLocale(), 'Content-Language': getLocale(), Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(timeout) });
    } catch {
      throw keyed(0, 'offline', 'core.conn.downloadOffline');
    }
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      throw json?.error?.message ? new ApiError(res.status, json.error.code || 'download_failed', json.error.message) : keyed(res.status, json?.error?.code || 'download_failed', 'core.conn.downloadFailed');
    }
    if (max && !(Number(res.headers.get('content-length')) <= max)) {
      try { await res.body?.cancel(); } catch { /* 이미 닫힘 */ }
      throw keyed(413, 'too_big', 'core.conn.downloadFailed');
    }
    // 받은 것은 잠긴 바이트입니다. messageId: 이 파일이 붙은 글(그 글을 풀어야 파일의 열쇠·이름·종류를 압니다).
    return { bytes: new Uint8Array(await res.arrayBuffer()), messageId: Number(res.headers.get('x-message-id')) || null };
  }

  // 주소가 방 서버인지 확인합니다(저장하기 전에).
  async probe(url) {
    let r;
    try {
      r = await this.request(url.replace(/\/+$/, ''), 'GET', '/api/health', undefined, 6000);
    } catch (e) {
      // 지금 서버에 붙어 본 적이 있어도, 새 주소를 확인하는 것이므로 "연결이 끊겨 있어요"가 아니라 이 주소에 닿지 않는다고 알립니다.
      if (e.code === 'offline') throw keyed(0, 'offline', 'core.conn.probeOffline');
      throw e;
    }
    if (!isRoomServer(r)) throw keyed(0, 'not_room_server', 'core.conn.notRoomServer');
    return true;
  }

  // 소켓 인증 방식: 새 서버(/api/health 의 wsAuth 가 "message")에는 토큰 없이 /ws 로 붙은 뒤 첫 메시지로 토큰을 보냅니다
  // (주소에 토큰이 실리면 서버·프록시의 접속 기록에 남습니다). 그 표시가 없는 옛 서버(0.3.0 까지)에는 예전처럼 주소에 실어 붙습니다.
  async connect(manual = false) {
    this.closedByUs = false;
    clearTimeout(this.retryTimer);
    if (!this.token || this.ws || this.connecting) return;
    this.connecting = true;
    this.triedAt = Date.now();
    const attempt = ++this.connectAttempt;
    // 다른 기기의 연결이 많아 막힌 동안(limited)은 읽기가 되니, 붙어 보는 동안에도 그 상태를 그대로 둬요(결과가 나올 때만 바뀜: 화면이 끊김과 막힘을 오가며 깜빡이지 않게).
    if (this.state.reason !== 'limited' && (manual || this.state.status !== 'waiting')) this.setState('connecting', manual ? 'manual' : '');
    let byMessage = false;
    try {
      const health = await this.request(this.serverUrl, 'GET', '/api/health', undefined, 6000, undefined, this.token, true); // 한 번 시도에 한 번만 물어요(못 닿으면 다음 차례가 곧 옴)
      if (attempt !== this.connectAttempt) return;
      this.health = health;
      byMessage = health?.wsAuth === 'message';
    } catch (e) {
      if (attempt !== this.connectAttempt) return;
      this.connecting = false;
      // 서버 앞단(프록시)이 5xx 를 주거나 답하다 끊긴 것(server_busy)은 네트워크 문제가 아니라 서버가 잠시 답하지 못하는 것이라 따로 알립니다.
      if (!this.closedByUs) this.setState('waiting', e?.code === 'server_busy' || e?.status >= 500 ? 'unavailable' : 'offline', this.scheduleRetry());
      return;
    }
    if (attempt !== this.connectAttempt) return;
    this.connecting = false;
    if (this.closedByUs || !this.token || this.ws) return;
    const base = this.serverUrl.replace(/^http/, 'ws') + '/ws'; // http → ws, https → wss
    const url = byMessage ? base : `${base}?token=${encodeURIComponent(this.token)}&proto=${ROOM_PROTO}`;
    let ws;
    try {
      ws = new (this.socketImpl || globalThis.WebSocket)(url);
    } catch {
      this.setState('waiting', 'offline', this.scheduleRetry());
      return;
    }
    this.ws = ws;
    this.handshakeTimer = setTimeout(() => {
      if (this.ws !== ws || this.connected) return;
      this.ws = null;
      ws.close();
      this.setState('waiting', 'timeout', this.scheduleRetry());
    }, this.handshakeMs);
    this.handshakeTimer.unref?.();
    const ready = () => {
      if (this.ws !== ws || this.connected) return;
      clearTimeout(this.handshakeTimer);
      this.retry = 0;
      this.nowTries = 0;
      this.slow = 0;
      this.limitedUntil = 0;
      this.turnAt = 0;
      this.connected = true;
      this.everConnected = true;
      this.watch(ws);
      try { this.emit('status', 'connected'); } catch (err) { this.emit('handlerError', err, 'connected'); }
      this.setState('connected');
    };
    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      if (!byMessage) return ready();
      // 첫 메시지는 꼭 인증이어야 합니다. 서버가 받아들이면 hello 가 오고, 그때부터 연결된 것으로 봅니다.
      // device: 기기 이름(서버의 기기 목록과 폰에 보이는 내 Mac 이름). 정하지 않았으면 싣지 않습니다.
      // presenceBatch: 접속 알림을 묶음(presence.batch)으로 받아요(설계 H3b). 모르는 옛 서버는 이 칸을 무시하고 예전처럼 하나씩 보내요.
      ws.send(JSON.stringify({ type: 'auth', token: this.token, proto: ROOM_PROTO, ...(this.device ? { device: this.device } : {}), ...(this.away ? { away: true } : {}), presenceBatch: true }));
    });
    ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (this.ws !== ws) return; // 버린 소켓(restart)에서 늦게 온 것은 받지 않습니다.
      this.lastSeen = Date.now();
      if (byMessage && !this.connected) {
        if (msg?.type !== 'hello') return;
        ready();
      }
      if (msg?.type === 'pong') return; // 살아 있는지 확인하는 답: 화면에 넘기지 않습니다.
      this.gen++; // 알림 뒤에 다시 읽는 GET 이 알림 전에 떠난 GET 과 합쳐지지 않게
      // 받는 쪽이 처리하다 던져도 소켓의 다음 메시지 처리가 멈추거나 메인 프로세스의 처리하지 못한 예외가 되지 않게 합니다.
      // 접속 알림 묶음은 여기서 풀어 예전 presence 사건 하나씩으로 넘겨요(받는 쪽은 그대로, 설계 H3b).
      const list = msg?.type === 'presence.batch' ? (Array.isArray(msg.items) ? msg.items.slice(0, PRESENCE_BATCH_MAX) : []).filter((x) => x && typeof x === 'object')
        .map((x) => ({ ...x, type: 'presence' })) : [msg];
      for (const one of list) {
        try { this.emit('message', one); } catch (err) { this.emit('handlerError', err, one?.type || one?.event || ''); }
      }
    });
    ws.addEventListener('close', (e) => {
      if (this.ws !== ws) return;
      clearTimeout(this.handshakeTimer);
      this.ws = null;
      clearInterval(this.beatTimer);
      const was = this.connected;
      this.connected = false;
      if (was) this.emit('status', 'disconnected');
      // 서버가 이 판의 앱을 더 받지 않음: 로그인이 끝난 것이 아니에요. 저장된 로그인은 그대로 두고(업데이트하면 이어서 씀) 알리기만 해요.
      const outdated = e.code === 4401 && e.reason === 'update_required';
      if (outdated) this.emit('outdated');
      if (e.code === 4401 && !outdated) {
        this.setState('idle', 'unauthorized');
        this.emit('unauthorized', e.reason || 'expired');
        return;
      }
      // 4400(auth_timeout·bad_handshake)은 첫 메시지 인증이 늦었거나 순서가 틀린 경우입니다. 로그인은 그대로이므로 아래에서 평소처럼 다시 붙습니다.
      if (outdated || e.code === 4408 || e.code === 1013) {
        // 4408: 같은 계정으로 다른 기기·창에서 이미 너무 많이 열려 있어, 서버가 새로 붙은 이 연결을 받지 않았습니다(hello 없이 닫힘).
        // 1013: 같은 접속 주소에서 인증 전 연결이 너무 많습니다. 업데이트가 필요한 것(outdated)도 함께 셋 다 바로 다시 붙지 않고 간격을 늘려 가며 천천히 다시 붙습니다.
        const many = e.code === 4408;
        const slow = many || outdated;
        // 정해 둔 차례(turnAt)보다 먼저 붙어 본 것(창·앱이 앞에 옴, 당겨 새로 읽음)이 막히면 간격을 늘리지 않고 그 차례까지 남은 만큼만 기다려요. 접속 주소가 막힌 것(1013)의 기다림이 더 길면 그만큼 기다려요.
        const left = this.turnAt - Date.now();
        const own = Math.min(slow ? TOO_MANY_MAX_MS : BUSY_MAX_MS, jitter((slow ? TOO_MANY_WAIT_MS : BUSY_WAIT_MS) * 2 ** this.slow, this.random));
        const wait = left <= 0 ? own : slow ? left : Math.max(left, own);
        if (left <= 0) { this.slow += 1; if (slow) this.turnAt = Date.now() + wait; }
        if (!outdated) this.limitedUntil = Date.now() + wait; // 업데이트가 필요한 것은 [다시 확인]으로 바로 다시 해 볼 수 있어요
        this.setState('waiting', outdated ? 'outdated' : many ? 'limited' : 'busy', wait);
        if (many) this.emit('limited', e.reason || 'too_many_connections', wait);
        if (!this.closedByUs) {
          clearTimeout(this.retryTimer);
          this.retryTimer = setTimeout(() => this.connect(), wait);
        }
        return;
      }
      // 붙었다가 끊긴 것(closed)과 처음부터 못 붙은 것(offline)을 나눠 알립니다.
      if (!this.closedByUs) this.setState('waiting', was ? 'closed' : 'offline', this.scheduleRetry());
    });
    ws.addEventListener('error', () => {});
  }

  scheduleRetry() {
    clearTimeout(this.retryTimer);
    const step = this.retry++;
    const delay = step >= LONGER_FAILS ? jitter(LONGER_WAIT_MS, this.random) : step >= LONG_FAILS ? jitter(LONG_WAIT_MS, this.random)
      : Math.min(RETRY_CAP_MS, jitter(Math.min(RETRY_MAX_MS, 500 * 2 ** step), this.random));
    this.retryTimer = setTimeout(() => this.connect(), delay);
    return delay;
  }

  // 붙어 있는 동안 주기적으로 살아 있는지 확인합니다(위 QUIET_MS·BEAT_MS 설명).
  watch(ws) {
    clearInterval(this.beatTimer);
    this.lastSeen = Date.now();
    if (!this.health?.wsBeat) return; // 답(pong)을 주지 않는 옛 서버에서는 조용하다고 끊지 않습니다.
    let pingAt = 0; // 답을 기다리는 확인 신호를 보낸 시각(0: 기다리는 것 없음)
    let missed = 0; // 연달아 답이 없던 확인 신호 수
    let lastPing = Date.now();
    this.beatTimer = setInterval(() => {
      if (this.ws !== ws) return clearInterval(this.beatTimer);
      const now = Date.now();
      if (now - this.lastSeen >= this.quietMs) return this.restart();
      if (pingAt) {
        if (this.lastSeen >= pingAt) missed = 0;
        else if (++missed >= MISSED_PONGS) return this.restart();
        pingAt = missed ? pingAt : 0;
      }
      // 지난 박자 안에 받은 것이 있으면 살아 있음: 확인 신호를 건너뜀(오래 보내지 않았으면 자리 비움 값을 위해 보냄)
      if (!missed && now - this.lastSeen < this.beatMs && now - lastPing < PING_EVERY_MS) return;
      pingAt = now;
      lastPing = now;
      this.send({ type: 'ping', away: this.away }); // 지금의 자리 비움 값도 함께(놓친 presence 를 서버가 바로잡게)
    }, this.beatMs);
    this.beatTimer.unref?.();
  }

  // 지금 소켓을 버리고 새로 붙습니다(조용히 끊겼거나 잠자기에서 깬 경우). 닫힘 신호를 기다리지 않습니다.
  restart() {
    if (!this.token || this.closedByUs) return;
    if (Date.now() < (this.limitedUntil || 0)) return;
    const ws = this.ws;
    if (!ws) return this.reconnectNow({ fresh: true });
    this.ws = null;
    clearInterval(this.beatTimer);
    const was = this.connected;
    this.connected = false;
    if (was) this.emit('status', 'disconnected');
    this.setState('waiting', was ? 'closed' : 'offline');
    try { ws.close(); } catch {}
    this.retry = 0;
    this.connect();
  }

  // 붙어 있다고 보여도 소켓이 조용히 죽었을 수 있을 때(앱이 뒤에 있다가 옴·인터넷이 바뀜): 확인 신호를 보내고
  // ms 안에 아무 답이 없으면 끊긴 것으로 보고 곧바로 새로 붙습니다(조용한 시간 quietMs 를 다 기다리지 않음).
  checkAlive(ms = CHECK_MS) {
    clearTimeout(this.checkTimer);
    if (!this.connected || !this.ws || !this.health?.wsBeat) return;
    const sent = Date.now();
    this.send({ type: 'ping', away: !!this.away }); // 지금의 자리 비움 값도 함께(서버가 접속 표시를 바로잡게)
    this.checkTimer = setTimeout(() => {
      if (this.connected && (this.lastSeen || 0) < sent) this.restart();
    }, ms);
    this.checkTimer.unref?.();
  }

  stopCheck() { clearTimeout(this.checkTimer); }

  // 인터넷이 돌아옴(화면의 online 사건): 다음 차례를 기다리지 않고 바로 붙어요. 인터넷이 없을 때 시작해 멈춰 있는 시도는 버리고 새로 해요.
  // 붙어 있다고 보이면 옛 길로 연 소켓이 살아 있는지 확인만 해요(와이파이를 바꾼 경우).
  networkBack() {
    if (!this.token || this.closedByUs) return;
    if (this.connected) return this.checkAlive();
    const now = Date.now();
    if (now < (this.limitedUntil || 0)) return;
    clearTimeout(this.networkBackTimer);
    const busy = !!this.ws || this.connecting;
    const left = (busy ? this.triedAt : this.networkBackAt) + NETWORK_BACK_GAP_MS - now;
    if (left > 0) { // 방금 시작한 연결은 버리지 않고 기다려 보고, 그때까지 못 붙었으면 새로 해요
      if (busy) { this.networkBackTimer = setTimeout(() => { if (!this.connected) this.networkBack(); }, left); this.networkBackTimer.unref?.(); }
      return;
    }
    this.networkBackAt = now;
    clearTimeout(this.handshakeTimer);
    const old = this.ws;
    this.ws = null;
    this.connecting = false;
    try { old?.close(); } catch {}
    this.retry = 0;
    this.nowTries = 0;
    this.connect();
  }

  // 사람이 앱을 만졌거나 창이 앞에 왔을 때: 다음 차례를 기다리지 않고 바로 붙어 봐요(진행 중인 연결은 그대로). 잇달아 만지면 NOW_GAP_MS 만큼 드물게.
  // fresh: 앱이 뒤에 멈춰 있다가 앞에 옴(폰). 통신이 이제 막 켜지는 때라 처음 간격부터 다시 해요. front: 창·앱이 앞에 옴(만진 것과 다르게 막힌 동안에도 드물게 한 번, FRONT_LIMITED_MS).
  reconnectNow({ fresh = false, front = fresh } = {}) {
    if (!this.token || this.closedByUs || this.connected) return;
    const now = Date.now();
    if (fresh || now - this.nowAt > NOW_CALM_MS) this.nowTries = 0;
    this.nowAt = now;
    if (this.ws || this.connecting) return;
    const peek = front && this.state?.reason === 'limited' && now - this.triedAt >= FRONT_LIMITED_MS;
    if (now < (this.limitedUntil || 0) && !peek) return; // 연결이 너무 많아 끊긴 직후에는 기다립니다.
    if (now - this.triedAt < NOW_GAP_MS[Math.min(this.nowTries, NOW_GAP_MS.length - 1)]) return;
    this.nowTries += 1;
    if (fresh) this.retry = 0;
    this.connect();
  }

  // 사용자가 재연결을 요청하면 아직 인증되지 않은 소켓과 이전 health 요청을 교체합니다.
  // 같은 시도를 기다리는 여러 창에는 서버가 실제로 응답한 결과를 함께 전달합니다.
  reconnectManually() {
    if (this.connected || !this.token || this.closedByUs) return Promise.resolve(this.state);
    if (this.manualRetry) return this.manualRetry;
    clearTimeout(this.handshakeTimer);
    const previous = this.ws;
    this.ws = null;
    previous?.close();
    this.connecting = false;
    this.retry = 0;
    this.limitedUntil = 0;
    this.manualRetry = new Promise((resolve, reject) => {
      const finish = state => {
        if (state.status === 'connecting') return;
        this.off('state', finish);
        resolve(state);
      };
      this.on('state', finish);
      this.connect(true).catch(error => { this.off('state', finish); reject(error); });
    }).finally(() => { this.manualRetry = null; });
    return this.manualRetry;
  }

  send(payload) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(payload));
  }

  // 이 기기를 쓰고 있는지 알려요(away: 잠금·잠자기·한동안 입력 없음·앱이 뒤로 감). 바뀔 때만 보내고, 끊겨 있으면 다음 인증에 실어요.
  setAway(away) {
    const next = !!away;
    if (next === this.away) return;
    this.away = next;
    this.send({ type: 'presence', away: next }); // 열린 소켓은 이미 인증을 보냈어요(열리자마자 인증이 먼저 나감)
  }

  disconnect() {
    this.closedByUs = true;
    this.etags.clear();
    this.connectAttempt++;
    this.connecting = false;
    clearTimeout(this.handshakeTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.checkTimer);
    clearTimeout(this.networkBackTimer);
    this.nowTries = 0;
    clearInterval(this.beatTimer);
    const ws = this.ws;
    this.ws = null;
    if (this.connected) {
      this.connected = false;
      this.emit('status', 'disconnected');
    }
    this.setState('idle');
    ws?.close();
  }
}
