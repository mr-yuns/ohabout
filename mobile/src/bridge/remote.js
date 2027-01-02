// 원격 내 AI의 폰 쪽 연결 API(docs/remote-ai.md): 폰에서 홈 대화·채널의 내 AI를 쓰면 실제 실행은 같은 사용자의 Mac이 하고, 결과가 실시간으로 옵니다.
// 요청과 이벤트는 방 서버 소켓의 { type: 'remote' } 메시지로 오가고, 내 공개 열쇠로 잠겨 있어 서버는 읽지 못합니다(app/core/remote.mjs).
// 화면은 이 객체(room.remote)만 씁니다. 열쇠는 다리 안에만 있고, 화면은 평문 결과와 이벤트만 받습니다.
//
//   remote.macs                       내 Mac 목록 [{ sid, device, online, lastSeen, activeAt? }] (서버의 mac_status)
//   remote.mac                        지금 요청을 보낼 Mac(고른 Mac, 없으면 가장 최근에 쓴 켜진 Mac). 없으면 null
//   remote.pickMac(sid|null)          보낼 Mac 고르기(null 이면 자동)
//   remote.forTask({ mac })            작업 화면이 쓰는 다리(TaskRemote): 고른 Mac 이 저절로 바뀌어도 그 작업을 만든 Mac 하고만 이야기해요. 작업 하나의 요청은 모두 이것으로
//   remote.macGen                     보낼 Mac 이 (다시) 켜질 때마다 1씩 오름. Mac 앱이 다시 시작돼 같은 Mac 이 꺼졌다 켜진 것도 셈(화면이 목록을 다시 받는 신호)
//   remote.info()                     Mac 정보: { device, ais: [{ id, name?, connected?, ok, available?, login?, choices? }](claude·codex·연결한 ACP 에이전트. llm·internal 은 버림), folders, defaultFolder, approvals }
//   remote.solo.list()/history(key, cursor)/read(key)/pin(key, pinned)/rename(key, name)/fork(key)/manage('archive'|'delete', key)/start(ai, folder, model?, effort?)/send(key, text, { image, files, onProgress, onUploaded, batch, now })/stop(key)/watch(key)/unwatch(key)
//   remote.room.ask(roomId, text, { image, files, onProgress, onUploaded, batch, askId, now })/log(roomId, cursor)/stop(roomId)/watch(roomId)/unwatch(roomId)
//   remote.queue.steer(scope): 첫 대기 요청을 지금 하는 일에 끼워 넣기 → { steered }. now·queue.steer 는 Mac 의 info.steer 일 때만 화면이 써요(옛 Mac 은 늘 대기열)
//   remote.review.list(scope, req)/diff(scope, req)/act(scope, req): 변경 사항 보기와 담기·빼기·되돌리기(info.reviewAct 인 Mac). scope: { kind:'solo', key } | { kind:'room', roomId }, req: { folder, scope('uncommitted'|'staged'|'turn'|'branch'), base?, turn?, path?, action?, hunk?, hash?, confirm? }
//   remote.ws.info(roomId)/open(roomId, { carry, folder? })/on(roomId, fn): 작업 공간(3a). folder: 폴더가 없을 때 폰이 고른 폴더(3b 검토 F9, Mac 이 remoteFolder 로 다시 판단)
//   remote.taskOptions(key, options?, { confirm, mac }?): 에이전트 작업의 모델·추론 강도·승인 방식(작업 화면 칩). options 없이 부르면 읽기만
//   remote.botOptions(roomId, ai, options?): 채팅방 봇의 모델·추론 강도(머리글의 내 봇 시트, Mac 의 botOptions 칸). options 없이 부르면 읽기만
//   remote.approvals.list()/respond(id, answer, expectedMacSid)
//   remote.ask.status()/notice(key)/start({ question, spaceId, turns, context })/stop(id)/find(query, spaceId): AI에게 묻기·메시지 찾기(Mac 이 답함). start 는 { id, agent } 를 주고 답·실패는 'ask' 이벤트({ id, state: 'answer'|'error', ... })로 와요.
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
// confirm_needed(이 폰에서 물어야 함, #orAgree) · answered(이미 답한 승인) · phone_update(폰 앱을 업데이트해야 함) · mac_changed · mac_only · folder_unconfirmed · bad_request · bad_op · too_big · rate_limited · busy · 그 밖에 Mac이 돌려준 코드
import { REMOTE_FILE_PART, remoteAiScope } from '@core/remote.mjs';
import { cleanPlace, isClean, mayTellPlace, readBlob } from './placeWork.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { t as tNow } from '@core/i18n/index.mjs';
import { Emitter, REMOTE_DIR, RemoteReplay, e2ee, isRemoteId, openSigned, sealDrop, sealSigned } from '@core/index.mjs';

// Mac 이 repeats_left 로 돌려보낼 수 있는 요청 → 물음이 말할, 하려던 일(@app/lib/roomExit.js stopsAsk)
export const STOPS_FOR = { 'ws.flowStart': 'start', 'ws.flowNote': 'note', 'ws.handoff': 'handoff', 'ws.handoffRetry': 'retry', 'ws.continueChannelWork': 'look', 'ws.reviewDecision': 'carry', 'ws.taskCarry': 'carry', 'ws.platform': 'platform', 'ws.newSession': 'fresh', 'ws.adoptSession': 'move', 'solo.manage': 'archive', 'room.ask': 'chat' };

const TIMEOUT_MS = 30e3;
const SILENT_MS = 10e3; // 켜진 것으로 보이는 Mac 이 기기 번호를 물어도 이만큼 답이 없으면 죽은 연결로 봐요(#settled)
// Mac 이 AI 를 실제로 돌려 답하는 요청은 더 기다려요(문장 다듬기: 30초를 넘기면 Mac 은 계속 도는데 폰만 'Mac이 조용해요'로 끝났어요).
// 일하는 작업을 멈추고 정리하는 보관·삭제(멈추기·닫기에 각각 15초까지)와 세션을 복사하는 분기는 30초를 넘을 수 있어요
const SLOW_OPS = { 'room.rewrite': 120e3, 'room.summarize': 60e3, 'solo.manage': 60e3, 'solo.fork': 60e3, 'ws.adoptSession': 60e3 }; // 가져오기는 지난 대화를 다 읽고 작업 공간을 열 수 있어요
const SID = /^[0-9a-f]{24}$/;
const AGENT_ID = /^[a-z0-9-]+$/;
const DROPPED_AGENTS = new Set(['llm', 'internal']);
const err = (code, message, extra = {}) => Object.assign(new Error(message), { code }, extra);
// turn.part 의 자리: 기록 줄(entry, 받은 쪽 cursor)이나 도는 차례(stream)나 보조 에이전트 상세(task: task.log 와 같은 번호)
const taskArgs = (ref) => Object.fromEntries(['taskId', 'toolUseId', 'thread'].filter((k) => typeof ref?.[k] === 'string' && ref[k]).map((k) => [k, ref[k]]));
const placeArgs = (at) => (at?.task ? { task: taskArgs(at.task) } : typeof at?.stream === 'string' && at.stream ? { stream: at.stream } : { entry: at?.entry, ...(typeof at?.cursor === 'string' && at.cursor ? { cursor: at.cursor } : {}) });
const DOC_PAGES_MAX = 64; // Mac 의 TURN_PAGES_MAX
const PAGE_RETRY_CODES = new Set(['rate_limited', 'timeout', 'busy']);
const PAGE_RETRIES = [400, 1200]; // 쪽 하나를 다시 묻기 전에 기다리는 시간(ms)
/**
 * 쪽으로 나눠 오는 값(turn.part·turn.entry·review.diff paged): 0쪽부터 같은 Mac 에 차례로 물어 data 를 이어 붙여 JSON 으로 읽어요.
 * 받는 사이 값이 바뀌면(rev 가 다름) 처음부터 한 번 더 받아요. plain(값): 쪽으로 나눌 줄 모르는 옛 Mac 이 값을 그대로 주면 그것으로 답해요.
 */
async function pagedDoc(v, op, args, { plain = null } = {}) {
  const mac = v.mac?.sid;
  // 쪽 하나가 잠깐 막히면(서버 속도 제한·응답 늦음·Mac 바쁨) 조금 기다렸다가 그 쪽만 다시 물어요
  const ask = async (a) => {
    for (let i = 0; ; i++) {
      try { return await v.request(op, a, mac); } catch (e) {
        if (i >= PAGE_RETRIES.length || !PAGE_RETRY_CODES.has(e?.code)) throw e;
        await new Promise((ok) => { setTimeout(ok, PAGE_RETRIES[i]); });
      }
    }
  };
  for (let round = 0; round < 2; round++) {
    const first = await ask(args);
    if (plain && first && typeof first === 'object' && typeof first.data !== 'string') return plain(first);
    const pages = Number(first?.pages);
    if (typeof first?.data !== 'string' || !Number.isSafeInteger(pages) || pages < 1 || pages > DOC_PAGES_MAX) throw err('bad_request', tNow('mobile.message.tryLater'));
    const all = [first.data];
    for (let page = 1; page < pages; page++) {
      const next = await ask({ ...args, page });
      if (next?.rev !== first.rev || typeof next?.data !== 'string') break;
      all.push(next.data);
    }
    if (all.length === pages) return JSON.parse(all.join(''));
  }
  throw err('busy', tNow('mobile.message.tryLater'));
}
// 옛 Mac 이 모르는 요청(bad_op)은 어느 화면에서 났든 이 한 문장으로 말해요(D-24). 안 되는 칸은 화면이 그리지 않고, 그 Mac 은 설정 › Mac 연결에 '업데이트 필요'로 보여요.
const NEEDS_UPDATE = 'mobile.mac.needsUpdate';
const SERVER_ERROR_KEYS = { offline: 'macOffline', too_big: 'tooBig', rate_limited: 'rateLimited', busy: 'macBusy', bad_request: 'processFailed' };
// 읽을 때 지금 언어로 풀어요(모듈이 뜰 때 풀면 언어를 바꿔도 그대로).
const serverError = (code) => (Object.hasOwn(SERVER_ERROR_KEYS, code) ? tNow(`mobile.bridge.${SERVER_ERROR_KEYS[code]}`) : '');
const FULL_PARTS_MAX = 8; // 선명한 그림 조각 수 상한(Mac 은 1M 글자 ÷ 180K = 6조각까지 줌)
const FULL_RETRY_MS = 2500; // 선명한 그림 조각이 잦다고 거절되면(rate_limited) 쉬는 시간: 2.5초 → 5초 → 10초 → 20초(조금씩 흔들어서)
const FULL_RETRIES = 4;
const FULL_RETRY_MAX_MS = 20e3;
// 새 작업의 여러 파일(solo.file, PH-018 후속): 조각 하나를 보낸 뒤 다음 조각까지 적어도 이만큼 쉬어요. 서버의 사용자당 10초 4MB 중
// 절반쯤만 써서(잠근 조각 약 233KB × 10초 10개) 같은 때 오가는 진행·결과가 막히지 않게 해요. 잦다고 거절되면(rate_limited) 쉬었다가 같은 조각을 다시 보내요.
const FILE_PACE_MS = 1000; // 차례로만 받는 옛 Mac 에 조각을 보낼 때 조각 사이 쉬는 시간
const FILE_WINDOW_MAX = 4; // 한 파일의 조각을 답을 기다리지 않고 한꺼번에 보내는 수의 상한(Mac 의 info.attach.window 와 작은 쪽)
const FILE_RETRIES = 5;
const DROP_WAIT_MS = 120e3; // 서버로 올린 파일을 Mac 이 받아 풀고 둘 때까지 기다리는 시간(20MB 를 Mac 이 내려받는 시간)
const DROP_OFF_MS = 10 * 60e3; // 서버가 서버 올리기를 모를 때(옛 서버) 다시 해 보기까지
const DROP_SHOWN = 0.9; // 서버에 다 올리면 진행 고리를 이만큼까지(나머지는 Mac 이 받아 둔 뒤)
const DROP_ASK_FIRST = 1024 * 1024; // 이보다 큰 파일은 올리기 전에 Mac 에 한도부터 물어요(작업이 없거나 가득 찼는데 헛되이 다 올리지 않게)
const SENT_VIDEO_PARTS_MAX = 200; // 보낸 동영상 조각 수 상한(Mac sentImages.mjs 와 같음, 20MB ÷ 128KB = 160)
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
const EVENTS = new Set(['stream', 'activity', 'entry', 'error', 'approval', 'approval_closed', 'settings', 'ws', 'solo', 'ask', 'extra', 'queue', 'svcBots', 'options', 'tools']); // options: 그 대화의 모델·승인 방식이 바뀜(칩을 다시 읽기) // queue: 대기 요청 수가 바뀜 // solo: Mac 의 작업 목록이 바뀜(다시 받기) · svcBots: 서비스 봇이 바뀜(그 화면을 연 폰에만) · tools: 그 Mac 의 도구가 바뀜
const soloScope = (key) => ({ kind: 'solo', key });
const roomScope = (roomId) => ({ kind: 'room', roomId });

export class RemoteAi extends Emitter {
  /**
   * @param {object} o
   * @param {(msg: object) => void} o.send 방 서버 소켓으로 보내기
   * @param {() => ({userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey:string, signKey:Uint8Array}|null)} o.me 내 열쇠(로그인 전이면 null)
   * @param {(grant: {provider:string,scope:string,roomId:number|null}) => Promise<boolean>} [o.authorizeAi] 전송 범위별로 동의한 경우만 true
   * @param {(n: number, jobs: number, what: string, more: object) => Promise<boolean>} [o.confirmRepeats] 하려던 일(what)과 함께 되풀이 n개·백그라운드 작업 jobs개가 멈춘다고 물어 그 일의 단추를 누르면 true
   * @param {(q: { ask: 'folder'|'home'|'elsewhere', name?: string, warn?: string, dir?: string, servers?: string, n?: number, more?: number }) => Promise<boolean>} [o.confirmUse] Mac 이 처음 쓰는 폴더 등을 물음. 승인하면 true
   * @param {boolean} [o.requireSigned] 서명 없는 Mac 의 결과·이벤트도 버림(옛 Mac 을 더 이상 받지 않을 때)
   * @param {{get:(userId:number)=>boolean, set:(userId:number)=>void}} [o.signedStore] 이 계정이 서명을 받은 적 있다는 표시의 보관소
   * @param {number} [o.timeoutMs] 답을 기다리는 시간 @param {() => number} [o.now]
   */
  constructor({ send, me, authorizeAi, confirmRepeats, confirmUse, checkPlace = unasked, timeoutMs = TIMEOUT_MS, now = Date.now, retryMs = FULL_RETRY_MS, filePaceMs = FILE_PACE_MS, drop = null, requireSigned = false, signedStore = null, pickStore = null, twinStore = null }) {
    super();
    this.filePaceMs = filePaceMs;
    this.checkPlace = checkPlace; // (bytes, { name, placeOk }) → { bytes: 찍은 위치를 뺀 내용, placeOk } (content.mjs checkPlace)
    this.authorizeAi = authorizeAi;
    this.confirmRepeats = confirmRepeats;
    this.confirmUse = confirmUse;
    this.notViewed = new Set(); // 변경 사항을 보려다 폴더를 쓰지 않기로 한 작업(key)
    this.requireSigned = requireSigned;
    this.deviceOf = new Map(); // Mac 세션 번호 → 그 Mac 이 서명하며 알려 준 기기 번호
    this.fileWindow = new Map(); // Mac 세션 번호 → 한꺼번에 보내도 되는 조각 수(그 Mac 의 info.attach.window, 없으면 차례로 하나씩)
    // 파일을 서버에 한 번에 잠가 올리는 길(카톡처럼, POST /api/me/drops): { ready() → 서버가 이 길을 아는지(/api/health 의 drops), put(sealed, onSent, stopped) → { drop: { id } }, remove(id) }.
    // 없거나 ready 가 아니면 조각으로만
    this.drop = drop;
    this.dropMacs = new Set(); // 서버로 받는 Mac(info.attach.drop)의 세션 번호
    this.dropOffAt = 0; // 서버가 알린 것과 달리 이 길이 없으면(404·426) 그때부터 DROP_OFF_MS 동안은 조각으로만
    this.learning = new Map(); // Mac 세션 번호 → 기기 번호를 알아내려고 보낸 'info' (mac_changed 뒤 다시 보내기, #send)
    this.signedStore = signedStore; // { get(userId): boolean, set(userId): void } 서명을 받은 계정 표시를 기기에 남김(재실행 뒤에도 유지)
    this.signedUsers = new Set(); // 서명 있는 메시지를 한 번이라도 받은 계정
    this.retryMs = retryMs;
    this.sendFn = send;
    this.meFn = me;
    this.timeoutMs = timeoutMs;
    this.now = now;
    this.macs = [];
    this.listed = false; // 이번 로그인에 내 Mac 목록을 받았는지: 받기 전의 빈 목록은 'Mac 을 쓴 적 없음'이 아니에요
    this.stuck = false; // 목록을 기다려도 오지 않을 것인지(setStuck)
    this.outdated = new Set(); // 앱을 업데이트해야 하는 Mac 의 세션 번호(모르는 요청을 받은 Mac)
    this.phoneOff = new Set(); // 폰에서 작업 공간 사용을 꺼 둔 Mac(sid)
    this.picked = null;
    this.pickStore = pickStore; // { get(): { sid, device }|null|undefined(로그인한 계정을 아직 모름), set(value|null) } 고른 Mac 을 계정마다 기기에 남김
    this.twinStore = twinStore; // { get(): 기기 번호들|null|undefined(로그인한 계정을 아직 모름), set(기기 번호들) } twins 를 계정마다 기기에 남김
    this.going = new Set(); // 동의를 묻거나 파일을 올리며 가는 중인 요청 { sid: 가는 Mac, home: 화면은 다른 Mac 을 봄(알림을 열기 전의 Mac 으로 돌아갔거나, 보냈던 Mac 으로 다시 보냄) }
    this.lent = null; // 알림이 잠깐 바꾸기 전에 고른 Mac { pick }(returnMac)
    this.pick = null; // 고른 Mac { sid, device, keep, seen }. device: 다시 로그인해 번호가 바뀐 같은 Mac 을 알아보는 이름, keep: 기기에 남기는지, seen: 이름은 같지만 함께 켜져 있던 다른 Mac 들, was: 다시 로그인한 것으로 보고 옮기기 전의 번호
    this.pickRead = false; // 이 계정의 남긴 값을 읽었는지
    this.macGen = 0;
    this.picks = 0; // 사람이 Mac 을 직접 고른 횟수(자동을 고른 것도). 작업 화면은 연 뒤에 고른 것만 따라가요(TaskRemote)
    this.lists = 0;
    this.seenMacs = new Map(); // 이번 실행에서 본 Mac: sid → { device, first·last: 처음·마지막으로 본 목록의 차례, on, ups: 켜진 횟수, heir: 다시 로그인해 이어받은 번호, named: 처음 본 이름, beside: 함께 켜져 있던 번호들, heard: 그중 함께 켜진 동안 이 Mac 이 답한 것을 들은 번호들, asked: 기기 번호를 물은 때(답하면 0), silent: 물어도 답이 없던 동안 함께 켜져 있던 번호들 }
    this.twins = new Set(); // 두 Mac 이 함께 쓰는 기기 번호(이전 도우미로 자료를 통째로 옮긴 Mac): 이 번호로는 같은 기기인지 알 수 없어요
    this.twinRead = false;
    this.waiting = new Map(); // 요청 번호 → { resolve, reject, timer, macSid }
    this.replay = new RemoteReplay({ now });
    Object.assign(this, this.#groups(this)); // solo·tasks·turn·wait·queue·review·ai·approvals
    this.room = {
      ...scopedOn(this, 'room'),
      // files(채널의 내 AI, Mac 의 info.attach.room 일 때만): solo.send 와 같은 모양·같은 흐름(조각은 room.file). 옛 Mac 에는 화면이 그림 한 장 image 만 줘요.
      ask: (roomId, text, o = {}) => this.#saying(roomScope(roomId), () => this.#sendTo(this, o.to, 'room.ask', { roomId, text, ...attachArgs(o), ...(o.askId ? { askId: o.askId } : {}), ...(o.now === true ? { now: true } : {}) })), // now·to: solo.send 와 같음
      // 문장 다듬기(Mac 입력창과 같은 길): style 'short'|'polite'|'question' → { text }. 옛 Mac 은 bad_op
      rewrite: (roomId, text, style) => this.request('room.rewrite', { roomId, text, style }),
      // 놓친 내용 요약(Mac 의 [요약]): afterId 뒤의 글을 요약해 작업 공간에 남겨요 → { count, held }. 옛 Mac 은 bad_op
      summarize: (roomId, afterId) => this.request('room.summarize', { roomId, afterId }),
      // 판정 카드의 [다시 조사 요청](Mac 과 같은 길): 메모를 붙여 작업 공간 에이전트가 답을 다시 써요 → { ok }. 옛 Mac 은 bad_op
      redraft: (roomId, requestId, questionId, note) => this.request('room.redraft', { roomId, requestId, questionId, note }),
      // 작업 공간 기록의 질문 답 카드(Mac 과 같은 길): action 'share'(o.share·o.sources 는 폰에서 고친 글)·'discard'·'retry' → { ok }
      answerReview: (roomId, entryId, action, o = {}) => this.request('room.answerReview', { roomId, entryId, action, ...(action === 'share' ? { share: o.share, ...(o.sources !== undefined ? { sources: o.sources } : {}), ...(typeof o.edited === 'boolean' ? { edited: o.edited } : {}) } : {}), ...(o.base ? { base: o.base } : {}) }), // base: 본 글의 표(그사이 고쳐졌으면 changed)
      // 답 카드에서 고치던 칸(share·sources)을 Mac 의 고친 글 보관소에(Mac 화면과 같은 자리). 옛 Mac 은 bad_op
      answerEdit: (roomId, entryId, field, value, base = '') => this.request('room.answerEdit', { roomId, entryId, field, value, ...(base ? { base } : {}) }), // → { ok, base }
      // 나에게 온 질문 카드의 내 봇 조사(Mac 과 같은 길, info.qMarks): 이 Mac 의 표 → { pending, failed, queued, autoFrom, canInvestigate } · [다시 조사] · [취소]
      questionMarks: (roomId) => this.request('room.questionMarks', { roomId }),
      retryQuestion: (roomId, questionId, unanswered = false) => this.request('room.retryQuestion', { roomId, questionId, ...(unanswered ? { unanswered: true } : {}) }),
      cancelQuestion: (roomId, questionId) => this.request('room.cancelQuestion', { roomId, questionId }),
      log: (roomId, cursor = null, to = '') => this.#sendTo(this, to, 'room.log', { roomId, cursor }),
      stop: (roomId) => this.#stopping(roomScope(roomId), () => this.request('room.stop', { roomId })),
      watch: (roomId) => this.request('room.watch', { roomId }),
      unwatch: (roomId) => this.request('unwatch', { scope: roomScope(roomId) }),
    };
    // 작업 공간(3a): 보기·[작업 공간 열기](carry: 옛 기록 이어 가기). 닫기는 Mac 에서만(지울 것을 Mac 에서 확인). 바뀌면 'ws' 이벤트.
    this.ws = {
      info: (roomId) => this.request('ws.info', { roomId }).then((v) => v.workspace),
      stops: (roomId) => this.request('ws.info', { roomId, stops: true }).then((v) => v.stops || null), // 그 채널을 떠나면 끊기는 백그라운드 작업·되풀이의 수(없거나, 셈을 모르는 옛 Mac 이면 null)
      open: (roomId, { carry = false, folder, skipFirst = false } = {}) => this.request('ws.open', { roomId, carry: carry === true, ...(folder !== undefined ? { folder } : {}), ...(skipFirst ? { skipFirst: true } : {}) }).then((v) => v.workspace),
      // [채널 내용 먼저 살펴보기](묻고 시작): 열기만으로는 요청이 나가지 않고 이 단추로 첫 요청을 보내요(Mac 과 같은 길)
      continueChannelWork: (roomId) => this.#start('ws.continueChannelWork', { roomId }).then((v) => v.workspace),
      reviewDecision: (roomId, messageId) => this.#start('ws.reviewDecision', { roomId, messageId }),
      // 흐름 작업 [시작]·[지시 더하기](3a-2): Mac 이 할 일·차례·작업 공간을 다시 봐요. carry: true·false·null(옛 대화가 있으면 Mac 이 ws_choose 로 돌려보냄)
      flowStart: (roomId, taskId, { carry = null, folder } = {}) => this.#start('ws.flowStart', { roomId, taskId, carry, ...(folder !== undefined ? { folder } : {}) }),
      flowUnqueue: (roomId, taskId) => this.request('ws.flowUnqueue', { roomId, taskId }),
      flowAuto: (roomId, on) => this.request('ws.flowAuto', { roomId, on: on === true }).then((v) => v.workspace), // "내 에이전트가 할 일 제안"
      flowNote: (roomId, taskId, text, { carry = null, folder } = {}) => this.#start('ws.flowNote', { roomId, taskId, text, carry, ...(folder !== undefined ? { folder } : {}) }),
      flowLeave: (roomId) => this.request('ws.flowLeave', { roomId }), // 저절로 참여한 작업 흐름을 그만둠
      // 기준 문서의 채널 이해 요약 확인: action 'confirm'·'correct'(text 고칠 점) → 작업 공간 정보. 할 일 제안 조사는 그 뒤 알림으로
      flowBrief: (roomId, entryId, action, text = '') => this.request('ws.flowBrief', { roomId, entryId, action, ...(action === 'correct' ? { text } : {}) }).then((v) => v.workspace),
      // 진행 단계의 "내가 확인할 것"(Mac FlowChecks 와 같은 카드, info.flowChecks): 읽기 → checks, 처리 → { ok } (그사이 바뀌었으면 changed, 새 상태는 'ws' 알림으로)
      flowChecks: (roomId) => this.request('ws.flowChecks', { roomId }).then((v) => v.checks),
      flowPlan: (roomId, entryId, action, edited = null) => this.request('ws.flowPlan', { roomId, entryId, action, ...(action === 'approve' && edited ? { items: edited.items, questions: edited.questions } : {}) }),
      flowResult: (roomId, entryId, action, edited = {}) => this.request('ws.flowResult', { roomId, entryId, action, ...edited }), // edited: share·handoff·basisStamp·questions·answer·task(이어 할 할 일이 있는지)
      flowAssigned: (roomId, taskId, action, edited = {}) => this.request('ws.flowAssigned', { roomId, taskId, action, ...edited }), // edited: title·note·expectedRevision
      flowAnswerPlan: (roomId, entryId, condition, answer) => this.request('ws.flowAnswerPlan', { roomId, entryId, condition, answer }),
      flowReplan: (roomId, fresh = false) => this.request('ws.flowReplan', { roomId, fresh: fresh === true }),
      consultReask: (roomId, questionId, to) => this.request('ws.consultReask', { roomId, questionId, to }), // → { answered?, closed? }
      // 작업 공간 ⋯ 메뉴(Mac 과 같은 길, info.wsMenu): 지금 값 → { ai, session, folder, extras, autoAnswer, autoAnswerOn, reviewBeforeShare, switchBlock }
      menu: (roomId) => this.request('ws.menu', { roomId }),
      rename: (roomId, name) => this.request('ws.rename', { roomId, name }),
      newSession: (roomId) => this.#start('ws.newSession', { roomId }), // 남은 되풀이가 멈추면 폰이 물어요
      // 에이전트 작업 가져오기(info.wsAdopt): Mac 창과 같은 목록 → { ai, rows[{ key, name, folder, at, why? }] } · 옮기기 → 작업 공간 정보, 묻고 취소하면 null.
      // Mac 창의 물음(옮길지·폴더 바꿈·MCP 서버·끊기는 것)은 confirm_needed 로 이 폰이 묻고(#orAgree), 그 뒤 남은 되풀이는 repeats_left 로 물어요(#orAsk)
      adoptable: (roomId) => this.request('ws.adoptable', { roomId }),
      adoptSession: async (roomId, ai, key) => {
        const mac = this.mac?.sid;
        const r = await this.#orAgree((agree) => this.#orAsk('ws.adoptSession', (more) => this.request('ws.adoptSession', { roomId, ai, key, ...agree, ...more }, mac)));
        return r ? r.workspace : null;
      },
      exportLog: (roomId, progress, signal) => this.#fileParts(this, 'ws.export', { roomId }, progress, signal, true), // → { blob, name }
      memoryFile: (roomId, progress, signal) => this.#fileParts(this, 'ws.memory', { roomId }, progress, signal, true), // 작업 기억(WORK.md, info.wsMemory) → { blob, name }
      autoAnswer: (roomId, value) => this.request('ws.autoAnswer', { roomId, value }),
      review: (roomId, on, { widen = false } = {}) => this.request('ws.review', { roomId, on: on === true, ...(widen ? { widen: true } : {}) }), // widen: 끌 때 Mac 과 같은 글로 물어 받은 동의
      extraFolders: (roomId, change) => this.request('ws.extraFolders', { roomId, ...change }), // change: { add: 폴더 시트에서 고른 경로, widen: 물어 받은 동의 } | { remove: 지금 목록의 경로 }
      clearLog: (roomId) => this.request('ws.clearLog', { roomId }),
      // 남의 글이 든 세션 알림 닫기(3a-2)
      noticeClose: (roomId) => this.request('ws.noticeClose', { roomId }).then((v) => v.workspace),
      memoryOk: (roomId, mark) => this.request('ws.memoryOk', { roomId, ...(mark ? { mark } : {}) }).then((v) => v.workspace),
      // 봇 → 작업 공간 넘기기(3b): 카드의 [넘기기](Mac 이 카드·글을 다시 읽어 처리), 결과의 [방에 올리기]·[다시 하기]. carry: true·false·null(ws_choose)
      handoff: (roomId, messageId, { carry = null, folder } = {}) => this.#start('ws.handoff', { roomId, messageId, carry, ...(folder !== undefined ? { folder } : {}) }),
      handoffPost: (roomId, entryId, text) => this.request('ws.handoffPost', { roomId, entryId, text }),
      handoffRetry: (roomId, entryId) => this.#start('ws.handoffRetry', { roomId, entryId }),
      // 옛 맡긴 일 카드: [그만두기] → { cancelled } · [작업 공간에서 이어 하기] → { started, cancelled, workspace }(폴더 없음 no_folder·옛 대화 고르기 ws_choose 면 정해 다시)
      taskCancel: (roomId, entryId) => this.request('ws.taskCancel', { roomId, entryId }),
      taskCarry: (roomId, entryId, { carry = null, folder } = {}) => this.#start('ws.taskCarry', { roomId, entryId, carry, ...(folder !== undefined ? { folder } : {}) }),
      // 말로 바꾼 할 일의 [바꾸기]·[되돌리기] → 새 taskChange
      taskChange: (roomId, entryId, action) => this.request('ws.taskChange', { roomId, entryId, action }).then((v) => v.taskChange),
      // 작업 공간 플랫폼 바꾸기(4단계): Mac 이 준비·바쁨을 다시 보고 바꿔요. → { changed, count, workspace }
      platform: (roomId, platform) => this.#start('ws.platform', { roomId, platform, stops: true }), // stops: 멈추는 백그라운드 작업도 물을 줄 앎
      // → 해제 함수
      on: (roomId, fn) => { const h = (data) => { if (data?.scope?.kind === 'room' && data.scope.roomId === roomId) fn(data.workspace); }; this.on('ws', h); return () => this.off('ws', h); },
    };
    // AI에게 묻기(이 Mac 화면의 묻기를 원격으로): 상태·시작·멈춤은 요청, 답은 ask 이벤트. 메시지 찾기(find)는 Mac 의 찾기 색인에서 미리보기·방·시각만 받아요.
    this.ask = {
      status: () => this.request('ask.status'),
      // 처음 안내에 동의함(폰에서 [물어보기]를 누른 때만). 안내를 보여 준 그 Mac 에만 저장해요.
      notice: (key, expectedMacSid) => this.request('ask.notice', { key }, expectedMacSid),
      // prior: 이어 묻기의 앞선 카드 번호·묻기 번호({ cards, runs }). 내용은 보내지 않고 Mac 이 이 폰에 보낸 기록으로 다시 만들어요(옛 Mac 은 버림)
      start: ({ question, spaceId = null, turns = [], context = null, prior = null, expectedProvider, active }) => this.request('ask.start', { question, spaceId, turns, expectedProvider, active, ...(context ? { context } : {}), ...(prior ? { prior } : {}) }),
      stop: (id) => this.request('ask.stop', { id }),
      // 답의 카드 [적용]·[승인]·[되돌리기](이 Mac 의 알림 설정인 카드만): 카드 번호와 할 일만 보내요. 답을 준 그 Mac 에만(다른 Mac 이면 mac_changed). → { state: 'done'|'undone'|'kept' }
      card: (id, what, expectedMacSid) => this.request('ask.card', { id, do: what }, expectedMacSid),
      find: (query, spaceId = null, filter = null) => this.request('ask.find', { query, spaceId, ...(filter ? { filter } : {}) }).then((v) => v.hits || []),
      on: (fn) => this.on('ask', fn),
      off: (fn) => this.off('ask', fn),
    };
    // 서비스 봇(Mac 이 돌리는 내 봇): 보기·글 보내기·[지금 하기]·멈추기만. 옛 Mac 은 bad_op.
    // askId: 지시마다 붙이는 번호(newId). 같은 번호로 다시 보내면 Mac 과 서버가 한 번만 받아요. 바뀌면 'svcBots' 이벤트 { active, changed? }(걸음만 바뀌면 changed 없음)
    this.svcBots = {
      list: () => this.request('svcBots.list').then((v) => v.bots),
      /** 확인할 것이 많아 한 번에 다 오지 않았으면(todo.rest) 이어서 받아 합쳐요 */
      open: async (botId, before = null) => {
        const v = await this.request('svcBots.open', { botId, ...(before ? { before } : {}) });
        for (let { rest, ...all } = v.todo || {}; rest !== undefined;) {
          const { todo } = await this.request('svcBots.todo', { botId, from: rest });
          all = { ...all, asks: [...all.asks, ...todo.asks], missed: [...all.missed, ...todo.missed], memory: todo.memory || all.memory };
          rest = todo.rest > rest ? todo.rest : undefined;
          v.todo = all;
        }
        return v;
      },
      // roomId: 결과 올릴 곳(봇을 둔 곳, Mac 봇 대화의 칩과 같음). 그 채널 것으로 보내기 허용을 물어요
      ask: (botId, text, askId, roomId = null) => this.request('svcBots.ask', { botId, text, askId, ...(roomId ? { roomId } : {}) }),
      runNow: (botId, askId) => this.request('svcBots.runNow', { botId, askId }),
      noSend: (botId, { provider, roomId }) => this.request('svcBots.noSend', { botId, provider, roomId }),
      // "확인할 것"에 답하기(Mac 봇 홈과 같은 일). mark: 이 폰이 본 글의 표시
      extAct: (id, action, mark = '') => this.request('svcBots.extAct', { id, action, ...(action === 'ignore' ? {} : { mark }) }),
      retry: (botId, id) => this.request('svcBots.retry', { botId, id }),
      memoryOk: (botId, mark) => this.request('svcBots.memoryOk', { botId, mark }),
      // 실패·멈춘 실행의 [다시 하기](Mac 봇 대화와 같음): 보내기 동의(service)를 본 뒤 → { runId }
      retryRun: (botId, runId) => this.request('svcBots.retryRun', { botId, runId }),
      // 봇이 낸 설정 제안 카드 적용(Mac 카드와 같은 확인을 거친 것만). picks: 제안 번호들, widen: 승인 방식을 넓히는 확인을 받음
      applySetup: (botId, runId, picks, widen = false) => this.request('svcBots.applySetup', { botId, runId, picks, ...(widen ? { widen: true } : {}) }),
      // 기억 정리 [되돌리기]: 정리 뒤에 기억이 또 바뀌었으면 changed_since(물은 뒤 force 로 다시)
      revertUpkeep: (botId, runId, force = false) => this.request('svcBots.revertUpkeep', { botId, runId, ...(force ? { force: true } : {}) }),
      // 둘러보기 제안 [넘기기](dismissed)·[시키기](asked, 봇 대화로 보내요: 보내기 허용을 봐요). index: 그 실행의 제안 번호
      suggest: (botId, runId, index, action) => this.request('svcBots.suggest', { botId, runId, index, action, ...(action === 'asked' ? { askId: e2ee.toBase64url(e2ee.randomBytes(16)) } : {}) }),
      // 원본에 [다시 보내기](보내지 못한 답, 그 봇의 실행 Mac 에서만: 아니면 not_host)
      resendReply: (botId, runId) => this.request('svcBots.resendReply', { botId, runId }),
      // 봇 설정 바꾸기(Mac 설정 화면과 같은 칸). 넓히는 바꾸기는 need_confirm → 확인을 받고 widen 으로 다시. → { bot }
      settings: (botId, patch, widen = false) => this.request('svcBots.settings', { botId, patch, ...(widen ? { widen: true } : {}) }),
      // 자동 실행 켜고 끄기: which { triggerId } 또는 { kind: mention·lookaround·upkeep }. 켤 때는 Mac 처럼 보내기 허용(자동 실행까지)을 봐요
      trigger: (botId, which, on) => this.request('svcBots.trigger', { botId, ...which, state: on ? 'on' : 'paused' }),
      // 봇 기억(SOUL.md·MEMORY.md) 읽기만. 그 봇의 실행 Mac 에서만(아니면 not_host)
      memory: (botId) => this.request('svcBots.memory', { botId }),
      /**
       * 이 Mac 에 남은 실행 기록(한 일·답 전문, Mac 봇 화면의 "한 일"과 [전체 보기]). text: 답 전문까지 쪽마다 받아 이어요(같은 Mac 에서만).
       * → { stepCodes, steps, textLength, cut?, text? } | null(실행 Mac 인데 기록이 없음). 실행 Mac 이 아니면 not_host
       */
      runLog: async (botId, runId, { text = false } = {}) => {
        const mac = this.mac?.sid;
        const first = await this.request('svcBots.runLog', { botId, runId }, mac);
        if (!first?.log || !text) return first?.log || null;
        let all = '';
        for (let part = 1; part < first.parts; part++) all += (await this.request('svcBots.runLog', { botId, runId, part }, mac)).text || '';
        return { ...first.log, text: all };
      },
      // 실행이 한 일 하나의 나머지(runLog 첫 쪽의 turn 이 실려 온 Mac, info.svcRunParts): turn.part 와 같은 { kind, input?, output?, diff?, text?, hasFull?, full? }
      runPart: (botId, runId, id, { full = false } = {}) => pagedDoc(this, 'svcBots.runPart', { botId, runId, part: id, ...(full ? { full: true } : {}) }).then((d) => d?.part || null),
      // 60단계를 넘어 뺀 실행의 모든 한 일(f1…, [전체 보기]) → { parts, partsDropped?, counts? }
      runTurn: (botId, runId) => pagedDoc(this, 'svcBots.runPart', { botId, runId, whole: true }).then((d) => d?.turn || null),
      cancel: (botId, runId) => this.#stopping({ kind: 'svc', botId, runId }, () => this.request('svcBots.cancel', { botId, runId })),
      newId: () => e2ee.toBase64url(e2ee.randomBytes(16)),
    };
  }

  /** 이 폰에서 멈추기 → 정말 멈췄는지(Mac 의 { stopped }). 보내기 전에 'stopping' { scope, on: true } 을, 끝나면 { on: false, stopped } 를 알려요. 승인 대기 목록이 듣고 내가 멈춰서 닫힌 요청은 알리지 않아요 */
  async #stopping(scope, run) {
    this.emit('stopping', { scope, on: true });
    let stopped = false;
    try { stopped = (await run())?.stopped === true; return stopped; } finally { this.emit('stopping', { scope, on: false, stopped }); }
  }

  /** 이 폰에서 말을 보내기. 보내기 전에 'saying' { scope, send, on: true } 를, 끝나면 { on: false, ok: 갔는지 } 를 알려요. 승인 대기 목록이 듣고 내 말이 답이 되어 닫힌 계획 카드는 알리지 않아요 */
  async #saying(scope, run) {
    const send = {}; // 이 보내기 하나를 가리키는 표
    this.emit('saying', { scope, send, on: true });
    let ok = false;
    try { const r = await run(); ok = true; return r; } finally { this.emit('saying', { scope, send, on: false, ok }); }
  }

  /**
   * 한 작업의 요청 묶음들. v: 어느 Mac 에 보낼지 정하는 것(mac·request·on) — 이 다리 자신(고른 Mac)이거나 작업 화면의 것(TaskRemote, 그 작업의 Mac)
   */
  #groups(v) {
    const solo = {
      ...scopedOn(v, 'solo'),
      // again: 사람이 다시 시도함(Mac 이 읽지 못한 플랫폼을 새로 읽음). 줄 목록에 붙는 failed·waiting: Mac 이 아직 읽지 못한 플랫폼(읽다 실패·읽는 중)
      list: (again = false) => { const mac = v.mac?.sid; return v.request('solo.list', { channels: true, ...(again ? { again: true } : {}) }).then((r) => Object.assign((r.rows || []).map((row) => ({ ...row, mac })), r.failed && { failed: r.failed }, r.waiting && { waiting: r.waiting })); }, // mac: 그 줄의 작업이 있는 Mac(작업 화면을 열 때 함께 넘겨요)
      history: (key, cursor = null, to = '') => this.#sendTo(v, to, 'solo.history', { key, cursor }),
      read: (key) => v.request('solo.read', { key }), // 보고 있는 작업의 새 답변을 읽음으로(Mac 의 점도 꺼짐)
      // 목록 줄의 밀기·길게 누르기(Mac 작업 메뉴와 같은 실행부). 옛 Mac 은 bad_op
      pin: (key, pinned) => v.request('solo.pin', { key, pinned }),
      rename: (key, name) => v.request('solo.rename', { key, name }),
      fork: async (key) => { const mac = v.mac?.sid; return (await this.#orAgree((agree) => v.request('solo.fork', { key, ...agree }, mac)))?.key || ''; }, // 묻고 취소했으면 ''
      // told: 확인 시트가 함께 멈춘다고 이미 말한 되풀이의 수(그 안이면 다시 묻지 않음)
      // undo: 보관 알림의 [되돌리기](Mac 이 닫았던 탭도 다시 엶). 옛 Mac 은 이 칸을 보지 않아요
      // held: 확인 시트가 멈춘 뒤 보내지 않은 요청이 있다고 말함. 말하지 않았는데 있으면 Mac 이 거절해요
      manage: async (action, key, busy = false, told = 0, undo = false, held = false) => {
        const mac = v.mac?.sid;
        const res = await this.#orAsk('solo.manage', (more) => v.request('solo.manage', { action, key, busy: !!busy, ...(told > 0 ? { stopRepeats: true, repeats: told } : {}), ...(undo ? { undo: true } : {}), ...(held ? { held: true } : {}), ...more }, mac)) ?? { cancelled: true };
        if (action === 'delete' && res?.ok > 0) this.emit('deleted', key);
        return res;
      },
      // effort(새 작업 시트의 추론 강도, 빈 글은 "기본"): 주면 모델도 빈 글까지 그대로 보내 Mac 이 고른 둘을 그 작업에 적어요. 옛 Mac(info.startEffort 없음)에는 보내지 않아요.
      // mode(새 작업 시트에서 바꾼 승인 방식, PH-018): 바꿨을 때만 보내요. 옛 Mac(info.startMode 없음)에는 보내지 않아요(화면이 칩을 그리지 않음).
      // confirm: 보호를 크게 낮추는 방식인지 물어 [바꾸기]를 받음(info.startConfirm 인 Mac)
      // 처음 쓰는 폴더(info.askFolders)면 묻고, 취소면 cancelled 로 던져 쓴 글이 시트에 남아요
      start: async (ai, folder = '', model, effort, mode, confirm = false) => {
        const mac = v.mac?.sid;
        const args = { ai, folder, ...(typeof effort === 'string' ? { model: model || '', effort } : model ? { model } : {}), ...(typeof mode === 'string' ? { mode, ...(confirm ? { confirm: true } : {}) } : {}) };
        const made = await this.#orAgree((agree) => v.request('solo.start', { ...args, ...agree }, mac));
        if (!made) throw err('cancelled', tNow('common.cancel'));
        return made.key;
      },
      // files(새 작업 시트, 새 Mac 의 info.attach 일 때만): [{ name, blob, image }] 을 동의를 받은 뒤 조각으로 Mac 에 올리고(onProgress({ file, files, sent, total }))
      // 받은 첨부 번호를 이 요청에 실어요. 옛 Mac 에는 화면이 files 를 주지 않아요(그림 한 장 image 만).
      // files 의 id: 앞서 다시 시도하기 전에 Mac 이 이미 받아 준 첨부 번호(다시 올리지 않음). onUploaded(i, id): i 번째 파일을 Mac 이 다 받음.
      // batch: 보내기 한 묶음의 번호(다시 시도해도 같은 값, Mac 이 같은 작업의 보내지 않은 옛 묶음을 정리)
      // now(Mac 의 info.steer 일 때만 화면이 줌): 일하는 중이면 지금 하는 일에 끼워 넣어요 → { steered: true }, 못 넣으면 대기열 → { queued: true }
      // to: 다시 보내는 요청이 갈 Mac(지금 보는 Mac 이 아니어도 그 Mac 으로만, #sendTo)
      send: (key, text, o = {}) => this.#saying(soloScope(key), () => this.#sendTo(v, o.to, 'solo.send', { key, text, ...attachArgs(o), ...(o.askId ? { askId: o.askId } : {}), ...(o.now === true ? { now: true } : {}) })),
      stop: (key) => this.#stopping(soloScope(key), () => v.request('solo.stop', { key })),
      watch: (key) => v.request('solo.watch', { key }),
      unwatch: (key) => v.request('unwatch', { scope: soloScope(key) }),
    };
    // 백그라운드 작업 멈추기·한도 기다림 단추(설계 agent-visibility 4.7): 홈 대화(key)나 채널(roomId) 하나. 옛 Mac 은 bad_op → 화면이 단추를 숨김
    const scopeArgs = (s) => (s?.kind === 'room' ? { roomId: s.roomId } : { key: s?.key });
    // log: 보조 에이전트 상세(설계 agent-activity P4). ref: { taskId?, toolUseId?, thread?, rev? } → { log }(같은 판이면 { log: { same, rev } })
    const tasks = {
      stop: (scope, taskId) => v.request('task.stop', { ...scopeArgs(scope), taskId }),
      log: (scope, ref = {}) => v.request('task.log', { ...scopeArgs(scope), ...Object.fromEntries(['taskId', 'toolUseId', 'thread', 'rev'].filter((k) => typeof ref[k] === 'string' && ref[k]).map((k) => [k, ref[k]])) }),
    };
    // 이 답이 고친 파일을 고치기 전으로(Mac 화면의 [되돌리기]) → { count }. 기록 줄에 undo 가 실려 온 Mac 에서만 단추를 보여요(옛 Mac 은 싣지 않음)
    // 자세한 내용을 필요할 때(docs/remote-ai.md): 기록 줄·조각에 more 가 실려 온 Mac 만 받아요(옛 Mac 은 bad_op).
    //   part(scope, at, id, { full }): 한 일 하나의 { kind, input?, output?, diff?, text?, url?, hasFull?, full? }. at: { entry, cursor? }(기록 줄의 폰 쪽 번호 p3·f12) | { stream }(도는 차례의 원래 번호)
    //   entry(scope, id, cursor): 기록 줄 하나 전체(모든 조각 f1…·긴 글). cursor: 그 줄을 받은 기록 쪽(홈 대화)
    const turn = {
      undo: (scope, entryId) => v.request('turn.undo', { ...scopeArgs(scope), entryId }),
      part: (scope, at = {}, id, { full = false } = {}) => pagedDoc(v, 'turn.part', { ...scopeArgs(scope), ...placeArgs(at), part: id, ...(full ? { full: true } : {}) }).then((d) => d?.part || null),
      entry: (scope, id, cursor = null) => pagedDoc(v, 'turn.entry', { ...scopeArgs(scope), entry: id, ...(cursor ? { cursor } : {}) }).then((d) => d?.entry || null),
      // 여기서부터 다시(info.rewind): check 면 되는지와 되돌릴 파일 수만, 아니면 실제로 → { text, files, failed }
      rewind: (scope, entryId, { files = false, check = false, attach = false } = {}) => v.request('turn.rewind', { ...scopeArgs(scope), entryId, ...(check ? { check: true } : { files: !!files, ...(attach ? { attach: true } : {}) }) }), // attach: 그 말의 파일도 다시 붙임(info.editFiles)
      // [수정해서 보내기]의 파일(info.editFiles): Mac 이 다시 붙인 사본의 번호 → { files[{ id, name, size, image }], missing }
      editFiles: (scope, entryId) => v.request('turn.editFiles', { ...scopeArgs(scope), entryId }),
      // "!" 명령(info.shell): Mac 입력칸의 명령 모드와 같은 실행 → { ok }
      shell: (scope, command) => v.request('turn.shell', { ...scopeArgs(scope), command }),
      // 다음 요청에 붙을 명령 결과 빼기 → { omitted }
      omitShell: (scope, entryId) => v.request('turn.omitShell', { ...scopeArgs(scope), entryId }),
      // Codex 목표(info.goal): get | clear → { goal: { objective, status } | null }
      goal: (scope, action) => v.request('turn.goal', { ...scopeArgs(scope), action }),
    };
    const wait = { action: (scope, action) => v.request(`wait.${action}`, scopeArgs(scope)) };
    // 첫 대기 요청을 지금 하는 일에 끼워 넣기(Mac 입력칸의 ⌘Enter, info.steer 인 Mac 만) → { steered, changed? }
    // id: 폰이 본 첫 요청 번호(queue 의 queueNext). Mac 은 그 요청이 지금도 첫 요청일 때만 넣어요(빨리 두 번 눌러 다음 요청까지 넣지 않게)
    const queue = {
      steer: (scope, id = '') => this.#saying(scope, () => v.request('queue.steer', { ...scopeArgs(scope), ...(id ? { id } : {}) })),
      // 멈춘 뒤 보류된 요청 보내기(대기 줄에 held 를 싣는 Mac 만) → { sent }
      send: (scope, id) => this.#saying(scope, () => v.request('queue.send', { ...scopeArgs(scope), id })),
      // 대기 요청 하나 취소(대기 줄에 queueId 를 싣는 Mac 만) → { cancelled, text?, files? }
      // files 의 내용은 Mac 에 있어요. keep: 폰이 그 번호를 적어 두니, 보내거나 뺐다고 할 때(dropFiles)까지 Mac 도 다시 켠 뒤까지 남겨요(옛 Mac 은 30분)
      cancel: (scope, id) => v.request('queue.cancel', { ...scopeArgs(scope), id, keep: true }),
      dropFiles: (ids, to = '') => this.#sendTo(v, to, 'file.drop', { ids }),
    };
    // 변경 사항 보기(docs/remote-ai.md): Mac 이 그 범위의 폴더에서만 git 을 읽어 줄여 보내요. 파일 하나의 diff 는 쪽으로 받아 Mac 화면과 같은 400KB 까지(옛 Mac 은 120KB, 넘으면 tooLarge).
    // act: 담기·빼기·되돌리기(모두·파일·묶음) → { ok, notice? } | { confirm: 물음 }(되돌리기: Mac 확인 창과 같은 글로 묻고 승인하면 confirm: 물음의 mark 를 실어 다시) | { cancelled }
    const reviewArgs = (s) => (s?.kind === 'room' ? { roomId: s.roomId } : { key: s?.key });
    const review = {
      // ask: 처음 쓰는 폴더면 물어요. 취소한 작업은 앱을 다시 켤 때까지 또 묻지 않아요(범위를 바꾸거나 조용히 다시 읽을 때마다 뜨지 않게)
      list: async (scope, req) => {
        const mac = v.mac?.sid, args = { ...reviewArgs(scope), ...req };
        if (!args.key || this.notViewed.has(args.key)) return v.request('review.list', args);
        const res = await this.#orAgree((agree) => v.request('review.list', { ...args, ask: true, ...agree }, mac));
        if (!res) this.notViewed.add(args.key);
        return res || { none: true, why: 'unconfirmed' };
      },
      // paged: 쪽으로 받은 것(새 Mac, 상한 400KB)이면 true. 화면이 너무 커요 안내를 고르는 데 써요(옛 Mac 은 120KB 라 Mac 에서 보라고)
      diff: (scope, req) => pagedDoc(v, 'review.diff', { ...reviewArgs(scope), ...req, paged: true }, { plain: (d) => ({ ...d, paged: false }) }).then((d) => (d?.paged === false ? d : { ...d, paged: true })),
      act: (scope, req) => v.request('review.act', { ...reviewArgs(scope), ...req }),
    };
    // 도구 결과 이미지(Mac 이 보관한 참조로, Mac 이 줄여 줌) → data URL. image: 답 카드의 작은 그림, full: 크게 볼 선명한 그림(조각으로 받아 이어 붙임)
    // sent·sentFull: 내가 그 말에 붙여 보낸 사진. at: { key 또는 roomId, entryId, i(몇 번째 파일) }
    const ai = {
      image: (ref) => v.request('ai.image', { ref }).then((v) => v.src), full: (ref) => this.#fullImage(v, 'ai.image', { ref }),
      sent: (at) => v.request('ai.sent', at).then((v) => v.src), sentFull: (at) => this.#fullImage(v, 'ai.sent', at),
      // 내가 그 말에 붙여 보낸 동영상(files[].film): 첫 장면과 길이 { p, s } | null, 트는 내용(조각으로 받아 Blob, progress(받은 바이트, 전체))
      sentLook: (at) => v.request('ai.sentLook', at).then((r) => (typeof r?.look?.p === 'string' && r.look.p ? r.look : null)),
      sentVideo: (at, progress, signal) => this.#fileParts(v, 'ai.sentVideo', at, progress, signal),
      // 내가 그 말에 붙여 보낸 그 밖의 파일(files[].doc): 같은 자리로 조각을 받아 { blob, name }(옛 Mac 은 doc 을 싣지 않아 화면이 청하지 않아요)
      sentFile: (at, progress, signal) => this.#fileParts(v, 'ai.sentFile', at, progress, signal, true),
      // 작업 폴더의 파일(info.files 인 Mac): at { path, root? }(폴더 안 자리나 답 글의 절대 경로) → { blob, name }. fileThere: 그 자리들이 열 수 있는 파일인지 [참·거짓]
      file: (scope, at, progress, signal) => this.#fileParts(v, 'file.read', { ...scopeArgs(scope), path: at.path, ...(at.root ? { root: at.root } : {}) }, progress, signal, true),
      fileThere: (scope, list) => v.request('file.exists', { ...scopeArgs(scope), paths: list.map((at) => ({ path: at.path, ...(at.root ? { root: at.root } : {}) })) }).then((r) => (Array.isArray(r?.there) ? r.there.map((x) => x === true) : list.map(() => false))),
      // 입력칸의 "/" 목록(place: { key }·{ roomId }·{ botId }·{ ai, folder }). null: Mac 이 읽지 못함. 옛 Mac 은 bad_op
      commands: (place) => v.request('ai.commands', place).then((r) => (Array.isArray(r?.items) ? r.items : null)),
      // 입력칸의 @파일 찾기(같은 place, 서비스 봇은 없음) → [{ path, dir }]. 옛 Mac 은 bad_op
      mentions: (place, query) => v.request('ai.mentions', { ...place, query }).then((r) => (Array.isArray(r?.items) ? r.items : [])),
    };
    const approvals = {
      list: () => v.request('approval.list').then((v) => v.items),
      respond: (id, answer, expectedMacSid, item) => v.request('approval.respond', { id, answer, item }, expectedMacSid),
      // 저절로 허락된 승인 되돌리기(info.askUndo): undos(보는 범위) → { live:[token], undone:[token] }(범위를 보내면 그 대화 것만), undo(token) → { undone }
      undos: (scope) => v.request('approval.undos', scope ? scopeArgs(scope) : {}),
      undo: (token) => v.request('approval.undo', { token }),
      on: (ev, fn) => v.on(ev === 'closed' ? 'approval_closed' : 'approval', ev === 'closed' ? fn : (data) => fn(data.approval)),
    };
    return { solo, tasks, turn, wait, queue, review, ai, approvals };
  }

  /**
   * 작업 화면이 쓰는 다리: 모양은 이 다리와 같고, 요청·소식·켜짐이 모두 그 작업의 Mac 것이에요(TaskRemote).
   * mac: 그 작업을 만든 Mac(작업을 연 자리가 앎). 모르면 지금 고른 Mac 으로 시작해 거기서 읽히면 그 Mac 으로 정해요
   */
  forTask({ mac = '' } = {}) {
    return new TaskRemote(this, mac, (v) => this.#groups(v));
  }

  // 선명한 그림: Mac 이 AI_FULL_PART 글자씩 나눠 줘요(서버가 메시지 하나를 256K 글자까지만 넘김). 0번 조각의 parts·total 을 보고 나머지를 차례로 받아요.
  // 조각을 모르는 옛 Mac 은 size 를 모른 채 작은 그림을 한 번에 주므로 그것을 그대로 써요.
  // 잦다고 거절되면(rate_limited) 쉬는 시간을 두 배씩 늘려(최대 20초, 흔들어서) FULL_RETRIES 번까지 다시 청해요. 다른 오류는 바로 알려요.
  // 처음 물은 Mac 에만 물어요: 받는 사이 Mac 이 바뀌면 mac_changed 로 끝내요(다른 Mac 의 조각이 섞이지 않게).
  async #fullImage(v, op, at) {
    const sid = v.mac?.sid;
    const part = async (n) => {
      for (let tries = 0; ; tries += 1) {
        try { return await v.request(op, { ...at, size: 'full', part: n }, sid); } catch (e) {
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
      const got = await part(n);
      if (got?.part !== n || got.parts !== parts || got.total !== total || typeof got.src !== 'string') throw err('bad_image', badImage());
      src += got.src;
    }
    if (src.length !== total) throw err('bad_image', badImage());
    return imageData(src);
  }

  // 보낸 동영상·보낸 파일·작업 폴더의 파일(op): Mac 이 REMOTE_FILE_PART 바이트씩 나눠 줘요. 올릴 때(uploadFiles)처럼 조각 사이를 쉬어 같은 때 오가는 진행·결과가 막히지 않게 하고,
  // 잦다고 거절(rate_limited)·답을 못 받음(timeout)·바쁨(busy)은 쉬었다가 같은 조각을 다시 청해요. 처음 물은 Mac 에만 물어요.
  // signal: 그만 받기(보기 화면을 닫음). 다음 조각을 청하기 전에 멈춰요.
  // named: 0번 조각의 이름·종류를 함께 돌려줘요 → { blob, name }(동영상은 Blob 만). 받는 사이 파일이 바뀌면(rev 가 다름) 버려요.
  async #fileParts(v, op, at, progress, signal = null, named = false) {
    const sid = v.mac?.sid;
    let last = 0;
    const stop = () => { if (signal?.aborted) throw err('aborted', tNow('common.cancel')); };
    const part = async (n) => {
      for (let tries = 0; ; tries += 1) {
        const gap = this.filePaceMs - (this.now() - last);
        if (n > 0 && gap > 0) await new Promise((r) => setTimeout(r, gap));
        stop();
        last = this.now();
        try { return await v.request(op, { ...at, part: n }, sid); } catch (e) {
          if (!['rate_limited', 'timeout', 'busy'].includes(e?.code) || tries >= FILE_RETRIES) throw e;
          await new Promise((r) => setTimeout(r, Math.min(FULL_RETRY_MAX_MS, this.retryMs * 2 ** tries)));
        }
      }
    };
    const bad = () => err('bad_request', tNow('mobile.bridge.processFailed'));
    stop();
    const first = await part(0);
    const { parts, size } = first || {};
    if (first?.part !== 0 || !Number.isSafeInteger(parts) || parts < 1 || parts > SENT_VIDEO_PARTS_MAX || !Number.isSafeInteger(size) || size < 0 || size > parts * REMOTE_FILE_PART) throw bad();
    const mime = named ? (/^[\w.+-]+\/[\w.+-]+$/.test(String(first.mime || '')) ? first.mime : 'application/octet-stream') : /^video\/[\w.+-]+$/.test(String(first.mime || '')) ? first.mime : 'video/mp4';
    const chunks = [];
    let got = 0;
    for (let n = 0; n < parts; n += 1) {
      const piece = n ? await part(n) : first;
      if (piece?.part !== n || piece.parts !== parts || piece.size !== size || piece.rev !== first.rev || typeof piece.data !== 'string') throw bad();
      const bytes = Uint8Array.from(atob(piece.data), (c) => c.charCodeAt(0));
      chunks.push(bytes);
      got += bytes.length;
      try { progress?.(got, size); } catch { /* 화면 쪽 오류는 받기를 멈추지 않음 */ }
    }
    if (got !== size) throw bad();
    const blob = new Blob(chunks, { type: mime });
    return named ? { blob, name: String(first.name || '').slice(0, 200) } : blob;
  }

  /** 지금 요청을 보낼 Mac: 고른 Mac(켜져 있을 때), 없으면 마지막 입력이 가장 최근인 켜진 Mac. */
  get mac() {
    const online = this.macs.filter((m) => m.online);
    if (this.picked) return online.find((m) => m.sid === this.picked) || null;
    if (!online.length) return null;
    const at = (m) => Math.max(m.activeAt || 0, Date.parse(m.lastSeen || '') || 0);
    return online.reduce((a, b) => (at(b) > at(a) ? b : a));
  }

  /** 지금 보낼 Mac 이 폰 사용을 꺼 뒀는지(그 Mac 이 알린 설정이나 마지막 답으로 알아요, PA7-15) */
  get phoneUseOff() { const mac = this.mac; return !!mac && this.phoneOff.has(mac.sid); }

  #notePhone(sid, off) {
    if (this.phoneOff.has(sid) === off) return;
    if (off) this.phoneOff.add(sid); else this.phoneOff.delete(sid);
    this.emit('phoneUse', { sid, device: this.deviceOf.get(sid) || '', off });
    this.emit('macs', this.macs);
  }

  /** 폰에서 쓰기를 꺼 둔 Mac 들의 기기 번호 */
  get phoneOffDevices() { return [...this.phoneOff].map((sid) => this.deviceOf.get(sid)).filter(Boolean); }

  /** 보낼 Mac 고르기(null 이면 자동). keep: 앱을 다시 켜도 이어 쓸지(알림이 그 작업의 Mac 으로 잠깐 바꿀 때는 false) */
  pickMac(sid, { keep = true } = {}) {
    const before = this.mac?.sid || null;
    this.pickRead = true;
    if (keep) this.picks += 1; else this.#leaveGoing();
    this.lent = keep ? null : this.lent || { pick: this.pick };
    this.#setPick(typeof sid === 'string' && SID.test(sid) ? sid : null, keep);
    if (this.mac && this.mac.sid !== before) this.macGen += 1;
    this.emit('macs', this.macs);
  }

  // 알림이 바꾼 Mac 이 저절로 되돌아갈 때, 그 Mac 으로 가던 요청은 끝까지 보내요(보내고 바로 나와도 취소되지 않게). 사람이 직접 다른 Mac 을 고르면 멈춰요
  #leaveGoing() { for (const go of this.going) if (go.v === this && go.sid === this.mac?.sid) go.home = true; }

  /** 알림이 잠깐 바꾼 Mac 을 그 전에 고른 Mac(없으면 자동)으로 되돌려요. 그사이 직접 골랐으면 그대로 */
  returnMac() {
    if (!this.lent) return;
    this.#leaveGoing();
    const before = this.mac?.sid || null;
    this.pick = this.lent.pick;
    this.picked = this.pick?.sid || null;
    this.lent = null;
    this.#keepPick();
    if (this.mac && this.mac.sid !== before) this.macGen += 1;
    this.emit('macs', this.macs);
  }

  #setPick(sid, keep = true, seen = [], was = '') {
    this.picked = sid;
    this.pick = sid ? { sid, device: this.macs.find((m) => m.sid === sid)?.device || '', keep, seen, was } : null;
    if (!keep) return;
    try { this.pickStore?.set(sid ? { sid, device: this.pick.device, ...(seen.length ? { seen } : {}), ...(was ? { was } : {}) } : null); } catch { /* 저장하지 못해도 이번 실행에서는 유지 */ }
  }

  // Mac 목록이 왔을 때: 남겨 둔 고른 Mac 을 이어 써요. 그 Mac 이 목록에서 없어졌으면(로그아웃, 다시 로그인해 번호가 바뀜)
  // 이름이 같은 하나로, 알 수 없거나 함께 켜져 있던 다른 Mac 이면 자동으로 되돌려요. 꺼져 있을 뿐이면 고른 채로 둬요.
  #keepPick() {
    if (!this.pickRead) {
      let saved = null;
      try { saved = this.pickStore ? this.pickStore.get() : null; } catch { /* 못 읽으면 자동 */ }
      if (saved === undefined) return;
      this.pickRead = true;
      if (typeof saved?.sid === 'string' && SID.test(saved.sid)) {
        this.picked = saved.sid;
        this.pick = { sid: saved.sid, device: typeof saved.device === 'string' ? saved.device : '', keep: true, seen: Array.isArray(saved.seen) ? saved.seen.filter((x) => typeof x === 'string') : [], was: typeof saved.was === 'string' ? saved.was : '' };
      }
    }
    if (!this.pick || !this.macs.length) return;
    // 옮기기 전의 번호가 다시 켜지는 등 다른 Mac 이었음을 알게 되면 원래 고른 것으로 돌아가요
    // (앱을 다시 켜 옛 번호의 기기 번호를 모르면, 꺼진 채 남은 줄만 보고는 돌아가지 않아요)
    const { was } = this.pick;
    if (this.macs.some((m) => m.sid === was && (m.online || this.deviceOf.has(was))) && this.sameMac(was) !== this.picked) this.#setPick(was, this.pick.keep);
    // 이름만 보고 옮겼는데 기기 번호가 달랐고 옛 번호도 없어졌으면 자동으로
    else if (this.deviceOf.has(was) && this.deviceOf.has(this.picked) && this.deviceOf.get(was) !== this.deviceOf.get(this.picked)) { this.#setPick(null, this.pick.keep); return; }
    const { seen } = this.pick;
    const to = this.sameMac(this.picked);
    const now = this.macs.find((m) => m.sid === this.picked && m.sid === to); // 옛 로그인이 꺼진 채 남아 있으면 같은 기기의 새 번호로
    if (now) {
      const more = now.online ? this.macs.filter((m) => m.online && m.sid !== now.sid && m.device === now.device && !seen.includes(m.sid)).map((m) => m.sid) : [];
      if (now.device !== this.pick.device || more.length) this.#setPick(now.sid, this.pick.keep, [...seen, ...more].slice(-20), this.pick.was);
      return;
    }
    if (this.seenMacs.has(this.picked)) { this.#setPick(to || null, this.pick.keep, [], this.pick.was || this.picked); return; }
    const same = this.pick.device ? this.macs.filter((m) => m.device === this.pick.device && !seen.includes(m.sid)) : [];
    this.#setPick(same.length === 1 ? same[0].sid : null, this.pick.keep);
  }

  // 다시 로그인하면 Mac 의 번호가 바뀌어요. 이름이 같아도 앞서 본 목록에 이미 있던 번호는 다른 Mac 이라,
  // 없어진 번호 하나와 이번에 처음 나타난 번호 하나의 이름이 같을 때만 같은 기기로 이어요.
  #noteMacs() {
    this.lists += 1;
    for (const m of this.macs) {
      const k = this.seenMacs.get(m.sid) || { first: this.lists, on: false, ups: 0, named: m.device, beside: new Set(), heard: new Set(), asked: 0, silent: new Set() };
      if (m.online && !k.on) k.silent.clear();
      if (!m.online) k.asked = 0;
      this.seenMacs.set(m.sid, Object.assign(k, { device: m.device, last: this.lists, ups: k.ups + (m.online && !k.on ? 1 : 0), on: m.online }));
    }
    const on = this.macs.filter((m) => m.online).map((m) => m.sid);
    for (const a of on) for (const b of on) if (a !== b) this.seenMacs.get(a).beside.add(b);
    this.#noteTwins();
    const all = [...this.seenMacs].map(([sid, k]) => ({ sid, k }));
    for (const { k } of all) if (k.last !== this.lists) Object.assign(k, { on: false, asked: 0 });
    for (const { k } of all.filter(({ k: x }) => x.first === this.lists && x.device)) {
      // 기기 번호로 이미 다음 번호에 이어진 옛 번호는 빼요
      const gone = all.filter(({ sid, k: x }) => x.last !== this.lists && !x.heir && x.device === k.device && !(this.deviceOf.has(sid) && all.some((o) => o.k.first > x.first && this.deviceOf.get(o.sid) === this.deviceOf.get(sid))));
      const came = all.filter(({ k: x }) => x.first === this.lists && x.device === k.device);
      if (gone.length === 1 && came.length === 1) gone[0].k.heir = came[0].sid;
    }
  }

  // 다시 로그인하면 서버가 옛 번호를 지우고 연결을 끊은 뒤라 두 번호가 함께 켜지지 않아요. 다만 인사 없이 끊긴 옛 연결은 서버가 알아챌 때까지(길면 60초) 켜진 것으로 남아요.
  // 죽은 연결은 답하지 못하므로, 함께 켜진 동안 두 번호가 모두 답했을 때만 정말 두 대로 보고 적어 둬요.
  #noteTwins() {
    if (!this.twinRead) {
      let saved = null;
      try { saved = this.twinStore ? this.twinStore.get() : null; } catch { /* 못 읽으면 이번 실행에서 본 것만 */ }
      this.twinRead = saved !== undefined;
      if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') this.twins.add(id);
    }
    const before = this.twins.size;
    for (const [a, id] of this.deviceOf) for (const b of this.seenMacs.get(a)?.heard || []) if (this.deviceOf.get(b) === id && this.seenMacs.get(b).heard.has(a)) this.twins.add(id);
    if (this.twins.size === before) return;
    try { this.twinStore?.set([...this.twins].slice(-20)); } catch { /* 저장하지 못해도 이번 실행에서는 유지 */ }
  }

  // 그 Mac 이 지금 답함: 함께 켜져 있는 번호들 곁에서 살아 있음을 알게 됨
  #noteHeard(sid) {
    const k = this.seenMacs.get(sid);
    if (!k) return;
    k.asked = 0;
    k.silent.clear();
    if (k.on) for (const m of this.macs) if (m.online && m.sid !== sid) k.heard.add(m.sid);
    this.#noteTwins();
  }

  // 그 기기 번호를 두 Mac 이 함께 쓰는지: 두 대임을 들었거나, 함께 켜져 있었는데 한쪽이 죽은 연결이었는지(물어도 답이 없었는지) 아직 모름
  #shared(id) {
    if (!id) return false;
    return this.twins.has(id) || [...this.deviceOf].some(([a, x]) => x === id && [...this.seenMacs.get(a)?.beside || []].some((b) => this.#numberOf(b) === id && !this.#settled(a, b)));
  }
  #settled(a, b) { return this.seenMacs.get(a).silent.has(b) || this.seenMacs.get(b).silent.has(a); }
  // 그 번호(모르면 이어받은 번호)의 기기 번호
  #numberOf(sid) { for (let at = sid; at; at = this.seenMacs.get(at)?.heir) if (this.deviceOf.has(at)) return this.deviceOf.get(at); return ''; }

  // 꺼졌거나 없어진 Mac 과 이름이 같은, 기기 번호를 모르는 켜진 Mac: 다시 로그인한 같은 기기인지(sameMac) 기기 번호를 물어요. 함께 켜져 있어도 물어요(#noteTwins). 고른 Mac 이 옛 번호면 새 번호에는 물을 일이 없어 모르는 채로 남아요
  // 기기 번호가 같은 둘이 함께 켜져 있으면, 그동안 답을 듣지 못한 쪽에 살아 있는지도 물어요.
  #askAgain() {
    for (const m of this.macs) {
      if (!m.online) continue;
      const id = this.deviceOf.get(m.sid);
      if (id ? !this.twins.has(id) && this.macs.some((o) => o.online && o.sid !== m.sid && this.deviceOf.get(o.sid) === id && !this.seenMacs.get(m.sid).heard.has(o.sid))
        : [...this.seenMacs].some(([sid, k]) => k.device === m.device && this.deviceOf.has(sid))) this.#learnDevice(m.sid).catch(() => {});
    }
  }

  /** 앱을 껐다 켠 뒤에도 같은 기기인지 볼 수 있게 적어 둘 것(sameMac 의 was) */
  traceMac(sid) {
    const mac = this.macs.find((m) => m.sid === sid);
    return mac ? { device: mac.device, others: this.macs.filter((m) => m.sid !== sid).map((m) => m.sid) } : null;
  }

  /**
   * 그 번호(sid)의 Mac 이 지금 목록에서 쓰는 번호. 켜져 있으면 그대로, 다시 로그인했으면 새 번호, 없거나 알 수 없으면 ''.
   * Mac 이 서명하며 알려 준 기기 번호를 둘 다 알면 그것이 먼저예요: 옛 번호가 꺼진 채 목록에 남아 있어도 같은 기기의 켜진 번호로 이어요. 두 Mac 이 함께 쓰는 기기 번호(#shared)거나 처음 본 이름이 (이미 이어진 번호의 이름과도) 다르거나, 옛 번호가 처음 보였을 때 이미 목록에 있던 번호면 잇지 않아요. was: 이번 실행에서 본 적 없는 번호면 견줄, 앞서 적어 둔 것(traceMac)
   */
  sameMac(sid, was = null) {
    const has = (at) => this.macs.some((m) => m.sid === at);
    if (!sid || this.macs.some((m) => m.sid === sid && m.online)) return sid || '';
    const id = this.deviceOf.get(sid);
    const { device, beside = [] } = this.seenMacs.get(sid) || {};
    // 함께 켜져 있던 이름이 같은 Mac 의 기기 번호를 듣지 못했으면(이어받은 번호로 다른 기기임을 알기 전까지) 이 번호도 둘이 함께 쓰는 것일 수 있어요
    const unsure = !!id && [...beside].some((at) => this.seenMacs.get(at).device === device && !this.#numberOf(at) && !this.#settled(sid, at));
    if (this.#shared(id) || unsure) return has(sid) ? sid : '';
    const names = new Set([device]);
    for (const [at, k] of this.seenMacs) if (id && this.deviceOf.get(at) === id && names.has(k.named)) names.add(k.device);
    // 다시 로그인한 번호는 옛 번호보다 나중에 처음 나타나요. 그때 이미 목록에 있던 것은 기기 번호까지 같은 다른 Mac 이에요(이 Mac 이 잠들어 답이 없던 것을 죽은 연결로 봤어도 잇지 않게)
    const { first = 0 } = this.seenMacs.get(sid) || {};
    const same = id ? this.macs.filter((m) => this.deviceOf.get(m.sid) === id && names.has(this.seenMacs.get(m.sid)?.named) && (m.sid === sid || this.seenMacs.get(m.sid).first > first)) : [];
    const on = same.find((m) => m.online);
    if (on || has(sid)) return on?.sid || sid;
    if (same.length) return same[0].sid;
    let at = sid;
    while (at && !has(at)) at = this.seenMacs.get(at)?.heir || '';
    if (!at && was?.device && !this.seenMacs.has(sid)) {
      const like = this.macs.filter((m) => m.device === was.device && !was.others?.includes(m.sid));
      if (like.length === 1) at = like[0].sid;
    }
    const other = this.deviceOf.get(at);
    return (id && other) || this.#shared(other) ? '' : at; // 기기 번호가 다르면(같았으면 위에서 찾음) 이름만 같은 다른 Mac
  }

  // 예전 Mac 은 없앤 에이전트(API 키로 연결한 모델 'llm')도 알려 줄 수 있어 그것과 내부용('internal')은 버리고,
  // Claude·Codex 와 Mac 에서 연결한 ACP 에이전트(Cursor·Gemini CLI 등, id 는 영문 소문자·숫자·하이픈)는 받습니다.
  async info() {
    const info = await this.request('info');
    return { ...info, ais: (info?.ais || []).filter((ai) => typeof ai?.id === 'string' && AGENT_ID.test(ai.id) && !DROPPED_AGENTS.has(ai.id)) };
  }

  /** 보내는 자료를 모두 철회하면 이 Mac 에서 멈추는 것의 수(없거나, 셈을 모르는 옛 Mac 이면 null) */
  consentStops() {
    return this.request('info', { stops: true }).then((v) => v?.stops || null);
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
   * 작업 공간의 모델·추론 강도·승인 방식(작업 공간 입력칸의 칩 시트, Mac 작업 공간 입력칸과 같은 칸): ai 는 지금 작업 공간 플랫폼.
   * options 없이 부르면 지금 값 { model, effort, mode, setMode } 만 읽고, { model?, effort?, mode? } 를 주면 저장해요. 옛 Mac 은 bad_op.
   * setMode: 승인 방식을 폰에서 바꿀 수 있는 Mac. confirm: 위험한 방식인지 물어 [바꾸기]를 받음. mac: 고를 때 보던 Mac(그사이 바뀌었으면 보내지 않음)
   */
  wsOptions(roomId, ai, options, { confirm = false, mac } = {}) {
    return this.request('ws.options', { roomId, ai, ...(options ? { options } : {}), ...(confirm ? { confirm: true } : {}) }, mac);
  }

  /** 에이전트 작업의 모델·추론 강도·승인 방식(작업 화면 입력칸 아래 칩, Mac 작업 화면과 같은 칸). 쓰는 법은 wsOptions 와 같아요 */
  taskOptions(key, options, { confirm = false, mac } = {}) {
    return this.request('solo.options', { key, ...(options ? { options } : {}), ...(confirm ? { confirm: true } : {}) }, mac);
  }

  /** 작업 공간 규칙(Mac 설정 › 작업 공간, 보기만). 옛 Mac 은 요청을 몰라 bad_op 로 실패해요. */
  rules() {
    return this.request('rules');
  }

  /**
   * 요청을 보내고 Mac의 결과를 기다립니다. 결과가 실패면 code 가 붙은 Error 로 던집니다.
   * @returns {Promise<any>} Mac이 돌려준 value
   */
  // v: 어느 Mac 에 보낼지 정하는 것(작업 화면의 요청이면 TaskRemote)
  request(op, args = {}, expectedMacSid, v = this) {
    const { mac } = v;
    if (mac && expectedMacSid && mac.sid !== expectedMacSid) return Promise.reject(err('mac_changed', tNow('mobile.bridge.macChanged')));
    return this.#send(mac, op, args, v);
  }

  // 정한 Mac(to)으로 보내요. 그 Mac 이 꺼져 있으면 다른 Mac 으로 보내지 않고 offline. 없으면 지금 보는 Mac 으로
  #sendTo(v, to, op, args) {
    return to ? this.#send(this.macs.find((m) => m.sid === to && m.online) || null, op, args, v) : v.request(op, args);
  }

  // 하면 남은 되풀이(/loop·예약)나 백그라운드 작업(jobs)이 멈추는 요청은 Mac 이 하지 않고 repeats_left 로 돌려보내요: 이 폰에서 묻고 그 일의 단추를 누르면
  // stopRepeats 와 물은 수(repeats)를 실어 다시 보내요(send 가 같은 Mac 에 보냄). 그사이 늘었으면 새 수로 다시 물어요. 취소면 null.
  async #orAsk(op, send, more = {}) {
    for (let told = {}; ;) {
      try {
        return await send(told);
      } catch (e) {
        if (e?.code !== 'repeats_left' || typeof this.confirmRepeats !== 'function') throw e;
        const jobs = Number(e.params?.jobs) || 0, n = Number(e.params?.n) || (jobs ? 0 : 1);
        if (await this.confirmRepeats(n, jobs, STOPS_FOR[op], more) !== true) return null;
        told = { stopRepeats: true, repeats: n, ...(jobs ? { jobs } : {}) };
      }
    }
  }

  // 아직 쓰기로 하지 않은 폴더, 홈 폴더 전체, Claude Code 에서도 열린 작업: Mac 은 confirm_needed 로 돌려보내고, 이 폰에서 물어 승인하면 그 물음의 표(agree)를 실어 다시 보내요.
  // 이어서 다른 것을 물을 수 있고(폴더 다음에 열린 작업), 물은 것이 그사이 바뀌었으면 새 내용으로 다시 물어요. 취소면 null.
  async #orAgree(send) {
    for (let more = {}; ;) {
      try {
        return await send(more);
      } catch (e) {
        const mark = e?.code === 'confirm_needed' ? e.params?.mark : '';
        if (!mark || mark === more.agree || typeof this.confirmUse !== 'function') throw e;
        if (await this.confirmUse(e.params) !== true) return null;
        more = { agree: mark };
      }
    }
  }

  // 작업 공간의 요청. 취소면 { started: false, cancelled: true, how: 'cancelled', workspace }.
  async #start(op, args) {
    const mac = this.mac?.sid;
    return await this.#orAsk(op, (more) => this.request(op, { ...args, ...more }, mac), op === 'ws.platform' ? { ai: args.platform } : {})
      ?? { started: false, cancelled: true, how: 'cancelled', workspace: (await this.request('ws.info', { roomId: args.roomId }, mac)).workspace };
  }

  // 앱을 새로 켠 직후에는 Mac 의 기기 번호를 아직 몰라(받는 기기 빈 값), 'info' 가 아닌 첫 요청을 Mac 이 mac_changed 로 거절해요
  // (에이전트 탭이 늘 '불러오지 못했어요'로 열리던 문제). 그러면 그 Mac 에 'info' 를 한 번 물어 기기 번호를 알아낸 뒤 같은 요청을 한 번만 다시 보내요.
  // 받는 기기를 비워 보낸 요청만 이렇게 해요. 이미 기기 번호를 실어 보낸 요청이 거절되면(서버가 다른 Mac 으로 돌렸을 수 있음) 다시 묶지 않고 오류로 알려요.
  // 동시에 여러 요청이 거절돼도 'info' 는 Mac 마다 한 번만 묻고(learning), 그 사이 기기 번호를 알게 됐으면 묻지 않고 바로 다시 보내요.
  #send(mac, op, args, v = this) {
    if (op === 'approval.respond') {
      const { id, answer, item } = args;
      args = { id, answer, shows: 'parts' }; // 이 폰은 요청을 칸으로 나눠 모두 그려요. Mac 은 이 표시가 없는 옛 폰의 승인을 카드에 다 보이는 요청만 받아요(remoteAi.mjs respond)
      // A follow-up can include arbitrary text. Check the displayed task without sending the answer.
      if (mac && answer && typeof answer === 'object' && Object.keys(answer).length) {
        const target = item?.scope;
        const solo = target?.kind === 'solo';
        if (!item?.ai || !(solo ? target.key : target?.kind === 'room' && target.roomId)) {
          return Promise.reject(err('consent_required', tNow('mobile.aiConsent.required')));
        }
        return this.#authorize(v, mac, solo ? 'solo.send' : 'room.ask',
          { ...(solo ? { key: target.key } : { roomId: target.roomId }), expectedProvider: item.ai },
          solo ? 'private' : 'workspace', args);
      }
    }
    const scope = remoteAiScope(op, args);
    if (mac && scope) return this.#authorize(v, mac, op, { ...args }, scope);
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

  async #authorize(v, mac, ...rest) {
    const go = { v, sid: mac.sid, home: mac.sid !== v.mac?.sid }; // 지금 보는 Mac 이 아니면 그 Mac 이 켜져 있는지만 봐요
    this.going.add(go);
    try { return await this.#authorized(v, go, mac, ...rest); } finally { this.going.delete(go); }
  }
  async #authorized(v, go, mac, op, args, scope, reply) {
    const required = () => err('consent_required', tNow('mobile.aiConsent.required'));
    const account = this.meFn();
    const generation = v.macGen;
    if (!account || typeof this.authorizeAi !== 'function') throw required();
    // 원문·이미지·이전 질문·폴더는 동의한 뒤에만 보냅니다. 이 요청을 모르는 옛 Mac 에는 여기서 끝나 아무것도 보내지 않아요.
    const target = scope === 'ask' ? {} : scope === 'private' ? { key: args.key } : scope === 'service' ? { botId: args.botId } : { roomId: args.roomId };
    // 서비스 봇은 Mac 이 그 요청의 채널·자동 실행 표시를 정해요(다시 하기·다시 보내기·결과 올릴 곳·켜는 자동 실행, remoteSvc grantFor)
    const svcMore = op === 'svcBots.retryRun' ? { runId: args.runId } : op === 'svcBots.retry' ? { id: args.id } : op === 'svcBots.ask' && args.roomId ? { roomId: args.roomId }
      : op === 'svcBots.trigger' ? { state: args.state, ...(args.triggerId !== undefined ? { triggerId: args.triggerId } : { kind: args.kind }) } : {};
    const info = await this.#send(mac, 'consent.preflight', { op, ...target, ...(op === 'queue.send' ? { id: args.id } : {}), ...svcMore });
    if (scope === 'service' && info?.none === true) return this.#sendOnce(mac, op, args); // AI 를 쓰지 않는 일(그대로 올리는 자동 실행 등): Mac 처럼 묻지 않아요(approveRetry·approveAuto)
    const provider = info?.provider;
    const device = this.deviceOf.get(mac.sid);
    if (args.expectedProvider && args.expectedProvider !== provider) throw err('consent_changed', tNow('mobile.aiConsent.changed'));
    delete args.expectedProvider;
    const active = args.active;
    delete args.active;
    if (!device || typeof provider !== 'string' || !AGENT_ID.test(provider) || DROPPED_AGENTS.has(provider) || provider === 'none') throw required();
    const check = () => {
      const current = this.meFn();
      const there = go.home ? this.macs.some((m) => m.sid === mac.sid && m.online) : v.macGen === generation && v.mac?.sid === mac.sid;
      if ((active && !active()) || !there || this.deviceOf.get(mac.sid) !== device ||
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
    for (const kind of ['images', 'files']) if (Array.isArray(info.kinds) && info.kinds.includes(kind) && !kinds.includes(kind)) kinds.push(kind); // Mac 의 대기 줄에 있는 요청에 붙인 것
    for (const kind of kinds) {
      // 서비스 봇 [다시 하기]는 Mac 이 정한 그 실행의 채널·자동 실행 표시로 물어요(Mac approveRetry 와 같음)
      const svc = kind === 'service' && (info.roomId === null || (Number.isSafeInteger(info.roomId) && info.roomId > 0));
      const roomId = kind === 'workspace' ? args.roomId : svc ? info.roomId : null;
      const allowed = await this.authorizeAi({ provider, scope: kind, roomId, ...(svc && info.auto === true ? { auto: true } : {}) });
      // false 는 내가 [취소]를 누른 것: 연결 문제처럼 말하지 않아요(PA5-41). 확인하지 못한 것은 동의 창이 따로 알려요.
      if (allowed !== true) throw allowed === false ? err('consent_declined', tNow('mobile.aiConsent.declined')) : required();
      check();
    }
    if (args.image?.bytes) { // 작은 그림 한 장: 여러 파일(#upload)과 같게 찍은 위치를 빼고(옛 Mac 은 스스로 빼지 못함), 남았는데 물은 적이 없으면 물어요
      const { name, bytes, placeOk } = args.image;
      args.image = { name, data: e2ee.toBase64url((await this.checkPlace(bytes, { name, placeOk })).bytes) };
      check();
    }
    if (reply) return this.#sendOnce(mac, 'approval.respond', { ...reply, consentProvider: provider });
    // 동의를 받은 뒤에만 파일 내용을 보내요. 다 올린 첨부 번호를 이 요청에 실어요.
    // send: 파일이 있으면 올리고 그 번호를 실어 보내요. room.ask 는 다른 사람의 글이 섞여 되풀이가 멈추는 말이면 묻고(작업 공간의 요청은 #start 가 물음),
    // 답한 뒤에는 이미 올린 파일의 번호로 다시 보내요. 취소하면 cancelled 로 던져 화면이 쓴 글을 되돌려요.
    const send = async (list) => {
      const ids = list?.length ? await this.#upload(mac, op === 'room.ask' ? { roomId: args.roomId } : { key: args.key }, list, check, { onProgress, onUploaded, batch }) : null;
      const once = (more) => { check(); return this.#sendOnce(mac, op, { ...args, ...(ids ? { files: ids } : {}), ...more, consentProvider: provider }); };
      const sent = await this.#orAgree((agree) => (op === 'room.ask' ? this.#orAsk(op, (more) => once({ ...agree, ...more })) : once(agree)));
      if (!sent) throw err('cancelled', tNow('common.cancel'));
      return sent;
    };
    try { return await send(files); } catch (e) {
      // Mac 이 받아 둔 번호를 잊었으면(30분 지남·Mac 다시 켬) 파일을 다시 올려 한 번만 더 보내요. 같은 번호(askId)라 두 번 일하지 않아요
      if (e?.code !== 'bad_request' || e.file || !files?.some((f) => f.id)) throw e;
      const gone = files.find((f) => !f.blob); // 다시 올릴 내용이 폰에 없음
      if (gone) throw err('bad_file', tNow('mobile.composer.fileUnreadable', { name: gone.name }));
      check();
      return send(files.map(({ id: _old, ...f }) => f));
    }
  }

  /**
   * 파일들을 차례로 조각내 Mac 에 올려요(작업 { key } 은 solo.file, 채널의 내 AI { roomId } 는 room.file). 조각마다 그 계정·Mac 이 그대로인지 다시 보고(check), 다 받은 Mac 이 준 첨부 번호를 돌려줘요.
   * 사진·동영상은 찍은 자리를 뺀 것을 보내요(옛 Mac 은 스스로 빼지 못함). 그 밖의 파일은
   * 내용을 한 번에 읽지 않고 조각(REMOTE_FILE_PART)씩 읽으며 SHA-256 을 이어 계산해 마지막 조각에 실어요(Mac 이 합친 뒤 확인).
   */
  async #upload(mac, target, files, check, { onProgress, onUploaded, batch } = {}) {
    const op = target.roomId !== undefined ? 'room.file' : 'solo.file';
    let total = files.reduce((n, f) => n + f.size, 0);
    let sent = 0;
    let last = 0;
    const win = this.fileWindow.get(mac.sid) || 0; // 0: 차례로만 받는 옛 Mac
    let slow = false;
    const ids = [];
    const progress = (file) => { try { onProgress?.({ file, files: files.length, sent, total }); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ } };
    for (const [i, f] of files.entries()) {
      // 다시 시도: Mac 이 이미 받아 둔 파일은 그 번호를 그대로 써요(Mac 은 실패한 보내기의 번호를 30분 남겨 둠)
      if (f.id) { ids.push(f.id); sent += f.size; progress(i); continue; }
      const upload = e2ee.toBase64url(e2ee.randomBytes(16));
      let { blob } = f;
      let placeOk = '';
      if (!isClean(blob) && await mayTellPlace(blob)) {
        const was = await readBlob(blob);
        const plain = await this.checkPlace(was, { name: f.name, placeOk: f.placeOk });
        if (plain.bytes !== was) blob = new Blob([plain.bytes]);
        ({ placeOk } = plain);
      }
      const { size } = blob;
      total += size - f.size;
      if (this.#canDrop(mac)) {
        const base = sent;
        progress(i);
        const r = await this.#viaDrop(mac, op, target, { name: f.name, blob, size, upload, placeOk, batch }, check, (n) => { sent = base + n; progress(i); });
        if (r) {
          sent = base + size;
          progress(i);
          ids.push(r.id);
          try { onUploaded?.(i, r.id); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ }
          continue;
        }
        sent = base; // 서버 길이 안 됨: 이 파일은 예전처럼 조각으로
      }
      const parts = Math.max(1, Math.ceil(size / REMOTE_FILE_PART));
      const hash = sha256.create();
      let digest = ''; // 마지막 조각을 읽은 뒤의 SHA-256(다시 보낼 때도 같은 값)
      progress(i);
      let done = null;
      // 조각 하나 보내기: 잦다고 거절(rate_limited)·답을 못 받음(timeout)·Mac 이나 서버가 바쁨(busy)은 쉬었다가 같은 조각을 다시 보내요
      // (Mac 은 이미 받은 조각이면 받았다고만, 다 받은 파일의 마지막 조각이면 같은 결과를 답함)
      // 한꺼번에 보내다 서버가 잦다고(옛 서버의 한도)·바쁘다고 거절하면 이 파일의 남은 조각은 예전처럼 하나씩 쉬며 보내요
      const sendPart = async (args) => {
        for (let tries = 0; ; tries += 1) {
          if (!win || slow) {
            const gap = this.filePaceMs - (this.now() - last);
            if (gap > 0) await new Promise((r) => setTimeout(r, gap));
          }
          check();
          last = this.now();
          try {
            const r = await this.#sendOnce(mac, op, args);
            if (typeof r?.id === 'string') done = r;
            return r;
          } catch (e) {
            if (e?.code === 'rate_limited' || e?.code === 'busy') slow = true; // 서버 한도(옛 서버)·받는 쪽 대기열이 참: 남은 조각은 하나씩 쉬며
            if (!['rate_limited', 'timeout', 'busy'].includes(e?.code) || tries >= FILE_RETRIES) throw Object.assign(e, { file: f.name });
            await new Promise((r) => setTimeout(r, Math.min(FULL_RETRY_MAX_MS, this.retryMs * 2 ** tries)));
          }
        }
      };
      const argsOf = async (part) => {
        const bytes = new Uint8Array(await blob.slice(part * REMOTE_FILE_PART, Math.min(size, (part + 1) * REMOTE_FILE_PART)).arrayBuffer());
        if (part === parts - 1 && digest) return { bytes, args: { ...target, upload, part, parts, size, data: e2ee.toBase64url(bytes), hash: digest } }; // 마지막 조각을 다시 보냄
        hash.update(bytes); // 조각은 차례대로 읽어요(답이 오는 차례가 바뀌어도 해시는 내용 차례로)
        if (part === parts - 1) digest = bytesToHex(hash.digest());
        return { bytes, args: { ...target, upload, part, parts, size, data: e2ee.toBase64url(bytes), ...(part === 0 ? { name: f.name, ...(batch ? { batch } : {}), ...(placeOk ? { placeOk } : {}) } : {}), ...(part === parts - 1 ? { hash: digest } : {}) } };
      };
      // 0번 조각은 따로(Mac 이 받을 자리를 만들고 한도를 봄), 그 뒤는 Mac 이 받는 수(win)만큼 답을 기다리지 않고 보내요. 옛 Mac 은 하나씩 차례로
      const going = new Set();
      let failed = null;
      for (let part = 0; part < parts; part += 1) {
        while (going.size >= (win && !slow ? win : 1)) await Promise.race(going);
        if (failed) break;
        let read;
        try { read = await argsOf(part); } catch (e) { failed ||= Object.assign(e, { file: f.name }); break; } // 읽지 못함: 보내던 조각이 끝난 뒤 멈춰요(진행이 늦게 다시 켜지지 않게)
        const { bytes, args } = read;
        const p = sendPart(args).then(() => { sent += bytes.length; progress(i); }, (e) => { failed ||= e; }).finally(() => going.delete(p));
        going.add(p);
        if (part === 0 || !win || slow) await p;
        if (failed) break;
      }
      await Promise.all(going);
      if (failed) throw failed;
      // 마지막으로 채운 조각이 마지막 조각이 아니었고 그 답을 놓쳤으면, 마지막 조각을 다시 보내 결과를 받아요(Mac 은 같은 결과를 줌)
      if (typeof done?.id !== 'string' && parts > 1 && win) await sendPart((await argsOf(parts - 1)).args);
      if (typeof done?.id !== 'string') throw err('bad_request', tNow('mobile.bridge.processFailed'), { file: f.name });
      ids.push(done.id);
      try { onUploaded?.(i, done.id); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ }
    }
    return ids;
  }

  #canDrop(mac) {
    return !!this.drop && this.drop.ready?.() === true && this.dropMacs.has(mac.sid) && (!this.dropOffAt || this.now() - this.dropOffAt > DROP_OFF_MS);
  }

  /**
   * 파일 하나를 서버에 한 번에 올리고(카톡처럼) Mac 에는 번호·열쇠만 보내요(solo.file·room.file 의 drop, docs/remote-ai.md).
   * 파일마다 새 열쇠로 잠가 올리고(sealDrop), 열쇠는 내 공개 열쇠로 잠기고 서명된 원격 메시지에만 실어요. Mac 이 받아 풀고 SHA-256 을 본 뒤 서버에서 지워요.
   * → Mac 이 준 결과 { id, … }. 서버에 올리지 못했거나(옛 서버·한도·연결) Mac 이 서버에서 받지 못했으면(drop_failed) null: 부른 쪽이 조각으로 보내요.
   * onBytes(n): 지금까지 보낸 양(파일 크기 기준, 서버에 다 올리면 DROP_SHOWN 까지)
   */
  async #viaDrop(mac, op, target, { name, blob, size, upload, placeOk, batch }, check, onBytes) {
    const base = { ...target, upload, size, name, ...(batch ? { batch } : {}), ...(placeOk ? { placeOk } : {}) };
    // 큰 파일: Mac 이 받을 수 있는지(작업 있음·개수·합계·바쁨) 먼저 물어요. 거절은 조각의 0번 조각처럼 어느 파일인지 알려요
    if (size > DROP_ASK_FIRST) await this.#dropSend(mac, op, { ...base, drop: { check: true } }, check, name);
    let bytes;
    try { bytes = new Uint8Array(await blob.arrayBuffer()); } catch (e) { throw Object.assign(e, { file: name }); }
    check();
    const hash = await e2ee.sha256HexAsync(bytes);
    const { key, sealed } = await sealDrop(bytes);
    bytes = null;
    check();
    const shown = Math.floor(size * DROP_SHOWN);
    let last = -1;
    const onSent = (n) => {
      const v = Math.min(shown, Math.floor((n / sealed.length) * shown));
      if (v - last < size / 100 && v < shown) return; // 고리는 1%씩만 다시 그려요
      last = v;
      try { onBytes(v); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ }
    };
    let id;
    const stopped = () => { try { check(); return false; } catch { return true; } };
    try {
      id = (await this.drop.put(sealed, onSent, stopped))?.drop?.id;
    } catch (e) {
      check(); // 취소해서 멈췄으면 조각으로 가지 않고 취소로 끝나요
      if ([404, 405, 426].includes(e?.status)) this.dropOffAt = this.now(); // 알린 것과 달리 이 길이 없음(426: 옛 서버가 모르는 주소를 거절하는 방식)
      return null;
    }
    if (typeof id !== 'string') return null;
    onSent(sealed.length);
    const forget = () => { Promise.resolve().then(() => this.drop.remove?.(id)).catch(() => {}); };
    try {
      const r = await this.#dropSend(mac, op, { ...base, hash, drop: { id, key } }, check, name);
      if (typeof r?.id !== 'string') throw Object.assign(err('bad_request', tNow('mobile.bridge.processFailed')), { file: name });
      return r;
    } catch (e) {
      forget();
      if (e?.code === 'drop_failed') return null;
      throw e;
    }
  }

  // drop 메시지 하나: 답을 못 받음(timeout)·바쁨(busy)·잦음(rate_limited)은 쉬었다가 같은 것을 다시 보내요(Mac 은 같은 upload 면 한 번만 받고 같은 결과를 줌)
  async #dropSend(mac, op, args, check, name) {
    for (let tries = 0; ; tries += 1) {
      check();
      try {
        return await this.#sendOnce(mac, op, args, DROP_WAIT_MS);
      } catch (e) {
        if (e?.code === 'drop_failed' || !['rate_limited', 'timeout', 'busy'].includes(e?.code) || tries >= FILE_RETRIES) throw Object.assign(e, { file: name });
        await new Promise((r) => setTimeout(r, Math.min(FULL_RETRY_MAX_MS, this.retryMs * 2 ** tries)));
      }
    }
  }

  #learnDevice(sid) {
    let p = this.learning.get(sid);
    if (!p) {
      const mac = this.macs.find((m) => m.online && m.sid === sid) || null;
      p = this.#sendOnce(mac, 'info', {}).then(() => {}).finally(() => { if (this.learning.get(sid) === p) this.learning.delete(sid); });
      this.learning.set(sid, p);
      const k = this.seenMacs.get(sid);
      if (k?.on) k.asked ||= this.now();
    }
    return p;
  }

  #sendOnce(mac, op, args, wait = 0) {
    const me = this.meFn();
    if (!me) return Promise.reject(err('locked', tNow('mobile.bridge.loginLostAgain')));
    if (!mac) return Promise.reject(err('offline', serverError('offline'), { key: 'mobile.bridge.macOffline' }));
    let sealed;
    const to = this.deviceOf.get(mac.sid) || '';
    try {
      sealed = sealSigned({ op, args }, me, { dir: REMOTE_DIR.toMac, to, at: this.now() });
    } catch (e) {
      return Promise.reject(err('bad_request', e?.message || serverError('bad_request')));
    }
    if (op === 'info') return this.#sendSealed(mac, op, sealed, to).then((v) => { this.#noteWindow(mac.sid, v); return v; });
    return this.#sendSealed(mac, op, sealed, to, wait);
  }

  /** 그 Mac 이 한 파일의 조각을 차례와 상관없이 받는 수(info.attach.window). 옛 Mac 은 없어요 */
  #noteWindow(sid, info) {
    const w = info?.attach?.window;
    if (Number.isSafeInteger(w) && w > 1) this.fileWindow.set(sid, Math.min(FILE_WINDOW_MAX, w));
    else if (info && typeof info === 'object') this.fileWindow.delete(sid);
    if (info?.attach?.drop === true) this.dropMacs.add(sid);
    else if (info && typeof info === 'object') this.dropMacs.delete(sid);
  }

  // wait: 이 요청만 더 기다리는 시간(서버로 올린 파일을 Mac 이 받아 두는 동안)
  #sendSealed(mac, op, sealed, to, wait = 0) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(sealed.id);
        reject(err('timeout', tNow('mobile.bridge.macSilent'), { key: 'mobile.bridge.macSilent' }));
      }, Math.max(this.timeoutMs, SLOW_OPS[op] || 0, wait));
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
    for (const k of this.seenMacs.values()) if (k.asked && this.now() - k.asked >= SILENT_MS) for (const m of this.macs) if (m.online) k.silent.add(m.sid); // 소식은 온 차례대로라, 그 전에 한 답은 이미 들었어요
    if (msg.type === 'mac_status') {
      const before = this.mac?.sid || null;
      this.listed = true;
      this.macs = (Array.isArray(msg.macs) ? msg.macs : []).filter((m) => m && typeof m.sid === 'string' && SID.test(m.sid)).map((m) => ({
        sid: m.sid, device: typeof m.device === 'string' ? m.device.slice(0, 60) : '', online: m.online === true,
        lastSeen: typeof m.lastSeen === 'string' ? m.lastSeen : '', ...(Number.isSafeInteger(m.activeAt) ? { activeAt: m.activeAt } : {}),
      }));
      for (const sid of this.learning.keys()) if (!this.macs.some((m) => m.sid === sid && m.online)) this.learning.delete(sid); // 꺼진 Mac 은 답하지 않으니 다시 켜지면 새로 물어요
      this.#noteMacs();
      this.#keepPick();
      // Mac 앱이 다시 시작되면 세션(sid)은 같고 꺼짐 → 켜짐만 옵니다. 그 사이 Mac 의 대화·연결 상태가 바뀌었을 수 있어
      // 화면이 다시 받도록 세대를 올려요(같은 sid 라 화면이 바뀐 것을 몰라 예전 목록·빈 화면이 남던 문제, 최종 검토 B3).
      const after = this.mac?.sid || null;
      if (after && after !== before) this.macGen += 1;
      for (const m of this.macs) if (!m.online) this.outdated.delete(m.sid); // 다시 켜지면 업데이트했을 수 있어요
      this.emit('macs', this.macs);
      this.#askAgain();
      return true;
    }
    if (msg.type === 'remote_error') {
      const w = isRemoteId(msg.id) && this.waiting.get(msg.id);
      if (w) this.#settle(msg.id, null, err(String(msg.code || 'failed'), serverError(msg.code) || tNow('mobile.bridge.sendFailed'), msg.code === 'offline' ? { key: 'mobile.bridge.macOffline' } : {}));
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
      const learned = signed && from && !request.to && this.deviceOf.get(msg.fromSid) !== from;
      if (learned) this.deviceOf.set(msg.fromSid, from);
      if (signed && from && this.deviceOf.get(msg.fromSid) === from) {
        this.#noteHeard(msg.fromSid);
        this.#askAgain();
      }
      if (learned) {
        // 앞서 본 번호와 같은 기기임을 이제 알았거나, 이름만 보고 이어 둔 Mac 이 다른 기기일 수 있어요
        if ([...this.deviceOf].some(([sid, id]) => id === from && sid !== msg.fromSid) || [...this.seenMacs.values()].some((k) => k.heir === msg.fromSid)) {
          const before = this.mac?.sid || null;
          this.#keepPick();
          if (this.mac && this.mac.sid !== before) this.macGen += 1;
          this.emit('macs', this.macs);
        }
      }
      // Mac 이 바뀜: 다음에 서명을 받으면 다시 기억. 받는 기기를 비워 보낸 요청의 거절은 지우지 않아요(그 사이 'info' 로 알아낸 번호를 늦게 온 거절이 지우지 않게).
      if (!value.ok && value.error?.code === 'mac_changed' && request.to) this.deviceOf.delete(msg.fromSid);
      this.#notePhone(msg.fromSid, value.error?.code === 'remote_off');
      if (value.ok) this.#settle(value.re, value.value ?? null, null);
      else if (value.error?.code === 'bad_op') this.#tooOld(msg.fromSid, value.re);
      else this.#settle(value.re, null, err(String(value.error?.code || 'failed'), String(value.error?.message || tNow('mobile.bridge.processFailed')), typeof value.error?.key === 'string' ? { key: value.error.key, params: value.error.params } : {}));
      return true;
    }
    if (value.t === 'event' && EVENTS.has(value.ev)) {
      const { t, ev, ...data } = value;
      if ((ev === 'approval' || ev === 'approval_closed' || ev === 'ask' || ev === 'svcBots') && (!this.mac || msg.fromSid !== this.mac.sid)) {
        if (ev === 'approval' || ev === 'approval_closed') this.emit(`far_${ev}`, { ...data, mac: msg.fromSid }); // 승인 번호는 Mac 마다 따로라 섞지 않고, 그 Mac 의 작업을 보는 화면만 들어요(TaskRemote)
        return true;
      }
      if (ev === 'settings' && typeof data.remoteAi === 'boolean') this.#notePhone(msg.fromSid, !data.remoteAi);
      this.emit(ev, { ...data, mac: msg.fromSid }); // mac: 이 소식을 보낸 Mac(지금 보는 Mac 이 아닐 수 있어요)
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

  // 이 Mac 의 앱이 모르는 요청이었어요: 업데이트가 필요한 Mac 으로 기억하고(처음 한 번만 화면을 다시 그림) 요청을 끝내요.
  #tooOld(sid, id) {
    this.#settle(id, null, err('bad_op', tNow(NEEDS_UPDATE), { key: NEEDS_UPDATE }));
    if (this.outdated.has(sid)) return;
    this.outdated.add(sid);
    this.emit('macs', this.macs);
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
    this.outdated.clear(); // 끊긴 사이 Mac 이 업데이트됐으면 다시 붙을 때 켜짐만 와요. 아직 옛 Mac 이면 다음 요청 때 다시 기억해요.
    this.macs = this.macs.map((m) => ({ ...m, online: false }));
    for (const k of this.seenMacs.values()) Object.assign(k, { on: false, asked: 0 });
    this.emit('macs', this.macs);
  }

  /** 서버와 오래 끊겼거나 다른 기기가 많아 실시간 연결만 막혔는지(ui/MobileApp.jsx, 앱 맨 위 띠와 같은 때). 화면이 오지 않을 Mac 목록을 끝없이 기다리지 않게 해요. */
  setStuck(on) {
    if (this.stuck === !!on) return;
    this.stuck = !!on;
    if (!this.listed) this.emit('macs', this.macs);
  }

  /** 로그아웃·계정 바뀜: 기다리던 요청은 사용자가 스스로 끝낸 것이라 화면에 말하지 않아요(quiet). */
  reset() {
    for (const id of [...this.waiting.keys()]) this.#settle(id, null, err('locked', '', { quiet: true }));
    this.macs = [];
    this.listed = false;
    this.picked = null; // 기기에 남긴 값은 그대로(다음 계정은 자기 것을 읽어요)
    this.pick = null;
    this.lent = null;
    this.pickRead = false;
    this.seenMacs.clear();
    this.twins.clear();
    this.twinRead = false;
    this.outdated.clear();
    this.phoneOff.clear();
    this.deviceOf.clear();
    this.notViewed.clear();
    this.learning.clear();
    this.signedUsers.clear();
    this.replay.clear();
    this.emit('macs', this.macs);
  }
}

/**
 * 작업 화면의 다리(RemoteAi.forTask): 화면이 쓰는 모양은 RemoteAi 와 같아요. 작업은 만든 Mac 에만 있어서, 고른 Mac(RemoteAi.mac)이 저절로 바뀌어도 만든 Mac 을 따라가요.
 * "이 작업의 Mac" 은 여기 한 곳(#sid)에서만 정해요:
 *   사람이 이 화면을 보며 직접 고른 Mac → 만든 Mac → (만든 Mac 을 모르면) 지금 고른 Mac
 * 그 Mac 이 꺼졌거나 목록에 없으면 mac 이 null 이라, 다른 Mac 이 켜져 있어도 화면은 Mac 이 꺼진 것과 같아요.
 */
export class TaskRemote {
  #from; #home; #picks;
  #hand = ''; #away = false; // 화면이 가려지기 전에 직접 고른 것 · 지금 가려져 있는지(rest)
  #heard = new Map(); // 승인 소식을 듣는 함수 → 실제로 붙인 함수
  constructor(from, home, groups) {
    this.#from = from;
    this.#home = home;
    this.#picks = from.picks;
    Object.assign(this, groups(this));
  }

  get #handed() { return this.#hand && this.#from.sameMac(this.#hand) ? this.#hand : ''; } // 목록에서 없어졌으면(로그아웃) 고르지 않은 것과 같아요
  // 이 화면을 보는 동안 직접 고른 Mac(알림이 잠깐 바꾼 것은 아님)
  get #chosen() { const r = this.#from; return this.#away || r.picks === this.#picks ? this.#handed : (r.lent ? r.lent.pick : r.pick)?.sid || ''; }
  /** 화면이 가려졌는지(다른 탭·위에 쌓인 화면). 가려진 동안 다른 화면에서 고른 Mac 은 이 작업이 따라가지 않아요 */
  rest(away) {
    if (away === this.#away) return;
    if (away) this.#hand = this.#chosen; else this.#picks = this.#from.picks;
    this.#away = away;
  }

  get #made() { return this.#from.seenMacs.has(this.#home) ? this.#home : ''; }
  get #want() { return this.#chosen || this.#made || this.#from.mac?.sid; }
  get #sid() { return this.#from.sameMac(this.#want); }

  /** 이 작업의 Mac 이름(꺼져 있거나 목록에서 없어졌어도). 모르면 '' */
  get aim() { return this.#from.macs.find((m) => m.sid === this.#sid)?.device || this.#from.seenMacs.get(this.#want)?.device || ''; }

  get mac() { const sid = this.#sid; return this.#from.macs.find((m) => m.sid === sid && m.online) || null; }

  /** 그 Mac 이 (다시) 켜지거나 다른 Mac 이 될 때마다 달라져요 */
  get macGen() { const sid = this.#sid; return `${sid}:${this.#from.seenMacs.get(sid)?.ups || 0}`; }

  get phoneUseOff() { const { mac } = this; return !!mac && this.#from.phoneOff.has(mac.sid); }

  get macs() { return this.#from.macs; }
  get listed() { return this.#from.listed; }
  get stuck() { return this.#from.stuck; }
  /** 띠·Mac 시트가 고른 것으로 보일 Mac: 연 뒤 직접 고른 것, 아니면 이 작업의 Mac(전에 골라 둔 상관없는 Mac 이 아님). 둘 다 없으면 지금 고른 것을 따라가요 */
  get picked() { const at = this.#chosen || this.#made; return at ? this.#sid || at : this.#from.picked; }
  /** 만든 Mac 을 아는 작업인지: 그 Mac 으로 가므로 '자동'(가장 최근에 쓴 Mac)은 고를 것이 아니에요 */
  get own() { return !!this.#made; }
  /** 지금 보는 Mac 을 사람이 이 화면에서 직접 골랐는지 */
  get byHand() { return !!this.#chosen && this.mac?.sid === this.#sid; }
  get lent() { return this.#from.lent; }
  get deviceOf() { return this.#from.deviceOf; }
  get phoneOff() { return this.#from.phoneOff; }
  get outdated() { return this.#from.outdated; }
  get seenMacs() { return this.#from.seenMacs; }
  sameMac(...a) { return this.#from.sameMac(...a); }
  traceMac(sid) { return this.#from.traceMac(sid); }
  pickMac(...a) { this.#from.pickMac(...a); }

  /** 만든 Mac 을 몰랐는데 이 Mac 에서 작업이 읽혔어요: 그것이 만든 Mac */
  foundOn(sid) { if (!this.#from.seenMacs.has(this.#home)) this.#home = sid; }

  request(op, args, expectedMacSid) { return this.#from.request(op, args, expectedMacSid, this); }
  info() { return RemoteAi.prototype.info.call(this); }
  taskOptions(...a) { return RemoteAi.prototype.taskOptions.call(this, ...a); }

  // 소식에는 보낸 Mac(mac)이 적혀 있어 화면(aiFeed.js)이 걸러요. 승인만 지금 고른 Mac 의 것과 다른 Mac 의 것이 따로 와서 여기서 이 작업의 Mac 것만 모아요
  on(ev, fn) {
    if (ev !== 'approval' && ev !== 'approval_closed') { this.#from.on(ev, fn); return; }
    const heard = (d) => { if (d?.mac === this.mac?.sid) fn(d); };
    this.#heard.set(fn, heard);
    this.#from.on(ev, heard);
    this.#from.on(`far_${ev}`, heard);
  }

  off(ev, fn) {
    const heard = this.#heard.get(fn);
    this.#from.off(ev, heard || fn);
    if (heard) { this.#from.off(`far_${ev}`, heard); this.#heard.delete(fn); }
  }
}

// 한 종류의 범위(solo·room) 소식만 듣기
function scopedOn(v, kind) {
  return { on: (ev, fn) => v.on(ev, (data) => { if (data?.scope?.kind === kind) fn(data); }) };
}

// 보내기에 붙인 것 → 요청 인자: 옛 그림 한 장(image) 또는 여러 파일(files, 진행·받음 알림·묶음 번호는 올리기에만 쓰고 Mac 에는 첨부 번호만 감)
function attachArgs({ image, files, onProgress, onUploaded, batch } = {}) {
  return {
    ...(image ? { image: picture(image) } : {}),
    ...(files?.length ? { files: files.map(fileSource), ...(onProgress ? { onProgress } : {}), ...(onUploaded ? { onUploaded } : {}), ...(typeof batch === 'string' && UPLOAD_ID.test(batch) ? { batch } : {}) } : {}),
  };
}

// 물을 곳을 받지 않았을 때: 찍은 위치가 다 빠지는 것만 보내요.
async function unasked(bytes) {
  const { bytes: plain, left } = await cleanPlace(bytes);
  if (left) throw Object.assign(err('cancelled', ''), { place: true });
  return { bytes: plain, placeOk: '' };
}

// 새 작업·입력칸에 붙인 파일: { name, blob(File·Blob), image, placeOk? } → 올리기에 쓰는 모양(크기는 blob 에서)
function fileSource(f) {
  const id = typeof f?.id === 'string' && UPLOAD_ID.test(f.id) ? f.id : '';
  const blob = typeof f?.blob?.slice === 'function' ? f.blob : null; // 취소하고 Mac 에서 돌려받은 파일은 번호만 있어요
  if (!blob && !id) throw err('bad_request', tNow('mobile.bridge.processFailed'));
  return { name: String(f.name || 'file').slice(0, 200), blob, size: blob ? blob.size : Number(f.size) || 0, image: !!f.image, placeOk: f.placeOk || '', ...(id ? { id } : {}) };
}

// 작은 그림: { name, bytes(Uint8Array), placeOk? }. 보내기 직전에 Mac이 받는 { name, data(base64url) } 로 바꿔요. 128KB 를 넘으면 Mac이 too_big 으로 거절합니다.
function picture(image) {
  if (!image || !(image.bytes instanceof Uint8Array)) throw err('bad_request', tNow('mobile.bridge.badPicture'));
  return { name: String(image.name || tNow('mobile.bridge.picture')).slice(0, 200), bytes: image.bytes, placeOk: image.placeOk || '' };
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
    this.auto = live?.auto === true; // 요청 없이 스스로 이어 답하는 차례(새 Mac)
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
      if (item.begin) { this.streamId = item.streamId; this.auto = item.auto === true; this.parts = []; this.live = true; this.dropped = 0; this.droppedIds = new Set(); this.since = Date.now(); continue; }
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
