// 원격 내 AI의 폰 쪽 연결 API(docs/remote-ai.md): 폰에서 홈 대화·채널의 내 AI를 쓰면 실제 실행은 같은 사용자의 Mac이 하고, 결과가 실시간으로 옵니다.
// 요청과 이벤트는 방 서버 소켓의 { type: 'remote' } 메시지로 오가고, 내 공개 열쇠로 잠겨 있어 서버는 읽지 못합니다(app/core/remote.mjs).
// 화면은 이 객체(room.remote)만 씁니다. 열쇠는 다리 안에만 있고, 화면은 평문 결과와 이벤트만 받습니다.
//
//   remote.macs                       내 Mac 목록 [{ sid, device, online, lastSeen, activeAt? }] (서버의 mac_status)
//   remote.mac                        지금 요청을 보낼 Mac(고른 Mac, 없으면 가장 최근에 쓴 켜진 Mac). 없으면 null
//   remote.pickMac(sid|null)          보낼 Mac 고르기(null 이면 자동)
//   remote.macGen                     보낼 Mac 이 (다시) 켜질 때마다 1씩 오름. Mac 앱이 다시 시작돼 같은 Mac 이 꺼졌다 켜진 것도 셈(화면이 목록을 다시 받는 신호)
//   remote.info()                     Mac 정보: { device, ais: [{ id, name?, connected?, ok, available?, login?, choices? }](claude·codex·연결한 ACP 에이전트. llm·internal 은 버림), folders, defaultFolder, approvals }
//   remote.solo.list()/history(key, cursor)/read(key)/pin(key, pinned)/rename(key, name)/fork(key)/manage('archive'|'delete', key)/start(ai, folder, model?, effort?)/send(key, text, { image, files, onProgress, onUploaded, batch, now })/stop(key)/watch(key)/unwatch(key)
//   remote.room.ask(roomId, text, { image, files, onProgress, onUploaded, batch, now })/log(roomId, cursor)/stop(roomId)/watch(roomId)/unwatch(roomId)
//   remote.queue.steer(scope): 첫 대기 요청을 지금 하는 일에 끼워 넣기 → { steered }. now·queue.steer 는 Mac 의 info.steer 일 때만 화면이 써요(옛 Mac 은 늘 대기열)
//   remote.review.list(scope, req)/diff(scope, req): 변경 사항 보기(읽기만). scope: { kind:'solo', key } | { kind:'room', roomId }, req: { folder, scope('uncommitted'|'staged'|'turn'|'branch'), base?, paths?, path? }. 쓰는 요청(스테이지·되돌리기)은 없어요.
//   remote.ws.info(roomId)/open(roomId, { carry, folder? })/on(roomId, fn): 작업 공간(3a). folder: 폴더가 없을 때 폰이 고른 폴더(3b 검토 F9, Mac 이 remoteFolder 로 다시 판단)
//   remote.taskOptions(key, options?): 에이전트 작업의 모델·추론 강도(작업 화면 모델 칩), 승인 방식은 읽기만(mode). options 없이 부르면 읽기만
//   remote.botOptions(roomId, ai, options?): 채팅방 봇의 모델·추론 강도(머리글의 내 봇 시트, Mac 의 botOptions 칸). options 없이 부르면 읽기만
//   remote.approvals.list()/respond(id, answer, expectedMacSid)
//   remote.ask.status()/start({ question, spaceId, turns, context })/stop(id)/find(query, spaceId): AI에게 묻기·메시지 찾기(Mac 이 답함). start 는 { id, agent } 를 주고 답·실패는 'ask' 이벤트({ id, state: 'answer'|'error', ... })로 와요.
//     폰이 보낼 수 있는 값은 질문·워크스페이스·앞선 질문과 답뿐이에요(읽을 방·글은 Mac 이 정함).
//   remote.on('macs' | 'stream' | 'activity' | 'entry' | 'error' | 'approval' | 'approval_closed' | 'settings', fn)
//   remote.solo.on(ev, fn) · remote.room.on(ev, fn): 그 종류의 범위 이벤트만 · remote.approvals.on('request' | 'closed', fn)
//   StreamView: watch() 결과와 stream 이벤트로 지금 진행의 조각 목록을 유지하는 도우미(화면이 씀)
//
// 출처 확인(app/core/remote.mjs sealSigned·openSigned): 보내는 요청마다 이 계정의 서명을 붙이고, 받은 결과·이벤트의 서명을 확인합니다.
//   · 서명이 맞지 않는 것은 버립니다(서버가 만든 가짜).
//   · 서명이 없는 것(옛 Mac)은 받습니다. 다만 서명을 한 번이라도 보낸 Mac 의 서명 없는 것은 버립니다(옛 모양으로 되돌려 끼우기 막기). requireSigned 면 모두 버립니다.
//   · 받는 기기: Mac 이 서명하며 알려 준 기기 번호를 기억해 두었다가(처음 info 응답 뒤) 그 Mac 으로 보내는 요청에 실어, 다른 Mac 으로 돌려 쓰지 못하게 합니다.
//   · 옛 Mac 은 서명 필드를 모르고 무시하므로 요청은 예전처럼 동작합니다. 새 Mac 이 서명 없는 요청(옛 폰)을 거절하면 code 'phone_update' 로 옵니다.
//
// 실패는 Error(code, message)로 던집니다. code: offline(켜진 Mac 없음·연결 끊김) · timeout · remote_off(Mac 설정에서 꺼짐) · approvals_off ·
// answered(이미 답한 승인) · phone_update(폰 앱을 업데이트해야 함) · mac_changed · mac_only · folder_unconfirmed · bad_request · bad_op · too_big · rate_limited · busy · 그 밖에 Mac이 돌려준 코드
import { REMOTE_FILE_PART, remoteAiScope } from '@core/remote.mjs';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { Emitter, REMOTE_DIR, RemoteReplay, e2ee, isRemoteId, openSigned, sealSigned } from '@core/index.mjs';

const TIMEOUT_MS = 30e3;
// Mac 이 AI 를 실제로 돌려 답하는 요청은 더 기다려요(문장 다듬기: 30초를 넘기면 Mac 은 계속 도는데 폰만 'Mac이 조용해요'로 끝났어요).
// 일하는 작업을 멈추고 정리하는 보관·삭제(멈추기·닫기에 각각 15초까지)와 세션을 복사하는 분기는 30초를 넘을 수 있어요
const SLOW_OPS = { 'room.rewrite': 120e3, 'solo.manage': 60e3, 'solo.fork': 60e3 };
const SID = /^[0-9a-f]{24}$/;
const AGENT_ID = /^[a-z0-9-]+$/;
const DROPPED_AGENTS = new Set(['llm', 'internal']);
const err = (code, message, extra = {}) => Object.assign(new Error(message), { code }, extra);
const SERVER_ERROR_KEYS = { offline: 'macOffline', too_big: 'tooBig', rate_limited: 'rateLimited', busy: 'macBusy', bad_request: 'badRequest' };
// 읽을 때 지금 언어로 풀어요(모듈이 뜰 때 풀면 언어를 바꿔도 그대로).
const serverError = (code) => (Object.hasOwn(SERVER_ERROR_KEYS, code) ? tNow(`mobile.bridge.${SERVER_ERROR_KEYS[code]}`) : '');
const FULL_PARTS_MAX = 8; // 선명한 그림 조각 수 상한(Mac 은 1M 글자 ÷ 180K = 6조각까지 줌)
const FULL_RETRY_MS = 2500; // 선명한 그림 조각이 잦다고 거절되면(rate_limited) 쉬는 시간: 2.5초 → 5초 → 10초 → 20초(조금씩 흔들어서)
const FULL_RETRIES = 4;
const FULL_RETRY_MAX_MS = 20e3;
// 새 작업의 여러 파일(solo.file, PH-018 후속): 조각 하나를 보낸 뒤 다음 조각까지 적어도 이만큼 쉬어요. 서버의 사용자당 10초 4MB 중
// 절반쯤만 써서(잠근 조각 약 233KB × 10초 10개) 같은 때 오가는 진행·결과가 막히지 않게 해요. 잦다고 거절되면(rate_limited) 쉬었다가 같은 조각을 다시 보내요.
const FILE_PACE_MS = 1000;
const FILE_RETRIES = 5;
const UPLOAD_ID = /^[A-Za-z0-9_-]{16,64}$/; // 묶음 번호(batch)·Mac 이 준 첨부 번호(UUID 도 맞음) 모양
const badImage = () => tNow('mobile.bridge.badImage');
const IMAGE_DATA = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** Mac 이 준 그림 주소가 흔한 그림 종류의 data URL 인지 확인하고 돌려줘요. 아니면 bad_image. */
export function imageData(src) {
  if (typeof src !== 'string' || !IMAGE_DATA.test(src)) throw err('bad_image', badImage());
  return src;
}
const reconnecting = () => tNow('mobile.bridge.reconnecting');
// extra: 범위 상태(작업판·한도 기다림, 설계 agent-visibility 4.7). 옛 Mac 은 보내지 않아 폰은 작업판·카드를 숨겨요.
const EVENTS = new Set(['stream', 'activity', 'entry', 'error', 'approval', 'approval_closed', 'settings', 'ws', 'solo', 'ask', 'extra', 'queue']); // queue: 대기 요청 수가 바뀜 // solo: Mac 의 작업 목록이 바뀜(다시 받기)
const soloScope = (key) => ({ kind: 'solo', key });
const roomScope = (roomId) => ({ kind: 'room', roomId });

export class RemoteAi extends Emitter {
  /**
   * @param {object} o
   * @param {(msg: object) => void} o.send 방 서버 소켓으로 보내기
   * @param {() => ({userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey:string, signKey:Uint8Array}|null)} o.me 내 열쇠(로그인 전이면 null)
   * @param {(grant: {provider:string,scope:string,roomId:number|null}) => Promise<boolean>} [o.authorizeAi] 전송 범위별로 동의한 경우만 true
   * @param {boolean} [o.requireSigned] 서명 없는 Mac 의 결과·이벤트도 버림(옛 Mac 을 더 이상 받지 않을 때)
   * @param {{get:(userId:number)=>boolean, set:(userId:number)=>void}} [o.signedStore] 이 계정이 서명을 받은 적 있다는 표시의 보관소
   * @param {number} [o.timeoutMs] 답을 기다리는 시간 @param {() => number} [o.now]
   */
  constructor({ send, me, authorizeAi, timeoutMs = TIMEOUT_MS, now = Date.now, retryMs = FULL_RETRY_MS, filePaceMs = FILE_PACE_MS, requireSigned = false, signedStore = null }) {
    super();
    this.filePaceMs = filePaceMs;
    this.authorizeAi = authorizeAi;
    this.requireSigned = requireSigned;
    this.deviceOf = new Map(); // Mac 세션 번호 → 그 Mac 이 서명하며 알려 준 기기 번호
    this.learning = new Map(); // Mac 세션 번호 → 기기 번호를 알아내려고 보낸 'info' (mac_changed 뒤 다시 보내기, #send)
    this.signedStore = signedStore; // { get(userId): boolean, set(userId): void } 서명을 받은 계정 표시를 기기에 남김(재실행 뒤에도 유지)
    this.signedUsers = new Set(); // 서명 있는 메시지를 한 번이라도 받은 계정
    this.retryMs = retryMs;
    this.sendFn = send;
    this.meFn = me;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.macs = [];
    this.picked = null;
    this.macGen = 0;
    this.waiting = new Map(); // 요청 번호 → { resolve, reject, timer, macSid }
    this.replay = new RemoteReplay({ now });
    const scoped = (kind) => ({
      on: (ev, fn) => this.on(ev, (data) => { if (data?.scope?.kind === kind) fn(data); }),
    });
    this.solo = {
      ...scoped('solo'),
      list: () => this.request('solo.list').then((v) => v.rows),
      history: (key, cursor = null) => this.request('solo.history', { key, cursor }),
      read: (key) => this.request('solo.read', { key }), // 보고 있는 작업의 새 답변을 읽음으로(Mac 의 점도 꺼짐)
      // 목록 줄의 밀기·길게 누르기(Mac 작업 메뉴와 같은 실행부). 옛 Mac 은 bad_op
      pin: (key, pinned) => this.request('solo.pin', { key, pinned }),
      rename: (key, name) => this.request('solo.rename', { key, name }),
      fork: (key) => this.request('solo.fork', { key }).then((v) => v.key),
      manage: (action, key, busy = false) => this.request('solo.manage', { action, key, busy: !!busy }),
      // effort(새 작업 시트의 추론 강도, 빈 글은 "기본"): 주면 모델도 빈 글까지 그대로 보내 Mac 이 고른 둘을 그 작업에 적어요. 옛 Mac(info.startEffort 없음)에는 보내지 않아요.
      // mode(새 작업 시트에서 바꾼 승인 방식, PH-018): 바꿨을 때만 보내요. 옛 Mac(info.startMode 없음)에는 보내지 않아요(화면이 칩을 그리지 않음).
      start: (ai, folder = '', model, effort, mode) => this.request('solo.start', { ai, folder, ...(typeof effort === 'string' ? { model: model || '', effort } : model ? { model } : {}), ...(typeof mode === 'string' ? { mode } : {}) }).then((v) => v.key),
      // files(새 작업 시트, 새 Mac 의 info.attach 일 때만): [{ name, blob, image }] 을 동의를 받은 뒤 조각으로 Mac 에 올리고(onProgress({ file, files, sent, total }))
      // 받은 첨부 번호를 이 요청에 실어요. 옛 Mac 에는 화면이 files 를 주지 않아요(그림 한 장 image 만).
      // files 의 id: 앞서 다시 시도하기 전에 Mac 이 이미 받아 준 첨부 번호(다시 올리지 않음). onUploaded(i, id): i 번째 파일을 Mac 이 다 받음.
      // batch: 보내기 한 묶음의 번호(다시 시도해도 같은 값, Mac 이 같은 작업의 보내지 않은 옛 묶음을 정리)
      // now(Mac 의 info.steer 일 때만 화면이 줌): 일하는 중이면 지금 하는 일에 끼워 넣어요 → { steered: true }, 못 넣으면 대기열 → { queued: true }
      send: (key, text, o = {}) => this.request('solo.send', { key, text, ...attachArgs(o), ...(o.now === true ? { now: true } : {}) }),
      stop: (key) => this.request('solo.stop', { key }),
      watch: (key) => this.request('solo.watch', { key }),
      unwatch: (key) => this.request('unwatch', { scope: soloScope(key) }),
    };
    this.room = {
      ...scoped('room'),
      // files(채널의 내 AI, Mac 의 info.attach.room 일 때만): solo.send 와 같은 모양·같은 흐름(조각은 room.file). 옛 Mac 에는 화면이 그림 한 장 image 만 줘요.
      ask: (roomId, text, o = {}) => this.request('room.ask', { roomId, text, ...attachArgs(o), ...(o.now === true ? { now: true } : {}) }), // now: solo.send 와 같음
      // 문장 다듬기(Mac 입력창과 같은 길): style 'short'|'polite'|'question' → { text }. 옛 Mac 은 bad_op
      rewrite: (roomId, text, style) => this.request('room.rewrite', { roomId, text, style }),
      log: (roomId, cursor = null) => this.request('room.log', { roomId, cursor }),
      stop: (roomId) => this.request('room.stop', { roomId }),
      watch: (roomId) => this.request('room.watch', { roomId }),
      unwatch: (roomId) => this.request('unwatch', { scope: roomScope(roomId) }),
    };
    // 백그라운드 작업 멈추기·한도 기다림 단추(설계 agent-visibility 4.7): 홈 대화(key)나 채널(roomId) 하나. 옛 Mac 은 bad_op → 화면이 단추를 숨김
    const scopeArgs = (s) => (s?.kind === 'room' ? { roomId: s.roomId } : { key: s?.key });
    // log: 보조 에이전트 상세(설계 agent-activity P4). ref: { taskId?, toolUseId?, thread?, rev? } → { log }(같은 판이면 { log: { same, rev } })
    this.tasks = {
      stop: (scope, taskId) => this.request('task.stop', { ...scopeArgs(scope), taskId }),
      log: (scope, ref = {}) => this.request('task.log', { ...scopeArgs(scope), ...Object.fromEntries(['taskId', 'toolUseId', 'thread', 'rev'].filter((k) => typeof ref[k] === 'string' && ref[k]).map((k) => [k, ref[k]])) }),
    };
    this.wait = { action: (scope, action) => this.request(`wait.${action}`, scopeArgs(scope)) };
    // 첫 대기 요청을 지금 하는 일에 끼워 넣기(Mac 입력칸의 ⌘Enter, info.steer 인 Mac 만) → { steered, changed? }
    // id: 폰이 본 첫 요청 번호(queue 의 queueNext). Mac 은 그 요청이 지금도 첫 요청일 때만 넣어요(빨리 두 번 눌러 다음 요청까지 넣지 않게)
    this.queue = { steer: (scope, id = '') => this.request('queue.steer', { ...scopeArgs(scope), ...(id ? { id } : {}) }) };
    // 변경 사항 보기(docs/remote-ai.md): Mac 이 그 범위의 폴더에서만 git 을 읽어 줄여 보내요(파일 하나의 diff 는 120KB 까지, 넘으면 tooLarge).
    const reviewArgs = (s) => (s?.kind === 'room' ? { roomId: s.roomId } : { key: s?.key });
    this.review = {
      list: (scope, req) => this.request('review.list', { ...reviewArgs(scope), ...req }),
      diff: (scope, req) => this.request('review.diff', { ...reviewArgs(scope), ...req }),
    };
    // 작업 공간(3a): 보기·[작업 공간 열기](carry: 옛 기록 이어 가기). 닫기는 Mac 에서만(지울 것을 Mac 에서 확인). 바뀌면 'ws' 이벤트.
    this.ws = {
      info: (roomId) => this.request('ws.info', { roomId }).then((v) => v.workspace),
      open: (roomId, { carry = false, folder, skipFirst = false } = {}) => this.request('ws.open', { roomId, carry: carry === true, ...(folder !== undefined ? { folder } : {}), ...(skipFirst ? { skipFirst: true } : {}) }).then((v) => v.workspace),
      // [채널 내용 먼저 살펴보기](묻고 시작): 열기만으로는 요청이 나가지 않고 이 단추로 첫 요청을 보내요(Mac 과 같은 길)
      continueChannelWork: (roomId) => this.request('ws.continueChannelWork', { roomId }).then((v) => v.workspace),
      reviewDecision: (roomId, messageId) => this.request('ws.reviewDecision', { roomId, messageId }),
      // 흐름 작업 [시작]·[지시 더하기](3a-2): Mac 이 할 일·차례·작업 공간을 다시 봐요. carry: true·false·null(옛 대화가 있으면 Mac 이 ws_choose 로 돌려보냄)
      flowStart: (roomId, taskId, { carry = null, folder } = {}) => this.request('ws.flowStart', { roomId, taskId, carry, ...(folder !== undefined ? { folder } : {}) }),
      flowNote: (roomId, taskId, text, { carry = null, folder } = {}) => this.request('ws.flowNote', { roomId, taskId, text, carry, ...(folder !== undefined ? { folder } : {}) }),
      // 남의 글이 든 세션 알림 닫기(3a-2)
      noticeClose: (roomId) => this.request('ws.noticeClose', { roomId }).then((v) => v.workspace),
      memoryOk: (roomId) => this.request('ws.memoryOk', { roomId }).then((v) => v.workspace),
      // 봇 → 작업 공간 넘기기(3b): 카드의 [넘기기](Mac 이 카드·글을 다시 읽어 처리), 결과의 [방에 올리기]·[다시 하기]. carry: true·false·null(ws_choose)
      handoff: (roomId, messageId, { carry = null, folder } = {}) => this.request('ws.handoff', { roomId, messageId, carry, ...(folder !== undefined ? { folder } : {}) }),
      handoffPost: (roomId, entryId, text) => this.request('ws.handoffPost', { roomId, entryId, text }),
      handoffRetry: (roomId, entryId) => this.request('ws.handoffRetry', { roomId, entryId }),
      // 작업 공간 플랫폼 바꾸기(4단계): Mac 이 준비·바쁨을 다시 보고 바꿔요. → { changed, count, workspace }
      platform: (roomId, platform) => this.request('ws.platform', { roomId, platform }),
      // → 해제 함수
      on: (roomId, fn) => { const h = (data) => { if (data?.scope?.kind === 'room' && data.scope.roomId === roomId) fn(data.workspace); }; this.on('ws', h); return () => this.off('ws', h); },
    };
    // 도구 결과 이미지(Mac 이 보관한 참조로, Mac 이 줄여 줌) → data URL. image: 답 카드의 작은 그림, full: 크게 볼 선명한 그림(조각으로 받아 이어 붙임)
    this.ai = { image: (ref) => this.request('ai.image', { ref }).then((v) => v.src), full: (ref) => this.#fullImage(ref) };
    // AI에게 묻기(이 Mac 화면의 묻기를 원격으로): 상태·시작·멈춤은 요청, 답은 ask 이벤트. 메시지 찾기(find)는 Mac 의 찾기 색인에서 미리보기·방·시각만 받아요.
    this.ask = {
      status: () => this.request('ask.status'),
      start: ({ question, spaceId = null, turns = [], context = null, expectedProvider, active }) => this.request('ask.start', { question, spaceId, turns, expectedProvider, active, ...(context ? { context } : {}) }),
      stop: (id) => this.request('ask.stop', { id }),
      find: (query, spaceId = null, filter = null) => this.request('ask.find', { query, spaceId, ...(filter ? { filter } : {}) }).then((v) => v.hits || []),
      on: (fn) => this.on('ask', fn),
      off: (fn) => this.off('ask', fn),
    };
    this.approvals = {
      list: () => this.request('approval.list').then((v) => v.items),
      respond: (id, answer, expectedMacSid, item) => this.request('approval.respond', { id, answer, item }, expectedMacSid),
      on: (ev, fn) => this.on(ev === 'closed' ? 'approval_closed' : 'approval', ev === 'closed' ? fn : (data) => fn(data.approval)),
    };
  }

  // 선명한 그림: Mac 이 AI_FULL_PART 글자씩 나눠 줘요(서버가 메시지 하나를 256K 글자까지만 넘김). 0번 조각의 parts·total 을 보고 나머지를 차례로 받아요.
  // 조각을 모르는 옛 Mac 은 size 를 모른 채 작은 그림을 한 번에 주므로 그것을 그대로 써요.
  // 잦다고 거절되면(rate_limited) 쉬는 시간을 두 배씩 늘려(최대 20초, 흔들어서) FULL_RETRIES 번까지 다시 청해요. 다른 오류는 바로 알려요.
  async #fullImage(ref) {
    const part = async (n) => {
      for (let tries = 0; ; tries += 1) {
        try { return await this.request('ai.image', { ref, size: 'full', part: n }); } catch (e) {
          if (e?.code !== 'rate_limited' || tries >= FULL_RETRIES) throw e;
          const wait = Math.min(FULL_RETRY_MAX_MS, this.retryMs * 2 ** tries) * (0.85 + Math.random() * 0.3);
          await new Promise((r) => setTimeout(r, wait));
        }
      }
    };
    const first = await part(0);
    if (first?.parts === undefined) return imageData(first?.src);
    const { parts, total } = first;
    if (!Number.isSafeInteger(parts) || parts < 1 || parts > FULL_PARTS_MAX || !Number.isSafeInteger(total) || first.part !== 0) throw err('bad_image', badImage());
    let src = String(first.src ?? '');
    for (let n = 1; n < parts; n += 1) {
      const v = await part(n);
      if (v?.part !== n || v.parts !== parts || v.total !== total || typeof v.src !== 'string') throw err('bad_image', badImage());
      src += v.src;
    }
    if (src.length !== total) throw err('bad_image', badImage());
    return imageData(src);
  }

  /** 지금 요청을 보낼 Mac: 고른 Mac(켜져 있을 때), 없으면 마지막 입력이 가장 최근인 켜진 Mac. */
  get mac() {
    const online = this.macs.filter((m) => m.online);
    if (this.picked) return online.find((m) => m.sid === this.picked) || null;
    if (!online.length) return null;
    const at = (m) => Math.max(m.activeAt || 0, Date.parse(m.lastSeen || '') || 0);
    return online.reduce((a, b) => (at(b) > at(a) ? b : a));
  }

  pickMac(sid) {
    const before = this.mac?.sid || null;
    this.picked = typeof sid === 'string' && SID.test(sid) ? sid : null;
    if (this.mac && this.mac.sid !== before) this.macGen += 1;
    this.emit('macs', this.macs);
  }

  // 예전 Mac 은 없앤 에이전트(API 키로 연결한 모델 'llm')도 알려 줄 수 있어 그것과 내부용('internal')은 버리고,
  // Claude·Codex 와 Mac 에서 연결한 ACP 에이전트(Cursor·Gemini CLI 등, id 는 영문 소문자·숫자·하이픈)는 받습니다.
  async info() {
    const info = await this.request('info');
    return { ...info, ais: (info?.ais || []).filter((ai) => typeof ai?.id === 'string' && AGENT_ID.test(ai.id) && !DROPPED_AGENTS.has(ai.id)) };
  }

  /** 에이전트 사용 한도(Claude·Codex 의 5시간·주간 한도). Mac 이 받아 둔 값이라 자주 불러도 플랫폼에 다시 묻지 않아요. 옛 Mac 은 요청을 몰라 오류가 나요. */
  limits(force = false) {
    return this.request('limits', force ? { force: true } : {});
  }

  /**
   * 채팅방 봇의 모델·추론 강도(머리글의 내 봇 시트): options 없이 부르면 지금 값 { model, effort } 만 읽고,
   * { model?, effort? } 를 주면 그 방의 봇 칸에 저장해요(Mac 내 봇 창과 같은 칸). 옛 Mac 은 요청을 몰라 bad_op 로 실패해요.
   */
  botOptions(roomId, ai, options) {
    return this.request('room.botOptions', { roomId, ai, ...(options ? { options } : {}) });
  }

  /**
   * 에이전트 작업의 모델·추론 강도(작업 화면 입력칸 아래 모델 칩, Mac 작업 화면의 모델 메뉴와 같은 칸): options 없이 부르면 지금 값
   * { model, effort, mode } 만 읽고, { model?, effort? } 를 주면 그 작업에 저장해요. 승인 방식(mode)은 읽기만이에요. 옛 Mac 은 bad_op.
   */
  /**
   * 작업 공간의 모델·추론 강도(작업 공간 입력칸의 플랫폼 칩 시트, Mac 작업 공간 입력칸의 모델 메뉴와 같은 칸): ai 는 지금 작업 공간 플랫폼.
   * options 없이 부르면 지금 값 { model, effort } 만 읽고, { model?, effort? } 를 주면 저장해요. 옛 Mac 은 bad_op.
   */
  wsOptions(roomId, ai, options) {
    return this.request('ws.options', { roomId, ai, ...(options ? { options } : {}) });
  }

  taskOptions(key, options) {
    return this.request('solo.options', { key, ...(options ? { options } : {}) });
  }

  /** 작업 공간 규칙(Mac 설정 › 작업 공간, 보기만). 옛 Mac 은 요청을 몰라 bad_op 로 실패해요. */
  rules() {
    return this.request('rules');
  }

  /**
   * 요청을 보내고 Mac의 결과를 기다립니다. 결과가 실패면 code 가 붙은 Error 로 던집니다.
   * @returns {Promise<any>} Mac이 돌려준 value
   */
  request(op, args = {}, expectedMacSid) {
    const mac = this.mac;
    if (mac && expectedMacSid && mac.sid !== expectedMacSid) return Promise.reject(err('mac_changed', tNow('mobile.bridge.macChanged')));
    return this.#send(mac, op, args);
  }

  // 앱을 새로 켠 직후에는 Mac 의 기기 번호를 아직 몰라(받는 기기 빈 값), 'info' 가 아닌 첫 요청을 Mac 이 mac_changed 로 거절해요
  // (에이전트 탭이 늘 '불러오지 못했어요'로 열리던 문제). 그러면 그 Mac 에 'info' 를 한 번 물어 기기 번호를 알아낸 뒤 같은 요청을 한 번만 다시 보내요.
  // 받는 기기를 비워 보낸 요청만 이렇게 해요. 이미 기기 번호를 실어 보낸 요청이 거절되면(서버가 다른 Mac 으로 돌렸을 수 있음) 다시 묶지 않고 오류로 알려요.
  // 동시에 여러 요청이 거절돼도 'info' 는 Mac 마다 한 번만 묻고(learning), 그 사이 기기 번호를 알게 됐으면 묻지 않고 바로 다시 보내요.
  #send(mac, op, args) {
    if (op === 'approval.respond') {
      const { id, answer, item } = args;
      args = { id, answer };
      // A follow-up can include arbitrary text. Check the displayed task without sending the answer.
      if (mac && answer && typeof answer === 'object' && Object.keys(answer).length) {
        const target = item?.scope;
        const solo = target?.kind === 'solo';
        if (!item?.ai || !(solo ? target.key : target?.kind === 'room' && target.roomId)) {
          return Promise.reject(err('consent_required', tNow('mobile.aiConsent.required')));
        }
        return this.#authorize(mac, solo ? 'solo.send' : 'room.ask',
          { ...(solo ? { key: target.key } : { roomId: target.roomId }), expectedProvider: item.ai },
          solo ? 'private' : 'workspace', args);
      }
    }
    const scope = remoteAiScope(op, args);
    if (mac && scope) return this.#authorize(mac, op, { ...args }, scope);
    const unbound = !!mac && !this.deviceOf.get(mac.sid);
    return this.#sendOnce(mac, op, args).catch((e) => {
      if (e?.code !== 'mac_changed' || op === 'info' || !unbound) throw e;
      const learned = this.deviceOf.get(mac.sid) ? Promise.resolve() : this.#learnDevice(mac.sid);
      return learned.then(() => {
        const again = this.macs.find((m) => m.online && m.sid === mac.sid) || null;
        return this.#sendOnce(again, op, args);
      });
    });
  }

  async #authorize(mac, op, args, scope, reply) {
    const required = () => err('consent_required', tNow('mobile.aiConsent.required'));
    const account = this.meFn();
    const generation = this.macGen;
    if (!account || typeof this.authorizeAi !== 'function') throw required();
    // 원문·이미지·이전 질문·폴더는 동의한 뒤에만 보냅니다.
    const target = scope === 'ask' ? {} : scope === 'private' ? { key: args.key } : { roomId: args.roomId };
    const info = await this.#send(mac, 'consent.preflight', { op, ...target }).catch((e) => {
      if (e.code === 'bad_op') throw err('consent_required', tNow('mobile.aiConsent.updateMac'));
      throw e;
    });
    const provider = info?.provider;
    const device = this.deviceOf.get(mac.sid);
    if (args.expectedProvider && args.expectedProvider !== provider) throw err('consent_changed', tNow('mobile.aiConsent.changed'));
    delete args.expectedProvider;
    const active = args.active;
    delete args.active;
    if (!device || typeof provider !== 'string' || !AGENT_ID.test(provider) || DROPPED_AGENTS.has(provider) || provider === 'none') throw required();
    const check = () => {
      const current = this.meFn();
      if ((active && !active()) || this.macGen !== generation || this.mac?.sid !== mac.sid || this.deviceOf.get(mac.sid) !== device ||
          account.userId !== current?.userId || account.publicKey !== current?.publicKey) {
        throw err('consent_changed', tNow('mobile.aiConsent.changed'));
      }
    };
    check();
    // 붙인 것의 동의: 그림(옛 image·파일 중 그림)은 images, 그 밖의 파일은 files(Mac 도 같은 묶음을 다시 봄, remoteAi #attachKinds)
    const files = args.files;
    const { onProgress, onUploaded, batch } = args;
    delete args.onProgress;
    delete args.onUploaded;
    delete args.batch;
    const kinds = [scope];
    if (args.image || files?.some((f) => f.image)) kinds.push('images');
    if (files?.some((f) => !f.image)) kinds.push('files');
    for (const kind of kinds) {
      const roomId = kind === 'workspace' ? args.roomId : null;
      if (await this.authorizeAi({ provider, scope: kind, roomId }) !== true) throw required();
      check();
    }
    if (reply) return this.#sendOnce(mac, 'approval.respond', { ...reply, consentProvider: provider });
    // 동의를 받은 뒤에만 파일 내용을 보내요. 다 올린 첨부 번호를 이 요청에 실어요.
    if (files?.length) args.files = await this.#upload(mac, op === 'room.ask' ? { roomId: args.roomId } : { key: args.key }, files, check, { onProgress, onUploaded, batch });
    return this.#sendOnce(mac, op, { ...args, consentProvider: provider });
  }

  /**
   * 파일들을 차례로 조각내 Mac 에 올려요(작업 { key } 은 solo.file, 채널의 내 AI { roomId } 는 room.file). 조각마다 그 계정·Mac 이 그대로인지 다시 보고(check), 다 받은 Mac 이 준 첨부 번호를 돌려줘요.
   * 내용을 한 번에 읽지 않고 조각(REMOTE_FILE_PART)씩 읽으며 SHA-256 을 이어 계산해 마지막 조각에 실어요(Mac 이 합친 뒤 확인).
   */
  async #upload(mac, target, files, check, { onProgress, onUploaded, batch } = {}) {
    const op = target.roomId !== undefined ? 'room.file' : 'solo.file';
    const total = files.reduce((n, f) => n + f.size, 0);
    let sent = 0;
    let last = 0;
    const ids = [];
    const progress = (file) => { try { onProgress?.({ file, files: files.length, sent, total }); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ } };
    for (const [i, f] of files.entries()) {
      // 다시 시도: Mac 이 이미 받아 둔 파일은 그 번호를 그대로 써요(Mac 은 실패한 보내기의 번호를 30분 남겨 둠)
      if (f.id) { ids.push(f.id); sent += f.size; progress(i); continue; }
      const upload = e2ee.toBase64url(e2ee.randomBytes(16));
      const parts = Math.max(1, Math.ceil(f.size / REMOTE_FILE_PART));
      const hash = sha256.create();
      progress(i);
      let done = null;
      for (let part = 0; part < parts; part += 1) {
        const bytes = new Uint8Array(await f.blob.slice(part * REMOTE_FILE_PART, Math.min(f.size, (part + 1) * REMOTE_FILE_PART)).arrayBuffer());
        hash.update(bytes);
        const args = { ...target, upload, part, parts, size: f.size, data: e2ee.toBase64url(bytes), ...(part === 0 ? { name: f.name, ...(batch ? { batch } : {}) } : {}), ...(part === parts - 1 ? { hash: bytesToHex(hash.digest()) } : {}) };
        for (let tries = 0; ; tries += 1) {
          const gap = this.filePaceMs - (this.now() - last);
          if (gap > 0) await new Promise((r) => setTimeout(r, gap));
          check();
          last = this.now();
          try {
            done = await this.#sendOnce(mac, op, args);
            break;
          } catch (e) {
            // 잦다고 거절(rate_limited)·답을 못 받음(timeout)·Mac 이나 서버가 바쁨(busy)은 쉬었다가 같은 조각을 다시 보내요
            // (Mac 은 이미 받은 조각이면 받았다고만, 다 받은 파일의 마지막 조각이면 같은 결과를 답함)
            if (!['rate_limited', 'timeout', 'busy'].includes(e?.code) || tries >= FILE_RETRIES) throw Object.assign(e, { file: f.name });
            await new Promise((r) => setTimeout(r, Math.min(FULL_RETRY_MAX_MS, this.retryMs * 2 ** tries)));
          }
        }
        sent += bytes.length;
        progress(i);
      }
      if (typeof done?.id !== 'string') throw err('bad_request', tNow('mobile.bridge.badRequest'), { file: f.name });
      ids.push(done.id);
      try { onUploaded?.(i, done.id); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ }
    }
    return ids;
  }

  #learnDevice(sid) {
    let p = this.learning.get(sid);
    if (!p) {
      const mac = this.macs.find((m) => m.online && m.sid === sid) || null;
      p = this.#sendOnce(mac, 'info', {}).then(() => {}).finally(() => { if (this.learning.get(sid) === p) this.learning.delete(sid); });
      this.learning.set(sid, p);
    }
    return p;
  }

  #sendOnce(mac, op, args) {
    const me = this.meFn();
    if (!me) return Promise.reject(err('locked', tNow('mobile.bridge.loginLostAgain')));
    if (!mac) return Promise.reject(err('offline', serverError('offline')));
    let sealed;
    const to = this.deviceOf.get(mac.sid) || '';
    try {
      sealed = sealSigned({ op, args }, me, { dir: REMOTE_DIR.toMac, to, at: this.now() });
    } catch (e) {
      return Promise.reject(err('bad_request', e?.message || serverError('bad_request')));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(sealed.id);
        reject(err('timeout', tNow('mobile.bridge.macSilent')));
      }, Math.max(this.timeoutMs, SLOW_OPS[op] || 0));
      this.waiting.set(sealed.id, { resolve, reject, timer, macSid: mac.sid, to });
      // 보내는 쪽이 false 를 돌려주면 소켓이 열려 있지 않아 요청이 나가지 못한 거예요(폰이 다시 붙는 중).
      // 예전에는 소리 없이 버려진 채 30초를 기다리다 "Mac이 답하지 않아요"로 끝나, Mac 에는 요청이 오지 않는데 스피너만 돌았어요(최종 검토 B3).
      if (this.sendFn({ type: 'remote', id: sealed.id, toSid: mac.sid, body: sealed.body }) === false) this.#settle(sealed.id, null, err('offline', reconnecting()));
    });
  }

  /**
   * 방 서버 소켓의 메시지. 원격 내 AI의 것(mac_status·remote·remote_error)이면 처리하고 true, 아니면 false.
   */
  onMessage(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'mac_status') {
      const before = this.mac?.sid || null;
      this.macs = (Array.isArray(msg.macs) ? msg.macs : []).filter((m) => m && typeof m.sid === 'string' && SID.test(m.sid)).map((m) => ({
        sid: m.sid, device: typeof m.device === 'string' ? m.device.slice(0, 60) : '', online: m.online === true,
        lastSeen: typeof m.lastSeen === 'string' ? m.lastSeen : '', ...(Number.isSafeInteger(m.activeAt) ? { activeAt: m.activeAt } : {}),
      }));
      // Mac 앱이 다시 시작되면 세션(sid)은 같고 꺼짐 → 켜짐만 옵니다. 그 사이 Mac 의 대화·연결 상태가 바뀌었을 수 있어
      // 화면이 다시 받도록 세대를 올려요(같은 sid 라 화면이 바뀐 것을 몰라 예전 목록·빈 화면이 남던 문제, 최종 검토 B3).
      const after = this.mac?.sid || null;
      if (after && after !== before) this.macGen += 1;
      this.emit('macs', this.macs);
      return true;
    }
    if (msg.type === 'remote_error') {
      const w = isRemoteId(msg.id) && this.waiting.get(msg.id);
      if (w) this.#settle(msg.id, null, err(String(msg.code || 'failed'), serverError(msg.code) || tNow('mobile.bridge.sendFailed')));
      return true;
    }
    if (msg.type !== 'remote') return false;
    const me = this.meFn();
    if (!me || !isRemoteId(msg.id)) return true;
    let value;
    let signed = false;
    let from = '';
    try {
      const opened = openSigned(msg.body, me, { id: msg.id, dir: REMOTE_DIR.toPhone, now: this.now() });
      ({ value, signed, from } = opened);
      // 서명 없는 것은, 이 계정이 서명을 한 번이라도 받은 뒤에는 모두 버립니다(서버가 새 세션 번호를 붙여 서명 없는 가짜를 넣거나 옛 모양으로 되돌려 끼우는 것 막기).
      if (opened.signed) this.#markSigned(me.userId);
      else if (this.requireSigned || this.#signedBefore(me.userId)) return true;
    } catch {
      return true; // 풀리지 않거나(변조·다른 사람)·서명이 맞지 않거나·방향이 다르거나(내가 보낸 요청이 되돌아옴)·오래된 것은 버립니다.
    }
    if (!this.replay.accept(msg.id) || !value || typeof value !== 'object') return true;
    if (value.t === 'result') {
      const request = this.waiting.get(value.re);
      if (!request || msg.fromSid !== request.macSid) return true;
      // 요청에 실은 받는 기기와 응답의 보낸 기기가 같아야 합니다(서버가 다른 Mac 의 응답을 붙이는 것 막기). 기기 번호는 이 요청의 응답에서만 기억합니다.
      if (signed && request.to && value.error?.code !== 'mac_changed' && from !== request.to) return true;
      if (signed && from && !request.to) this.deviceOf.set(msg.fromSid, from);
      // Mac 이 바뀜: 다음에 서명을 받으면 다시 기억. 받는 기기를 비워 보낸 요청의 거절은 지우지 않아요(그 사이 'info' 로 알아낸 번호를 늦게 온 거절이 지우지 않게).
      if (!value.ok && value.error?.code === 'mac_changed' && request.to) this.deviceOf.delete(msg.fromSid);
      if (value.ok) this.#settle(value.re, value.value ?? null, null);
      else this.#settle(value.re, null, err(String(value.error?.code || 'failed'), String(value.error?.message || tNow('mobile.bridge.processFailed')), typeof value.error?.key === 'string' ? { key: value.error.key, params: value.error.params } : {}));
      return true;
    }
    if (value.t === 'event' && EVENTS.has(value.ev)) {
      if ((value.ev === 'approval' || value.ev === 'approval_closed' || value.ev === 'ask') && (!this.mac || msg.fromSid !== this.mac.sid)) return true;
      const { t, ev, ...data } = value;
      this.emit(ev, data);
    }
    return true;
  }

  #signedBefore(userId) {
    if (this.signedUsers.has(userId)) return true;
    let seen = false;
    try { seen = !!this.signedStore?.get(userId); } catch { /* 보관소를 못 읽으면 메모리 값만 */ }
    if (seen) this.signedUsers.add(userId);
    return seen;
  }

  #markSigned(userId) {
    if (this.signedUsers.has(userId)) return;
    this.signedUsers.add(userId);
    try { this.signedStore?.set(userId); } catch { /* 저장하지 못해도 이번 실행에서는 유지 */ }
  }

  #settle(id, value, error) {
    const w = this.waiting.get(id);
    if (!w) return;
    this.waiting.delete(id);
    clearTimeout(w.timer);
    if (error) w.reject(error); else w.resolve(value);
  }

  /** 연결이 끊김: 기다리던 요청을 offline 으로 끝냅니다(다시 붙으면 서버가 mac_status 를 다시 보냄). */
  disconnected() {
    for (const id of [...this.waiting.keys()]) this.#settle(id, null, err('offline', tNow('mobile.bridge.serverLost')));
    this.macs = this.macs.map((m) => ({ ...m, online: false }));
    this.emit('macs', this.macs);
  }

  /** 로그아웃·계정 바뀜 */
  reset() {
    for (const id of [...this.waiting.keys()]) this.#settle(id, null, err('locked', tNow('mobile.bridge.loginLost')));
    this.macs = [];
    this.picked = null;
    this.deviceOf.clear();
    this.learning.clear();
    this.signedUsers.clear();
    this.replay.clear();
    this.emit('macs', this.macs);
  }
}

// 보내기에 붙인 것 → 요청 인자: 옛 그림 한 장(image) 또는 여러 파일(files, 진행·받음 알림·묶음 번호는 올리기에만 쓰고 Mac 에는 첨부 번호만 감)
function attachArgs({ image, files, onProgress, onUploaded, batch } = {}) {
  return {
    ...(image ? { image: imagePayload(image) } : {}),
    ...(files?.length ? { files: files.map(fileSource), ...(onProgress ? { onProgress } : {}), ...(onUploaded ? { onUploaded } : {}), ...(typeof batch === 'string' && UPLOAD_ID.test(batch) ? { batch } : {}) } : {}),
  };
}

// 새 작업·입력칸에 붙인 파일: { name, blob(File·Blob), image } → 올리기에 쓰는 모양(크기는 blob 에서)
function fileSource(f) {
  if (!f || typeof f.blob?.slice !== 'function') throw err('bad_request', tNow('mobile.bridge.badRequest'));
  return { name: String(f.name || 'file').slice(0, 200), blob: f.blob, size: f.blob.size, image: !!f.image, ...(typeof f.id === 'string' && UPLOAD_ID.test(f.id) ? { id: f.id } : {}) };
}

// 작은 그림: { name, bytes(Uint8Array) } → Mac이 받는 { name, data(base64url) }. 128KB 를 넘으면 Mac이 too_big 으로 거절합니다.
function imagePayload(image) {
  if (!image || !(image.bytes instanceof Uint8Array)) throw err('bad_request', tNow('mobile.bridge.badPicture'));
  return { name: String(image.name || tNow('mobile.bridge.picture')).slice(0, 200), data: e2ee.toBase64url(image.bytes) };
}

/**
 * 한 범위(홈 대화·채널의 내 AI)의 지금 진행을 조각 목록으로 유지합니다.
 *   const view = new StreamView(await remote.solo.watch(key));  // 보기 시작할 때의 전체 조각
 *   remote.solo.on('stream', (e) => { if (e.scope.key === key && view.apply(e.items) === 'stale') view.reset(await remote.solo.watch(key)); });
 * apply 는 'ok' 또는 'stale'(놓친 조각이 있어 다시 watch 해야 함)을 돌려줍니다. 끝나면 live 가 null 이 됩니다.
 */
export class StreamView {
  constructor(snapshot = null) {
    this.reset(snapshot);
  }

  reset(snapshot) {
    const live = snapshot?.live || null;
    this.streamId = live?.streamId || null;
    this.parts = live ? live.parts.map((p) => ({ ...p })) : [];
    this.live = !!live;
    this.dropped = Number(live?.partsDropped) || 0; // 60개를 넘어 Mac 이 앞을 뺀 단계 수
    this.droppedIds = new Set(Array.isArray(live?.droppedIds) ? live.droppedIds : []); // 뺀 조각의 번호: 그 조각의 늦은 바뀜은 맨 뒤에 새로 붙이지 않고 버려요
    // 일하는 중 시계의 시작(이 폰의 시계 기준): Mac 이 알려 준 흐른 시간(elapsed)으로 세어 두 기기의 시계가 달라도 같은 시간이 보입니다. 옛 Mac 은 시작 시각(startedAt)만 줘서 그것을 씁니다.
    const elapsed = Number(live?.elapsed);
    const started = Number(live?.startedAt);
    this.since = !live ? 0 : Number.isFinite(elapsed) && elapsed >= 0 ? Date.now() - elapsed : started > 0 && started <= Date.now() ? started : 0;
  }

  apply(items = []) {
    let stale = false;
    for (const item of items) {
      if (item.begin) { this.streamId = item.streamId; this.parts = []; this.live = true; this.dropped = 0; this.droppedIds = new Set(); this.since = Date.now(); continue; }
      if (item.streamId !== this.streamId) { stale = true; continue; }
      if (item.end) { this.live = false; continue; }
      for (const c of item.changes || []) {
        if (this.droppedIds.has(c.id)) continue;
        const i = this.parts.findIndex((p) => p.id === c.id);
        if ('add' in c) {
          const prev = i >= 0 ? this.parts[i] : null;
          const text = prev?.text ?? '';
          if (text.length !== c.from) { stale = true; continue; }
          const next = { ...(prev || {}), ...c, text: text + c.add };
          delete next.from;
          delete next.add;
          if (i >= 0) this.parts[i] = next; else this.parts.push(next);
        } else if (i >= 0) this.parts[i] = c.kind === 'thinking' ? { ...this.parts[i], ...c } : { ...c }; // 생각 조각은 제목이 빠진 바뀜(끝남·걸린 시간)이 와도 앞의 제목을 지키려 합쳐요
        else this.parts.push({ ...c });
      }
    }
    return stale ? 'stale' : 'ok';
  }
}
