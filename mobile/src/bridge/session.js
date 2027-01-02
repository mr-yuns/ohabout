// 폰 다리: 화면과 방 핵심(app/core) 사이. Mac의 메인 프로세스(app/electron/main.mjs)가 하는 일 가운데 방에 관한 것만 폰에 맞게 합니다.
// 화면은 평문만 주고받고, 열쇠는 이 다리와 방 핵심 안에만 있습니다. AI 실행·터미널·폴더 기능은 없습니다(질문 조사는 Mac이 함).
//
//   로그인      account.login(client 'mobile', device 기기 이름) → 열쇠 보관소를 열고 개인 열쇠·토큰·보관소 열쇠를 기기 보관소(키체인)에 둠
//   다시 열기   기기 보관소의 토큰과 열쇠로 이어 감(비밀번호를 묻지 않음). 서버가 아는 계정·공개 열쇠와 맞을 때만
//   끝          로그아웃·세션 끝(4401·401)·계정이 바뀜: 아래 표. 그 뒤에 계정이 지워졌는지 등은 켤 때와 앞에 올 때 다시 물음(#askEnds)
//   쓰던 글     draftStore.js: 보관소 열쇠로 잠가 IndexedDB 에(앱을 껐다 켜거나 계정을 바꿨다 돌아오거나 만료된 뒤 다시 로그인해도 남고, 로그아웃 때 지움)
//   대화 사본   MemoryStore(메모리) + IndexedDB, 보관소 열쇠는 기기 보관소에. 첨부는 열 때만 받음(keepFiles 'open')
//   뒤로 감     { type: 'view', roomId: null, background: true } 를 보내고, 앞에 오면 보던 방으로 view 를 다시 보냄
//   봇·작업 화면 { type: 'view', roomId, seeing: { mac, botId } 또는 { mac, solo } }(see). 이 칸을 모르는 옛 서버는 방 번호만 읽음
//
// 누구의 로그인과 글이 어디에 있고 언제 지우는지. 한 사람은 서버 주소와 사용자 번호(sameOwner). 글을 여는 열쇠는 storeKey 이고, 이것을 잃으면 글도 잃어요.
//
//   자리                              든 것                                          없어지는 때
//   메모리 #open                      지금 연 로그인(저장하지 못했어도 storeKey 까지) 나감·만료·앱이 꺼짐
//   보관소 session                    저장된 로그인 하나 + storeKey                   나감·만료·세워 둠·다른 로그인이 덮음
//   보관소 parked                     세워 둔 로그인들 + storeKey(몇 개든)            그 계정으로 바꿈·나감·만료·이번 실행만 쓰는 로그인에 넘김
//   보관소 held                       만료된 사람들의 storeKey 와 끝난 로그인의 해시  그 사람이 로그인해 저장됨·나감·30일
//                                     (넘겨받은 줄이면 이번 실행만 쓰는 로그인의 해시와, 같은 열쇠를 쓴 앞 로그인들의 해시 over)
//   기기 저장소(IndexedDB)와 파일     글·파일·대화 사본(storeKey 로 잠김)             나감. 만료면 대화 사본만
//   설정 북마크 · shared · roomPlaces  이 폰에만 있는 값(평소 자리, 잠기지 않음)       나감·만료(저장소의 own-prefs 줄에 잠근 뒤. 못 잠갔으면 남겨 뒀다 이어서 함)·다른 사람이 로그인함
//                                     prefOwners 는 그것이 누구의 것인지(서버 주소와 이메일의 해시)
//   설정 loggedOut                    나간 사람들의 표시(#marks)                      위의 것을 모두 지움·그 사람이 다시 로그인해 저장됨
//   보관소 left · clearedEnds         서버에서 끝낼 토큰 · 지웠다고 알릴 해시         서버에 닿음 · 30일
//
//   1. 끝나는 길은 둘이에요. 나감(#erase)은 그 사람의 것을 모든 자리에서 지우고, 만료(#keep)는 storeKey 를 held 에 옮긴 뒤 로그인만 지워요.
//      나감: 로그아웃, LEFT_FOR_GOOD, 계정 빼기, 여러 계정을 쓰지 않는 폰에 다른 사람이 로그인함, 기한이 지남, 남길 글이 없음.
//   2. 나가면 표시부터 적어요. 표시가 있는 사람의 줄은 지우지 못했어도 없는 것이고(#live), 켤 때·앞에 올 때·누가 로그인할 때 마저 지워요(#finishOut).
//   3. 하나뿐인 storeKey 는 다른 자리에 적은 뒤에만 지우거나 덮어요. 적지 못했으면 있던 줄을 그대로 두고, 새 로그인은 이번 실행만 써요(#start).
//      그때 바로 held 에 storeKey 와 지금 로그인의 해시를 적어(#noteOver, 못 적었으면 옛 로그인이 끝난 것을 알 때 #handOver) 옛 로그인이 끝나도 새로 쓴 글이 남아요. 메모리에 열려 있는 것은 적어 둔 것이 아니에요.
//   4. 보관소를 읽지 못한 것은 "없음"이 아니라 "있을지 모름"이에요. 앱을 새로 켜서도 못 읽을 때만 덮어요(storeKeyUnread).
//   5. 서버의 로그인은 이 폰의 줄을 치운 뒤에 끝내요. 먼저 끝내고 꺼지면 다음에 켤 때 스스로 로그아웃한 것으로 읽혀 남길 글을 지워요. 스스로 로그아웃할 때만 먼저예요.
//   6. 수가 많다고 지우지 않아요. 세워 둔 로그인과 storeKey 는 사람마다 한 줄(1KB 안팎)이라 parked·held 에 한도를 두지 않아요.
//
//   아이콘 배지 로그인·앞에 옴·방을 읽음·다른 기기에서 읽음·새 알림 때 서버의 안 읽은 수로 맞추고, 끝·계정 전환 때 0 (badge.js)
import { t as tNow } from '@core/i18n/index.mjs';
import { botCalls } from '@app/lib/botConsent.js';
import { createBookmarks } from './bookmarks.js';
import { Connection, Content, Emitter, KeyVault, MemoryStore, PHONE_BEAT_MS, ROOM_PROTO, account, checkApi, e2ee } from '@core/index.mjs';
import { getLocale } from '@core/i18n/index.mjs';
import { DEFAULT_SERVER } from './csp.js';
import { DRAFT_KEEP_MS, DraftStore, isDraftRow } from './draftStore.js';
import { cleanPlace } from './placeWork.js';
import { FileKeep } from './fileKeep.js';
import { RemoteAi } from './remote.js';
import { dropUpload } from './dropUpload.js';
import { BotMemoryStore } from '@core/botMemoryStore.mjs';
import { MyStyleStore, STYLE_POSITIONS, STYLE_SETTING_OPS } from '@core/myStyleStore.mjs';
import { createRetry, mayWorkLater } from '@core/settingsWriter.mjs';
import { DeviceApproval } from '@core/deviceApproval.mjs';
import { DeviceAsk } from '@core/deviceAsk.mjs';
import { USAGE_SETTING, dropLastUsage, lastUsageKey, takeAccountUsage } from '@core/accountUsage.mjs';
import { dirtyMap } from '@core/settingsSync.mjs';
import { liveLines, restoreInput } from '@core/botMemoryMerge.mjs';
import { botMemoryRestored } from '@core/botName.mjs';
import { cardName } from '@core/myName.mjs';
import { memoAddBody, memoEditBody, memoRevGuard, sortMemos } from '@core/memos.mjs';
import { validNotificationSession } from './push.js';
import { createRoomPlaces } from './roomPlaces.js';

const SESSION_KEY = 'session';
const DELETION_KEY = 'account-deletion';
const DELETION_PATH = '/api/me/account-deletion';
// 계정 전환으로 세워 둔 로그인들(같은 모양의 저장값 + 이름·이메일). 서버에서 로그아웃하지 않고 기기 보관소에만 둡니다.
const PARKED_KEY = 'parked';
// 로그인이 만료된 계정: [{ serverUrl, userId, email, at, end, storeKey?, listed?, name?, tone? }]. 토큰·개인 열쇠는 두지 않아요(#hold).
//   end 끝난 토큰(#handOver 가 적었으면 저장하지 못한 지금 로그인)의 SHA-256(#askEnds) · storeKey 보내지 않고 남긴 글과 파일을 여는 열쇠 · email 같은 사람인지 볼 것(otherPerson) · listed 와 이름·색은 이 폰에 여러 계정을 로그인해 두었을 때만(계정 목록에 '다시 로그인' 줄로 남음)
const HELD_KEY = 'held';
// 만료 때 글과 함께 남기는, 이 폰에만 있는 값(북마크·아직 올리지 못한 설정 변경)의 줄. 글과 같은 저장소에 같은 열쇠로 잠가 두어 글과 같은 때에 지워지고, 같은 사람이 로그인하면 돌려놔요(#keepPrefs·#backPrefs)
const OWN_ROW = 'own-prefs';
const FRESH_KEY = 'freshInstall'; // 설정: 새로 깐 앱이라는 표시('1'). 로그인하면 지워요. 설정은 앱을 지우면 함께 사라지지만 기기 보관소의 로그인은 iPhone 에 남아요
const FRESH_ENDS = new Set([undefined, 'expired', 'unauthorized']); // 새로 깐 앱에서 말하지 않는 까닭: 그냥 끝난 로그인만. 비밀번호가 바뀜·내보냄 같은 것은 새로 깔았어도 알려요
const OWNERS_KEY = 'prefOwners'; // 설정: { accountKey: ownerHash } 평소 자리의 북마크·설정이 누구의 것인지. 없으면(1.0.97 까지의 자료) 그 계정의 것으로 봐요
const UNSAVED = ' unsaved'; // ownerHash 뒤에 붙음: 저장하지 못한 로그인에서 적었음. 백업으로 새 폰에 옮겨 로그인 줄이 없는 사람(앱 설정만 따라옴)과 가려요(#ownersGone)
const ownAbout = (userId) => ({ roomId: userId, kind: 'local.own', keyVersion: 1 });
// 로그인이 끝난 까닭 가운데 글과 파일도 남기지 않는 것(Mac heldLogins.mjs LEFT_FOR_GOOD 와 같음): 로그아웃, 다른 기기에서 이 폰을 로그아웃시킴, 사용 중지, 계정 삭제.
// 그 밖(만료, 비밀번호가 바뀜, 모르는 까닭)은 남겨요: 잠긴 채 그 사람에게만 열리고 기한이 지나면 치우지만, 지우면 되돌릴 수 없어요.
// 서버는 까닭을 30일 동안(내보냄·계정 삭제는 1년) 기억해요(ended_sessions).
const LEFT_FOR_GOOD = new Set(['logout', 'device_removed', 'disabled', 'account_deleted']);
// 끝난 뒤에 다시 물었을 때(#askEnds) 지우는 까닭. 로그아웃은 뺌: 열쇠 쌍이 바뀐 로그인은 앱이 스스로 로그아웃시키고 글은 남겨요(스스로 로그아웃하다 꺼진 것은 loggedOut 표시로 알아요)
const GONE_SINCE = new Set(['device_removed', 'disabled', 'account_deleted']);
/** 서버가 401 에 적어 준 까닭(없으면 undefined) */
const reasonOf = (e) => (typeof e?.detail?.reason === 'string' ? e.detail.reason : undefined);
const UNREAD_KEY = 'storeKeyUnread'; // 설정: 앞서 켰을 때 남아 있던 열쇠를 읽지 못해 로그인을 저장하지 않았음(#start)
const OUT_KEY = 'loggedOut'; // 설정: 나간 사람들 [{ who: accountKey, end? }]. end: 나간 뒤 다시 로그인했지만 저장하지 못한 로그인의 해시. 그때 쓴 글은 옛 줄의 storeKey 로 잠겨 있어, 옛 로그인만 버리고 글은 남겨요(#finishOut)
const CLEARED_KEY = 'clearedEnds'; // 기기 보관소(백업으로 다른 폰에 옮겨 가지 않게): [{ serverUrl, end, at }] 끝난 뒤 이 폰에 남은 것이 없게 된 로그인의 해시: 서버에 알려, 본인의 기기 목록("로그아웃됨" 줄)이 지웠는지를 사실대로 보이게(#sendCleared)
const TELL_EVERY_MS = 10 * 60e3;
const LEFT_KEY = 'left'; // 끊긴 채 로그아웃해 서버에서 아직 끝내지 못한 로그인(이어지면 끝내고 지워요, PA7-08)
const LEFT_MAX = 5;
const ASK_MAX = 20; // 서버가 한 번에 답하는 해시의 수(server.js /api/session-ends)
const accountKey = (serverUrl, userId) => `${serverUrl}#${userId}`;
const ownerOf = (who) => { const cut = who.lastIndexOf('#'); return { serverUrl: who.slice(0, cut), userId: Number(who.slice(cut + 1)) }; }; // accountKey 의 반대
const macPickKey = (serverUrl, userId) => `remoteMac:${accountKey(serverUrl, userId)}`;
const macTwinsKey = (serverUrl, userId) => `remoteTwins:${accountKey(serverUrl, userId)}`;
const whoOf = (x) => accountKey(x.serverUrl, x.userId);
const endOf = (x) => x.end || (x.token ? e2ee.sha256Hex(x.token) : '');
// 기기 보관소의 칸마다 쓸 수 있는 줄(상한 줄은 없는 것)과 줄 수의 한도. session 은 한 줄이라 목록으로 감싸지 않고 적어요
// held 줄의 over: 저장하지 못한 다음 로그인이 열쇠를 이어 쓴 앞 로그인들의 해시. 그 로그인이 끝나면 줄만 치우고, 거기 없는 로그인(이어 쓴 로그인, 나중에 저장한 로그인)이 끝나면 글까지 지워요
const isOver = (x, row) => !!x.storeKey && !!x.over?.includes(endOf(row)) && sameOwner(x, row);
const overOf = (rows, open) => [...new Set(rows.filter((x) => sameOwner(x, open)).flatMap((x) => [...(x.over || []), endOf(x)]))].filter((end) => end && end !== endOf(open));
const hasOwner = (x) => !!x?.userId && typeof x.serverUrl === 'string';
const SLOTS = {
  [SESSION_KEY]: { ok: hasOwner },
  [PARKED_KEY]: { ok: (x) => hasOwner(x) && x.v === 1 && !!x.token && Number.isInteger(x.userId) },
  [HELD_KEY]: { ok: (x) => hasOwner(x) && !!(x.storeKey || x.listed) && x.at > 0 },
  [LEFT_KEY]: { ok: (x) => !!x?.token && typeof x.serverUrl === 'string', max: LEFT_MAX },
  [CLEARED_KEY]: { ok: (x) => !!(x?.end && x.serverUrl) && x.at > Date.now() - DRAFT_KEEP_MS, max: 20 },
};
const placesKey = (serverUrl, userId) => `roomPlaces:${accountKey(serverUrl, userId)}`;
const marksKey = (serverUrl, userId) => `bookmarks:${accountKey(serverUrl, userId)}`;
const sharedKey = (userId) => `shared.${userId}`;
const backKey = (serverUrl, userId) => `ownBack:${accountKey(serverUrl, userId)}`; // { n: 돌려놓은 OWN_ROW 의 번호, got: 돌려놓은 이름들 }: 그 줄을 지우지 못했어도 두 번 합치지 않게
// 비밀번호 칸이 없는데 본문이 있는 요청 가운데, 방 내용 계층(content.mjs)을 거치지 않고 바로 보내는 것(내용이 없는 계정·알림·회사 설정).
const DIRECT = [
  ['PATCH', /^\/api\/me\/push-prefs$/],
  ['PATCH', /^\/api\/org\/users\/\d+$/],
  ['PATCH', /^\/api\/org\/admins\/(?:main\/)?\d+$/],
];
const sameOwner = (a, b) => Number(a.userId) === Number(b.userId) && a.serverUrl === b.serverUrl; // 기기의 자리(저장소·폴더)가 같은지
const ownerHash = ({ serverUrl, email }) => e2ee.sha256Hex(`${serverUrl}#${email.toLowerCase()}`); // 이메일은 평문으로 적지 않아요
// 자리의 번호는 같은데 다른 사람인지: 서버를 백업으로 되돌리면 번호가 다른 사람에게 다시 쓰여요. 이메일은 서버에서 바꿀 수 없어요(바꾸는 기능을 만들면 여기와 ownerHash 도 고쳐요). 이메일을 적지 않던 옛 판의 값은 같은 사람으로 봐요
const otherPerson = (a, b) => sameOwner(a, b) && !!a.email && !!b.email && a.email.toLowerCase() !== b.email.toLowerCase();
const err = (code, message) => Object.assign(new Error(message), { code });
// 사용자가 스스로 그만둔 일(계정을 바꿈·화면을 닫음)의 늦은 결과: 부른 쪽에는 오류로 끝나지만 화면에는 말하지 않아요(errorText·toast 가 빈 글을 그리지 않음).
const canceled = (code = 'session_changed') => Object.assign(new Error(''), { code, quiet: true });
// 알림 확장에 남은 로그인·열쇠를 지우지 못했을 때 다시 해 보는 간격과 횟수. 그래도 안 되면 다음에 앱을 열 때(restore) 다시 지워요.
const PREVIEW_RETRY_MS = 3000;
const PREVIEW_RETRIES = 3;

export class MobileRoom extends Emitter {
  /**
   * @param {object} o
   * @param {ReturnType<import('./secure.js').secureStore>} o.secure 기기 보관소
   * @param {{ get(key: string): string|null, set(key: string, value: string): void }} o.prefs 비밀이 아닌 설정(서버 주소, 마지막 메일)
   * @param {(name: string) => import('../../../app/core/store.mjs').StoreBackend & { close?(): void }} o.openBackend
   * @param {(name: string) => Promise<void>} o.dropBackend
   * @param {ReturnType<import('./fileKeep.js').keepDisk>} [o.disk] 붙인 파일을 남기는 자리(없으면 파일은 메모리에만)
   * @param {import('./push.js').PushFlow} [o.push]
   * @param {import('./badge.js').BadgeSync} [o.badge] 앱 아이콘 배지
   * @param {() => Promise<string>|string} [o.deviceName]
   * @param {Function} [o.fetch] @param {Function} [o.WebSocket]
   * @param {{ N?: number, minN?: number }} [o.kdf] 비밀번호 계산 세기(시험에서만 낮춤)
   */
  constructor({ secure, prefs, openBackend, dropBackend, disk = null, push = null, badge = null, preview = null, previewRetryMs = PREVIEW_RETRY_MS, deviceName = () => '', fetch = null, WebSocket = null, kdf = {} }) {
    super();
    this.secure = secure;
    this.prefs = prefs;
    this.openBackend = openBackend;
    this.dropBackend = dropBackend;
    this.disk = disk;
    this.push = push;
    this.badge = badge;
    this.preview = preview;
    this.previewRetryMs = previewRetryMs;
    this.deviceName = deviceName;
    this.kdf = kdf;
    // 폰은 배터리를 아끼려고 확인 신호 박자를 Mac 보다 길게 둬요(죽은 소켓은 앱이 앞에 있을 때 늦어도 약 28초 안에 알아챔).
    this.conn = new Connection({ fetch, WebSocket, beatMs: PHONE_BEAT_MS });
    this.fetchImpl = fetch || ((...a) => globalThis.fetch(...a)); // 세워 둔 계정의 로그아웃(지금 연결과 다른 토큰)
    this.conn.configure({ serverUrl: this.serverUrl });
    this.vault = new KeyVault({ api: (m, p, b) => this.conn.api(m, p, b) });
    this.content = null;
    this.store = null;
    this.drafts = null; // 쓰던 글을 기기에 남기는 보관(draftStore.js). 로그인한 동안만
    this.backends = [];
    this.user = null;
    this.notificationSession = null;
    this.notificationsPaused = true;
    this.viewing = 0;
    this.backgrounded = false;
    this.epoch = 0; // 로그인·로그아웃마다 올림(끝난 세션의 늦은 응답을 버림)
    this.deletion = null; // 삭제 요청 결과를 받을 때까지만 토큰과 요청 번호를 보관합니다.
    this.deletionBusy = false;
    this.#unreadBefore = !!prefs.get(UNREAD_KEY); // 켤 때의 값: 한 번 켠 동안 몇 번을 못 읽어도 한 번이에요
    // 원격 내 AI(docs/remote-ai.md): 이 폰에서 같은 사용자의 Mac의 내 AI를 씁니다. 요청·이벤트는 내 공개 열쇠로 잠겨 서버를 지납니다.
    this.authorizeAi = (grant) => this.requestAiConsent?.([grant]);
    this.remote = new RemoteAi({
      authorizeAi: this.authorizeAi,
      checkPlace: async (bytes, o) => { if (!this.content) throw err('cancelled', ''); return this.content.checkPlace(bytes, o); }, // 찍은 위치가 남은 파일인지(붙일 때 이미 물은 것은 다시 묻지 않음)
      confirmRepeats: (n, jobs, what, more) => this.askStopRepeats?.({ n, jobs, what, more }) ?? false, // 화면이 붙인 물음(RepeatsPrompt.jsx)
      confirmUse: (q) => this.askUse?.(q) ?? false, // 처음 쓰는 폴더 등을 Mac 대신 물음(UsePrompt.jsx)
      // 에이전트 첨부를 서버에 한 번에 올리는 길(카톡처럼): 잠근 파일을 내 계정으로 올리고, 못 쓰게 되면 지워요(Mac 이 받아 가면 Mac 이 지움)
      drop: {
        ready: () => this.conn.health?.drops === true, // 이 길을 아는 서버(옛 서버에 헛되이 다 올리지 않게)
        put: (sealed, onSent, stopped) => dropUpload(this.conn, sealed, onSent, stopped),
        remove: (id) => this.conn.api('DELETE', `/api/me/drops/${id}`),
      },
      // 열린 소켓으로 실제로 보냈는지 돌려줘요. 다시 붙는 중이면 conn.send 가 소리 없이 버리므로, 요청이 30초를 헛되이 기다리지 않게 알려요.
      send: (msg) => {
        if (this.conn.ws?.readyState !== 1) return false;
        this.conn.send(msg);
        return true;
      },
      // 서명을 받은 적 있는 계정 표시: 재실행 뒤에도 서명 없는 가짜를 받지 않게 비밀이 아닌 설정 보관소에 남겨요.
      signedStore: { get: (userId) => this.prefs.get(`remoteSigned:${userId}`) === '1', set: (userId) => this.prefs.set(`remoteSigned:${userId}`, '1') },
      // 고른 Mac(계정마다): 앱을 다시 켜도 같은 Mac 으로 보내요.
      pickStore: {
        get: () => (this.user ? JSON.parse(this.prefs.get(macPickKey(this.serverUrl, this.user.id)) || 'null') : undefined),
        set: (value) => { if (this.user) this.prefs.set(macPickKey(this.serverUrl, this.user.id), value ? JSON.stringify(value) : ''); },
      },
      // 두 Mac 이 함께 쓰는 기기 번호(계정마다): 앱을 다시 켜도 그 번호로 다른 Mac 에 잇지 않아요.
      twinStore: {
        get: () => (this.user ? JSON.parse(this.prefs.get(macTwinsKey(this.serverUrl, this.user.id)) || 'null') : undefined),
        set: (value) => { if (this.user) this.prefs.set(macTwinsKey(this.serverUrl, this.user.id), JSON.stringify(value)); },
      },
      me: () => (this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey, signPublicKey: this.vault.me.signPublicKey, signKey: this.vault.me.signKey } : null),
    });
    this.remote.on('deleted', (key) => { this.drafts?.drop(`solo:${key}`); this.drafts?.drop(`solo:${key}/review`); }); // 지운 작업에 쓰던 글과 변경 의견

    // Mac 의 "폰에서 쓰기"가 꺼진 것을 알게 됨: 그 Mac 에게서 받아 둔 사용 한도를 지워요(다른 Mac 의 값은 남음). 다시 켜지면 계정에서 다시 받아요.
    this.remote.on('phoneUse', ({ sid, device, off }) => {
      if (!this.user) return;
      if (off && dropLastUsage(this.prefs, lastUsageKey(this.serverUrl, this.user.id), [device, sid].filter(Boolean))) this.emit('aiUsage');
      this.#pullUsage();
    });

    // 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): Mac 과 같은 규칙(app/core/botMemoryStore.mjs)으로 서버의 잠긴 값을 읽고 고쳐요.
    // 이 폰의 사본은 비밀이 아닌 설정 보관소(prefs)에 두지만 내 열쇠로 잠근 값이라 이 계정의 열쇠로만 열려요. 다른 기기가 바꾸면 sealed.changed 로 다시 읽어요.
    this.botMem = new BotMemoryStore({
      api: (m, p, b) => this.api(m, p, b),
      me: () => (this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null),
      storage: {
        read: (roomId) => JSON.parse(this.prefs.get(this.#botMemKey(roomId)) || 'null'),
        write: (roomId, data) => {
          this.prefs.set(this.#botMemKey(roomId), JSON.stringify(data));
          const rest = this.#botMemWaiting().filter((id) => id !== roomId);
          this.prefs.set(this.#botMemKey('waiting'), data.mine && !data.left ? JSON.stringify([...rest, roomId]) : rest.length ? JSON.stringify(rest) : null);
        },
        list: () => this.#botMemWaiting(),
      },
      onChange: (roomId, doc) => this.emit('botMemory', { roomId, lines: liveLines(doc) }),
      // 서버가 예전 판으로 돌아가 이 폰의 기억으로 다시 맞추다가 사라진 줄이 있을 때만 말해요(다리는 방 종류를 몰라 "봇 기억")
      onRestored: (_roomId, { lost }) => { if (lost) this.emit('notice', botMemoryRestored(null, tNow)); },
    });
    // 내 방식(설정 › 봇 › 내 방식): Mac 과 같은 저장소(app/core/myStyleStore.mjs)로 나만 읽는 잠긴 값(style:mine)을 읽고 고쳐요. 사본은 방 기억처럼 prefs 에(내 열쇠로 잠금).
    this.myStyleStore = new MyStyleStore({
      api: (m, p, b) => this.api(m, p, b),
      me: () => (this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null),
      storage: {
        read: () => JSON.parse(this.prefs.get(this.#botMemKey('style')) || 'null'),
        write: (data) => this.prefs.set(this.#botMemKey('style'), JSON.stringify(data)),
      },
      onChange: (doc) => this.emit('myStyle', this.myStyleStore.view(doc)),
    });
    // 새 기기 로그인 승인(core/deviceApproval.mjs, Mac 과 같은 규칙): 화면에 보인 요청만 승인하고, 내 메모·봇 기억·지난 글의 열쇠를 새 기기로 함께 옮겨요.
    this.deviceApproval = new DeviceApproval({
      api: (m, p, b) => this.conn.api(m, p, b), vault: this.vault,
      serverId: async () => (this.conn.health?.serverId ? this.conn.health : await this.health())?.serverId || '',
      flush: () => this.botMem.flush(),
    });
    // 새 기기의 로그인을 묻는 시트(core/deviceAsk.mjs, Mac 과 같은 순서, 소유자 결정 61번): 화면은 'deviceAsk' 로 받은 상태를 그려요.
    this.deviceAsk = new DeviceAsk({
      view: () => this.#deviceRequests(),
      approve: (requestId, options) => this.approveKeyReplacement(requestId, options),
      reject: (requestId, password) => this.rejectKeyReplacement(requestId, password),
      push: (ask, end = null) => this.emit('deviceAsk', { ask, end }),
      explain: (e) => (e?.key ? tNow(e.key, e.params) : e?.message),
      newId: () => crypto.randomUUID(),
    });
    // 북마크(app/electron/bookmarks.mjs 와 같은 규칙): 서버·계정별 글 번호만 이 폰에 두고, 본문은 목록을 열 때 서버에서 받아 풀어요. 바뀌면(다른 기기에서도) 'bookmarks' 로 화면에 알려요.
    this.bookmarks = createBookmarks({ prefs: this.prefs, api: (m, p, b) => this.api(m, p, b), scope: () => (this.user ? accountKey(this.serverUrl, this.user.id) : ''),
      online: () => this.conn.connected, onChange: () => this.emit('bookmarks'), onLost: () => this.emit('notice', tNow('core.sealed.stale'), 'bad') });
    this.conn.on('state', (s) => this.emit('state', s));
    this.conn.on('status', (s) => {
      if (s === 'connected') {
        this.#swept = null;
        const id = this.conn.health?.serverId;
        if (this.vault.unlocked && !this.vault.serverId && typeof id === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(id)) this.vault.serverId = id;
        this.#sendView();
      }
      if (s === 'disconnected') this.remote.disconnected();
      this.emit('status', s);
    });
    this.conn.on('unauthorized', (reason) => {
      if (this.deletion?.token !== this.conn.token) this.expire(reason).catch(() => {});
    });
    this.conn.on('message', (raw) => this.#onMessage(raw));
    this.vault.on('changed', () => {
      this.#syncPreview();
      // 앱이 꺼져 있는 동안 나간 채널. 방 목록을 다 받은 뒤에만 봐요(서버가 준 줄에만 joined 가 있음)
      if ([...this.vault.rooms.values()].some((r) => 'joined' in r)) {
        this.#places.seen(this.vault.rooms, this.vault.spaces);
        void this.#sweepDrafts();
      }
      this.emit('keys', { unlocked: this.vault.unlocked });
    });
    this.vault.on('ask', () => this.emit('asks', this.keyAsks()));
    this.vault.on('ask-cancelled', () => this.emit('asks', this.keyAsks()));
    // 열쇠 기억이 서버와 맞지 않음: 이어 갈지 사람에게 물어요(TrustSheet, Mac 과 같은 물음). 답하기 전에는 열쇠를 받지도 건네지도 않아요.
    this.vault.on('trust-broken', () => this.emit('trust-broken'));
    // 서버 답을 믿을 수 없어 열쇠 맞추기를 멈춘 중인지(맨 위 띠, Mac 과 같음). [다시 시도]는 keyResync.
    this.vault.on('held', (on) => this.emit('keys-held', !!on));
  }

  /** 운영 서버 하나만 씁니다(서버 주소를 고르는 화면은 없음). */
  get serverUrl() {
    return DEFAULT_SERVER;
  }

  get connected() {
    return this.conn.connected;
  }

  matchesPushTarget(target) {
    return !!this.notificationSession && target?.recipientId === this.user?.id
      && target?.notificationSession === this.notificationSession;
  }

  /** 로그인 전에도 읽는 서버 정보(가입 인증번호가 필요한지, 비밀번호 최소 길이 등). */
  health() {
    return this.conn.api('GET', '/api/health', undefined, { timeout: 8000 });
  }

  async #passwordMin() {
    try { return Number((await this.health())?.passwordMin) || undefined; } catch { return Number(this.conn.health?.passwordMin) || undefined; }
  }

  async #device() {
    try { return String((await this.deviceName()) || '').slice(0, 60); } catch { return ''; }
  }

  // 이 앱 설치의 무작위 번호(감사 P2-2): 서버가 바꾼 기기 이름을 다시 로그인한 같은 설치에만 이어 줘요(같은 모델 이름의 남의 로그인에는 잇지 않게).
  // 계정과 무관한 기기 설정 보관소에 두어 로그아웃해도 남고, 기기 이름과 달리 남이 알 수 없어요. 옛 서버는 모르는 칸이라 무시해요.
  // 서버 주소(origin)마다 따로 만들어요(감사 참고 B, Mac 과 같은 account.installTag): 서버끼리 같은 설치를 이어 보지 못하게.
  #install() {
    return account.installTag((origin) => this.prefs.get(`installTag:${origin}`), (origin, tag) => this.prefs.set(`installTag:${origin}`, tag), this.serverUrl);
  }

  /** 이 설치에서 로그인한 적이 있는지: 로그인하면 적는 설정이 하나라도 있음. 1.0.97 은 주인을 적지 않고 계정을 바꾸면 이메일도 비우지만, 설치 번호는 남아요 */
  #usedHere() {
    return !!(this.prefs.get(OWNERS_KEY) || this.prefs.get('lastEmail') || this.prefs.get(`installTag:${new URL(this.serverUrl).origin}`));
  }

  // 로그인·재설정 마침 요청에 기기 종류와 이름, 설치 번호를 싣습니다(서버의 기기 목록·폰 세션 수명·바꾼 이름 이어받기).
  #authApi(device, conn = this.conn) {
    return async (method, path, body) => conn.api(method, path, ['/api/login', '/api/password/reset-finish', '/api/password/recovery/finish'].includes(path) ? { ...body, client: 'mobile', device, install: this.#install(), ends: await this.#ownEnds() } : body);
  }

  /**
   * 이 폰이 이 서버에서 끝낸(끝낼) 로그인들의 해시: 로그인할 때 함께 보내, 내 기기 목록에서 이 폰의 옛 줄만 사라지게 해요.
   * 모두 기기 보관소에 있어 백업으로 옮긴 새 폰에는 없어요(설치 번호는 옮겨 가요): 잃어버린 폰의 줄은 그대로 남아요. 읽지 못하면 보내지 않아요(줄이 남는 쪽).
   */
  async #ownEnds() {
    const rows = (await Promise.all(Object.keys(SLOTS).map((key) => this.#rows(key).catch(() => [])))).flat();
    return [...new Set(rows.filter((x) => x.serverUrl === this.serverUrl).map(endOf).filter(Boolean))].slice(0, 64);
  }

  // ---------- 로그인과 끝

  async login(email, password) {
    if (this.user) await this.logout();
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    const out = await account.login(this.#authApi(await this.#device()), { email: String(email || '').trim(), password: String(password ?? '') }, this.kdf.minN ? { minN: this.kdf.minN } : {});
    this.prefs.set('lastEmail', out.user.email);
    await this.#start(out, null);
    return out.user;
  }

  /** 관리자가 비밀번호를 재설정한 뒤: 임시 비밀번호로 확인하고 새 비밀번호를 정하면 바로 로그인합니다(열쇠 쌍이 새로 생김). */
  async finishReset(email, tempPassword, newPassword, code = '') {
    if (this.user) await this.logout();
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    const out = await account.finishReset(this.#authApi(await this.#device()), { email: String(email || '').trim(), tempPassword, newPassword, code }, { passwordMin: await this.#passwordMin(), ...this.kdf });
    await this.#start(out, null);
    return out.user;
  }

  requestPasswordRecovery(email) {
    return this.conn.api('POST', '/api/password/recovery/start', { email: String(email || '').trim() });
  }

  /** 인증번호가 맞는지 먼저 확인해요(번호는 그대로 남음). 틀렸거나 막혔으면 그 오류가 와요. */
  checkRecoveryCode(email, code) {
    return this.conn.api('POST', '/api/password/recovery/check', { email: String(email || '').trim(), code });
  }

  // ---------- 닫힌 채널의 [본인 확인하기]: 로그인한 채 이메일 인증번호로 비밀번호를 새로 정하고 새 로그인으로 이어 가요(Mac identityRenewal.mjs 와 같음).
  // 이메일은 화면에서 받지 않고 지금 로그인한 계정의 것만 써요. 로그인 없이 묻는 연결을 따로 써요.

  #identityApi(device = '') {
    const email = this.user?.email;
    if (!email) throw canceled();
    const side = this.#sideConnection({ token: '', serverUrl: this.serverUrl });
    return { email, conn: side, api: this.#authApi(device, side) };
  }

  async identityStart() {
    const { conn, email } = this.#identityApi();
    return conn.api('POST', '/api/password/recovery/start', { email });
  }

  async identityCheck(code) {
    const { conn, email } = this.#identityApi();
    return conn.api('POST', '/api/password/recovery/check', { email, code });
  }

  async identityFinish(code, newPassword) {
    if (this.#renewing) throw canceled();
    const epoch = this.epoch, device = await this.#device(), { api, email } = this.#identityApi(device);
    const renewing = this.#renewing = { ended: '' }; // 서버는 옛 로그인을 끊고 나서 답해요. 답을 볼 때까지 로그인 화면으로 가지 않아요(expire)
    let out;
    try {
      // 이 폰이 예전 열쇠를 가지고 있으니 내 메모·봇 기억·지난 글의 열쇠를 새 열쇠로 옮기며 바꿔요(deviceApproval.mjs renew)
      out = await this.deviceApproval.renew(api, { email, code, newPassword }, { passwordMin: await this.#passwordMin(), ...this.kdf });
    } catch (error) {
      this.#renewing = null;
      if (renewing.ended && epoch === this.epoch) await this.expire(renewing.ended); // 답을 잃었지만 서버에서는 이미 바뀜
      throw error;
    }
    try {
      if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.acctChangedPw'));
      // 같은 계정이라 쓰던 글과 받아 둔 메시지는 그대로 두고, 그것을 잠근 열쇠(storeKey)를 이어 써요. 이번 실행만 쓰던 열쇠면(blind) 새로 로그인한 것처럼 시작해요.
      const { storeKey, saved, blind } = this.#open;
      await this.drafts?.flush();
      await this.#stopNotifications();
      if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.acctChangedPw')); // 답을 기다리는 사이 로그아웃하거나 계정을 바꿈
      this.#close();
      await this.#release();
      await this.#start(out, blind ? null : { storeKey, ours: saved });
    } catch (error) {
      out.privateKey.fill(0);
      out.signKey.fill(0);
      this.#renewing = null;
      if (error?.code !== 'session_changed') await this.#end('password_recovered'); // 비밀번호는 이미 바뀜: 새 비밀번호로 로그인하게 해요
      throw error;
    }
    // 열쇠를 한 번 맞춘 뒤에 돌아가요. 먼저 돌아가면 채널의 안내가 잠깐 '본인 확인이 필요해요'로 남아요. 연결이 느리면 3초까지만 기다려요
    let slow = 0;
    await Promise.race([this.vault.sync().catch(() => {}), new Promise((done) => { slow = setTimeout(done, 3000); })]);
    clearTimeout(slow);
    this.#renewing = null;
    this.emit('notice', tNow('mobile.bridge.pwChanged'));
    return out.user;
  }

  #deviceRecovery = null;
  #open = null; // 지금 연(여는 중인) 로그인 { serverUrl, userId, email, name, tone, token, storeKey, saved: 보관소 session 이 이 사람의 것, blind: storeKey 가 이번 실행만의 것이라 기기에 글을 쓰지 않음 }
  #unreadBefore = false; // 앞서 켰을 때도 보관소를 읽지 못했음(UNREAD_KEY)
  #leaving = false; // 스스로 로그아웃하는 중
  #endingLeft = false;
  leftAgain = createRetry(() => this.#endLeft());
  #renewing = null; // 본인 확인을 마치는 중({ ended: 그동안 온 끊김의 까닭 })

  #recoveryApi(epoch, device) {
    const api = this.#authApi(device);
    return (method, path, body) => {
      if (epoch !== this.epoch || this.user) throw canceled();
      return api(method, path, body);
    };
  }

  async #completeRecovery(out, epoch) {
    if (epoch !== this.epoch || this.user) {
      out.privateKey.fill(0);
      out.signKey.fill(0);
      throw err('session_changed', tNow('mobile.bridge.acctChangedPw'));
    }
    this.prefs.set('lastEmail', out.user.email);
    await this.#start(out, null);
    this.emit('notice', tNow('mobile.bridge.pwChanged'));
    return out.user;
  }

  async finishPasswordRecovery({ email, code, newPassword }) {
    if (this.user) throw err('session_changed', tNow('mobile.bridge.alreadySignedIn'));
    const epoch = this.epoch;
    const out = await account.finishPasswordRecovery(this.#recoveryApi(epoch, await this.#device()), {
      email: String(email || '').trim(), code, newPassword,
    }, { passwordMin: await this.#passwordMin(), ...this.kdf });
    return this.#completeRecovery(out, epoch);
  }

  async deviceRecoveryStart({ email, code, newPassword }) {
    if (this.user) throw err('session_changed', tNow('mobile.bridge.alreadySignedIn'));
    this.deviceRecoveryCancel();
    const entry = { epoch: this.epoch };
    this.#deviceRecovery = entry;
    try {
      const device = await this.#device();
      const ticket = await account.createDeviceRecovery(this.#recoveryApi(entry.epoch, device), {
        email: String(email || '').trim(), code, newPassword, device: device || 'iPhone',
      }, { passwordMin: await this.#passwordMin(), ...this.kdf });
      if (this.#deviceRecovery !== entry || entry.epoch !== this.epoch) {
        ticket.cancel();
        throw canceled();
      }
      entry.ticket = ticket;
      entry.timer = setTimeout(() => {
        if (this.#deviceRecovery === entry) this.deviceRecoveryCancel();
      }, Math.max(0, Date.parse(ticket.expiresAt) - Date.now()));
      return { state: 'waiting', expiresAt: ticket.expiresAt };
    } catch (error) {
      if (this.#deviceRecovery === entry) this.deviceRecoveryCancel();
      throw error;
    }
  }

  deviceRecoveryStatus() {
    return this.#deviceRecovery?.ticket?.status() || Promise.resolve({ state: 'expired' });
  }

  async deviceRecoveryFinish() {
    const entry = this.#deviceRecovery;
    if (!entry?.ticket) throw err('recovery_device_expired', tNow('mobile.bridge.newDeviceEnded'));
    const out = await entry.ticket.finish();
    if (this.#deviceRecovery !== entry) {
      out.privateKey.fill(0);
      out.signKey.fill(0);
      throw err('session_changed', tNow('mobile.bridge.acctChangedPw'));
    }
    this.deviceRecoveryCancel();
    return this.#completeRecovery(out, entry.epoch);
  }

  deviceRecoveryCancel() {
    const entry = this.#deviceRecovery;
    this.#deviceRecovery = null;
    clearTimeout(entry?.timer);
    entry?.ticket?.cancel();
  }

  signupCode(email) {
    return this.conn.api('POST', '/api/signup/code', { email: String(email || '').trim() });
  }

  async signup({ email, name, title = '', password, code }) {
    const c = String(code ?? '').replace(/\s+/g, '');
    if (code !== undefined && !/^\d{6}$/.test(c)) throw err('bad_code', tNow('mobile.bridge.codeSix'));
    this.conn.configure({ serverUrl: this.serverUrl, token: '' });
    return account.signup((m, p, b) => this.conn.api(m, p, b), { email: String(email || '').trim(), name: String(name || '').trim(), title, password, ...(c ? { code: c } : {}) }, { passwordMin: await this.#passwordMin(), ...(this.kdf.N ? { N: this.kdf.N } : {}) });
  }

  /**
   * 앱을 다시 열 때: 기기 보관소의 로그인으로 이어 갑니다.
   * @returns {Promise<{status: 'none'|'ok'|'offline'|'expired'|'locked', user?: object, fresh?: boolean}>} fresh: 새로 깐 앱이라 끝난 로그인을 알리지 않음
   */
  async restore() {
    // 앱을 지웠다 다시 깔았는지(치우기가 주인을 적기 전에 봐요). 서버에 닿지 않아 다시 켜도 알게 적어 둬요
    if (!this.#usedHere()) this.prefs.set(FRESH_KEY, '1');
    const out = await this.#restore();
    void this.#askEnds().catch(() => {});
    // 새로 깐 사람에게는 전에 쓰던 앱의 로그인이 그냥 끝났다고 말하지 않아요(지우는 일은 그대로). 보안에 관한 까닭은 말해요
    return ['expired', 'locked'].includes(out.status) && FRESH_ENDS.has(out.reason) && this.prefs.get(FRESH_KEY) ? { ...out, fresh: true } : out;
  }

  async #restore() {
    this.sweeping ??= this.#sweep();
    await this.sweeping;
    const saved = (await this.#live(SESSION_KEY).catch(() => []))[0] || null;
    void this.#endLeft(); // 치우기가 끝난 뒤에
    const pendingDeletion = await this.#deletionRecord();
    let lost = false; // 삭제 요청이 서버에 닿지 않은 것으로 확인됨(계정은 그대로)
    if (pendingDeletion && (!saved || saved.token === pendingDeletion.token)) {
      try {
        const result = await this.checkAccountDeletion();
        if (result?.state === 'server_removed') return { status: 'deletion_removed' };
        if (result?.state === 'processing') return { status: 'deletion_processing' };
        if (!result || result.state === 'not_received') lost = true;
      } catch {
        return { status: 'deletion_unconfirmed' };
      }
    }
    if (!saved || saved.v !== 1 || saved.serverUrl !== this.serverUrl || !saved.token) {
      if (saved) await this.#erase({ ...saved, saved: true });
      await this.#clearPreview();
      await this.badge?.stop();
      return { status: lost ? 'deletion_not_received' : 'none' };
    }
    this.conn.configure({ serverUrl: this.serverUrl, token: saved.token });
    const seen = await this.#look(saved, this.conn);
    if (seen.status === 'offline') { this.conn.configure({ token: '' }); return seen; }
    if (seen.status !== 'ok') {
      this.conn.configure({ token: '' });
      if (LEFT_FOR_GOOD.has(seen.reason) && await this.#over(saved)) await this.#only(SESSION_KEY, saved).catch(() => {});
      else await this.#ended({ ...saved, saved: true }, { reason: seen.reason, alive: seen.status === 'locked' });
      await this.#clearPreview();
      await this.badge?.stop();
      return lost ? { ...seen, status: 'deletion_not_received' } : seen;
    }
    await this.#start({
      token: saved.token, user: seen.user, publicKey: saved.publicKey, signPublicKey: saved.signPublicKey,
      privateKey: e2ee.fromBase64url(saved.privateKey), signKey: e2ee.fromBase64url(saved.signKey),
    }, { storeKey: saved.storeKey, ours: !!saved.storeKey, parked: true });
    return { status: 'ok', user: seen.user };
  }

  #dbName(userId, kind, serverUrl = this.serverUrl) {
    return `ohabout-${kind}-${userId}@${new URL(serverUrl).host}`;
  }

  /** 앱을 켤 때: 만료된 계정이 남긴 것 가운데 기한이 지난 것과, 이 폰에 로그인도 남긴 것도 없는 계정의 붙인 파일을 치워요(지우다가 앱이 꺼진 때 등). 로그인 자료를 읽지 못했으면 누구 것인지 몰라 건드리지 않아요. */
  async #sweep() {
    try {
      const stays = (x) => !this.#mark(x) || this.#mark(x).end; // 나간 뒤 다시 로그인해 쓴 글은 남아 있어요(#finishOut)
      const [session, parked, held] = (await Promise.all([SESSION_KEY, PARKED_KEY, HELD_KEY].map((key) => this.#rows(key)))).map((rows) => rows.filter(stays));
      const known = [...session, ...parked];
      for (const x of known) if (this.#isOwner(x)) this.#claim(x, true); // 옛 판의 자료에도 주인을 적어, 다음에 보관소를 못 읽어도 다른 사람에게 보이지 않게
      for (const x of held) {
        if (known.some((s) => sameOwner(s, x))) continue;
        const fresh = x.serverUrl === this.serverUrl && x.at > Date.now() - DRAFT_KEEP_MS;
        if (fresh && await this.#tidy(x)) { known.push(x); continue; }
        await (fresh && x.listed ? Promise.allSettled(this.#dropFiles(x)) : this.#erase(x)); // 글이 없어도 계정 목록의 줄은 기한까지
      }
      await this.disk?.keepOnly(known.map((s) => this.#dbName(s.userId, 'files', s.serverUrl)));
    } catch { /* 다음에 켤 때 다시 */ }
  }

  // ---------- 기기 보관소의 줄과 나간 사람의 표시(맨 위의 표)

  /** 칸의 줄들. 읽지 못하면 던져요(없는 것과 다름). 읽었는데 상했으면 빈 목록 */
  async #rows(key) {
    const raw = await this.secure.get(key);
    let v = null;
    try { v = JSON.parse(raw || 'null'); } catch { /* 상함 */ }
    return (Array.isArray(v) ? v : [v]).filter(SLOTS[key].ok);
  }

  /** 나간 사람의 것을 뺀 줄들 */
  async #live(key) { return (await this.#rows(key)).filter((x) => !this.#mark(x)); }

  #turns = {}; // 칸마다 고치는 일의 줄: 읽고 고쳐 쓰는 일이 겹쳐 하나를 잃지 않게
  #turn(key, job) {
    const done = (this.#turns[key] || Promise.resolve()).then(job);
    this.#turns[key] = done.catch(() => {});
    return done;
  }

  #edit(key, change) {
    return this.#turn(key, async () => {
      const was = await this.#rows(key), list = change(was), { max = list.length } = SLOTS[key];
      if (list.length === was.length && list.every((x, i) => x === was[i])) return;
      if (list.length) await this.secure.set(key, JSON.stringify(key === SESSION_KEY ? list[0] : list.slice(-max)));
      else await this.secure.remove(key);
    });
  }

  /** 이 사람의 줄을 session 과 parked(more 까지)에서 빼요. 함께 빠진 다른 로그인은 서버에서도 끝내요(who.token 은 부른 쪽이 맡음). → 모두 뺐는지 */
  async #cut(who, more = []) {
    const gone = [];
    const jobs = [SESSION_KEY, PARKED_KEY, ...more].map((key) => (key === SESSION_KEY && who.saved ? this.#turn(key, () => this.secure.remove(key)) // 내 것임을 아니 읽지 못해도 지워요
      : this.#edit(key, (list) => list.filter((x) => { if (!sameOwner(x, who)) return true; gone.push(x); return false; }))));
    const ok = (await Promise.allSettled(jobs)).every((r) => r.status === 'fulfilled');
    for (const x of gone) if (x.token && x.token !== who.token && x.serverUrl === this.serverUrl) void this.#endLogin(x);
    return { ok, gone };
  }

  #marks() { try { const list = JSON.parse(this.prefs.get(OUT_KEY) || '[]'); return Array.isArray(list) ? list.filter((m) => typeof m?.who === 'string') : []; } catch { return []; } }
  #mark(x) { return this.#marks().find((m) => m.who === whoOf(x)); }
  /** mark: { end? } 적기, null 지우기 */
  #setMark(x, mark) {
    const list = [...this.#marks().filter((m) => m.who !== whoOf(x)), ...(mark ? [{ who: whoOf(x), ...mark }] : [])];
    this.prefs.set(OUT_KEY, list.length ? JSON.stringify(list) : '');
  }

  // ---------- 로그인이 끝남: 나감(#erase)과 만료(#keep)

  /** 로그인 하나가 끝났음: 까닭(서버가 적어 준 것, 없으면 만료)이 어느 길인지 정해요. alive: 서버에는 살아 있어 끝내야 함 */
  async #ended(login, { reason, alive = false }) {
    if (!LEFT_FOR_GOOD.has(reason)) return this.#keep(login, { alive, listed: await this.#listedElse(login) });
    return this.#erase(login, { ended: true });
  }

  /** 나감: 이 사람의 것을 이 폰에서 모두 지워요. ended: 서버가 끝낸 로그인이라 지웠다고 알림(held 의 것은 늘 알림). → { ok: 다 지웠는지(아니면 표시가 남아 #finishOut 이 마저 함), files: 글과 사본은 지웠는지 } */
  async #erase(who, { ended = false } = {}) {
    this.#setMark(who, {});
    this.#forgetPrefs(who);
    const [files, rows] = await Promise.all([Promise.allSettled(this.#dropFiles(who)), this.#cut(who, [HELD_KEY])]);
    const dropped = files.every((r) => r.status === 'fulfilled');
    if (!rows.ok || !dropped) return { ok: false, files: dropped };
    this.#setMark(who, null);
    for (const x of [...(ended ? [who] : []), ...rows.gone.filter((r) => r.end)]) await this.#noteCleared(x);
    return { ok: true, files: true };
  }

  #unended = null; // 끝난 것을 알았지만 #keep 을 마치지 못한 로그인 { who, alive, listed }: 앞에 올 때(#askEnds) 이어서 해요. 켤 때는 서버에 물어 다시 알아요
  /**
   * 만료: 글과 파일은 두고, 그것을 여는 열쇠를 held 에 옮긴 뒤 로그인만 지워요. listed: 계정 목록에 '다시 로그인' 줄로 남김. alive: 서버의 로그인도 마지막에 끝냄.
   * → 마쳤는지. 아니면 글도 로그인 자료도 그대로 있어요(그 사이 그 글은 그 사람이 다시 로그인해야만 열려요)
   */
  async #keep(login, { listed = false, alive = false } = {}) {
    if (login.blind && !login.saved) return true; // 이 폰에 적은 것이 없어요. 보관소에 있는 것은 읽지 못한 옛 로그인이에요
    const kept = await this.#hold(login, listed);
    let ok = kept !== 'failed';
    if (kept === 'none') ({ ok } = await this.#erase(login, { ended: true }));
    else if (ok) {
      await Promise.allSettled(this.#dropCopies(login));
      ({ ok } = await this.#cut(login));
      if (ok) this.#setMark(login, null);
    }
    if (ok && alive) await this.#endLogin(login);
    if (!ok) this.#unended = { who: whoOf(login), alive, listed };
    else if (this.#unended?.who === whoOf(login)) this.#unended = null;
    return ok;
  }

  /** 글을 여는 열쇠를 held 에 적어요. → 'kept' 적음 · 'none' 남길 것이 없음 · 'failed' 적지 못함(부른 쪽은 있던 줄을 지우거나 덮지 않아요) */
  async #hold(login, listed) {
    const { serverUrl, userId, email, storeKey } = login;
    if (serverUrl !== this.serverUrl) return 'none';
    const row = listed && email ? { listed: true, name: login.name || '', tone: login.tone ?? null } : null;
    const keep = await this.#tidy(login);
    if (!keep && !row) return 'none';
    const end = endOf(login);
    try {
      await this.#edit(HELD_KEY, (list) => {
        const over = list.find((x) => isOver(x, login) && x.storeKey === storeKey); // 뒤에 다시 로그인해 이어 썼으면 그 로그인의 것으로 둬요
        if (over) return row && !over.listed ? list.map((x) => (x === over ? { ...x, ...row } : x)) : list;
        const was = list.find((x) => sameOwner(x, login) && x.end && x.end === end); // 이어서 하는 것이면 기한을 늘리지 않고, 이어 쓴 앞 로그인들도 그대로 적어 둬요
        return [...list.filter((x) => !sameOwner(x, login)), { serverUrl, userId, at: was?.at || Date.now(), ...(email ? { email } : {}), ...(keep ? { storeKey } : {}), ...row, ...(end ? { end } : {}), ...(keep && was?.over ? { over: was.over } : {}) }];
      });
    } catch { return 'failed'; }
    if (!keep) await Promise.allSettled(this.#dropFiles(login));
    return 'kept';
  }

  #unkept = new Set(); // 북마크·못 올린 설정·방이 있던 곳을 잠가 두지 못한 사람: 평소 자리의 것을 지우지 않고, 켤 때와 앞에 올 때 이어서 잠가요(#lockLeft). 그 전에 같은 사람이 로그인하면 그대로 써요
  /** 닫아 둔 계정의 저장소에서 글이 아닌 것(열쇠 기억)과 기한이 지난 글·파일을 치워요. → 남길 글이 있는지(저장소를 열거나 치우지 못했으면 있는 것으로) */
  async #tidy(who) {
    const { userId, storeKey } = who;
    if (!storeKey) { this.#unkept[Object.keys(this.#ownPrefs(who)).length ? 'add' : 'delete'](String(userId)); return false; }
    let trust;
    this.#unkept.add(String(userId));
    try {
      trust = this.openBackend(this.#dbName(userId, 'trust'));
      const key = e2ee.fromBase64url(storeKey);
      const own = await this.#keepPrefs(trust, key, who).then((any) => { if (this.#isOwner(who)) this.#unkept.delete(String(userId)); return any; }, () => true); // 이번에 읽거나 쓰지 못했으면 있는 것으로 봐요(글까지 지우지 않게)
      const files = this.disk && new FileKeep({ disk: this.disk.open(this.#dbName(userId, 'files')), key, userId });
      const drafts = new DraftStore({ backend: trust, key, userId, files });
      await drafts.open();
      await drafts.stop();
      const left = own || !drafts.empty;
      for (const [k] of await trust.entries()) if (!isDraftRow(k) && !(left && k === OWN_ROW)) await trust.delete(k);
      return left;
    } catch { return true; } finally { trust?.close?.(); }
  }

  /** 만료 때 잠그지 못해 평소 자리에 남은 것을 다시 잠그고 거기서는 지워요. 이번에도 못 잠그면 두고 다음에 이어서 해요(세워 둔 계정의 것도 평소 자리에 있고, 주인이 다르면 #claim 이 지움) */
  async #lockLeft(epoch = this.epoch) {
    for (const x of await this.#live(HELD_KEY).catch(() => [])) {
      const id = String(x.userId);
      if (x.serverUrl !== this.serverUrl || !(this.#unkept.has(id) || this.#owners()[whoOf(x)]) || await this.#other(x, [SESSION_KEY, PARKED_KEY])) continue;
      if (epoch !== this.epoch) return;
      await this.#tidy(x);
      if (epoch !== this.epoch) return; // 그 사이 로그인한 사람이 평소 자리의 것을 쓰고 있을 수 있어요
      if (!this.#unkept.has(id)) this.#forgetPrefs(x);
    }
  }

  /** 이 폰에 로그인해 둔(만료돼 목록에 남은 것까지) 다른 계정이 있는지: 있으면 그 계정도 만료됐을 때 목록에 남겨요. 읽지 못하면 있는 것으로 */
  async #listedElse(owner) {
    try { return [...await this.#live(PARKED_KEY), ...(await this.#live(HELD_KEY)).filter((x) => x.listed)].some((x) => x.serverUrl === this.serverUrl && !sameOwner(x, owner)); } catch { return true; }
  }

  /**
   * 끝난 줄(row)을 치울 때 이 사람의 다른 로그인이 있는지. 있으면 그 줄만 치우고 글은 두어요.
   * → 'saved' 이 칸들에 있음 · 'open' 적힌 것은 없거나 모르고 지금 열려 있기만 함: storeKey 가 이 줄에만 있어요(#handOver) · 'unread' 칸을 읽지 못해 모름 · '' 없음
   */
  async #other(row, keys) {
    const open = !!this.#open && sameOwner(this.#open, row), last = open && !!row.storeKey && !otherPerson(this.#open, row);
    let rows = null;
    try { rows = (await Promise.all(keys.map((key) => this.#live(key)))).flat(); } catch { /* 모름 */ }
    if (rows?.some((x) => sameOwner(x, row))) return 'saved';
    return last ? 'open' : open ? 'saved' : rows ? '' : 'unread';
  }

  /** 옛 줄의 storeKey 를 지금 열린, 저장하지 못한 로그인의 것으로 held 에 적은 뒤 옛 로그인을 빼요: 앱이 꺼져도 이어지고, 지금 로그인을 내보내면 함께 지워져요. 적지 못하면 던지고 옛 줄은 그대로예요 */
  async #handOver(row, listed) {
    const open = this.#open, { serverUrl, userId, storeKey } = row;
    if (!open || !sameOwner(open, row)) throw canceled(); // 그 사이 나가거나 계정을 바꿈: 다음에 다시
    const next = { serverUrl, userId, at: Date.now(), email: row.email || open.email, storeKey, ...(listed ? { listed: true, name: row.name || open.name, tone: row.tone ?? open.tone } : {}), end: endOf(open) };
    await this.#edit(HELD_KEY, (list) => [...list.filter((x) => !sameOwner(x, row)), { ...next, over: overOf([row, ...list], open) }]);
    await this.#only(PARKED_KEY, row);
  }

  /** 옛 줄의 열쇠를 이어 쓰는데 저장하지 못한 로그인(open): 옛 로그인이 나중에 어떻게 끝나든 새로 쓴 글이 남게, 바로 held 에 적어 둬요. 옛 줄은 그 로그인으로 다시 켤 수 있어 그대로예요 */
  async #noteOver(open) {
    const { serverUrl, userId, email, storeKey } = open, saved = [...await this.#live(SESSION_KEY), ...await this.#live(PARKED_KEY)].filter((x) => sameOwner(x, open));
    if (saved.some((x) => endOf(x) === endOf(open)) && !await this.#over(open)) return; // 이 로그인은 이미 적혀 있음(앞 로그인으로 적혀 있으면 다시 열어 쓰는 것이니 고쳐 적어요)
    const parked = (await this.#live(PARKED_KEY)).find((x) => sameOwner(x, open));
    await this.#edit(HELD_KEY, (list) => {
      const from = [parked, ...list].find((x) => x && sameOwner(x, open) && (x === parked || x.listed));
      return [...list.filter((x) => !sameOwner(x, open)), { serverUrl, userId, at: Date.now(), email, storeKey, ...(from ? { listed: true, name: from.name || open.name, tone: from.tone ?? open.tone } : {}), end: endOf(open), over: overOf([...saved, ...list], open) }];
    });
  }

  /** 이 줄의 로그인 뒤에 다시 로그인해 쓴 글이 있는지(#noteOver·#handOver 가 적음): 그러면 끝난 줄만 치워요. 읽지 못하면 있는 것으로 */
  async #over(row) {
    try { return (await this.#live(HELD_KEY)).some((x) => isOver(x, row)); } catch { return true; }
  }

  #only(key, who) { return this.#edit(key, (list) => list.filter((x) => !sameOwner(x, who))); }

  /** 세워 둔 줄 하나의 로그인이 끝났거나(reason) 계정을 뺌(alive, reason 'logout') */
  async #dropParked(row, { reason, alive = false } = {}) {
    const left = LEFT_FOR_GOOD.has(reason), other = await this.#other(row, [SESSION_KEY]);
    if (other === 'unread' && !left) return; // 남길 글의 열쇠가 다른 자리에도 있는지 몰라요: 줄을 두고 다음에 다시
    if (other === 'open') {
      await this.#handOver(row, true);
      if (alive) await this.#endLogin(row);
    } else if (other || (left && reason !== 'logout' && await this.#over(row))) {
      await this.#only(PARKED_KEY, row).catch(() => {});
      if (alive) await this.#endLogin(row);
    } else if (left) {
      this.#setMark(row, {}); // 서버에 닿기를 기다리는 사이에도 목록에 없게
      if (alive) await this.#endLogin(row);
      await this.#erase(row, { ended: !alive });
    } else await this.#keep(row, { listed: true, alive });
  }

  /** 만료된 줄 하나를 지움(그 뒤에 이 폰을 내보냈거나 계정을 뺌) */
  async #dropHeld(row) {
    const other = await this.#other(row, [SESSION_KEY, PARKED_KEY]);
    if (other === 'open') await this.#handOver(row, row.listed);
    else if (other) await this.#only(HELD_KEY, row);
    else await this.#erase(row);
  }

  /** 나간 사람들의 남은 것을 마저 지워요(지금 연 사람은 저장될 때 #start 가 정함). 나간 뒤 다시 로그인해 쓴 글이 있으면(end) 옛 로그인만 버려요 */
  async #finishOut() {
    for (const { who, end } of this.#marks()) {
      const owner = ownerOf(who);
      if (!owner.userId || !URL.canParse(owner.serverUrl)) { this.#setMark(owner, null); continue; }
      if (this.#open && sameOwner(this.#open, owner)) continue;
      if (!end) { await this.#erase(owner); continue; }
      let row;
      try { row = [...await this.#rows(SESSION_KEY), ...await this.#rows(PARKED_KEY)].find((x) => sameOwner(x, owner)); } catch { continue; }
      if (row) await this.#keep({ ...row, end }, { alive: true, listed: await this.#listedElse(owner) });
      else this.#setMark(owner, null);
    }
  }

  #clearing = Promise.resolve(); // #askEnds 가 지우는 중(그 사이에 로그인하면 다 지운 뒤에 열어요)
  #clear(job) { return (this.#clearing = this.#clearing.then(job).catch(() => {})); }

  /**
   * 하다 만 일을 마저 하고, 먼저 끝난 로그인(만료, 비밀번호가 바뀜)이 남긴 것과 세워 둔 계정이 그 뒤에 지워졌거나 사용이 중지됐거나 이 폰을 내보냈으면 지워요. 켤 때와 앞에 올 때 해요.
   * 로그인 값이 아니라 그 해시만 보내고, 닿지 못하거나 서버가 까닭을 모르면 그대로 둬요.
   */
  async #askEnds() {
    const epoch = this.epoch, asked = [];
    await this.#clear(async () => {
      await this.#finishOut();
      await this.#lockLeft();
      const { who, ...how } = this.#unended || {};
      if (!who || (this.#open && whoOf(this.#open) === who)) return;
      const row = [...await this.#live(SESSION_KEY), ...await this.#live(PARKED_KEY)].find((x) => whoOf(x) === who);
      if (!row) this.#unended = null;
      else if (!await this.#keep(row, how)) asked.push([endOf(row), () => this.#erase(row, { ended: true })]); // 아직도 적지 못함: 지우라고 했는지는 알아야 해요
    });
    void this.#sendCleared();
    const rows = async (key) => (await this.#live(key).catch(() => [])).filter((x) => x.serverUrl === this.serverUrl);
    asked.push(...(await rows(HELD_KEY)).filter((x) => x.end).map((x) => [x.end, () => this.#dropHeld(x)]),
      ...(await rows(PARKED_KEY)).map((x) => [endOf(x), () => this.#dropParked(x, { reason: 'device_removed' })]));
    if (!asked.length) return;
    const conn = this.#sideConnection({ token: '', serverUrl: this.serverUrl });
    const reasons = {};
    for (let i = 0; i < asked.length; i += ASK_MAX) Object.assign(reasons, (await conn.api('POST', '/api/session-ends', { sessions: asked.slice(i, i + ASK_MAX).map(([end]) => end) }, { timeout: 8000 })).reasons);
    const gone = asked.filter(([end]) => GONE_SINCE.has(reasons[end]));
    if (!gone.length || epoch !== this.epoch) return; // 묻는 사이 로그인하거나 계정을 바꿈: 다음에 다시 물어요
    await this.#clear(async () => { for (const [, drop] of gone) await drop().catch(() => {}); });
    this.emit('accounts');
  }

  /** 끝난 로그인(end 나 token)이 남긴 것을 모두 지웠거나 남길 것이 없었음 */
  async #noteCleared(x) {
    const end = endOf(x), { serverUrl } = x;
    if (!end) return;
    await this.#edit(CLEARED_KEY, (list) => [...list.filter((c) => c.end !== end), { serverUrl, end, at: Date.now() }]).catch(() => {});
    this.#toldAt = 0;
    void this.#sendCleared();
  }

  #toldAt = 0;
  /** 지운 것을 서버에 알려요(해시만). 30일 동안 켤 때와 앞에 올 때(10분에 한 번까지) 다시 알려요: 닿지 못했을 때도, 알린 뒤에 본인이 그 줄을 다시 눌렀을 때도 목록이 '남은 것 없음'으로 돌아오게 */
  async #sendCleared() {
    if (Date.now() - this.#toldAt < TELL_EVERY_MS) return;
    const wiped = (await this.#rows(CLEARED_KEY).catch(() => [])).filter((x) => x.serverUrl === this.serverUrl).map((x) => x.end);
    if (!wiped.length) return;
    const conn = this.#sideConnection({ token: '', serverUrl: this.serverUrl });
    try { await conn.api('POST', '/api/session-ends', { sessions: [], wiped }, { timeout: 8000 }); this.#toldAt = Date.now(); } catch { /* 다음에 다시 */ }
  }

  /**
   * 새 로그인(me)이 이어 쓸 storeKey 와, 그 로그인이 덮을 것. 같은 사람의 로그인이 남아 있으면(켤 때 한 번 못 읽어 다시 로그인함, 세워 둔 계정으로 다시 로그인함, 만료된 뒤 다시 로그인함)
   * 그 열쇠를 이어 써요. 새로 만들면 쓰던 글과 붙인 파일을 다시는 열 수 없어요. 앞 칸을 읽지 못했으면 뒤 칸의 것은 옛것일 수 있어 보지 않아요.
   * → { storeKey, own: 기기의 글을 여는 열쇠인지, old: 다른 자리에 있던 이 사람의 로그인, under: session 에 있는 다른 사람의 로그인, unread: 다 보지 못함 }
   */
  async #findKey(me, resume) {
    const mark = this.#mark(me), mine = [];
    let storeKey = resume?.storeKey || '', under = null, unread = false;
    for (const key of [SESSION_KEY, PARKED_KEY, HELD_KEY]) {
      if (key !== SESSION_KEY && storeKey) break;
      let rows;
      try { rows = await this.#rows(key); } catch { unread = true; break; }
      if (key === SESSION_KEY && rows[0] && !sameOwner(rows[0], me)) [under] = rows;
      mine.push(...rows.filter((x) => sameOwner(x, me)));
      storeKey ||= mine.find((x) => x.storeKey && !otherPerson(x, me))?.storeKey || '';
    }
    // 나갔거나(지우지 못함) 번호만 같은 다른 사람의 것이면 그 글은 잇지 않아요. 지운 것이 확실할 때만 그 열쇠를 써요
    if (!resume && ((mark && !mark.end) || (!storeKey && mine.some((x) => otherPerson(x, me))))) {
      this.#forgetPrefs(me);
      const done = await Promise.allSettled(this.#dropFiles(me));
      if (done.some((r) => r.status === 'rejected')) storeKey = '';
    }
    return { storeKey: storeKey || e2ee.toBase64url(e2ee.newKey()), own: !!storeKey, old: mine.filter((x) => x.token), under, unread };
  }

  /** 새 로그인이 저장되면 지울 다른 사람들과, session 을 덮어도 되는지. 덮일 사람(under)이 계정 목록에 있던 사람이면 먼저 held 에 옮겨요 */
  async #makeRoom(me, under, resume) {
    const parked = await this.#live(PARKED_KEY).catch(() => null), isParked = (x) => !parked || parked.some((s) => sameOwner(s, x));
    const drop = resume ? [] : [...(await this.#live(HELD_KEY).catch(() => [])).filter((x) => !x.listed && !sameOwner(x, me) && !isParked(x)), ...await this.#ownersGone(me)];
    const mark = under && this.#mark(under);
    if (!under || (mark && !mark.end) || (parked && isParked(under))) return { drop, safe: true };
    if (!mark && !await this.#listedElse(under)) return { drop: [...drop.filter((x) => !sameOwner(x, under)), under], safe: true };
    const kept = await this.#hold({ ...under, ...(mark ? { end: mark.end } : {}) }, true);
    if (kept === 'kept') await Promise.allSettled(this.#dropCopies(under));
    return { drop: drop.filter((x) => !sameOwner(x, under)), safe: kept !== 'failed' };
  }

  /** 저장하지 못한 로그인이 만료돼, 평소 자리에 북마크·설정만 있고 로그인도 남긴 것도 없는 다른 사람들. 보관소를 다 읽지 못했으면 있을지 몰라 빈 목록 */
  async #ownersGone(me) {
    let rows;
    try { rows = (await Promise.all([SESSION_KEY, PARKED_KEY, HELD_KEY].map((key) => this.#rows(key)))).flat(); } catch { return []; }
    return Object.entries(this.#owners()).filter(([, mark]) => String(mark).endsWith(UNSAVED)).map(([who]) => ownerOf(who)).filter((x) => x.userId && !sameOwner(x, me) && !rows.some((row) => sameOwner(row, x)));
  }

  /** 로그인을 열어요. resume: 새로 로그인한 것이 아니라 이어 가는 것 { storeKey, ours: session 이 이 사람의 것(이거나 비었음), parked: 세워 둔 줄에도 있는 이 로그인은 그대로 둠(다 열린 뒤에 부른 쪽이 뺌) } */
  async #start({ token, user, publicKey, privateKey, signPublicKey, signKey, carried }, resume = null) {
    this.#close();
    const epoch = ++this.epoch, me = { serverUrl: this.serverUrl, userId: user.id, email: user.email || '', name: cardName(user), tone: user.tone ?? null, token };
    const now = this.#open = { ...me, storeKey: resume?.storeKey || '', saved: !!resume?.ours, blind: !resume };
    await this.#clearPreview();
    await this.#clearing;
    const { storeKey, own, old, under, unread } = resume?.ours ? { ...resume, own: true, old: [], under: null, unread: false } : await this.#findKey(me, resume);
    if (epoch !== this.epoch) return;
    const { drop, safe } = resume?.ours ? { drop: [], safe: true } : await this.#makeRoom(me, under, resume);
    if (epoch !== this.epoch) return;
    // 기기 보관소에는 열쇠를 넣기 전에 씁니다(열쇠 보관소는 로그아웃 때 이 바이트를 0 으로 지움).
    // 쓰지 못하거나(키체인 오류) 덮으면 안 되면 이번 실행만 메모리로 이어 가고 알립니다. 다음에 앱을 열면 다시 로그인합니다.
    const record = { v: 1, ...me, publicKey, signPublicKey, privateKey: e2ee.toBase64url(privateKey), signKey: e2ee.toBase64url(signKey), storeKey };
    for (const x of drop) this.#setMark(x, {}); // 저장한 직후 꺼져도 다음에 켤 때 지우게
    try {
      if (unread && !this.#unreadBefore) { this.prefs.set(UNREAD_KEY, '1'); throw err('key_unread', ''); }
      if (!safe) throw err('key_unmoved', '');
      await this.#turn(SESSION_KEY, () => this.secure.set(SESSION_KEY, JSON.stringify(record)));
      this.prefs.set(UNREAD_KEY, '');
      this.prefs.set(FRESH_KEY, '');
      this.#unreadBefore = false;
      this.remembered = now.saved = true;
      this.#setMark(me, null);
      if (under && this.#mark(under)?.end) this.#setMark(under, null); // 옮겨 적었고 옛 줄은 덮였어요
      if (this.#unended?.who === whoOf(me)) this.#unended = null;
    } catch {
      this.remembered = false;
      if (under && drop.includes(under)) this.#setMark(under, null); // 덮지 않았으니 그대로 있어요
      if (own && this.#mark(me)) this.#setMark(me, { end: endOf(me) });
      this.emit('notice', tNow('mobile.bridge.saveLoginFailed'));
    }
    Object.assign(now, { storeKey, blind: !own && (unread || !this.remembered) });
    if (!this.remembered && own) await this.#noteOver(now).catch(() => {}); // 적지 못하면 옛 로그인이 끝난 것을 알 때 다시 해요(#handOver)
    if (this.remembered) { // 이제 열쇠는 이 로그인과 함께 있어요: 이 사람의 다른 줄을 빼고, 옛 로그인과 덮인 로그인을 서버에서도 끝내요. 서버에 닿지 못해도 로그인은 그대로예요
      const gone = [...old, ...(under && !(await this.#live(PARKED_KEY).catch(() => [under])).some((x) => x.token === under.token) ? [under] : [])];
      const take = (list) => list.filter((x) => { if (!sameOwner(x, me) || (resume?.parked && x.token === token)) return true; gone.push(x); return false; });
      await Promise.allSettled([this.#edit(HELD_KEY, take), this.#edit(PARKED_KEY, take)]); // 빼지 못했으면 다음에 끝난 것을 알 때 줄만 치워요(#other)
      for (const x of new Map(gone.map((g) => [g.token, g])).values()) if (x.token && x.token !== token && x.serverUrl === this.serverUrl) void this.#endLogin(x);
    }
    if (!resume) {
      for (const x of drop) { // 표시를 적지 못했으면 바로
        if (epoch !== this.epoch) return; // 그 사이 다시 로그인함: 표시가 없는 것은 그 로그인이 지웠기 때문일 수 있어요. 남은 것은 그 로그인이 이어서 해요
        if (this.#mark(x) || (x === under && !this.remembered) || (this.#open && sameOwner(this.#open, x))) continue;
        await this.#erase(x);
      }
      await this.#finishOut();
      await this.#lockLeft(epoch);
      if (under && drop.includes(under) && this.remembered && !this.#mark(under)) await this.#noteCleared(under);
    }
    if (epoch !== this.epoch) return;
    this.#claim(me, this.remembered || !!resume, unread); // 이어 가는 것이면 저장된 줄이 있어요
    const { blind } = now, key = e2ee.fromBase64url(storeKey);
    const chats = this.openBackend(this.#dbName(user.id, 'chats'));
    const trust = this.openBackend(this.#dbName(user.id, 'trust'));
    this.backends = [chats, trust];
    this.store = new MemoryStore({ backend: chats, key, onState: (s) => this.emit('store', s) });
    const files = this.disk && new FileKeep({ disk: this.disk.open(this.#dbName(user.id, 'files')), key, userId: user.id });
    const place = async (bytes, o) => { // 붙인 파일을 남기기 전에(keptFile.js)
      if (epoch !== this.epoch || !this.content) throw err('cancelled', '');
      return this.content.checkPlace(bytes, { ...o, later: true });
    };
    const askPlaces = async (ids, o) => { // 물어야 하는 것들을 창 하나로
      if (epoch !== this.epoch || !this.content) throw err('cancelled', '');
      return this.content.askPlaces(ids, o);
    };
    const drafts = new DraftStore({ backend: trust, key, userId: user.id, files, place, askPlaces, blind, dropOnMac: (ids) => { for (const m of this.remote.macs) if (m.online) this.remote.queue.dropFiles(ids, m.sid).catch(() => {}); } }); // 어느 Mac 이 가진 파일인지는 적어 두지 않아 켜진 Mac 모두에(모르는 번호는 지나가요). Mac 이 꺼져 있으면 기한이 지나 Mac 이 치워요
    await Promise.all([this.store.open(), drafts.open(), blind ? null : this.#backPrefs(trust, key, me).catch(() => {})]);
    if (epoch !== this.epoch) return;
    this.drafts = drafts;
    this.content = new Content({
      vault: this.vault, store: this.store, keepFiles: 'open', askPlace: (files) => this.mayKeepPlace(files), cleanPlace,
      liveNames: async () => (this.conn.health || await this.health().catch(() => null))?.liveNames === true,
      api: (m, p, b) => this.conn.api(m, p, b),
      upload: (p, bytes, headers) => this.conn.upload(p, bytes, headers),
      download: (p) => this.conn.download(p),
    });
    this.vault.open({ userId: user.id, serverId: this.conn.health?.serverId, publicKey, privateKey, signPublicKey, signKey, local: trustLocal(trust, key, user.id, !blind), carried });
    this.user = user;
    this.notificationSession = validNotificationSession(user.notificationSession) ? user.notificationSession : null;
    this.notificationsPaused = false;
    this.conn.configure({ token });
    this.conn.connect();
    this.emit('user', user);
    await this.#syncPreview();
    if (epoch !== this.epoch) return;
    const notificationApi = (m, p, b) => {
      if (epoch !== this.epoch || token !== this.conn.token) throw canceled();
      return this.conn.api(m, p, b);
    };
    this.push?.start(notificationApi).catch(() => {});
    this.badge?.start(notificationApi);
  }

  #syncPreview() {
    const done = this.preview?.update({ serverUrl: this.serverUrl, token: this.conn.token, userId: this.user?.id,
      notificationSession: this.notificationSession, vault: this.vault });
    // 미리보기 준비가 바뀌었으면(보관소가 늦게 열림 등) 알림 등록을 다시 올려 서버가 본문 미리보기를 쓰게 해요.
    done?.then(() => this.push?.previewChanged?.()).catch(() => {});
    return done;
  }

  // 알림 확장에 남긴 로그인·열쇠를 지워요. 실패해도(키체인이 잠시 잠김) 사용자가 할 일이 없으니 말하지 않고 뒤에서 다시 지워요.
  // 그사이 새로 로그인하면 그 로그인이 먼저 지우고 새로 쓰므로(#start 가 notificationsPaused 를 풂) 다시 지우지 않아요.
  async #clearPreview(tries = 0) {
    clearTimeout(this.previewTimer);
    try { await this.preview?.clear(); }
    catch (e) {
      console.warn('[ohabout] notification preview cleanup failed', tries + 1, e?.message || e);
      if (tries >= PREVIEW_RETRIES) return;
      this.previewTimer = setTimeout(() => { if (this.notificationsPaused) this.#clearPreview(tries + 1); }, this.previewRetryMs * 2 ** tries);
      this.previewTimer.unref?.();
    }
  }

  async #stopNotifications() {
    this.notificationSession = null;
    this.notificationsPaused = true;
    await Promise.all([this.#clearPreview(), this.push?.stop(), this.badge?.stop()]);
  }

  /** 서버의 로그인 하나를 끝내요. 닿지 못하면 적어 두고, 이어지면 스스로 끝내요: 로그인한 기기 목록과 폰 알림이 살아 있지 않게(PA7-08). 던지지 않아요 */
  async #endLogin({ serverUrl, token }, conn = this.#sideConnection({ serverUrl, token })) {
    let left = false;
    try { await conn.api('POST', '/api/logout', undefined, { timeout: 5000 }); } catch (e) { left = mayWorkLater(e); }
    await this.#edit(LEFT_KEY, (list) => (left && list.some((s) => s.token === token) ? list : [...list.filter((s) => s.token !== token), ...(left ? [{ serverUrl, token }] : [])])).catch(() => {});
    if (left) this.leftAgain.failed();
  }

  #left() { return this.#rows(LEFT_KEY).catch(() => []); }

  /** 끝내지 못한 로그인을 다시 끝내요(앱을 켤 때·앞으로 올 때·조금 뒤). */
  async #endLeft() {
    if (this.#endingLeft) return;
    this.#endingLeft = true;
    try {
      for (const s of await this.#left()) await this.#endLogin(s);
      if (!(await this.#left()).length) this.leftAgain.done(); // 모두 끝났으니 다음번은 처음 간격부터
    } finally { this.#endingLeft = false; }
  }

  /** 만료돼 남기는 계정의 북마크와 올리지 못한 설정 변경, 방이 있던 곳을 잠가 둬요 → 글이 없어도 남길 것이 있는지(전에 잠가 둔 것도) */
  async #keepPrefs(trust, key, who) {
    const { userId } = who, was = await this.#readOwn(trust, key, who), own = this.#ownPrefs(who, was?.own);
    const names = Object.keys(own);
    if (names.length) await this.#writeOwn(trust, key, userId, own);
    else if (was?.got.length) await trust.delete(OWN_ROW); // 이미 돌려놓은 줄이에요(그때 지우지 못함)
    return names.some((name) => name !== placesKey(this.serverUrl, userId)); // 방이 있던 곳은 글을 가리는 데만 써서, 그것만으로 계정을 남기지는 않아요
  }

  #writeOwn(trust, key, userId, own) { return trust.set(OWN_ROW, e2ee.encryptBytes(key, new TextEncoder().encode(JSON.stringify(own)), ownAbout(userId))); }

  /** 잠가 둔 줄 → { n: 줄의 번호(잠근 바이트의 해시라 잠글 때마다 다름), got: 이미 돌려놓은 이름들, own: 아직 돌려놓지 않은 것 }, 줄이 없으면 null */
  async #readOwn(trust, key, { userId }) {
    const row = (await trust.entries()).find(([k]) => k === OWN_ROW);
    if (!row) return null;
    const n = e2ee.sha256Hex(row[1]), back = this.#json(backKey(this.serverUrl, userId)), got = back?.n === n && Array.isArray(back.got) ? back.got : [];
    let own = null;
    try { own = JSON.parse(new TextDecoder().decode(e2ee.decryptBytes(key, row[1], ownAbout(userId)))); } catch { /* 열 수 없는 줄 */ }
    return { n, got, own: Object.fromEntries(Object.entries(own || {}).filter(([name]) => !got.includes(name))) };
  }

  /** 다시 로그인한 사람에게 돌려놔요. 그 뒤로는 전처럼 평소 자리에 있어요. 설정 저장은 실패해도 던지지 않아서(platform.js) 읽어 보고, 모두 돌아갔을 때만 줄을 지워요(아니면 못 돌아간 것만 남겨 다음에 켤 때 다시) */
  async #backPrefs(trust, key, me) {
    const was = await this.#readOwn(trust, key, me);
    if (!was) return;
    const { n, got, own } = was, back = Object.entries(this.#ownPrefs(me, own)).filter(([name]) => name in own);
    for (const [name, value] of back) {
      const text = JSON.stringify(value);
      this.prefs.set(name, text);
      if (this.prefs.get(name) === text) got.push(name);
    }
    this.prefs.set(backKey(this.serverUrl, me.userId), JSON.stringify({ n, got }));
    const rest = back.filter(([name]) => !got.includes(name)).map(([name]) => [name, own[name]]);
    if (rest.length) await this.#writeOwn(trust, key, me.userId, Object.fromEntries(rest)); else await trust.delete(OWN_ROW);
    this.prefs.set(backKey(this.serverUrl, me.userId), '');
  }

  #json(name) { try { return JSON.parse(this.prefs.get(name) || 'null'); } catch { return null; } }

  /** 서버에서 다시 받을 수 없는 값 { 이름: 값 }: 북마크(글 번호. 올린 것도 함께: 서버의 자료를 사본으로 되돌리면 로그인도 끝나고 그 뒤의 북마크는 기기에만 있어요)와, 올리지 못한 것(dirty)이 있는 공유 설정(ui/sharedSettings.js). 방이 있던 워크스페이스(roomPlaces.js, 함께 사라진 채널의 글을 지우지 않게)도 함께. was(잠가 둔 것)가 있으면 합쳐요(북마크는 둘 다, 나머지는 지금 것 먼저) */
  #ownPrefs(who, was = null) {
    const [marks, shared, where] = [marksKey(this.serverUrl, who.userId), sharedKey(who.userId), placesKey(this.serverUrl, who.userId)];
    const mine = this.#isOwner(who), now = mine ? (name) => this.#json(name) : () => null;
    const list = [...[mine ? this.bookmarks.saved(accountKey(this.serverUrl, who.userId)) : null].flat(), ...(was?.[marks] || [])].filter((r, i, all) => r && all.findIndex((x) => x?.roomId === r.roomId && x.messageId === r.messageId) === i);
    const change = this.#joinShared(now(shared), was?.[shared]);
    const places = { ...was?.[where], ...now(where) }; // 읽지 못한 실행이 새로 적은 것이 있어도 잠가 둔 방의 자리를 잃지 않게
    return { ...(list.length ? { [marks]: list } : {}), ...(change ? { [shared]: change } : {}), ...(Object.keys(places).length ? { [where]: places } : {}) };
  }

  /** 공유 설정의 두 사본(ui/sharedSettings.js readCache 의 모양)을 설정마다 합쳐요: 지금 것(now)에 올리지 못한 것이 있는 설정은 그대로, 없는 설정은 잠가 둔 것(was)의 올리지 못한 것. 올리지 못한 것이 하나도 없으면 null */
  #joinShared(now, was) {
    const mine = dirtyMap(now?.dirty), add = Object.keys(dirtyMap(was?.dirty)).filter((key) => !(key in mine));
    if (!add.length) return Object.keys(mine).length ? now : null;
    if (!now) return was;
    const out = { ...now, dirty: mine }, from = { ...was, dirty: dirtyMap(was.dirty) };
    for (const part of ['values', 'dirty', 'picked', 'sent', 'was']) {
      out[part] = { ...out[part] };
      for (const key of add) if (from[part]?.[key] === undefined) delete out[part][key]; else out[part][key] = from[part][key];
    }
    return out;
  }

  #owners() { const all = this.#json(OWNERS_KEY); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; }
  /** 평소 자리의 것이 이 사람의 것인지(표시가 없는 옛 자료와 이메일을 모르는 사람은 그렇다고 봐요) */
  #isOwner(who) { const mark = this.#owners()[whoOf(who)]; return !mark || !who.email || String(mark).replace(UNSAVED, '') === ownerHash(who); }
  /** 평소 자리를 이 사람의 것으로 적어요. 번호만 같은 다른 사람의 것이 있으면 먼저 지워요(기기 보관소를 읽지 못해 이메일을 견줄 수 없는 때에도). saved: 로그인이 기기 보관소에 저장돼 있음 · unread: 보관소를 다 읽지 못함(저장된 옛 로그인이 그대로 있을 수 있어, 저장됐다던 표시를 낮추지 않아요) */
  #claim(who, saved, unread = false) {
    if (!who.email) return;
    if (!this.#isOwner(who)) this.#forgetPrefs(who);
    const all = this.#owners(), hash = ownerHash(who), mark = saved || (unread && all[whoOf(who)] === hash) ? hash : hash + UNSAVED;
    if (all[whoOf(who)] !== mark) this.prefs.set(OWNERS_KEY, JSON.stringify({ ...all, [whoOf(who)]: mark }));
  }

  /** 이 폰에만 적어 두는 이 계정의 값(북마크 글 번호·대화 그룹 이름·최근 대화·알림에서 읽은 내 차례·마지막 사용 한도·고른 Mac·두 Mac 이 함께 쓰는 기기 번호)을 지워요. own 이 false 면 서버에서 다시 받을 수 없는 것(#ownPrefs)과 그 주인 표시는 둬요. */
  #forgetPrefs({ userId, serverUrl = this.serverUrl }, { own = true } = {}) {
    const keys = [`recentRooms:${userId}`, `askSeen:${userId}`, lastUsageKey(serverUrl, userId), macPickKey(serverUrl, userId), macTwinsKey(serverUrl, userId), ...(own ? [marksKey(serverUrl, userId), sharedKey(userId), placesKey(serverUrl, userId), backKey(serverUrl, userId)] : [])];
    for (const key of keys) { this.prefs.set(key, ''); if (this.prefs.get(key)) this.prefs.set(key, ''); }
    if (own) this.bookmarks.forget(accountKey(serverUrl, userId));
    const { [accountKey(serverUrl, userId)]: had, ...rest } = this.#owners();
    if (own && had) this.prefs.set(OWNERS_KEY, Object.keys(rest).length ? JSON.stringify(rest) : '');
  }

  // 메모리의 열쇠와 사본을 닫습니다(기기에 남은 것은 #erase·#keep 이 치움).
  #close() {
    this.#open = null;
    this.deviceRecoveryCancel();
    this.epoch += 1;
    this.blockedUserIds = undefined;
    this.notificationSession = null;
    this.notificationsPaused = true;
    this.conn.disconnect();
    this.remote.reset();
    this.deviceAsk.clear();
    this.deviceApproval.reset();
    this.botMem.reset();
    this.myStyleStore.reset();
    this.vault.lock();
    this.content?.forget();
    this.content = null;
    this.user = null;
    this.viewing = 0;
    this.draftsDone = this.drafts?.stop();
    this.drafts = null;
  }

  // 저장소를 닫습니다. 기기에 남은 것은 그대로 두고(계정을 세워 두거나 새 로그인으로 이어 갈 때), wipe 면 대화 사본은 비웁니다(로그인이 끝남).
  async #release({ wipe = false } = {}) {
    const { store, backends } = this;
    this.store = null;
    this.backends = [];
    if (wipe) await store?.wipe().catch(() => {});
    await this.draftsDone;
    for (const b of backends) b.close?.();
  }

  /** 만료돼 글과 파일을 남긴 계정: 대화 사본과 이 폰에만 적어 둔 값만 지워요(북마크·못 올린 설정·방이 있던 곳은 #hold 가 먼저 잠가 뒀을 때만) */
  #dropCopies({ userId, serverUrl = this.serverUrl }) {
    this.#forgetPrefs({ userId, serverUrl }, { own: !this.#unkept.has(String(userId)) });
    return [this.dropBackend(this.#dbName(userId, 'chats', serverUrl))];
  }

  #dropFiles({ userId, serverUrl = this.serverUrl }) {
    return [...['chats', 'trust'].map((kind) => this.dropBackend(this.#dbName(userId, kind, serverUrl))), this.disk?.drop(this.#dbName(userId, 'files', serverUrl))];
  }

  /** 끝낼 로그인: 연 것, 없으면(켤 때 닿지 못함) 저장된 것 */
  async #current() {
    if (this.#open) return this.user ? { ...this.#open, email: this.user.email, name: cardName(this.user), tone: this.user.tone } : this.#open; // 계정 목록에 남길 이름은 지금 것으로
    const [saved] = await this.#live(SESSION_KEY).catch(() => []);
    return saved ? { ...saved, saved: true } : null;
  }

  async #deletionRecord() {
    if (this.deletion) return this.deletion;
    try {
      const record = JSON.parse((await this.secure.get(DELETION_KEY)) || 'null');
      if (record?.serverUrl === this.serverUrl && Number.isSafeInteger(record.userId) && record.userId > 0 &&
          typeof record.token === 'string' && record.token && typeof record.requestId === 'string') {
        this.deletion = { ...record, serverUrl: this.serverUrl };
      }
    } catch { /* 저장된 요청이 없으면 평소처럼 로그인으로 이어 갑니다. */ }
    return this.deletion;
  }

  async #clearDeletion() {
    await this.secure.remove(DELETION_KEY);
    this.deletion = null;
  }

  // 지금 연결을 건드리지 않고 다른 토큰으로 묻는 연결: 삭제가 진행되면서 소켓이 닫혀도 원래 세션으로 결과를 확인하거나, 세워 둔 계정이 이어지는지 볼 때.
  #sideConnection({ token, serverUrl }) {
    const connection = new Connection({ fetch: this.fetchImpl });
    connection.configure({ token, serverUrl });
    return connection;
  }

  async deleteAccount(currentPassword) {
    if (this.deletionBusy) throw err('deletion_busy', tNow('mobile.bridge.deleteBusy'));
    this.deletionBusy = true;
    try {
      // 앞서 보낸 삭제 요청의 답을 잃었으면 같은 번호로 먼저 확인해요. 서버가 받지 않았던 때만(계정이 그대로) 지금 누른 요청을 새로 보내요.
      const before = await this.#deletionRecord();
      if (before) {
        const earlier = await this.#checkDeletion();
        // 앞선 요청을 보낸 로그인은 끝났고 지금은 같은 계정의 새 로그인이에요(지금 로그인까지 끝났으면 this.user 가 없음). 계정은 그대로라 알리고, 다시 누르면 새로 보내요.
        if (before.userId === this.user?.id && !earlier) throw err('session_changed', tNow('mobile.bridge.deleteLoginChanged'));
        if (earlier && earlier.state !== 'not_received' && !this.user) return earlier; // 이 계정이 이미 삭제됨. 다른 계정의 요청이었으면 지금 계정의 삭제로 이어 가요
      }
      const { user, epoch } = this;
      if (!user || !this.conn.token) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
      const record = { requestId: crypto.randomUUID(), serverUrl: this.serverUrl, token: this.conn.token, userId: user.id };
      const connection = this.#sideConnection(record);
      const loginKey = await account.accountDeletionProof((m, p, b) => connection.api(m, p, b), { email: user.email, currentPassword }, this.kdf);
      const { serverId } = await connection.api('GET', '/api/health');
      if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.deleteNotSent'));
      if (!serverId) throw err('deletion_unconfirmed', tNow('mobile.bridge.deleteNoServer'));
      const deletionSig = this.vault.sign(e2ee.authorDeletionText(serverId, user.id, record.requestId));
      await this.secure.set(DELETION_KEY, JSON.stringify(record));
      this.deletion = record;
      if (epoch !== this.epoch) {
        await this.#clearDeletion();
        throw err('session_changed', tNow('mobile.bridge.deleteNotSent'));
      }
      let result;
      try {
        result = await connection.api('POST', DELETION_PATH, { requestId: record.requestId, currentLoginKey: loginKey, deletionSig });
      } catch (error) {
        // 서버가 거절한 경우에는 비밀번호 입력으로 돌아갑니다. 응답이 끊겼으면 같은 번호를 남깁니다.
        if (error.status >= 400 && error.status < 500 && error.code !== 'not_room_server') await this.#clearDeletion();
        throw error;
      }
      return await this.#applyDeletionResult(record, result);
    } finally {
      this.deletionBusy = false;
    }
  }

  hasPendingAccountDeletion() {
    return !!this.deletion;
  }

  async checkAccountDeletion() {
    if (this.deletionBusy) throw err('deletion_busy', tNow('mobile.bridge.deleteBusy'));
    this.deletionBusy = true;
    try { return await this.#checkDeletion(); } finally { this.deletionBusy = false; }
  }

  async #checkDeletion() {
    const record = await this.#deletionRecord();
    if (!record) return null;
    const connection = this.#sideConnection(record);
    let result;
    try {
      result = await connection.api('POST', DELETION_PATH, { requestId: record.requestId });
    } catch (error) {
      if (error.status !== 401 || error.code !== 'unauthorized') throw error;
      await this.#clearDeletion();
      if (this.conn.token === record.token) await this.expire(reasonOf(error));
      return null;
    }
    return await this.#applyDeletionResult(record, result);
  }

  async #applyDeletionResult(record, result) {
    if (result?.requestId !== record.requestId || !['server_removed', 'processing', 'not_received'].includes(result.state)) {
      throw err('deletion_unconfirmed', tNow('mobile.bridge.deleteNoResult'));
    }
    if (result.state === 'not_received') {
      await this.#clearDeletion();
      return result;
    }
    const saved = this.user ? null : await this.#current();
    if ((this.user?.id ?? saved?.userId) === record.userId || this.conn.token === record.token) {
      await this.#stopNotifications();
      this.prefs.set('lastEmail', '');
      this.#close();
      this.conn.configure({ token: '' });
      await this.#release({ wipe: true });
    }
    // 보관소의 줄만 지우지 못했으면(읽지 못함) 표시가 남아 다음에 마저 해요. 글과 사본이 남았을 때만 못 했다고 말해요
    const { files } = await this.#erase({ ...record, ...(saved && sameOwner(saved, record) ? { saved: true } : {}) });
    if (!files) throw err('deletion_cleanup', tNow('mobile.bridge.deleteCleanup'));
    if (result.state === 'server_removed') await this.#clearDeletion();
    if (!this.user) {
      this.emit('expired', result.state === 'server_removed' ? 'deletion_removed' : 'deletion_processing');
      this.emit('user', null);
    }
    return result;
  }

  // ---------- 계정 전환: 지금 계정을 세워 두고(서버 로그아웃 없이 기기 보관소에) 다른 계정의 저장된 로그인으로 이어 갑니다.
  // 대화 사본(IndexedDB)은 처음부터 계정마다 따로 두므로 그대로 남깁니다. 세워 둔 계정은 폰 알림을 받지 않습니다(돌아오면 다시 등록).

  #parked() { return this.#live(PARKED_KEY).catch(() => []); }

  /** 이 폰에 로그인해 둔 계정들: 지금 계정(current)과 같은 서버의 세워 둔 계정, 그 가운데 로그인이 끝난 계정(ended). 토큰·열쇠는 돌려주지 않습니다. */
  async accounts() {
    const live = (await this.#parked()).filter((s) => s.serverUrl === this.serverUrl);
    const parked = [...live, ...(await this.#live(HELD_KEY).catch(() => [])).filter((x) => x.listed && x.serverUrl === this.serverUrl && !live.some((s) => sameOwner(s, x))).map((x) => ({ ...x, ended: true }))];
    const now = this.user ? [{ key: accountKey(this.serverUrl, this.user.id), userId: this.user.id, name: cardName(this.user), email: this.user.email, tone: this.user.tone ?? null, current: true }] : [];
    return [...now, ...parked.filter((s) => !this.user || s.userId !== this.user.id).map((s) => ({ key: accountKey(s.serverUrl, s.userId), userId: s.userId, name: s.name || '', email: s.email || '', tone: s.tone ?? null, current: false, ...(s.ended ? { ended: true } : {}) }))];
  }

  /**
   * 세워 둔 계정마다 저장된 토큰으로 서버에 가볍게 물어, 로그인이 끝난 계정의 key 를 { [key]: true } 로 돌려줍니다(로그인 화면의 "다시 로그인해야 해요" 표시).
   * 토큰은 이 안에서만 쓰고 화면 코드로 내보내지 않습니다. 병렬·짧은 대기, 닿지 못하거나 다른 서버면 표시하지 않습니다.
   */
  async accountsExpired() {
    const out = {};
    await Promise.all((await this.#parked()).filter((s) => s.serverUrl === this.serverUrl).map(async (s) => {
      try {
        const res = await this.fetchImpl(`${s.serverUrl}/api/me`, { headers: { 'X-Room-Proto': ROOM_PROTO, 'Content-Language': getLocale(), Authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(3000) });
        if (res.status === 401) out[accountKey(s.serverUrl, s.userId)] = true;
      } catch { /* 닿지 못함: 표시하지 않음 */ }
    }));
    return out;
  }

  /** 지금 계정을 세워 둡니다(다른 계정 추가·전환 전). 로그인 화면으로 돌아갑니다. email: 그 화면에 채워 둘 이메일(로그인이 끝난 계정으로 다시 로그인하러 갈 때) */
  async park({ email = '' } = {}) {
    const [saved] = this.user && this.remembered ? await this.#live(SESSION_KEY).catch(() => []) : [];
    if (!saved || !sameOwner(saved, this.#open)) throw err('not_remembered', tNow('mobile.bridge.notRemembered'));
    const entry = { ...saved, name: cardName(this.user), email: this.user.email, tone: this.user.tone ?? null };
    await this.#edit(PARKED_KEY, (list) => [...list.filter((s) => !sameOwner(s, saved)), entry]);
    await this.drafts?.flush(); // 쓰던 글을 지금 저장해요. 이 계정으로 돌아오면 다시 보여요
    await this.#stopNotifications();
    this.prefs.set('lastEmail', email); // 다른 계정을 더하는 로그인 화면에는 지금 계정의 이메일을 채우지 않습니다.
    this.#close();
    await this.#release();
    await this.#only(SESSION_KEY, saved).catch(() => {});
    this.conn.configure({ token: '' });
    this.emit('user', null);
  }

  /** 저장된 로그인으로 서버에 물어 지금도 이어 갈 수 있는지 봅니다. conn 을 주지 않으면 지금 계정의 연결을 건드리지 않아요. */
  async #look(saved, conn = this.#sideConnection(saved)) {
    try {
      const [me, keys] = await Promise.all([
        conn.api('GET', '/api/me', undefined, { timeout: 8000 }),
        conn.api('GET', '/api/keys?only=self', undefined, { timeout: 8000 }), // 내 공개 열쇠 둘만(옛 서버는 전체를 줘도 같은 칸)
      ]);
      // 서버가 아는 지금 계정·공개 열쇠와 저장해 둔 것이 다르면(다른 계정, 관리자 재설정으로 열쇠 쌍이 바뀜) 이어 가지 않습니다.
      const same = me?.user?.id === saved.userId && keys?.publicKey === saved.publicKey && keys?.signPublicKey === saved.signPublicKey;
      return same ? { status: 'ok', user: me.user } : { status: 'locked' };
    } catch (e) {
      if (e?.code === 'update_required') return { status: 'offline', reason: 'update_required' }; // 서버가 이 판의 앱을 더 받지 않음(로그인은 그대로)
      if (e?.status !== 401) return { status: 'offline' };
      const reason = reasonOf(e);
      return { status: 'expired', ...(reason === undefined ? {} : { reason }) }; // 서버가 알려 준 까닭(비밀번호가 바뀜 등)
    }
  }

  /**
   * 세워 둔 계정으로 바꿉니다. 그 계정이 정말 이어지는지 먼저 확인한 뒤에만 지금 계정을 세워 두고 자리를 바꿔요.
   * 실패하면 지금 계정은 그대로예요(stayed). status 는 restore 와 같고, 실패하면 email 과(서버가 알려 주면) reason 을 함께 돌려줘요.
   * 끊긴 것이면(offline) 목록도 그대로이고, 로그인이 끝난 계정(expired·locked)은 토큰과 대화 사본을 지우고 목록에 '다시 로그인' 줄로 남겨요(보내지 않은 글과 파일도 남김. LEFT_FOR_GOOD 이면 모두 지움).
   */
  async switchTo(key) {
    const is = (s) => accountKey(s.serverUrl, s.userId) === key;
    const target = (await this.#parked()).find((s) => is(s) && s.serverUrl === this.serverUrl);
    if (!target) {
      const ended = (await this.accounts()).find((a) => a.ended && a.key === key);
      if (!ended) throw err('no_account', tNow('mobile.bridge.noAccount'));
      if (!this.user) this.prefs.set('lastEmail', ended.email);
      return { status: 'expired', email: ended.email, stayed: !!this.user };
    }
    const epoch = this.epoch;
    const seen = await this.#look(target);
    if (epoch !== this.epoch) throw err('session_changed', tNow('mobile.bridge.noAccount')); // 확인하는 사이 로그아웃하거나 다른 계정으로 바뀜
    const { name, email, ...session } = target;
    if (seen.status !== 'ok') {
      if (seen.status !== 'offline') await this.#dropParked(target, { reason: seen.reason, alive: seen.status === 'locked' });
      if (email && !this.user) this.prefs.set('lastEmail', email);
      return { ...seen, email: email || '', stayed: !!this.user };
    }
    const [before] = this.user ? await this.#live(SESSION_KEY).catch(() => []) : [];
    if (this.user) await this.park();
    try {
      await this.#start({
        token: session.token, user: seen.user, publicKey: session.publicKey, signPublicKey: session.signPublicKey,
        privateKey: e2ee.fromBase64url(session.privateKey), signKey: e2ee.fromBase64url(session.signKey),
      }, { storeKey: session.storeKey, ours: !!before, parked: true });
    } catch (e) {
      // 여는 중에 실패함: 새 계정은 목록에 남아 있고, 쓰던 계정으로 돌아가요.
      this.#close();
      this.conn.configure({ token: '' });
      if (before) await this.#edit(SESSION_KEY, () => [before]);
      else await this.#only(SESSION_KEY, target).catch(() => {});
      if (before && (await this.restore()).status === 'ok') await this.#only(PARKED_KEY, before);
      throw e;
    }
    // 목록에서는 새 계정이 다 열린 뒤에 빼요. 그 전에 앱이 꺼져도 두 로그인이 모두 남아요.
    if (this.remembered) await this.#only(PARKED_KEY, target).catch(() => {});
    return { status: 'ok', user: seen.user };
  }

  /** 세워 둔 계정을 이 폰에서 뺍니다(서버의 그 로그인도 끝내고, 그 계정의 대화 사본과 보내지 않은 글·파일도 지움). 로그인이 끝난 줄도 같아요. */
  async forgetParked(key) {
    const is = (s) => accountKey(s.serverUrl, s.userId) === key;
    const target = (await this.#parked()).find(is);
    if (!target) {
      const ended = (await this.#live(HELD_KEY)).find((x) => x.listed && is(x));
      if (ended) await this.#dropHeld(ended);
      return !!ended;
    }
    await this.#dropParked(target, { reason: 'logout', alive: true });
    return true;
  }

  /** 초대 링크의 채널 이름(core/keys.mjs inviteTitle). 모르면 '' */
  inviteTitle(token) { return this.vault.inviteTitle(token); }

  /** 로그아웃하면 사라지는, 이 폰에만 있는 것이 있는지(확인 시트가 알림) */
  onlyHere() { return { drafts: !!this.drafts?.any, bookmarks: this.bookmarks.onlyHere() }; }

  /** 로그아웃: 알림 등록과 서버 세션을 지운 뒤, 이 기기의 열쇠·토큰·사본을 지웁니다. */
  async logout() {
    this.#leaving = true; // 서버가 로그아웃을 처리하며 연결을 먼저 끊어도 "로그인이 끝났어요"로 읽지 않아요
    try {
      const notifications = this.#stopNotifications();
      const login = await this.#current(), { token } = this.conn;
      if (login) this.#setMark(login, {}); // 도중에 앱이 꺼져도 다음에 켤 때 마저 지워요
      await notifications;
      if (this.user?.email) this.prefs.set('lastEmail', this.user.email); // 로그인 화면에는 방금 나간 계정
      if (token) await this.#endLogin({ serverUrl: this.serverUrl, token }, this.conn);
      this.#close();
      this.conn.configure({ token: '' });
      await this.#release({ wipe: true });
      if (login) await this.#erase({ ...login, token });
      if (login && !token && login.token) void this.#endLogin(login); // 닿지 못한 채 켜진 로그인 화면에서 나감
      this.emit('user', null);
    } finally { this.#leaving = false; }
  }

  /** 세션이 끝남(4401, 401, 다른 곳에서 비밀번호 변경, 관리자의 중지·재설정): 열쇠·토큰·사본을 지우고 로그인 화면으로. 보내지 않은 글과 파일을 남길지는 까닭이 정해요(LEFT_FOR_GOOD). */
  async expire(reason = 'expired') {
    if (this.#leaving || (!this.user && !this.conn.token)) return;
    if (this.#renewing) { this.#renewing.ended ||= reason; return; }
    await this.#end(reason);
  }

  async #end(reason) {
    const notifications = this.#stopNotifications();
    const login = await this.#current();
    await notifications;
    if (!LEFT_FOR_GOOD.has(reason)) void this.drafts?.flush(); // 방금 쓰던 글까지
    this.#close();
    this.conn.configure({ token: '' });
    await this.#release({ wipe: true });
    if (login) await this.#ended(login, { reason });
    this.emit('expired', reason);
    this.emit('user', null);
  }

  // ---------- 화면이 부르는 방 서버 요청

  /**
   * 화면의 요청 통로(Mac의 'api' 통로와 같은 규칙): 정해진 메서드와 /api/ 경로만, 비밀번호가 실린 요청은 로그인용 값으로 바꿔,
   * 내용이 든 요청은 방 열쇠로 잠가 보내고 받은 내용은 풀어 돌려줍니다.
   */
  async api(rawMethod, rawPath, body) {
    const { method, path } = checkApi(rawMethod, rawPath);
    if (!this.user || !this.content) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
    const epoch = this.epoch;
    const check = () => { if (epoch !== this.epoch) throw canceled(); };
    try {
      if (account.passwordRequestKind(method, path, body)) {
        return await account.sendPasswordRequest((m, p, b) => this.conn.api(m, p, b), { method, path, body }, {
          email: this.user.email, privateKey: this.vault.me?.privateKey, signKey: this.vault.me?.signKey,
          passwordMin: () => this.#passwordMin(), check, ...this.kdf,
        });
      }
      const out = DIRECT.some(([m, re]) => m === method && re.test(path))
        ? await this.conn.api(method, path, body)
        : await this.content.request(method, path, body);
      check();
      // 방을 읽었으면 아이콘 배지를 서버의 수로 맞추고, 그 방의 알림을 알림 센터에서 지웁니다.
      const read = method === 'POST' && /^\/api\/rooms\/(\d+)\/read$/.exec(path);
      if (read) { this.badge?.sync(); this.badge?.clearRoom(Number(read[1])); }
      return out;
    } catch (e) {
      if (epoch === this.epoch && e?.status === 401 && e.code === 'unauthorized' && this.deletion?.token !== this.conn.token) {
        this.expire(reasonOf(e)).catch(() => {});
      }
      throw e;
    }
  }

  // ---------- 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 보기·고치기(Mac 설정 › 봇 › 방 기억과 같은 값)

  #botMemKey(roomId) {
    return `botmem:${this.serverUrl}#${this.vault.me?.userId || 0}:${roomId}`;
  }

  // 아직 올리지 못한 고침이 있는 방 번호: 앱을 다시 켠 뒤에도 이어지면 올리게 남겨 둬요.
  #botMemWaiting() {
    try { return JSON.parse(this.prefs.get(this.#botMemKey('waiting')) || '[]'); } catch { return []; }
  }

  /** 이 대화의 방 기억. 서버에 닿지 못하면 이 폰의 사본을 돌려줘요(offline). */
  async botMemory(roomId) {
    if (!Number.isSafeInteger(roomId) || roomId <= 0) throw err('bad_input', tNow('mobile.bridge.processFailed'));
    const r = await this.botMem.load(roomId);
    return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
  }

  /** 방 기억 고치기: op 'add'(text)·'edit'(id, text)·'remove'(id)·'restore'(line: 방금 지운 줄, 알림의 [되돌리기]). 다른 기기가 먼저 바꿨으면 줄 단위로 합쳐 저장해요. */
  async botMemoryEdit({ roomId, op, id = '', text = '', line = null } = {}) {
    const back = op === 'restore' ? restoreInput(line) : null;
    if (!Number.isSafeInteger(roomId) || roomId <= 0 || !['add', 'edit', 'remove', 'restore'].includes(op) || (op === 'restore' && !back)) throw err('bad_input', tNow('mobile.bridge.processFailed'));
    const r = await this.botMem.edit(roomId, { op, id: String(id).slice(0, 60), text: String(text).slice(0, 400), line: back });
    return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
  }

  /** 내 방식(설정 › 봇 › 내 방식, Mac MyStyleSettings 와 같은 값): { items, mutedCount, learn, offline? } */
  myStyle() {
    return this.myStyleStore.get();
  }

  /** 내 방식 고치기(Mac main.mjs myStyle:edit 과 같은 검사): op 'edit'(id, fields)·'remove'·'restore'(id)·'removeAll'·'unmuteAll'·'learn'(on) */
  async myStyleEdit(req = {}) {
    const op = STYLE_SETTING_OPS.includes(req?.op) ? req.op : null;
    const text = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    const f = req?.fields;
    if (!op || (op === 'edit' && (!f || typeof f !== 'object' || Array.isArray(f)))) throw err('bad_input', tNow('mobile.bridge.processFailed'));
    const w = f?.when && typeof f.when === 'object' ? f.when : null;
    if (w && w.position !== undefined && !STYLE_POSITIONS.includes(w.position)) throw err('bad_input', tNow('mobile.bridge.processFailed'));
    const fields = op === 'edit' ? { ...(w ? { when: { stageRole: text(w.stageRole, 80), ...(w.position !== undefined ? { position: w.position } : {}) } } : {}), produceKind: text(f.produceKind, 80), deciderRole: text(f.deciderRole, 80), doneKind: text(f.doneKind, 80) } : undefined;
    return this.myStyleStore.edit({ op, id: text(req.id, 60), ...(fields ? { fields } : {}), ...(op === 'learn' ? { on: req.on === true } : {}) });
  }

  /** 방 기억이 있는 대화 목록(서버, 내용 없이) */
  botMemoryRooms() {
    return this.botMem.rooms();
  }

  // 서비스 봇 호출(meta.svcMentions)도 Mac 과 같이 물어요: 폰은 봇 설정을 읽지 않아 내 봇도 서버가 알려 주는 플랫폼 이름으로 봐요.
  // quiet: 이미 허용한 봇인지 보기만 해요(다른 대화를 보는 동안 묻는 창을 띄우지 않게). 허용하지 않았으면 consent_declined, 연결이나 서버 사정으로 확인하지 못했으면 consent_unchecked
  // how: 새 글('send')·고친 글('save')을 보내는 중. 허용하지 않은 봇만 빠져요(정함 154). 다시 부르기는 how 없이
  // → 보낼 meta(허용하지 않은 봇과 파일은 빠짐)
  async authorizeBotCalls({ roomId, meta, members, userId, files = [], quiet = false, how = null }) {
    const { epoch } = this;
    const unsure = () => err(quiet ? 'consent_unchecked' : 'consent_required', tNow('mobile.aiConsent.required'));
    const check = () => {
      if (epoch !== this.epoch || userId !== this.user?.id || userId !== this.vault.me?.userId) throw err('consent_changed', tNow('mobile.aiConsent.changed'));
      if (!(this.connected || this.conn?.readable) || !this.requestAiConsent) throw unsure(); // readable: 다른 기기의 연결이 많아 실시간 알림만 못 받는 때도 보내기는 돼요
    };
    check();
    const request = botCalls({ roomId, meta, members, userId, files, api: this.api.bind(this) });
    const { grants, without } = await request.catch((e) => {
      if (e.code === 'unknown_ai_provider') throw err(e.code, tNow('mobile.aiConsent.unknown'));
      throw e;
    });
    check();
    if (!grants.length) throw err('consent_required', tNow('mobile.aiConsent.required'));
    const allowed = await this.requestAiConsent(grants, { quiet, post: how, files });
    if (allowed !== true && !allowed?.without) throw allowed === false ? err('consent_declined', tNow('mobile.aiConsent.declined')) : unsure();
    check();
    return allowed.without ? without(allowed.without) : meta;
  }

  // ---------- 내 메모(홈, core/memos.mjs): 글은 이 폰 열쇠(내 공개 열쇠)로 잠가 서버에 두고 Mac 과 함께 써요. Mac 메인(memo:*)과 같은 함수로 잠그고 풀어요.
  #memoMe() {
    const me = this.vault.unlocked && this.vault.me ? { userId: this.vault.me.userId, publicKey: this.vault.me.publicKey, privateKey: this.vault.me.privateKey } : null;
    if (!me) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
    return me;
  }
  // 되돌리기 막기(memoRevGuard): 계정마다 본 가장 큰 판을 이 폰(prefs)에 남겨, 서버가 예전 판을 주면 그 메모는 풀지 않아요(Mac 과 같은 규칙).
  #memoGuard() {
    const key = `memorevs:${this.serverUrl}#${this.vault.me?.userId || 0}`;
    return memoRevGuard({ who: this.vault.me, read: () => JSON.parse(this.prefs.get(key) || 'null'), write: (v) => this.prefs.set(key, JSON.stringify(v)) });
  }
  async memoList() { const me = this.#memoMe(); const r = await this.api('GET', '/api/me/memos'); return sortMemos(this.#memoGuard().openAll(me, r?.memos || [])); }
  async memoAdd(text, pinned = false, day = '', id = '') { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('POST', '/api/me/memos', memoAddBody(me, text, { pinned: pinned === true, day, ...(id ? { id } : {}) }))).memo); }
  async memoEdit(memo, text) { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('PATCH', `/api/me/memos/${memo.id}`, memoEditBody(me, memo, text))).memo); }
  async memoPin(id, on) { const me = this.#memoMe(); return this.#memoGuard().open(me, (await this.api('PATCH', `/api/me/memos/${id}`, { pinned: on === true })).memo); }
  async memoRemove(id) { await this.api('DELETE', `/api/me/memos/${id}`); return true; }

  /** 폰의 사진·파일 올리기: 파일마다 새 열쇠(seal 이 있으면 기기에 남겨 둔 그 열쇠)로 잠가 올리고, 글에 붙일 첨부 정보를 돌려줍니다. look: 동영상의 첫 장면(videoLook.js readLook 의 약속). */
  uploadFile(roomId, bytes, { name, mime, look = null, seal = null, placeOk = '' }) {
    if (!this.content) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
    return this.content.uploadFile(roomId, bytes, { name, mime, look, seal, placeOk });
  }

  /** 찍은 위치를 빼지 못한 사진·동영상들(names, core/placeless.mjs placeLeft)을 그대로 붙일지(attaching)·보낼지: 화면(PlacePrompt.jsx)이 물어요. 물을 화면이 없으면 그대로 두지 않아요. */
  async mayKeepPlace({ names, attaching }) { return await this.askPlace?.({ names, attaching }) === true; }

  /** 첨부 열기: 열 때만 받아 풉니다(받은 잠긴 바이트는 사본에 남겨 다음에는 바로 엶). */
  downloadFile(roomId, fileId) {
    if (!this.content) throw err('locked', tNow('mobile.bridge.loginLostAgain'));
    return this.content.downloadFile(roomId, fileId);
  }

  // ---------- 보고 있는 방과 앞·뒤

  #sendView() {
    if (this.backgrounded) this.conn.send({ type: 'view', roomId: null, background: true });
    else this.conn.send({ type: 'view', roomId: this.viewing || 0, ...(this.seeing ? { seeing: this.seeing } : {}) });
    if (!this.backgrounded && this.viewing) this.emit('view', this.viewing); // 서버가 그 방에서 지금 도는 에이전트를 모두 다시 알려요
  }

  /** 지금 보고 있는 방(없으면 0). 서버는 폰이 앞에 있고 그 방을 보고 있으면 그 방의 폰 알림을 보내지 않습니다. */
  view(roomId) {
    this.viewing = Number(roomId) || 0;
    this.#sendView();
  }

  /** 맨 앞에 있는 서비스 봇·에이전트 작업 화면({ mac, botId } 또는 { mac, solo }). 서버는 그 봇의 확인·그 작업의 알림을 이 폰에 보내지 않습니다. → 화면을 떠날 때 부를 함수 */
  see(what) {
    this.seeing = what;
    this.#sendView();
    return () => { if (this.seeing === what) { this.seeing = null; this.#sendView(); } };
  }

  /** 앱이 뒤로 감 */
  background() {
    this.backgrounded = true;
    this.conn.setAway?.(true); // 접속 표시: 뒤로 가면 바로 접속 안 함(뒤에서 다시 붙어도 인증에 함께 실려요)
    this.#syncPreview();
    this.drafts?.flush(); // 앱이 꺼질 수 있으니 쓰던 글을 지금 저장
    this.conn.stopCheck?.();
    this.#sendView();
  }

  /** 아래로 당겨 새로 읽을 때: 서버가 막은 시간(다른 기기의 연결이 많음)도 건너뛰고 지금 다시 붙어 봐요(Mac 의 ⌘R 과 같음). */
  reconnect() {
    return this.conn.reconnectManually().catch(() => {}); // 못 붙으면 띠가 그대로 알려요
  }

  /** 끊긴 채로 화면을 만졌을 때: 다음 차례를 기다리지 않고 지금 다시 붙어 봐요(@app/lib/appNotice.js useAutoReconnect). */
  reconnectNow() {
    this.conn.reconnectNow();
  }

  /** 인터넷이 돌아옴: 바로 다시 붙어요. */
  networkBack() {
    this.conn.networkBack();
  }

  /**
   * Mac 이 계정에 남긴 사용 한도(core/accountUsage.mjs)를 받아, 이 폰이 받은 값보다 새것이면 마지막 값으로 써요(Mac 이 꺼져 있어도 고리가 맞게).
   * 앱을 열어 이어질 때(hello)·앞에 올 때·바뀌었다는 알림(settings.changed) 때 받아요. 바뀌면 'aiUsage' 로 화면에 알려요.
   * 알림에 실린 값을 바로 쓰지 않아요: 뒤에 있는 동안 밀린 알림은 늦게 와서, 언제 읽은 값인지는 지금 서버 시계(now)와 함께 받아야 맞아요.
   */
  #pullUsage() {
    const epoch = this.epoch;
    if (this.usagePull?.epoch === epoch) { this.usagePull.again = true; return; }
    const pull = { epoch };
    this.usagePull = pull;
    this.api('GET', '/api/me/settings')
      .then((r) => {
        const me = epoch === this.epoch && this.vault.unlocked ? this.vault.me : null;
        if (me && r?.settings && takeAccountUsage(this.prefs, lastUsageKey(this.serverUrl, me.userId), me, r.settings[USAGE_SETTING], r.now, { skip: this.remote.phoneOffDevices })) this.emit('aiUsage');
      })
      .catch(() => {}) // 끊겼으면 다시 이어질 때 받아요
      .finally(() => {
        if (this.usagePull !== pull) return;
        this.usagePull = null;
        if (pull.again && epoch === this.epoch) this.#pullUsage(); // 받는 사이에 또 바뀜
      });
  }

  /** 앱이 앞에 옴: 보던 방을 다시 알리고, 끊긴 연결은 바로 다시 붙습니다. 화면은 'foreground' 로 내 AI 구독·승인 목록을 다시 받습니다. */
  foreground() {
    this.backgrounded = false;
    this.conn.setAway?.(false);
    this.#sendView();
    this.conn.reconnectNow({ fresh: true });
    this.conn.checkAlive?.(); // 뒤에 있는 동안 OS 가 소켓을 조용히 닫았을 수 있어 바로 확인해요
    this.badge?.sync();
    void this.#endLeft();
    this.push?.recheck?.().catch(() => {}); // 설정 앱에서 알림을 켜고 돌아왔으면 바로 등록해요
    this.emit('foreground');
    if (this.user) this.#pullUsage();
    void this.#askEnds().catch(() => {});
  }

  // ---------- 실시간 메시지

  async #reconcileDeletedAuthors() {
    const content = this.content;
    const health = this.conn.health;
    if (!content || !health?.accountDeletionProofs) return;
    await this.vault.sync();
    if (content !== this.content) return;
    const result = await content.reconcileDeletedAuthors(health.serverId);
    if (content !== this.content) return;
    // result.unverified(작성자 서명 확인 실패)는 사용자가 할 일이 없어 알리지 않습니다.
    if (result.authors.length) this.emit('event', { type: 'account.cache.removed', authors: result.authors });
  }

  #onMessage(raw) {
    if (!raw || typeof raw !== 'object') return;
    if (['hello', 'blocks.changed'].includes(raw.type) && (raw.user?.id ?? raw.userId) === this.vault.me?.userId && Array.isArray(raw.blockedUserIds)) {
      const was = this.blockedUserIds;
      this.blockedUserIds = new Set(raw.blockedUserIds);
      if (this.content) this.content.blockedAuthors = this.blockedUserIds;
      if (raw.type === 'hello' && was && (was.size !== this.blockedUserIds.size || [...was].some((id) => !this.blockedUserIds.has(id)))) {
        this.emit('event', { type: 'blocks.changed', userId: raw.user.id, blockedUserIds: raw.blockedUserIds });
      }
    }
    if (raw.type === 'account.cache.removed') return; // 이 기기의 서명 확인 결과만 화면으로 넘깁니다.
    if (this.remote.onMessage(raw)) return; // 원격 내 AI(mac_status·remote·remote_error): 화면의 방 이벤트에 섞지 않음
    if (raw.type === 'key.replacement') void this.deviceApproval.onServerMessage(raw); // 승인한 뒤 옮길 것이 바뀌었으면 다시 맡겨요
    if (raw.type === 'bookmarks.changed') { this.bookmarks.heard(raw.items); return; } // 다른 기기에서 넣거나 뺀 북마크
    if (raw.type === 'hello' && this.user) void this.bookmarks.connected(); // 끊긴 사이 누른 것을 올리고 바뀐 것을 받아요
    if (raw.type === 'sealed.changed') { if (String(raw.key || '').startsWith('style:')) this.myStyleStore.changed(raw); else this.botMem.changed(raw); return; } // 내 방식·방 기억이 다른 기기에서 바뀜(내용 없이 키·판만)
    if (this.user && (raw.type === 'hello' || (raw.type === 'settings.changed' && raw.key === USAGE_SETTING))) this.#pullUsage();
    if (raw.type === 'org_pending') raw = { type: 'notify', kind: 'org_pending', count: Math.max(0, Number(raw.count) || 0), ...(typeof raw.name === 'string' ? { name: raw.name.slice(0, 60) } : {}) };
    // 다른 기기에서 읽음·새 알림·새 글이면 아이콘 배지를 다시 맞춥니다(모아서 한 번만 물음).
    if (raw.type === 'read' || raw.type === 'notify' || raw.type === 'blocks.changed' || (raw.type === 'event' && raw.event === 'message.created')) this.badge?.sync();
    if (raw.type === 'notify') {
      const content = this.content;
      if (content && !this.notificationsPaused) {
        const show = (message) => { if (content === this.content && !this.notificationsPaused) this.emit('notify', message); };
        content.describeNotify(raw).then(show, () => show(raw));
      }
      this.vault.onServerMessage(raw);
      return;
    }
    const msg = this.content ? this.content.openEvent(raw) : raw;
    this.#dropLeftDrafts(msg);
    this.emit('event', msg);
    this.vault.onServerMessage(msg);
    if (raw.type === 'hello' || raw.type === 'account.deletion.changed') this.#reconcileDeletedAuthors().catch(() => {});
    if (raw.type === 'hello') void this.botMem.resend(); // 끊긴 채 고친 봇 기억을 올려요(PA7-17)
  }

  #swept = null; // 이번 연결에서 이미 물어본 것 { drafts, gone: 목록에 없는 채널들 }
  // 목록에 없는 채널 가운데 스스로 나갔거나 내보내졌거나 지워진 것의 글만 지워요(Mac 과 같음). 서버가 나에게만 까닭을 알려 줘요.
  // 이 물음을 모르는 옛 서버면 워크스페이스와 함께 사라진 채널만 가려 남겨요.
  async #sweepDrafts() {
    const { drafts } = this;
    const joined = (id) => this.vault.rooms.has(id);
    const gone = String(drafts?.outside(joined) || '');
    if (!gone || (this.#swept?.drafts === drafts && this.#swept.gone === gone)) return;
    this.#swept = { drafts, gone };
    try {
      const { rooms } = await this.api('GET', '/api/me/left-rooms');
      if (this.drafts === drafts && Array.isArray(rooms)) for (const { roomId } of rooms) if (!joined(roomId)) drafts.dropRoom(roomId);
    } catch (e) {
      if (this.drafts !== drafts) return;
      if (e?.status !== 404) { this.#swept = null; return; }
      const away = this.#places.away();
      drafts.prune((id) => joined(id) || away.has(id));
    }
  }
  #places = createRoomPlaces({ read: () => (this.user ? this.prefs.get(placesKey(this.serverUrl, this.user.id)) : ''), write: (text) => { if (this.user) this.prefs.set(placesKey(this.serverUrl, this.user.id), text); } });
  // 스스로 나갔거나 내보내졌거나 지워진 채널과 나간 다이렉트 메시지에 쓰던 글을 지워요. 워크스페이스에서 빠지거나 워크스페이스가 지워진 것이면(Mac 과 같음) 돌아올 수 있어 남겨요.
  #dropLeftDrafts(msg) {
    if (!this.drafts || !msg) return;
    if (msg.type === 'rooms.changed' && msg.removed) this.drafts.dropRoom(Number(msg.removed));
    if (msg.type === 'room.cleared') this.drafts.dropRoom(Number(msg.roomId));
    const left = msg.type === 'event' && msg.event === 'member.changed' && msg.data?.left === this.user?.id;
    if (left && msg.data.space === true) this.#places.left(Number(msg.roomId));
    else if (left || (msg.type === 'event' && msg.event === 'room.deleted')) this.drafts.dropRoom(Number(msg.roomId));
  }

  // ---------- 열쇠 확인 요청: 보기와 거절만(승인은 Mac에서, 4.4)

  keyAsks() {
    return this.vault.unlocked ? this.vault.pendingAsks().map(({ fingerprint, ...ask }) => ask) : [];
  }

  /** 열쇠를 기다리는 방: 누가 접속하면 열리는지(Mac 의 keys:waiting 과 같은 값, app/src/lib/keyWait.js) */
  async keyWaiting(roomId) {
    return { ...await this.vault.waitingFor(Number(roomId)), byMail: this.conn.health?.accountRecovery === true };
  }

  /** 위 값이 달라졌는지 견줄 짧은 글(keys.mjs keyNote). 열쇠 소식은 맞출 때마다 와서, 이것이 바뀔 때만 다시 읽어요 */
  keyNote(roomId) {
    return this.vault.unlocked ? this.vault.keyNote(Number(roomId)) : '';
  }

  /** 열쇠 맞추기를 멈춘 중인지(맨 위 띠). */
  get keysHeld() {
    return !!this.vault.syncHeld;
  }

  /** 구성원 목록을 어떻게 할지 물어야 하면 { local: 이 기기에 있던 목록으로 이어 갈 수 있음 } */
  get trustAsk() {
    return this.vault.trustBroken ? { local: !!this.vault.trustProblem?.local } : null;
  }

  /** 그 물음에 이어 가기·새로 만들기로 답함 */
  resumeTrust() {
    return this.vault.resetTrust();
  }

  /** ↻: 열쇠를 다시 맞춰요(서버가 다시 확인 자료와 함께 답하면 띠가 내려가요). */
  keyResync() {
    return this.vault.me ? this.vault.sync() : null;
  }

  async #deviceRequests() {
    if (!this.user || !this.vault.unlocked) return { requests: [] };
    return this.deviceApproval.view();
  }

  async keyReplacementRequests() {
    const list = await this.#deviceRequests();
    await this.deviceAsk.sync(list); // 다른 기기에서 답했거나 시간이 지난 요청을 묻고 있었으면 시트를 거둬요
    return list;
  }

  // partial: 옮길 수 없는 채널이 있다는 것(recovery_carry_partial)을 보고도 승인하기로 함
  async approveKeyReplacement(requestId, { partial = false } = {}) {
    if (typeof requestId !== 'string' || !this.user || !this.vault.unlocked || !this.vault.me?.signKey) {
      throw err('locked', tNow('mobile.bridge.cantApprove'));
    }
    const epoch = this.epoch;
    const { approved } = await this.deviceApproval.approve(requestId, { partial, check: () => {
      if (epoch !== this.epoch) throw canceled('recovery_device_expired');
    } });
    return { approved };
  }

  rejectKeyReplacement(requestId, password = '') {
    if (typeof requestId !== 'string' || !this.user) throw err('bad_request', tNow('mobile.bridge.processFailed'));
    return this.deviceApproval.reject(requestId, { email: this.user.email, password });
  }

  denyAsk(id) {
    const ok = this.vault.answer(id, 'deny');
    this.emit('asks', this.keyAsks());
    return ok;
  }

}

/**
 * 열쇠 기억의 기기 사본(app/core/keys.mjs 의 local 모양): 서버에 맡긴 기억이 지워지거나 옛 값으로 되돌려졌는지 견주는 데 씁니다.
 * 보관소 열쇠로 잠가 IndexedDB 에 둡니다. save 는 바로 돌아오고 쓰기는 뒤에서 합니다. keep 이 거짓이면(이번 실행만 쓰는 열쇠) 쓰지 않아 옛 사본이 남아요.
 */
export function trustLocal(backend, key, userId, keep = true) {
  const about = { roomId: userId, kind: 'local.trust', keyVersion: 1 };
  return {
    async load() {
      const row = (await backend.entries()).find(([k]) => k === 'trust');
      if (!row) return null;
      try {
        const data = JSON.parse(new TextDecoder().decode(e2ee.decryptBytes(key, row[1], about)));
        return data && typeof data === 'object' && Number.isSafeInteger(data.version) && typeof data.publicKey === 'string' && data.trust ? data : null;
      } catch {
        return null;
      }
    },
    save(data) {
      if (!keep) return false;
      const sealed = e2ee.encryptBytes(key, new TextEncoder().encode(JSON.stringify(data)), about);
      backend.set('trust', sealed).catch(() => {});
      return true;
    },
  };
}
