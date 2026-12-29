// 열쇠 보관·풀기 계층(메인 프로세스). 내 개인 열쇠와, 그것으로 푼 공간·방 열쇠를 로그인해 있는 동안 메모리에만 둡니다.
// 로그아웃하거나 로그인이 끝나면 지웁니다(lock). 디스크에 쓰지 않고, 화면(렌더러)으로도 넘기지 않습니다.
// Electron·Node 전용 API 를 쓰지 않는 방 핵심 모듈입니다(Mac 과 폰 앱이 같이 씀). 방 서버와는 api(method, path, body) 함수로만 이야기합니다.
// 암호 계산·난수·해시는 ./e2ee.mjs 로만 합니다. 이 파일의 사본이 server/test/support/keys.mjs 에 있고, 거기서는 같은 이름의 node:crypto 판
// e2ee.mjs(app/electron/e2ee.mjs 의 사본)를 씁니다. 고치면 사본도 같게 맞춥니다.
//
// 하는 일(docs/e2ee-design.md 2·4절)
//   · 서버에서 받은 잠긴 열쇠를 풉니다: 공간 열쇠와 방·1:1 대화의 방 열쇠는 내 개인 열쇠로. 공개 방이던 때에 공간 열쇠로 잠가 둔 지난 번호의 방 열쇠는 공간 열쇠로(읽기 전용).
//   · 받은 열쇠는 그대로 믿지 않습니다. 건넨 사람의 서명이 내가 기억해 둔 그 사람의 서명 열쇠로 확인되고, 그 사람이 그 공간·방의
//     구성원이며, 앞 번호의 열쇠와 이어질 때만 받아들입니다(처음 들어간 공간·방에서 처음 받는 열쇠는 건넨 사람을 믿고 받음).
//     서버나 DB 에 쓸 수 있는 사람이 자기가 아는 열쇠를 끼워 넣어도 쓰이지 않습니다.
//   · 열쇠가 아직 없는 공간·방(방금 만든 것, 첫 가입자의 전체 공간)에는 새 열쇠를 만들어, 내가 넣었거나 열쇠를 받은 것이 확인되는
//     구성원용으로만 잠가 서명해 올립니다. 그 밖의 구성원은 열쇠 요청으로 받습니다.
//   · 구성원이 빠져 "바꿔야 한다"고 표시된 열쇠는 새 번호(+1)로 바꿉니다. 지난 번호의 열쇠는 지난 글을 읽는 데 계속 씁니다.
//   · 내가 받지 못한 열쇠가 있으면 서버에 "열쇠 요청"을 남깁니다. 남의 요청은, 내가 전에 열쇠를 건넸거나 받은 것을 확인한 같은 열쇠의
//     사람이 이미 알던 번호를 다시 달라는 경우에만 바로 건네줍니다. 처음 보는 사람, 내가 확인한 적 없는 새 번호를 달라는 요청은
//     화면에 물어 사람이 승인해야 건넵니다('ask' 이벤트 → answer).
//   · 비밀번호를 다시 정해 열쇠가 바뀐 사람(소유자 결정 D-17): 이메일로 본인을 확인했다고 서버가 표시한 사람(restore.how 'mail')에게는 전에 있던
//     공간·방의 열쇠를 묻지 않고 다시 건넵니다. 확인하지 못한 사람('ask')에게는 처음 보는 사람이든 직접 초대하든 아무 열쇠도 건네지 않고 기억하지도
//     않습니다. 본인이 이메일로 다시 정하면 열립니다. 다른 구성원에게 묻거나 알리지 않습니다(소유자 결정 D-20).
//     표시는 서버가 주는 것이라, 서버를 바꿀 수 있는 사람이 꾸미면 열릴 수 있습니다(docs/e2ee-design.md 7절).
//   · 초대·공간에 넣기·가입 승인 요청에는 새 구성원용으로 잠근 열쇠를 함께 실어 보냅니다(beforeApi). 사람이 직접 넣는 행위입니다.
//
// 열쇠 기억(trust): 다른 사람의 열쇠 묶음(공개 열쇠 + 공개 서명 열쇠)을 처음 본 값으로 기억하고, 누구에게 어느 번호까지 열쇠를 건넸는지,
// 내가 받아들인 열쇠의 지문을 적어 둡니다. 내 개인 열쇠에서 뽑은 값으로 잠가 서버에 맡겨, 어느 Mac 에서든 같은 기억을 씁니다.
// 서버가 준 기억이 풀리지 않으면 빈 기억으로 시작하지 않고 멈춥니다('trust-broken'). 사람이 새로 만들기로 해야(resetTrust) 이어 갑니다.
// 같은 기억을 이 Mac 에도 둡니다(trustStore.mjs, open 의 local). 앱을 다시 켰을 때 서버의 기억이 없거나 이 Mac 이 아는 순서 번호보다
// 낮으면(지워졌거나 옛 값으로 되돌려짐) 역시 멈추고, 사람이 고르면 이 Mac 의 기억으로 이어 갑니다(서버 값으로 덮지 않음).
//
// 미리 기억(pins, 설계 H6 T2): 함께 있는 구성원 모두의 열쇠를 일찍 기억해 두는 것은 열쇠 기억이 아니라 따로 잠근 지문 기록에 둡니다
// (서버의 key_pins, 사람마다 열쇠 묶음의 지문 16바이트). 구성원이 수천 명이어도 열쇠 기억이 커지지 않고, 옛 앱이 열쇠 기억을 다시 써도 지워지지 않습니다.
//   · 열쇠 기억(users)에는 직접 주고받은 사람만 둡니다: 열쇠를 건넨 사람(#signer), 건네준 사람(#grant·초대), 재설정 증거로 바뀐 열쇠를 받아들인 사람.
//   · 미리 기억한 사람은 지문과 견줘 '같음·처음 봄·바뀜'을 정합니다(바뀌면 받지도 건네지도 않음). 지문과 맞는 열쇠 묶음은
//     이 기기에만 둬서(pinKeys, 이 기기 사본) 서명 확인에 씁니다.
//   · 새 서버는 /api/keys?people=0 에 구성원 열쇠를 싣지 않고, 앱이 /api/keys/people 에서 실행마다 처음 한 번 끝까지, 그 뒤로는 바뀐 사람만 받습니다.
//     옛 서버(people 을 줌)면 예전 그대로 열쇠 기억에 둡니다.
import { Emitter } from './events.mjs';
import * as e2ee from './e2ee.mjs';

const WAITING = '아직 메시지를 보거나 보낼 수 없어요. 다른 구성원을 기다려 주세요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
const LOCKED = '로그인이 풀렸어요. 다시 로그인해 주세요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
const LOST = '이 메시지는 이제 열 수 없어요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
const ROLLBACK = '보내지 못했어요. 잠시 뒤 다시 시도해 주세요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
// 다른 앱이 먼저 열쇠를 만들었거나(key_conflict) 바꿀 필요가 없어진(key_current) 경우: 오류가 아니라 다시 읽으면 되는 상황입니다.
const RACE = ['key_conflict', 'key_current', 'space_key_stale', 'trust_conflict', 'pins_conflict'];
// 서버가 준 값에 두는 상한(앱이 멈추지 않게): 열쇠 번호, 한 공간·방의 열쇠 줄 수, 공간·방·요청 수, 구성원 수
const MAX_VERSION = 100000;
const MAX_ROWS = 5000;
const MAX_TARGETS = 20000;
const MAX_MEMBERS = 20000;
const MAX_SEALED = 2000; // 새 번호를 올릴 때 한 번에 싣는 사람 수(서버의 MAX_KEY_ROWS)
const APPROVAL_MS = 10 * 60e3; // 사람이 "건네주기"를 누른 뒤 그 승인을 쓰는 시간(지나면 다시 묻습니다)
const MAX_BROKEN_REPORTS = 3; // 같은 줄을 "쓸 수 없어요"라고 다시 알리는 횟수(쓰레기 값을 되풀이해 건네는 방해에 끌려다니지 않게)

const LENT_LOOK_MS = 10 * 60e3; // 열쇠가 바뀐 구성원이 다른 구성원에게서 받은 증거가 있는지 같은 곳에서 다시 보는 간격(#lookLent)
const LENT_LOOKS = 30; // 맞추기 한 번에 증거를 보는 횟수
const MISS_TRIES = 5; // 연결 문제 따위로 맞추기·요청·건네기를 못 했을 때 스스로 다시 해 보는 횟수(5초부터 두 배씩). 다시 연결되면 새로 셈
const INVITE_TRIES = 6; // 열쇠를 못 실은 초대를 스스로 다시 해 보는 횟수(2초부터 두 배씩). 그 뒤로는 다른 까닭으로 맞출 때 함께 해요
const OPEN_BATCH = 50; // 공개 채널의 줄을 맞추기 한 번에 채우는 수(한 줄에 Mac 0.4ms·폰 몇 ms). 나머지는 OPEN_GAP_MS 뒤에 다시 읽고 이어 해요: 다른 구성원의 앱이 그사이 채운 것은 건너뛰어요
const OPEN_SEND = 10; // 요청 하나에 싣는 줄 수(그 사이에 화면이 끊기지 않게)
const OPEN_GAP_MS = 3e3;
const LOOK_MS = 6e3; // 앱을 켠 뒤 구성원을 확인하러 가기까지(#lookSoon. 이것의 1~6배로 흩음). 회사 사람이 아침에 한꺼번에 켜도 서버에 몰리지 않게
const LOOK_GAP_MS = 4e3; // 한 곳을 확인하고 다음 곳까지(1~2배로 흩음)
const LOOK_MEMBERS = 300; // 구성원이 이보다 많은 곳은 확인해 두지 않아요(서명 확인과 열쇠 기억이 커지지 않게)
const LOOK_EACH = 5; // 모르는 사람이 이만큼까지면 그 사람들 것만 읽어요
const SLICE_MS = 5; // 맞추는 중에 이만큼 이어서 계산했으면 쉬어요(서명 확인 하나가 Mac 1.5ms쯤. 앱이 한 장면도 멈추지 않게, #rest)
const LOOK_SLICE_MS = 3; // 이만큼 이어서 했으면 쉬어요(한 사람 확인이 Mac 3ms쯤. 폰은 더 느려 한 사람마다 쉬게 되고, 이어지는 일이 화면 한 장면을 넘지 않게)
const LOOK_SAVE = 3000; // 확인한 사람이 이만큼 모이거나 다 봤을 때 열쇠 기억을 저장해요(곳마다 저장하면 기억 전체를 그만큼 다시 잠가 올림)
const LOOK_AGAIN_MS = 60 * 60e3; // 확인하지 못한 사람이 그대로인 곳을 다시 읽기까지
const LOOK_KNOWN = 20000; // 열쇠 기억에 적어 두는 사람 수의 상한(공간·방마다 셈). 서버가 받는 기억 크기를 넘지 않게
const JOIN_LOOK_MS = 2e3; // 누가 들어왔다는 알림 뒤 그 사람을 확인하러 가기까지(1~5배로 흩음)
const WELCOMES = 10; // 공개 줄로 들어온 사람에게 자기 몫을 건네는 수(맞추기 한 번에)
const INVITE_PASS_MS = 8 * 864e5; // 초대 링크에 서명해 두는 기한(서버의 링크는 7일. 기기 시계가 하루쯤 어긋나도 되게)
const INVITE_LATE_MS = 7 * 864e5; // 그 기한 안에 링크로 들어온 사람을 뒤늦게 확인해 주는 동안
const HOLD_SEND = 100; // 요청 하나에 싣는 내 확인값의 수(#fillHeld)
// 나에게 줄을 건넨 사람이 그 열쇠를 안다는 확인값(byHeld)이 오지 않을 때도 열쇠를 가진 사람으로 적을지. 1.0.97 까지의 앱은 확인값을 올리지 않아, 그 앱이 남아 있는 동안 참으로 두면
// 정상인 사람을 묻는 일이 늘어요. 그래서 지금은 틀린 값만 거릅니다. 참으로 바꾸는 때는 소유자가 정해요(docs/e2ee-design.md 7절).
const HELD_REQUIRED = false;
const FRESH_MAX_MS = 60e3; // 만든 사람의 앱을 먼저 기다리는 시간으로 받아 줄 상한(서버가 주는 값은 server.js FRESH_ROOM_MS)

const tkey = (kind, id) => `${kind === 'space' ? 's' : 'r'}:${id}`;
const emptyTrust = () => ({ v: 1, users: {}, holders: {}, left: {}, acc: {}, denied: {} });
// 열쇠 기억에 내용이 있는지(기억한 사람이나 받아들인 열쇠가 하나라도 있는지). 순서 번호와 상관없이 "이 Mac 은 기억이 있었다"를 판단하는 데 씁니다.
function hasTrustContent(t) {
  if (!t || typeof t !== 'object') return false;
  return Object.values(t).some((v) => v && typeof v === 'object' && Object.keys(v).length > 0);
}
const isVersion = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_VERSION;
const bundleId = (b) => e2ee.sha256Hex(`${b.publicKey}|${b.signPublicKey}`).slice(0, 16);
// 다른 구성원이 건넨 증거의 기억(#noteLent)이 left 표에서 쓰는 칸 이름: [사람과 공개 열쇠까지, 서명 열쇠]
const lentId = (userId, b) => [`lent:${userId}:${e2ee.sha256Hex(b.publicKey).slice(0, 16)}:`, e2ee.sha256Hex(b.signPublicKey).slice(0, 16)];
// 그 가운데 그 사람이 새것으로 바꿔 더는 쓰지 않는 열쇠(#dropLent)
const goneId = (userId, b) => lentId(userId, b)[0].replace(/^lent/, 'gone');
// 미리 기억한 사람의 지문(16바이트, 16진수 32자). 지문 기록(pins)에 이것만 둡니다.
const pinOf = (b) => e2ee.sha256Hex(`ohabout/pin|${b.publicKey}|${b.signPublicKey}`).slice(0, 32);
const PIN_RE = /^[0-9a-f]{32}$/;
// 직접 초대했지만 열쇠를 다 싣지 못한 사람(#openInvite)이 left 표에서 쓰는 칸. 값은 늘기만 하는 수로, 홀수면 아직 건네야 하고 짝수면 끝났어요.
// 한 칸이라 일부만 사라져 끝난 초대가 다시 열리는 일이 없어요(칸이 없으면 초대한 적 없는 것과 같아 물어요).
const INVITED_RE = /^in:(\d+)$/;
// 그 공간·방의 열쇠 상태를 늘기만 하는 수 하나로(번호와 "바꿔야 함"). 누가 나가면 꼭 커져요. 끝나지 않은 초대가 'iv:번호' 칸에 이 값을 묶어 둬요(#watchInvites). 모르면 0
const stateNo = (info) => (info && (info.version === 0 || isVersion(info.version)) ? 2 * info.version + (info.stale ? 1 : 0) + 1 : 0);
const FIRST_LOOK_MS = 60e3; // 방의 열쇠 상태를 모른 채 한 초대는, 이 안에 처음 본 상태를 초대할 때의 것으로 쳐요
const REFUSED_MAX = 8; // 한 방에서 글이 하나도 열리지 않아 물린 열쇠를 기억하는 수(#guessFrom). 넘으면 오래된 것부터 잊어요: 줄이 아직 있으면 다시 써 봐요
const PEOPLE_IDS_MAX = 100; // /api/keys/people?ids= 한 번에 묻는 사람 수(서버와 같음)
const PINS_MAX = 990000; // 서버가 받는 지문 기록 크기 상한(server.js PINS_MAX 와 같음)
const PEOPLE_AT_RE = /^k2\.[A-Za-z0-9_-]{58}$/; // /api/keys 의 peopleAt: 서버가 잠가 준 순번 값(풀지 않고 같은지만 봄, 서버 KEYS_CURSOR_RE 와 같음)
const emptyPins = () => ({ v: 1, fp: {} });
// 지문 기록의 모양을 맞춥니다(풀린 뒤의 값이나 이 기기 사본).
function normalPins(raw) {
  const out = emptyPins();
  for (const [id, fp] of Object.entries(plain(raw?.fp))) if (Number.isSafeInteger(Number(id)) && Number(id) > 0 && typeof fp === 'string' && PIN_RE.test(fp)) out.fp[id] = fp;
  return out;
}
// 두 지문 기록을 합칩니다. 서로 다르면 이 기기가 아는 쪽(local)을 따릅니다: 서버는 내가 잠갔던 옛 값으로 되돌릴 수 있으므로
// 서버 쪽을 따르면 이 기기가 이미 아는 지문을 옛 지문으로 바꿔 끼울 수 있어요. 지문이 정상으로 바뀌는 길(#approveKey)은 그 사람을
// 열쇠 기억으로 옮기므로(열쇠 기억이 먼저 쓰임) 이 기기의 지문이 이겨도 흐름이 깨지지 않아요. 한쪽에만 있는 사람은 둘 다 둡니다.
// 열쇠 기억(trust)에 든 사람은 그 기억의 지금 열쇠로 맞춰요: 기기마다 다른 지문을 가진 채 번갈아 올려 서로 덮어쓰지 않게(보안 검토 LOW-B).
function mergePins(remote, local, trust = null) {
  const out = normalPins(remote);
  for (const [id, fp] of Object.entries(local.fp)) out.fp[id] = fp;
  for (const [id, u] of Object.entries(trust?.users || {})) if (Array.isArray(u?.cur) && u.cur.length === 2) out.fp[id] = pinOf({ publicKey: u.cur[0], signPublicKey: u.cur[1] });
  return out;
}
const sameKey = (a, b) => e2ee.keyFingerprint(a) === e2ee.keyFingerprint(b);
// 공개 열쇠를 쓸 수 있는지는 글자가 같으면 답도 늘 같아요. 한 번에 0.6ms쯤이라 답을 기억해 둬요(맞출 때마다 구성원 모두를 다시 셈하지 않게).
const usableKeys = new Map();
function isPublicKey(text) {
  if (typeof text !== 'string' || text.length > 64) return e2ee.isPublicKey(text);
  let ok = usableKeys.get(text);
  if (ok === undefined) {
    if (usableKeys.size >= MAX_MEMBERS) usableKeys.clear();
    usableKeys.set(text, ok = e2ee.isPublicKey(text));
  }
  return ok;
}
const isBundle = (b) => !!b && typeof b === 'object' && isPublicKey(b.publicKey) && e2ee.isSignPublicKey(b.signPublicKey);
// 다른 일(화면 그리기, 창의 입력)에 차례를 한 번 넘겨요. 브라우저의 setTimeout 은 이어서 부르면 4ms씩 늦어져 MessageChannel 을 써요.
const breathe = (() => {
  const soon = globalThis.setImmediate;
  if (typeof soon === 'function') return () => new Promise((done) => { soon(done); });
  if (typeof MessageChannel !== 'function') return () => new Promise((done) => { setTimeout(done, 0); });
  const { port1, port2 } = new MessageChannel(), waiting = [];
  port1.onmessage = () => waiting.shift()?.();
  return () => new Promise((done) => { waiting.push(done); port2.postMessage(0); });
})();
// 초대 링크에 함께 둔 서명한 초대(#makeInvite)의 모양
const isPass = (p) => isBundle(p) && isVersion(p.version) && isVersion(p.top) && Number.isSafeInteger(p.expiresAt) && p.expiresAt > 0 && Number.isSafeInteger(p.by) && p.by > 0 && e2ee.isSignPublicKey(p.linkKey) && e2ee.isPublicKey(p.boxKey);
// 'left' 칸: 이 링크로 들어온 사람을 처음 확인한 것("link:링크:사용자"). 링크 하나는 한 번만 확인해요
const usedId = (p) => `link:${e2ee.sha256Hex(p.linkKey).slice(0, 16)}:`;
// 확인 요청의 이름: 무엇을(type), 어느 공간·방에서(kind·targetId), 누구의(userId) 어느 열쇠 묶음에 대해 묻는지. 거절한 것을 기억하는 데도 씁니다.
const askId = (item) => `${item.type}:${item.kind || ''}:${item.targetId || 0}:${item.userId}:${bundleId(item.bundle)}`;
// 서버가 알려 준 "어떻게 다시 들어온 사람인지"(서버 keyRestore.js): 'mail'(이메일로 본인을 확인함) · 'ask'(본인인지 모름) · ''(그런 사람이 아니거나 옛 서버)
const restoreOf = (b) => (['mail', 'ask'].includes(b?.restore?.how) ? b.restore.how : '');
// 서버가 준 한 사람의 열쇠 묶음에서 쓰는 칸만
const bundleOf = (b) => ({ publicKey: b.publicKey, signPublicKey: b.signPublicKey, replacementProof: b.replacementProof, replacementPrevious: b.replacementPrevious, restore: b.restore, name: typeof b.name === 'string' ? b.name : '' });
const plain = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
// 키 순서와 상관없이 같은 내용이면 같은 글이 나오게 바꿉니다(두 기억이 같은지 견줄 때 씀).
const canonical = (value) => JSON.stringify(value, (key, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

function oldKey(o) {
  const until = {};
  for (const [tk, v] of Object.entries(plain(o[2]))) if (isVersion(v)) until[tk] = v;
  return [o[0], o[1], until];
}

// 서버에서 읽은 열쇠 기억의 모양을 맞춥니다(풀린 뒤의 값이라 내가 쓴 것이지만, 옛 모양이나 빠진 칸이 있어도 멈추지 않게).
function normalTrust(raw) {
  const out = emptyTrust();
  for (const [id, u] of Object.entries(plain(raw?.users))) {
    if (!Array.isArray(u?.cur) || u.cur.length !== 2 || !u.cur.every((x) => typeof x === 'string')) continue;
    // old: 전에 믿던 열쇠 [공개 열쇠, 공개 서명 열쇠, 그 열쇠가 바뀔 때 공간·방마다의 열쇠 번호]. 그 번호까지의 열쇠 줄만 이 서명 열쇠로 확인합니다.
    out.users[id] = { cur: [u.cur[0], u.cur[1]], old: (Array.isArray(u.old) ? u.old : []).filter((o) => Array.isArray(o) && o.length >= 2 && typeof o[0] === 'string' && typeof o[1] === 'string').map(oldKey) };
  }
  for (const [tk, map] of Object.entries(plain(raw?.holders))) {
    out.holders[tk] = {};
    for (const [id, v] of Object.entries(plain(map))) if (isVersion(v)) out.holders[tk][id] = v;
  }
  // left: 그 공간·방에서 구성원 목록에서 빠진 것을 내가 본 사람이, 빠지기 전에 받았을 수 있는 가장 큰 열쇠 번호(#noteLeft). 그 번호 이하의 holders 값과 열쇠 줄은
  //   증거로 쓰지 않습니다(#holderUpTo·#recipients). 옛 앱은 빠진 것을 본 때의 번호를 적어 하나 클 수 있는데, 그러면 더 엄격해질 뿐이에요(묻는 쪽).
  //   'back:번호' 칸은 그 뒤에 내가 그 사람을 직접 다시 넣었다는 표시로, 그때의 left 값이에요(#restoredHere). 같은 표에 둬서 옛 앱이 다시 써도 남아요.
  //   'in:번호' 칸은 내가 직접 초대했지만 열쇠를 아직 다 건네지 못한 사람이고, 'iv:번호' 칸은 그 사람이 계속 있던 것을 내 앱이 확인한 마지막 열쇠 상태예요(#openInvite·#watchInvites).
  //   'lent:번호:공개 열쇠:서명 열쇠' 칸은 열쇠가 바뀐 그 사람에게 내가 믿는 구성원이 지금 열쇠로 건넨 것을 확인한 열쇠 번호예요(#noteLent). 여기에 두는 까닭도 같아요.
  for (const [tk, map] of Object.entries(plain(raw?.left))) {
    out.left[tk] = {};
    for (const [id, v] of Object.entries(plain(map))) if (isVersion(v)) out.left[tk][id] = v;
  }
  for (const [tk, map] of Object.entries(plain(raw?.acc))) {
    out.acc[tk] = {};
    for (const [v, fp] of Object.entries(plain(map))) if (isVersion(Number(v)) && typeof fp === 'string') out.acc[tk][v] = fp;
  }
  for (const [id, v] of Object.entries(plain(raw?.denied))) if (v) out.denied[id] = 1;
  return out;
}

// 두 기억을 합칩니다(다른 Mac 이 먼저 고친 것 + 이 앱이 아직 올리지 못한 것). 서로 다른 것은 서버에 있던 쪽(remote)을 따릅니다.
function mergeTrust(remote, local) {
  const out = normalTrust(remote);
  for (const [id, u] of Object.entries(local.users)) {
    const r = out.users[id];
    if (!r) { out.users[id] = { cur: [...u.cur], old: u.old.map(oldKey) }; continue; }
    const same = (a, b) => a[0] === b[0] && a[1] === b[1];
    // 이 앱이 그 사람의 새 열쇠를 승인했고 서버 쪽 기억은 아직 예전 열쇠면, 이 앱의 것이 새것입니다.
    const winner = !same(r.cur, u.cur) && u.old.some((o) => same(o, r.cur)) ? u : r;
    // 이긴 쪽의 기록이 앞: old[0] 은 늘 지금 열쇠로 바뀔 때의 것이에요(#signedBefore)
    const old = [...winner.old, ...r.old, ...u.old].filter((o, i, list) => !same(o, winner.cur) && list.findIndex((x) => same(x, o)) === i).map(oldKey);
    out.users[id] = { cur: [...winner.cur], old };
  }
  for (const [tk, map] of Object.entries(local.holders)) {
    out.holders[tk] = out.holders[tk] || {};
    for (const [id, v] of Object.entries(map)) out.holders[tk][id] = Math.max(out.holders[tk][id] || 0, v);
  }
  for (const [tk, map] of Object.entries(local.left)) {
    out.left[tk] = out.left[tk] || {};
    for (const [id, v] of Object.entries(map)) out.left[tk][id] = Math.max(out.left[tk][id] || 0, v);
  }
  for (const [tk, map] of Object.entries(local.acc)) out.acc[tk] = { ...map, ...(out.acc[tk] || {}) };
  Object.assign(out.denied, local.denied);
  return out;
}

// 이 기억이 그 사람의 것으로 아는 열쇠 묶음의 지문(열쇠 기억이 먼저, 없으면 지문 기록). 모르면 ''
const knownPin = (trust, fp, id) => { const cur = trust?.users?.[id]?.cur; return Array.isArray(cur) ? pinOf({ publicKey: cur[0], signPublicKey: cur[1] }) : fp?.[id] || ''; };
/**
 * 공간·방 하나에서 "누가 어느 번호까지 열쇠를 가졌는지"를 적은 글. 승인하는 기기가 그 방의 열쇠로 확인값을 붙이고, 새 기기가 같은 글을 만들어 견줘요(keyCarry.mjs).
 * 그 방의 열쇠를 모르는 서버는 아는 사람을 지어내 지난 글의 열쇠를 받아 갈 수 없어요. 사람마다 열쇠 묶음의 지문도 함께 묶어요.
 */
export function heldText({ trust, pins }, tk) {
  const sorted = (map) => Object.entries(plain(map)).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([tk, sorted(trust?.holders?.[tk]).map(([id, v]) => [id, v, knownPin(trust, pins?.fp, id)]), sorted(trust?.left?.[tk]), sorted(trust?.acc?.[tk])]);
}
const topOf = (acc) => Object.fromEntries(Object.entries(plain(acc)).map(([tk, map]) => [tk, Math.max(0, ...Object.keys(plain(map)).map(Number))]).filter(([, v]) => isVersion(v)));
/** 이 기기에 남은 사본이 옮겨 준 기기와 같은 계정 열쇠의 것인지. 이때만 옮겨 준 기억 모두를 그대로 이어 써요. */
export const sameOwner = (carried, kept) => !!kept?.trust && typeof kept.signPublicKey === 'string' && kept.publicKey === carried?.publicKey && kept.signPublicKey === carried?.signPublicKey;

// 승인한 기기가 옮겨 준 기억을, "내 열쇠 쌍이 바뀐 뒤 이 기기에 남은 사본"(#loadTrust 의 kept && !mine)과 같은 모양으로 만듭니다.
// 옮겨 준 것이 정말 내 기기의 것인지는, 이 기기가 전에 직접 적어 둔 내 서명 값과 같을 때만 알 수 있어요(sameOwner). 그때는 합쳐서 모두 씁니다.
// 알 수 없으면(이 기기에서 처음 쓰는 계정, 옛 사본) 서버가 꾸민 것일 수 있다고 보고 다음만 씁니다.
//   · 이 기기가 이미 아는 사람과 받아들인 열쇠는 이 기기의 것을 지키고, 모르던 사람만 더해요(서버가 처음 알려 준 값을 믿는 것과 같음).
//   · "누가 열쇠를 가졌는지"는 그 방의 열쇠로 확인된 것(vouched)만, 그 사람의 열쇠 묶음이 이 기기가 아는 것과 같을 때만 더해요.
function withCarried(carried, kept, me) {
  const mine = kept?.trust ? kept : null;
  const sure = sameOwner(carried, mine);
  const theirs = normalTrust(carried.trust), pinsIn = plain(carried.pins), pinsOurs = plain(mine?.pins);
  let trust, fp = null;
  if (sure || !mine) trust = sure ? mergeTrust(normalTrust(mine.trust), theirs) : { ...theirs, holders: {}, left: {}, acc: {} };
  else {
    trust = normalTrust(mine.trust);
    const ours = normalPins(pinsOurs).fp;
    for (const [id, u] of Object.entries(theirs.users)) if (!trust.users[id] && !ours[id]) trust.users[id] = u;
    Object.assign(trust.denied, theirs.denied);
  }
  if (carried.pins || mine?.pins) fp = mergePins(pinsIn, normalPins(pinsOurs)).fp;
  if (!sure) {
    const theirFp = normalPins(pinsIn).fp;
    for (const [tk, v] of Object.entries(plain(carried.vouched))) {
      const seen = plain(trust.acc[tk]);
      if (!isVersion(v?.version) || Object.entries(plain(v.fps)).some(([n, print]) => seen[n] && seen[n] !== print)) continue; // 이 기기가 아는 열쇠와 다른 것이 섞였으면 쓰지 않아요
      for (const [id, version] of Object.entries(plain(theirs.holders[tk]))) {
        const pin = knownPin(theirs, theirFp, id);
        if (pin && pin === knownPin(trust, fp, id)) (trust.holders[tk] = trust.holders[tk] || {})[id] = Math.max(trust.holders[tk][id] || 0, version);
      }
      for (const [id, version] of Object.entries(plain(theirs.left[tk]))) if (!id.startsWith('lent:')) (trust.left[tk] = trust.left[tk] || {})[id] = Math.max(trust.left[tk][id] || 0, version);
      trust.acc[tk] = { ...theirs.acc[tk], ...trust.acc[tk] };
    }
  }
  noteFormer(trust, me, carried, sure ? topOf(theirs.acc) : Object.fromEntries(Object.entries(plain(carried.vouched)).map(([tk, v]) => [tk, v?.version]).filter(([, v]) => isVersion(v))));
  const pins = fp ? { server: true, version: 0, pending: true, fp, keys: { ...plain(pinsIn.keys), ...plain(pinsOurs.keys) } } : null;
  return { version: 0, pending: true, publicKey: carried.publicKey, trust, ...(pins ? { pins } : {}) };
}

// 재설정하기 전의 내 열쇠 묶음을 적어 둡니다: 내가 그때 건넨 줄이 진짜인지 볼 때만 씁니다(#realRow). until 은 그때까지의 공간·방마다의 번호입니다.
function noteFormer(trust, me, former, until) {
  if (!me || typeof former?.publicKey !== 'string' || typeof former.signPublicKey !== 'string' || former.publicKey === me.publicKey) return;
  const old = (trust.users[me.userId]?.old || []).filter((o) => o[0] !== former.publicKey);
  trust.users[me.userId] = { cur: [me.publicKey, me.signPublicKey], old: [[former.publicKey, former.signPublicKey, until], ...old].slice(0, 20) };
}

export class KeyVault extends Emitter {
  /**
   * @param {object} o
   * @param {(method: string, path: string, body?: object) => Promise<object>} o.api 방 서버에 요청을 보내는 함수(로그인 토큰을 실어 보냄)
   * @param {number} [o.delayMs] 서버가 "열쇠가 바뀌었어요"라고 알린 뒤 다시 읽기까지 기다리는 시간
   * @param {number} [o.jitterMs] 거기에 더하는 무작위 시간(여러 앱이 같은 일을 한꺼번에 하지 않게)
   * @param {number} [o.sliceMs] 맞추는 중에 이만큼 이어서 계산했으면 쉼(#rest). 음수면 계산 하나마다 쉽니다(시험)
   * @param {number} [o.lookMs] 구성원을 미리 확인하기까지 쉬는 시간(#lookSoon). 0 이면 맞출 때 바로 모두 확인합니다(시험)
   *
   * 이벤트
   *   changed        가진 열쇠가 달라졌을 수 있음
   *   problem        할 일 하나가 실패함(다음에 맞출 때 다시 시도)
   *   ask            사람의 확인이 필요함(내가 처음 보는 사람이 열쇠를 요청함). { id, type: 'grant', reason: 'new', userId, name, email, kind, targetId, targetName, fingerprint, others, otherTargets }
   *                  answer(id, 'grant'|'deny') 로 답합니다. 답이 없으면 아무것도 건네지 않습니다.
   *   ask-cancelled  물어 둔 확인이 필요 없어짐(다른 구성원이 먼저 건네줌). 인자는 ask 의 id
   *   trust-broken   서버에 맡겨 둔 열쇠 기억이 풀리지 않음(resetTrust 로 새로 만들기 전에는 열쇠를 받지도 건네지도 않음)
   */
  constructor({ api, delayMs = 400, jitterMs = 1500, lookMs = LOOK_MS, sliceMs = SLICE_MS }) {
    super();
    this.api = api;
    this.sliceMs = sliceMs;
    this.restedAt = 0; // 마지막으로 쉰 때(#rest)
    this.opened = []; // 이번 맞추기에서 미리 푼 열쇠들: 받아들이기 전에 로그아웃해도 지울 수 있게(lock). 맞추기가 끝나면 비워요
    this.ahead = new Map(); // 이번 맞추기에서 미리 해 둔 서명 확인: 서명 열쇠·서명·글 → 맞는지(#prepare). 맞추기가 끝나면 비워요
    this.asking = null; // 서명 확인을 모으는 중(#whenKnown): { known, need, asked(모르는 서명을 물은 횟수. 같은 것을 또 물어도 셈) }
    this.delayMs = delayMs;
    this.jitterMs = jitterMs;
    this.heldRequired = HELD_REQUIRED;
    this.looked = new Map(); // 구성원을 확인해 본 곳: "공간·방" → { sign: 그때의 번호와 확인하지 못한 사람들, until: 같으면 이때까지 다시 보지 않음 }(#lookAround)
    this.serverId = '';
    this.me = null; // { userId, publicKey, privateKey, signPublicKey, signKey }
    this.spaceKeys = new Map(); // 공간 번호 → Map(열쇠 번호 → 열쇠)
    this.roomKeys = new Map(); // 방 번호 → Map(열쇠 번호 → 열쇠)
    this.guess = new Map(); // 방 번호 → { id: 써 보는 지금 번호 열쇠의 지문, version: 지금 번호, keys: Map(열쇠 번호 → 열쇠), failed: 그 열쇠로 지금 번호의 글이 안 열렸는지, refused: Map(지문 → 글이 하나도 열리지 않아 물린 열쇠), opened: 지금 번호의 글을 하나라도 연 열쇠의 지문들(물린 뒤에 연 것도) }: 받아들이지 않고 읽고 쓰는 데만 잠시 쓰는 열쇠(#guessFrom)
    this.links = new Map(); // "s:번호"·"r:번호" → Map(열쇠 번호 → { prev, proof }): 그 번호가 어느 앞 번호와 이어지는지(남에게 건넬 때 함께 줌)
    this.spaces = new Map(); // 공간 번호 → { version, stale, isDefault, members }
    this.rooms = new Map(); // 방 번호 → { version, stale, spaceId, joined, members }
    this.trust = null; // 열쇠 기억(서버에서 받아 푼 것). 아직 읽지 않았으면 null
    this.trustRead = null; // 서버에서 받은 열쇠 기억을 푼 것: { version, blob, value }(#readTrust)
    this.trustVersion = 0; // 서버에 있는 열쇠 기억의 순서 번호
    // 이 Mac 이 "서버에 올라가 있다"고 확인한 순서 번호(내가 올려 성공했거나, 서버에서 읽어 내 열쇠로 풀린 번호). 이 Mac 사본의 version 으로 적습니다.
    // 서버가 지웠거나 낮은 번호를 보여 줘도 이 값은 내리지 않습니다(사람이 이어 가기로 했을 때만 그때 서버의 번호로 내림).
    this.trustConfirmed = 0;
    this.trustDirty = false;
    this.trustBroken = false;
    this.trustProblem = null; // 멈춘 까닭: { reason: 'unreadable'|'missing'|'rollback', local: 이 Mac 의 기억으로 이어 갈 수 있는지 }
    // 미리 기억(지문 기록). 새 서버에서만 씁니다(옛 서버면 null 이고 예전처럼 열쇠 기억에 둠).
    this.pins = null;
    this.pinsVersion = 0; // 서버에 있는 지문 기록의 순서 번호
    this.pinsConfirmed = 0; // 이 기기가 서버에 올라가 있다고 확인한 순서 번호
    this.pinsDirty = false;
    this.pinKeys = new Map(); // 사용자 번호 → [공개 열쇠, 공개 서명 열쇠]: 지문과 맞는 것을 확인한 열쇠 묶음(이 기기에만 둠)
    this.peopleAt = undefined; // 이번 실행에서 구성원 열쇠를 받은 때의 서버 순번(keys_seq, undefined 면 아직 받지 않음)
    this.pinsServer = false; // 이 서버가 새 모양(people=0)으로 답한 적이 있는지(이 기기 사본에 지문 기록이 있어도 같음). 있으면 옛 모양으로 내려가지 않음
    this.pinsTooBig = false; // 지문 기록이 서버 상한을 넘어 이번 실행에서는 올리지 않음(문제 알림은 한 번만)
    this.syncHeld = false; // 서버 답을 믿을 수 없어 맞추기를 멈춘 중인지(화면 맨 위 띠, 'held' 사건으로 알림)
    this.local = null;
    this.localData = undefined;
    this.localSaved = '';
    this.asks = new Map(); // 사람에게 물은 것: id → { …, decision }
    this.approvedNow = new Set(); // 이 실행에서 쓰던 기기의 서명으로 새 열쇠를 확인한 사람과 그때 다시 건네기로 한 공간·방("공간·방|사용자|열쇠 묶음")
    this.unsure = new Map(); // 지금 열쇠를 받아들이지 않은 사람(기억과 다름, 본인인지 모름): 사용자 번호 → 서버가 준 열쇠 묶음. 묻지도 알리지도 않아요(#pin)
    this.lentLooked = new Map(); // 증거를 본 때(#lookLent): "공간·방|사용자|열쇠 묶음|그때의 열쇠 번호" → 시각
    this.myRestore = null; // 내 열쇠가 바뀐 까닭({ how }). 왜 기다리는지 알리는 데와 #lookAround 에 써요
    this.late = new Set(); // 지금 열쇠를 받았지만 만든 사람의 바뀐 열쇠를 받아들이지 않아 두고 있는 방(다른 구성원이 접속해도 열리지 않음)
    this.unopenedAt = new Map(); // 내가 만든 열쇠를 아직 못 여는 구성원이 있는 방 → 그렇게 된 때(이 기기의 시각). 서버가 이메일로 확인하지 않은 나에게만 줘요
    this.canPass = false; // 묻지 않고 지나간 것을 받아 주는 서버인지
    this.passedAt = new Map(); // 지나갔다고 알린 때: "방|사용자|열쇠 묶음" → 시각
    this.names = new Map(); // 열쇠를 본 사람의 이름(서버가 알려 준 값, 안내용): 거절한 요청 목록에 씀
    this.waiting = new Map(); // 내가 낸 열쇠 요청: "s:번호"·"r:번호" → 사람의 확인을 기다리는지
    this.asked = new Map(); // 서버에 남긴 내 열쇠 요청의 내용: "s:번호"·"r:번호" → 그때의 번호와 가진 번호. 같으면 다시 보내지 않아요
    this.lost = new Map(); // 어디에도 남아 있지 않은 열쇠 번호: "s:번호"·"r:번호" → Set(열쇠 번호). 그 번호로 잠근 글은 기다려도 열리지 않습니다.
    this.intents = new Map(); // 열쇠 기억을 아직 읽지 못한 사이에 내가 직접 넣은 사람들: "s:번호"·"r:번호" → Map(사용자 번호 → 방을 새로 만들며 넣었는지). 읽으면 기억으로 옮겨요(#takeIntents)
    this.unbased = new Map(); // 방의 열쇠 상태를 모른 채 한 초대: "공간·방|사용자" → 그때(#watchInvites)
    this.stayed = new Set(); // 끝나지 않은 초대 가운데 그 사람이 계속 있는 것을 이 실행에서 지켜본 것: "공간·방|사용자"(#watchInvites)
    this.snapAt = 0; // 지금 아는 공간·방(this.spaces·this.rooms)을 읽기 시작한 때(tick)
    this.toldAt = 0; // 서버가 열쇠가 바뀌었다고 알린 마지막 때(tick). 그 뒤의 읽기에서 본 바뀜은 연결된 채 지켜본 것이에요
    this.helloAt = 0; // 서버에 (다시) 연결된 마지막 때(tick). 그 앞은 끊겨 있어 지켜보지 못했을 수 있어요
    this.mine = new Map(); // 서버에 내 몫의 줄이 있는 번호: "s:번호"·"r:번호" → Set(열쇠 번호). 서버는 그 밖의 번호를 남에게 건네는 것을 받지 않아요(#sealFor)
    this.sent = new Map(); // 초대 요청에 실은 열쇠: "공간·방|사용자" → { version, full }. 요청이 성공한 뒤에만 건넨 것으로 적어요(afterApi)
    this.addedAt = new Map(); // 내가 직접 넣은 때(tick): "공간·방|사용자" → 수. 그 전에 시작한 읽기의 늦은 답으로 "나갔다"고 적지 않게
    this.inviteSeen = new Map(); // 이미 건네 본 초대: "공간·방|사용자" → 그때 가진 열쇠와 상대 열쇠. 같으면 다시 보내지 않아요
    this.madeInvites = new WeakMap(); // 초대 링크를 만드는 요청 → 링크에 넣을 비밀값(#makeInvite). 서버로 보내지 않고 답에만 붙여요
    this.entering = new Map(); // 링크로 들어가는 중인 곳: "공간·방" → 링크를 만든 사람이 알려 준 구성원(#openPass). 들어간 뒤 첫 맞추기에서 써요
    this.entered = new Set(); // 이 실행에서 링크로 들어온 곳
    this.returned = []; // 이번 맞추기에서, 나간 것을 본 사람이 만든 새 번호: [공간·방, 사용자, 열쇠 번호]
    this.tick = 0;
    this.inviteTries = 0;
    this.missTries = 0;
    this.laterTimer = null;
    this.laterAt = 0;
    this.brokenSeen = new Map();
    this.openSeen = new Map(); // 내 열쇠와 견줘 본 공개 줄: "방|번호" → 그 줄의 서명(#openDiffers)
    this.lookMs = lookMs;
    this.lookTimer = null;
    this.lookNew = 0; // 확인했지만 아직 저장하지 않은 사람 수
    this.lookRun = -1; // 구성원을 확인하는 중인 세대(#lookAround)
    this.joinedNow = new Map(); // 방 번호 → 방금 들어왔다고 서버가 알려 준 사람들. 다음에 맞출 때까지만 써요(#lookAround)
    this.running = null;
    this.runningGeneration = 0; // running 이 어느 세대(generation)의 맞추기인지
    this.again = false;
    this.timer = null;
    this.generation = 0; // lock 할 때마다 올립니다(잠근 뒤에 끝난 요청의 결과를 버리는 데 씀)
  }

  get unlocked() {
    return !!this.me;
  }

  /**
   * 로그인 직후: 푼 개인 열쇠와 서명 열쇠를 넣습니다. 이어서 sync() 로 공간·방 열쇠를 풉니다.
   */
  open({ userId, publicKey, privateKey, signPublicKey, signKey, serverId = '', local = null, carried = null }) {
    this.lock();
    // carried: 로그인된 기기에서 승인받아 비밀번호를 다시 정했을 때, 승인한 기기가 옮겨 준 열쇠 기억과 지문 기록(keyCarry.mjs). 첫 맞추기에서 이어 씁니다.
    this.renew = null; // 옮겨 받은 뒤 첫 맞추기: 서버가 새 열쇠를 쓰라고 했는지 봐요(옮겨 받은 가장 새 번호, keyCarry.mjs tops)
    this.carried = carried && typeof carried === 'object' && typeof carried.publicKey === 'string' ? carried : null;
    // local: 이 Mac 에 둔 열쇠 기억의 사본을 읽고 쓰는 손잡이(trustStore.mjs 의 scope). 없으면(시험, 잠가 둘 수 없는 Mac) 서버의 기억만 씁니다.
    this.local = local;
    this.localData = undefined; // 아직 읽지 않음
    if (e2ee.publicKeyOf(privateKey) !== publicKey) throw new e2ee.E2eeError('login_mismatch', 'private key does not match the server copy');
    if (!signKey || e2ee.signPublicKeyOf(signKey) !== signPublicKey) throw new e2ee.E2eeError('login_mismatch', 'sign key does not match the server copy');
    this.me = { userId, publicKey, privateKey, signPublicKey, signKey };
    this.serverId = typeof serverId === 'string' ? serverId : '';
    this.emit('changed');
  }

  /** 로그아웃·로그인 만료: 가지고 있던 열쇠를 메모리에서 지웁니다. */
  lock() {
    this.generation += 1;
    this.ahead.clear();
    for (const key of this.opened) key.fill(0);
    this.opened = [];
    clearTimeout(this.timer);
    this.timer = null;
    clearTimeout(this.laterTimer);
    this.laterTimer = null;
    this.again = false;
    for (const map of [...this.spaceKeys.values(), ...this.roomKeys.values(), ...[...this.guess.values()].flatMap((g) => [g.keys, g.refused])]) for (const key of map.values()) key.fill(0);
    this.me?.privateKey.fill(0);
    this.me?.signKey.fill(0);
    const was = !!this.me;
    this.me = null;
    this.spaceKeys.clear();
    this.roomKeys.clear();
    this.guess.clear();
    this.links.clear();
    this.spaces.clear();
    this.rooms.clear();
    this.trust = null;
    this.trustRead = null;
    this.trustVersion = 0;
    this.trustConfirmed = 0;
    this.trustDirty = false;
    this.trustBroken = false;
    this.trustProblem = null;
    this.pins = null;
    this.pinsVersion = 0;
    this.pinsConfirmed = 0;
    this.pinsDirty = false;
    this.pinKeys.clear();
    this.peopleAt = undefined;
    this.pinsServer = false;
    this.pinsTooBig = false;
    if (this.syncHeld) { this.syncHeld = false; this.emit('held', false); }
    this.local = null;
    this.localData = undefined;
    this.localSaved = '';
    this.carried = null;
    this.people = null;
    this.asks.clear();
    this.approvedNow.clear();
    this.unsure.clear();
    this.lentLooked.clear();
    this.late.clear();
    this.unopenedAt.clear();
    this.passedAt.clear();
    this.myRestore = null;
    this.waiting.clear();
    this.asked.clear();
    this.lost.clear();
    this.intents.clear();
    this.unbased.clear();
    this.looked.clear();
    this.stayed.clear();
    this.mine.clear();
    this.sent.clear();
    this.addedAt.clear();
    this.entering.clear();
    this.entered.clear();
    this.inviteSeen.clear();
    this.inviteTries = 0;
    this.missTries = 0;
    this.brokenSeen.clear();
    this.openSeen.clear();
    this.joinedNow.clear();
    clearTimeout(this.lookTimer);
    this.lookTimer = null;
    if (was) this.emit('changed');
  }

  // ---------- 2단계(글·첨부 잠그기)가 쓰는 함수

  // 이 공간·방에서 내가 아는 가장 큰 열쇠 번호(가진 것과, 받아들였다고 기억해 둔 것). 서버가 이보다 낮은 번호를 "지금 번호"라고 하면 쓰지 않습니다.
  #known(kind, id) {
    const have = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(id);
    const acc = this.trust?.acc[tkey(kind, id)] || {};
    return Math.max(0, ...(have ? have.keys() : []), ...Object.keys(acc).map(Number));
  }

  /** 이 방의 열쇠 상태: ready(지금 열쇠가 있음) · waiting(열쇠를 기다리는 중) · locked(로그인 전) */
  roomState(roomId) {
    if (!this.me) return 'locked';
    const info = this.rooms.get(roomId);
    return info && info.version > 0 && info.version >= this.#known('room', roomId) && this.#usable(roomId, info.version) ? 'ready' : 'waiting';
  }

  /**
   * 이 방의 지금 열쇠. 구성원이 빠져 바꿔야 하는 열쇠면 먼저 새 열쇠로 바꾸고(번호 +1) 그 열쇠를 돌려줍니다.
   * 아직 받지 못했으면 key_waiting 오류를 던집니다(화면은 "열쇠를 기다리는 중"으로 보여 줌).
   * 서버가 내가 아는 것보다 낮은 번호를 지금 번호라고 하면(번호 되돌리기) key_rollback 오류를 던지고 그 열쇠로 잠그지 않습니다.
   */
  async currentRoomKey(roomId) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED, 'core.content.locked');
    let info = this.rooms.get(roomId);
    if (!info || info.stale || !this.#usable(roomId, info.version)) {
      await this.sync();
      info = this.rooms.get(roomId);
    }
    if (info && info.version < this.#known('room', roomId)) throw new e2ee.E2eeError('key_rollback', ROLLBACK, 'core.keys.rollback');
    const key = info && info.version > 0 && !info.stale ? this.#usable(roomId, info.version) : null;
    if (!key) throw new e2ee.E2eeError('key_waiting', WAITING, 'core.keys.waiting');
    return { keyVersion: info.version, key };
  }

  /** 이 방의 지금 열쇠로 글을 잠급니다. 돌려주는 keyVersion 을 잠긴 글과 함께 서버에 올립니다. kind 는 글의 종류(chat, question, …)입니다. */
  async encryptForRoom(roomId, kind, text) {
    const { keyVersion, key } = await this.currentRoomKey(roomId);
    return { keyVersion, body: e2ee.encryptText(key, text, { roomId, kind, keyVersion }) };
  }

  /** 글을 올릴 때 쓴 열쇠 번호로 풉니다. 그 번호의 열쇠가 없으면 key_waiting, 내용이 바뀌었거나 다른 방의 글이면 decrypt_failed 를 던집니다. */
  decryptForRoom(roomId, kind, keyVersion, body) {
    const about = { roomId, kind, keyVersion }, guess = this.#guessed(roomId, keyVersion), key = guess?.keys.get(keyVersion);
    if (!guess) return e2ee.decryptText(this.roomKey(roomId, keyVersion), body, about);
    const now = keyVersion === guess.version;
    // 못 여는 글만 보여 물렸던 열쇠가 진짜일 수 있어, 새 글이 오면 그 열쇠로도 열어 봐요
    for (const [id, k] of [...(key ? [[guess.id, key]] : []), ...(now ? guess.refused : [])]) {
      let text;
      try { text = e2ee.decryptText(k, body, about); } catch (e) { if (e?.code === 'decrypt_failed') continue; throw e; }
      if (!now) return text;
      const first = !guess.opened.has(id);
      guess.opened.add(id);
      if (!key) { guess.id = id; guess.keys.set(keyVersion, k); }
      if (!key || (first && id === guess.id)) this.emit('changed'); // 이제 쓸 수 있어요
      else if (first) this.scheduleSync(); // 써 보는 다른 열쇠가 있으면 읽기만 하고 그대로 둬요(이 글이 가짜일 수 있음). 쓰는 열쇠는 줄을 보고 정해요(#guessFrom)
      return text;
    }
    if (!key) this.roomKey(roomId, keyVersion); // 받은 열쇠가 없을 때의 오류
    if (now) {
      if (!guess.failed && !guess.opened.has(guess.id)) this.scheduleSync(); // 끝까지 하나도 열리지 않으면 그 줄을 알려요(#admit)
      guess.failed = true;
    }
    throw new e2ee.E2eeError('key_waiting', WAITING, 'core.keys.waiting'); // 글이 아니라 열쇠가 가짜일 수 있어요: 진짜 열쇠가 오면 다시 읽게
  }

  /** 바이트(첨부 파일의 열쇠·내용 등)를 이 방의 지금 열쇠로 잠급니다. */
  async encryptBytesForRoom(roomId, kind, bytes) {
    const { keyVersion, key } = await this.currentRoomKey(roomId);
    return { keyVersion, blob: e2ee.encryptBytes(key, bytes, { roomId, kind, keyVersion }) };
  }

  decryptBytesForRoom(roomId, kind, keyVersion, blob) {
    return e2ee.decryptBytes(this.roomKey(roomId, keyVersion), blob, { roomId, kind, keyVersion });
  }

  roomKey(roomId, keyVersion) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED, 'core.content.locked');
    const key = this.roomKeys.get(roomId)?.get(keyVersion) || this.#guessed(roomId, keyVersion)?.keys.get(keyVersion);
    // 그 번호의 열쇠를 가진 사람이 아무도 없으면(혼자만 있던 방에서 비밀번호를 재설정함) 기다려도 오지 않습니다: 열 수 없는 글로 봅니다.
    if (!key && this.lost.get(tkey('room', roomId))?.has(keyVersion)) throw new e2ee.E2eeError('key_lost', LOST, 'core.keys.lost');
    if (!key) throw new e2ee.E2eeError('key_waiting', WAITING, 'core.keys.waiting');
    return key;
  }

  // 받아들인 열쇠가 없어 임시 열쇠(물린 것도)로 여는 번호인지
  #guessed(roomId, version) {
    const guess = this.guess.get(roomId);
    return (guess?.keys.has(version) || (guess?.version === version && guess.refused.size)) && !this.roomKeys.get(roomId)?.has(version) ? guess : null;
  }
  // 글을 잠글 수 있는 열쇠. 임시 열쇠는 가짜일 수 있어, 그 번호의 글을 하나라도 연 뒤에만 써요(아무도 못 여는 글을 쓰지 않게)
  #usable(roomId, version) {
    const guess = this.#guessed(roomId, version);
    return this.roomKeys.get(roomId)?.get(version) || (guess?.opened.has(guess.id) ? guess.keys.get(version) : null);
  }

  /**
   * 이 방의 열쇠를 누가 건네줄 수 있는지 알아봅니다(화면의 "열쇠를 기다리는 중" 안내에 씀).
   * 서버가 알려 준 "누가 어느 번호의 열쇠를 받았는지"를 봅니다. 열쇠 자체는 오가지 않습니다.
   *   scope   'room'(방 구성원에게서 받음)
   *   making  곧 생김: 아직 아무도 열쇠를 만들지 않았거나 바꾸는 중(구성원 누구의 앱이든 접속하면 새로 만듦), 또는 방금 받음
   *   names   지금 열쇠를 가지고 있어 건네줄 수 있는 다른 구성원의 이름. making 이 아닌데 비어 있으면 건네줄 사람이 없습니다
   *           (열쇠를 가진 사람이 방을 나갔거나 계정이 중지됨: 지난 글을 되살릴 수 없음).
   *   review  그 구성원이 화면에서 확인해야 받는지(처음 받는 열쇠). 서버가 알려 준 안내용 표시입니다.
   *   restore 비밀번호를 다시 정한 뒤면 { how: 'mail'(접속하면 저절로 열림)·'ask'(본인이 이메일로 비밀번호를 다시 정해야 함) }. 아니거나 옛 서버면 null.
   *           일부만 다시 열린 사람(서버의 'some')이면 저절로 받지 못하는 곳만 'ask' 예요
   *   later   열쇠를 받았지만 만든 사람의 바뀐 열쇠를 받아들이지 않아 두고 있을 때만 true: 누가 접속해도 열리지 않으니 이름을 주지 않아요
   *   unopenedAt 열쇠가 있는 방에서, 내가 만든 열쇠를 아직 못 여는 구성원이 있을 때만 그렇게 된 때(이 기기의 시각)
   */
  async waitingFor(roomId) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED, 'core.content.locked');
    const none = (making, more) => ({ scope: 'room', making, names: [], review: false, restore: this.#restoreFor(false), ...more });
    const ready = () => this.roomState(roomId) === 'ready' && none(true, this.unopenedAt.has(roomId) && { unopenedAt: this.unopenedAt.get(roomId) });
    if (ready()) return ready();
    await this.sync().catch(() => {});
    if (ready()) return ready();
    if (this.late.has(roomId)) return none(false, { later: true });
    const me = this.me.userId;
    const holders = (members, version) => members.filter((m) => m.userId !== me && (m.has || []).includes(version)).map((m) => m.userId);
    const info = await this.api('GET', `/api/rooms/${roomId}/keys/members`);
    // 곧 생기는 경우: 아직 열쇠가 없거나, 바꿔야 하는데 다른 사람 몫의 열쇠 줄이 하나도 없어 내 앱이 새로 만들 때.
    // 바꿔야 하는 상태여도 다른 구성원이 열쇠를 갖고 있으면 그 사람에게서 받아야 합니다(비밀번호를 재설정한 직후가 그렇습니다).
    const soon = (x) => x.version === 0 || (!!x.stale && !x.heldByOthers);
    const making = soon(info);
    const ids = new Set(holders(info.members, info.version)), review = !!this.waiting.get(tkey('room', roomId));
    return { scope: 'room', making, names: info.members.filter((m) => ids.has(m.userId)).map((m) => m.name), review, restore: this.#restoreFor(review) };
  }
  /** 이 방의 안내가 달라졌는지 견줄 짧은 글. 화면은 이것이 바뀔 때만 waitingFor 를 다시 불러요. 알릴 것이 없으면 '' */
  keyNote(roomId) {
    const at = this.unopenedAt.get(roomId), review = !!this.waiting.get(tkey('room', roomId));
    if (this.roomState(roomId) === 'ready') return at ? `unopened:${at}` : '';
    return `wait:${this.late.has(roomId) ? 1 : 0}:${review ? 1 : 0}:${this.#restoreFor(review)?.how || ''}`;
  }
  #restoreFor(review) {
    return this.myRestore?.how === 'some' ? (review ? { how: 'ask' } : null) : this.myRestore;
  }

  // ---------- 사람의 확인

  /** 아직 답하지 않은 확인 요청들(화면이 다시 열렸을 때 보여 줌). */
  pendingAsks() {
    return [...this.asks.values()].filter((a) => !a.decision).map((a) => this.#askView(a));
  }

  /** 내 열쇠 묶음의 지문(설정 화면에 보여 줌. 다른 구성원이 확인 창에 뜬 값과 견줍니다). */
  myFingerprint() {
    return this.me ? e2ee.bundleFingerprint(this.me.publicKey, this.me.signPublicKey) : '';
  }

  /** 글(문자열)에 내 서명 열쇠로 서명합니다(글을 지울 때 씀). */
  sign(text) {
    if (!this.me) throw new e2ee.E2eeError('locked', LOCKED, 'core.content.locked');
    return e2ee.sign(this.me.signKey, text);
  }

  /**
   * 그 사람이 지금 쓰는(내가 기억해 둔) 서명 열쇠의 서명인지. 열쇠가 바뀌어 아직 받아들이지 않은 사람의 서명은 맞지 않는 것으로 봅니다.
   */
  signedByCurrent(userId, text, sig) {
    if (!this.me) return false;
    if (userId === this.me.userId) return e2ee.verify(this.me.signPublicKey, text, sig);
    const u = this.trust?.users[userId];
    const key = u ? u.cur[1] : this.#pinnedKey(userId)?.[1];
    return !!key && e2ee.verify(key, text, sig);
  }

  rememberedSigningKey(userId) {
    if (!this.me || userId === this.me.userId) return null;
    return this.trust?.users[userId]?.cur[1] || this.#pinnedKey(userId)?.[1] || null;
  }

  // 미리 기억한 사람의 열쇠 묶음 가운데, 지금 지문 기록의 지문과 맞는 것(이 기기에 둔 것). 없거나 맞지 않으면 null.
  #pinnedKey(userId) {
    const k = this.pinKeys.get(userId);
    const fp = this.pins?.fp[userId];
    return k && fp && pinOf({ publicKey: k[0], signPublicKey: k[1] }) === fp ? k : null;
  }

  /**
   * 확인 요청에 답합니다. 'grant' 는 건네주기(그 사람의 새 열쇠를 기억함), 'deny' 는 거절(같은 열쇠로는 다시 묻지 않음)입니다.
   * 답한 뒤 열쇠를 다시 맞춥니다. 건네주기는 그때 이뤄집니다.
   */
  answer(id, decision) {
    const ask = this.asks.get(id);
    if (!ask || !this.me || !['grant', 'deny'].includes(decision)) return false;
    ask.decision = decision;
    ask.decidedAt = Date.now();
    // 승인은 지금까지의 번호에만 씁니다. 건네지 못하고 남아 있는 사이에 생긴 번호(그사이 누가 나갔을 수 있음)는 다시 묻습니다(#grant).
    ask.upTo = Math.max(0, ...((ask.kind === 'space' ? this.spaceKeys : this.roomKeys).get(ask.targetId)?.keys() || []));
    if (decision === 'deny') {
      this.trust.denied[id] = 1;
      this.trustDirty = true;
    }
    this.#saveLocal();
    this.sync().catch(() => {});
    return true;
  }

  /**
   * 거절한 확인 요청들(설정 › 계정의 "거절한 요청"). 거절은 열쇠 기억에 번호로만 남으므로, 이름은 이번 실행에 본 값으로 채웁니다.
   * @returns {Array<{ id, type, kind, targetId, userId, name, targetName }>}
   */
  deniedAsks() {
    if (!this.me || !this.trust) return [];
    return Object.keys(this.trust.denied).map((id) => {
      const [type, kind, targetId, userId] = id.split(':');
      const ask = this.asks.get(id);
      const uid = Number(userId);
      return { id, type, kind: kind || null, targetId: Number(targetId) || null, userId: uid, name: ask?.name || this.names.get(uid) || '', targetName: ask?.targetName || '' };
    }).filter((d) => d.type === 'grant' && Number.isSafeInteger(d.userId)); // 'trust': 옛 앱이 다시 들어온 사람에게 남긴 거절. 이제 묻지 않아 거둘 것도 없어요
  }

  /**
   * 거절을 거둡니다: 그 요청의 거절 기록만 지웁니다. 건넬지·받아들일지 정하는 규칙(지문 확인, 승인이 필요한 경우)은 그대로라,
   * 다음에 열쇠를 맞출 때 같은 요청이 남아 있으면 다시 사람에게 묻습니다.
   */
  undeny(id) {
    if (!this.me || !this.trust?.denied[id]) return false;
    delete this.trust.denied[id];
    this.asks.delete(id);
    this.trustDirty = true;
    this.#saveLocal();
    return true;
  }

  /** "나중에": 물음을 거둡니다. 요청이 남아 있으면 다음에 맞출 때 다시 묻습니다('ask' 이벤트가 다시 옴). */
  postpone(id) {
    const ask = this.asks.get(id);
    if (ask && !ask.decision) this.asks.delete(id);
  }

  /** 서버에 맡겨 둔 열쇠 기억이 풀리지 않을 때, 사람이 새로 만들기로 했습니다. 빈 기억으로 시작해 서버의 것을 덮어씁니다. */
  resetTrust() {
    if (!this.me || !this.trustBroken) return false;
    // 이 Mac 에 둔 기억이 있으면 그것으로 이어 갑니다(서버의 값으로 덮지 않음). 없을 때만 빈 기억에서 시작합니다.
    this.trust = this.trustProblem?.local && this.localData ? normalTrust(this.localData.trust) : emptyTrust();
    // 사람이 지금 서버의 순서 번호에서 이어 가기로 했습니다. 올리기가 실패한 채 로그아웃해도 다음 로그인에서 같은 것을 다시 묻지 않게 이 번호로 내립니다.
    this.trustConfirmed = this.trustVersion;
    this.trustProblem = null;
    this.trustBroken = false;
    this.trustDirty = true;
    this.sync().catch(() => {});
    return true;
  }

  #askView(a) {
    // fingerprint: 요청한 사람이 지금 내놓은 열쇠 묶음의 지문(본인의 설정 화면에 보이는 값과 전화·대면으로 견줌)
    // others: 승인하면 다시 묻지 않고 건네게 되는 다른 공간·방의 수(내가 전에 그 사람에게 건넸거나 확인했던 번호까지만)
    // otherTargets: 그 공간·방들({ kind, targetId }). 확인 창이 이름을 함께 보여 주는 데 씁니다(이름은 방 서버가 알려 주는 값이라 창을 띄우는 쪽이 읽음).
    const otherTargets = Object.keys(this.trust?.holders || {}).filter((tk) => tk !== tkey(a.kind, a.targetId) && this.#holderUpTo(tk, a.userId) > 0)
      .map((tk) => ({ kind: tk.startsWith('s:') ? 'space' : 'room', targetId: Number(tk.slice(2)) })).filter((t) => Number.isSafeInteger(t.targetId));
    return {
      id: a.id, type: a.type, reason: a.reason, ...(a.isDefault ? { isDefault: true } : {}), userId: a.userId, name: a.name || '', email: a.email || '', kind: a.kind || null, targetId: a.targetId || null, targetName: a.targetName || '',
      fingerprint: e2ee.bundleFingerprint(a.bundle.publicKey, a.bundle.signPublicKey), others: otherTargets.length, otherTargets,
    };
  }

  #ask(item) {
    const id = askId(item);
    if (this.trust.denied[id]) return null;
    let ask = this.asks.get(id);
    // 오래전에 누른 승인은 쓰지 않고 다시 묻습니다(그사이 사정이 달라졌을 수 있음).
    if (ask?.decision === 'grant' && Date.now() - ask.decidedAt > APPROVAL_MS) { this.asks.delete(id); ask = null; }
    if (!ask) {
      ask = { ...item, id, decision: null };
      this.asks.set(id, ask);
      this.emit('ask', this.#askView(ask));
    }
    return ask;
  }

  // ---------- 다른 사람의 열쇠 기억하기(처음 본 값을 믿음)

  // 서버가 준 그 사람의 열쇠 묶음을 기억과 견줍니다: 'same'(기억과 같음) · 'new'(처음 봐서 지금 기억함) · 'changed'(기억과 다름)
  // · 'ask'(본인인지 모르는 채 로그인해 있음: 기억하지 않아요. 전에 기억해 둔 열쇠와 같아도 그래요) · 'bad'(쓸 수 없는 열쇠).
  // 'same'·'new' 에게만 열쇠를 건네요. 'changed'·'ask' 는 묻지도 알리지도 않고 둡니다(소유자 결정 D-20: 남이 비밀번호를 다시 정한 것은 알리지 않음).
  // keep: 직접 주고받는 사람이면 true(열쇠 기억에 둠). 미리 기억(구성원 열쇠 받기·새 열쇠를 잠글 구성원 고르기)이면 false 로, 지문 기록에만 둡니다.
  // 지문 기록이 있는 사람을 직접 주고받게 되면(keep) 지문과 맞을 때만 열쇠 기억으로 옮깁니다. 옛 서버(pins 없음)면 keep 과 상관없이 열쇠 기억에 둡니다.
  #pin(userId, bundle, keep = true) {
    if (!isBundle(bundle)) return 'bad';
    if (bundle.name) this.names.set(userId, String(bundle.name).slice(0, 120));
    const restore = restoreOf(bundle);
    if (userId === this.me.userId) return bundle.publicKey === this.me.publicKey && bundle.signPublicKey === this.me.signPublicKey ? 'same' : 'bad';
    if (restore === 'ask') { this.unsure.set(userId, bundle); return 'ask'; }
    this.unsure.delete(userId);
    const u = this.trust.users[userId];
    const cur = [bundle.publicKey, bundle.signPublicKey];
    if (!u) {
      const fp = this.pins?.fp[userId];
      const mine = this.pins ? pinOf(bundle) : '';
      if (!fp || fp === mine) {
        if (keep || !this.pins) {
          this.trust.users[userId] = { cur, old: [] };
          this.trustDirty = true;
        } else if (!fp) {
          this.pins.fp[userId] = mine;
          this.pinsDirty = true;
        }
        if (this.pins) this.pinKeys.set(userId, cur);
        return fp ? 'same' : 'new';
      }
      // 지문과 다름: 재설정 증거가 있으면 기억한 지문과 맞는 바로 앞 열쇠(이 기기에 둔 것, 또는 서버가 준 앞 열쇠 묶음을 지문과 견줘 확인한 것)의
      // 서명으로 확인합니다. 확인되면 열쇠 기억으로 옮겨 예전처럼 받아들입니다(앞 열쇠는 "전에 믿던 열쇠"로 남음).
      const before = bundle.replacementPrevious;
      const prev = this.#pinnedKey(userId) || (isBundle(before) && pinOf(before) === fp ? [before.publicKey, before.signPublicKey] : null);
      if (prev && this.#replacedBy(userId, bundle, prev[1])) {
        this.trust.users[userId] = { cur: [prev[0], prev[1]], old: [] };
        this.#approveKey(userId, bundle);
        return 'same';
      }
      if (restore === 'mail') {
        if (prev) this.trust.users[userId] = { cur: [prev[0], prev[1]], old: [] };
        return this.#restoredKey(userId, bundle);
      }
      return this.#changedKey(userId, bundle);
    }
    if (u.cur[0] === bundle.publicKey && u.cur[1] === bundle.signPublicKey) {
      // 열쇠 기억에 든 사람의 지문이 옛 값이면(다른 기기가 바뀐 열쇠를 받아들였고, 이 기기의 지문이 합칠 때 이김) 열쇠 기억에 맞춰요.
      const fp = this.pins?.fp[userId];
      if (fp && fp !== pinOf(bundle)) {
        this.pins.fp[userId] = pinOf(bundle);
        this.pinKeys.set(userId, [bundle.publicKey, bundle.signPublicKey]);
        this.pinsDirty = true;
      }
      return 'same';
    }
    if (this.#replacedBy(userId, bundle, u.cur[1])) {
      this.#approveKey(userId, bundle);
      return 'same';
    }
    if (restore === 'mail') return this.#restoredKey(userId, bundle);
    return this.#changedKey(userId, bundle);
  }

  // 재설정 증거: 그 사람의 예전 서명 열쇠(oldSign)로 새 열쇠 묶음에 서명했는지.
  // 만료는 서버가 교체를 접수할 때 확인합니다. 이후 같은 계정의 해당 두 공개 값에 대한 기존 기기의 서명을 계속 확인할 수 있습니다.
  #replacedBy(userId, bundle, oldSign) {
    const proof = bundle.replacementProof;
    return !!(this.serverId && proof && proof.serverId === this.serverId && proof.userId === userId &&
        proof.publicKey === bundle.publicKey && proof.signPublicKey === bundle.signPublicKey &&
        typeof proof.expiresAt === 'string' && Number.isFinite(Date.parse(proof.expiresAt)) &&
        e2ee.verify(oldSign, e2ee.replacementProofText(proof), proof.signature));
  }

  // 이메일로 본인을 확인하고 다시 들어온 사람(소유자 결정 D-17): 기억과 달라도 묻지도 알리지도 않고 받아들입니다. 어느 공간·방의 열쇠를 다시 건넬지는 요청마다 서버의 표시(restoreHere)를 보고 정합니다(#grant).
  #restoredKey(userId, bundle) {
    this.#approveKey(userId, bundle, false);
    return 'same';
  }

  // 이메일로 확인했고, 열쇠가 바뀌기 전부터 계속 여기에 있던 사람이라 묻지 않고 다시 건네도 되는지. who: 서버가 준 요청이나 구성원 한 줄(restore·restoreHere 가 붙음).
  // 내가 그 사람이 나간 것을 본 뒤 다시 확인하거나 직접 다시 넣은 적이 없으면(left) 서버가 계속 있었다고 해도 아니에요.
  #restoredHere(tk, who) {
    const left = this.trust.left[tk] || {};
    return who.restoreHere === true && restoreOf(who) === 'mail' && !(left[who.userId] > (left[`back:${who.userId}`] || 0) && !this.#holderUpTo(tk, who.userId));
  }

  // 기억과 다른 열쇠: 받아들이지 않고 둡니다. 본인이 이메일로 비밀번호를 다시 정하거나 쓰던 기기에서 승인하면 그때 받아들여요.
  #changedKey(userId, bundle) {
    this.unsure.set(userId, bundle);
    return 'changed';
  }

  // 내가 열쇠를 가진 공간·방의 구성원 모두의 열쇠 묶음을 기억해 둡니다(옛 서버가 /api/keys 의 people 로 줌. 새 서버는 #refreshPeople). 나중에 누가 비밀번호를 재설정해
  // 열쇠가 바뀌면, 그 사람과 열쇠를 직접 주고받은 적이 없는 구성원의 앱도 바뀐 것을 알아봅니다(처음 보는 사람으로 여기지 않음).
  #pinAll(members, people) {
    for (const id of members) {
      const b = people[id];
      if (id !== this.me.userId && b && typeof b === 'object') this.#pin(id, bundleOf(b));
    }
  }

  // 확인된 새 열쇠를 기억합니다. 예전 열쇠는 "전에 믿던 열쇠"로 남겨, 그 열쇠로 서명된 지난 열쇠 줄을 계속 확인할 수 있게 합니다.
  // regrant: 내가 전에 건넸던 공간·방에 다시 건네도 되는 것으로 적을지(그 사람의 쓰던 기기가 확인했거나, 내가 승인한 때).
  #approveKey(userId, bundle, regrant = true) {
    const u = this.trust.users[userId];
    const cur = [bundle.publicKey, bundle.signPublicKey];
    if (!u) this.trust.users[userId] = { cur, old: [] };
    else if (u.cur[0] !== cur[0] || u.cur[1] !== cur[1]) {
      // 예전 서명 열쇠는 "바뀌기 전에 올라온 번호"를 확인하는 데만 씁니다: 지금 공간·방마다의 열쇠 번호를 함께 적어 두고, 그 뒤 번호에는 받아 주지 않습니다
      // (새어 나간 예전 서명 열쇠로 새 열쇠를 건넬 수 없게).
      const until = {};
      for (const [id, sp] of this.spaces) if (isVersion(sp.version)) until[tkey('space', id)] = sp.version;
      for (const [id, r] of this.rooms) if (isVersion(r.version)) until[tkey('room', id)] = r.version;
      this.trust.users[userId] = { cur, old: [[u.cur[0], u.cur[1], until], ...u.old].slice(0, 20) };
    }
    this.unsure.delete(userId);
    this.trustDirty = true;
    for (const map of Object.values(this.trust.left)) this.#dropLent(map, userId, bundle); // 이제 이 사람의 새 열쇠를 믿으므로 다른 사람의 증거가 필요 없어요
    if (this.pins?.fp[userId]) {
      // 지문 기록도 새 열쇠로 맞춥니다(다른 기기가 미리 기억으로 견줄 때 같은 값).
      this.pins.fp[userId] = pinOf(bundle);
      this.pinKeys.set(userId, cur);
      this.pinsDirty = true;
    }
    if (!regrant) return;
    // 이 사람의 새 열쇠가 본인의 것으로 확인됐습니다. 내가 전에 열쇠를 건넸거나 확인했던 공간·방(그리고 지금도 그 사람이 구성원인 곳)은
    // 지금 번호까지 건네도 되는 것으로 적어 둡니다. 재설정 때문에 그사이 새 번호로 바뀐 열쇠를 방마다 다시 묻지 않게 하려는 것이고,
    // 확인 창에 "전에 건넸던 다른 공간·방 N개의 열쇠도 다시 건네요"라고 알립니다. 내가 건넨 적 없는 공간·방은 그대로 따로 묻습니다.
    for (const [tk, map] of Object.entries(this.trust.holders)) {
      if (!(this.#holderUpTo(tk, userId) > 0)) continue;
      const id = Number(tk.slice(2));
      const info = (tk.startsWith('s:') ? this.spaces : this.rooms).get(id);
      if (info && isVersion(info.version) && info.members?.has(userId) && info.version > map[userId]) map[userId] = info.version;
      // 재설정한 사람은 서버에 줄이 하나도 없습니다. 사람이 방금 확인한 이 열쇠 묶음에 한해, 줄이 없어도 전에 건넸던 곳에 다시 건넵니다(#grant. 이 실행 동안만).
      this.approvedNow.add(`${tk}|${userId}|${bundleId({ publicKey: cur[0], signPublicKey: cur[1] })}`);
    }
  }

  // 그 사람의 서명인지: 지금 기억하는 서명 열쇠로 확인합니다. 전에 믿던 서명 열쇠는 그 열쇠가 바뀌기 전의 번호(tk 의 version 이 그때 번호 이하)에만 씁니다.
  #signedBy(userId, text, sig, tk, version) {
    if (userId === this.me.userId) return this.#verify(this.me.signPublicKey, text, sig);
    const u = this.trust.users[userId];
    if (!u) {
      // 미리 기억만 한 사람: 지문과 맞는 열쇠 묶음(이 기기에 둔 것)으로만 확인합니다(예전엔 같은 값이 열쇠 기억에 있었음).
      const k = this.#pinnedKey(userId);
      return !!k && this.#verify(k[1], text, sig);
    }
    if (this.#verify(u.cur[1], text, sig)) return true;
    return u.old.some((k) => version <= (k[2]?.[tk] || 0) && this.#verify(k[1], text, sig));
  }

  async #bundleOf(userId) {
    try {
      const { users } = await this.api('GET', `/api/keys/users?ids=${userId}`);
      const u = (Array.isArray(users) ? users : []).find((x) => x?.id === userId);
      return u ? bundleOf(u) : null;
    } catch {
      return null;
    }
  }

  // 내가 이 사람을 이 공간·방의 열쇠를 가진 사람으로 확인한 가장 큰 번호(건넸거나, 그 사람이 건넨 열쇠가 내 열쇠와 이어졌을 때). 없으면 0.
  // 그 사람이 구성원 목록에서 빠진 것을 본 뒤에는(left) 그때까지의 확인을 쓰지 않습니다: 나간 사람을 서버가 다시 구성원으로 끼워도
  // 예전 확인만으로 열쇠가 저절로 가지 않고, 그 사람이 나가기 전에 서명한 줄도 남의 증거가 되지 못합니다. 다시 초대받으면 그 뒤의 번호로 새로 확인됩니다.
  // 내가 마지막으로 본 나감 뒤에 내가 직접 다시 넣은 사람('back' 칸이 left 이상)은 같은 번호까지의 확인도 씁니다: 열쇠를 바꾸기 전에 다시 넣으면 건넨 번호가 나간 번호와 같아요.
  // 그 사람이 또 나간 것을 보면 left 가 back 보다 커져(#noteLeft) 다시 쓰지 않습니다.
  #holderUpTo(tk, userId) {
    const v = this.trust.holders[tk]?.[userId] || 0, left = this.#leftAt(tk, userId);
    return v > left || (left && this.trust.left[tk][`back:${userId}`] >= left) ? v : 0;
  }

  // 구성원 목록에서 빠진 사람을 적어 둡니다(열쇠를 맞출 때마다, 내가 열쇠를 가진 공간·방마다). members: 서버가 알려 준 지금 구성원(중지된 계정 포함)
  // 적는 것은 그 사람이 빠지기 전에 받았을 수 있는 가장 큰 번호: 열쇠를 아직 바꾸지 않았으면(stale) 지금 번호, 이미 바꿨으면 지금 번호는 그 사람 없이 만든 것이라 하나 앞입니다.
  // 그 번호까지의 줄은 서버가 백업에서 되살린 것일 수 있어 증거로 쓰지 않고, 그 뒤 번호의 줄은 빠진 뒤에 누가 다시 건넨 것이라 증거가 됩니다.
  // before: 바로 앞에 맞췄을 때의 이 공간·방(이번 실행). 열쇠를 주고받은 적이 없어도 그때 함께 있던 사람이 빠졌으면 적습니다. since: 이 읽기를 시작한 때(tick)
  #noteLeft(tk, members, { version, stale }, before, since) {
    const map = { ...this.trust.holders[tk] };
    for (const [key, v] of Object.entries(this.trust.left[tk] || {})) {
      const id = /^lent:(\d+):/.exec(key)?.[1];
      if (id) map[id] = Math.max(map[id] || 0, v);
    }
    if (before) for (const id of before.members) if (!members.has(id) && id !== this.me.userId) map[id] = Math.max(map[id] || 0, before.version || 0);
    const now = isVersion(version) ? version : 0;
    for (const [id, held] of Object.entries(map)) {
      if (members.has(Number(id)) || this.addedAt.get(`${tk}|${id}`) > since) continue;
      const left = (this.trust.left[tk] = this.trust.left[tk] || {}), back = left[`back:${id}`] || 0;
      this.#dropLent(left, id);
      // out: 나간 그때까지 가진 것으로 아는 번호. 아래 칸은 나가 있는 동안 번호가 바뀌면 함께 커져서, 나간 뒤에 만든 새 링크와 견줄 때(#meetEntered)는 이것을 써요
      if ((!left[id] || held > left[id] || before?.members.has(Number(id))) && held > (left[`out:${id}`] || 0)) { left[`out:${id}`] = held; this.trustDirty = true; }
      const at = Math.min(MAX_VERSION, Math.max(held, stale ? now : now - 1, back ? back + 1 : 0)); // 상한을 넘기면 다시 읽을 때 버려져 나간 표시가 사라져요
      if ((left[id] || 0) >= at) continue;
      left[id] = at;
      this.trustDirty = true;
    }
    // 건네기 전에 나간 사람의 초대는 여기서 바로 끝냅니다. 새 번호를 만들기(#newRoomKey) 전이어야, 그사이 서버가 다시 끼워 넣어도 이 초대로 새 번호가 가지 않아요.
    for (const id of this.#invitedIn(tk, true)) if (!members.has(id) && !(this.addedAt.get(`${tk}|${id}`) > since)) this.#closeInvite(tk, id);
    this.#watchInvites(tk, members, { version, stale }, before);
  }
  #leftAt(tk, userId) {
    return this.trust.left[tk]?.[userId] || 0;
  }

  // 직접 초대했지만(사람이 한 행위) 열쇠를 다 싣지 못한 사람: 적어 두었다가 다음에 맞출 때 묻지 않고 건넵니다. 앱을 껐다 켜도, 내 다른 기기에서도 이어집니다.
  // at: 초대할 때의 열쇠 상태(stateNo). 모르면 0(곧 처음 보는 상태로 정함)
  #openInvite(tk, userId, at) {
    const left = (this.trust.left[tk] = this.trust.left[tk] || {}), n = left[`in:${userId}`] || 0;
    this.stayed.add(`${tk}|${userId}`);
    if (!at) { this.unbased.set(`${tk}|${userId}`, Date.now()); delete left[`iv:${userId}`]; }
    else if (at > (left[`iv:${userId}`] || 0)) { left[`iv:${userId}`] = at; this.trustDirty = true; }
    if (n % 2 || n + 2 > MAX_VERSION) return;
    left[`in:${userId}`] = n + 1;
    this.inviteSeen.delete(`${tk}|${userId}`);
    this.inviteTries = 0;
    this.trustDirty = true;
  }
  #closeInvite(tk, userId) {
    const left = this.trust.left[tk], n = left?.[`in:${userId}`] || 0;
    if (!(n % 2)) return;
    left[`in:${userId}`] = n + 1;
    delete left[`iv:${userId}`];
    this.trustDirty = true;
  }
  // 아직 건네야 하는 초대. all 이 아니면 그 사람이 계속 있던 것을 내 앱이 지켜본 것만(#watchInvites). 나머지는 서버 말로만 구성원이라, 요청하면 사람에게 물어요.
  #invitedIn(tk, all = false) {
    const left = this.trust.left[tk] || {}, now = stateNo((tk.startsWith('s:') ? this.spaces : this.rooms).get(Number(tk.slice(2))));
    return new Set(Object.entries(left).filter(([k, v]) => v % 2 && INVITED_RE.test(k)).map(([k]) => Number(INVITED_RE.exec(k)[1]))
      .filter((id) => all || (now > 0 && left[`iv:${id}`] === now && (now % 2 === 1 || this.stayed.has(`${tk}|${id}`)) && !(left[id] > (left[`back:${id}`] || 0)))));
  }
  // 끝나지 않은 초대마다, 초대한 뒤로 그 사람이 계속 있었는지 봅니다. 초대는 "그 사람을 넣었다"는 것만 말해 주고, 구성원 목록은 서버 말이에요: 내 앱이 보지 못한 사이에 그 사람이
  // 내보내지고 서버 DB 에 구성원 줄만 되살아나도 목록은 같아요. 누가 나가면 열쇠 상태가 커지므로, 상태가 그대로면 이어 가고 커졌으면 아래일 때만 이어 갑니다('iv' 를 지금 상태로 올림).
  //   · 이 실행에서 앞뒤로 본 두 목록에 모두 있고(before), 그사이 연결이 끊기지 않은 채 서버가 알려 줘서 다시 읽은 것
  //   · 또는 상태가 커진 만큼 다른 사람이 나간 것을 두 목록에서 본 것
  // "바꿔야 함"인 동안에는 누가 또 나가도 상태가 그대로라, 이 실행에서 지켜본 초대만 이어 갑니다(stayed).
  // 지금 상태가 적어 둔 것보다 작으면(서버가 초대할 때 번호를 부풀렸거나 지금 되돌림) 쓰지 않습니다: 부풀린 값은 그 뒤의 나감을 가려요.
  // 앱이 꺼져 있던 사이에 커졌으면 이어 가지 않습니다(새는 것보다 한 번 묻는 쪽). 올리지 않은 칸은 다시 유효해지지 않고, 내가 다시 초대하면 새로 정해집니다.
  #watchInvites(tk, members, info, before) {
    const open = this.#invitedIn(tk, true), now = stateNo(info);
    if (!open.size || !now) return;
    const left = this.trust.left[tk], was = stateNo(before), gap = this.helloAt > this.snapAt, told = !gap && this.toldAt > this.snapAt;
    for (const id of open) {
      const who = `${tk}|${id}`, at = left[`iv:${id}`] || 0;
      if (!members.has(id)) continue;
      let ok = at === now && now % 2 === 1; // 홀수: "바꿔야 함"이 아님(+1 때문에 뒤집힘). 바꿔야 하는 동안에는 또 나가도 상태가 그대로라, 지켜본 것이 있어야 해요
      if (!at) ok = Date.now() - (this.unbased.get(who) ?? -FIRST_LOOK_MS) < FIRST_LOOK_MS;
      else if (!ok && before && at >= was && at < now && (before.members.has(id) || this.addedAt.has(who))) {
        const gone = [...before.members].filter((x) => x !== id && !members.has(x)).length;
        const steps = Math.floor(now / 2) - Math.floor(at / 2) + (gap && at % 2 === 0 ? 1 : 0); // "바꿔야 함"이 된 횟수
        ok = told || steps <= gone;
      }
      this.unbased.delete(who);
      if (ok) this.stayed.add(who); else this.stayed.delete(who);
      if (ok && at < now) { left[`iv:${id}`] = now; this.trustDirty = true; }
    }
  }
  // 이 공간·방에서 그 사람에게 했던 거절을 거둡니다(그 뒤에 내가 직접 초대했으므로).
  #forgetDenied(tk, userId) {
    const head = `grant:${tk.startsWith('s:') ? 'space' : 'room'}:${tk.slice(2)}:${userId}:`;
    for (const id of Object.keys(this.trust.denied)) if (id.startsWith(head)) { delete this.trust.denied[id]; this.asks.delete(id); this.trustDirty = true; }
  }

  // 열쇠가 바뀐 사람(who: 번호와 지금 열쇠 묶음)에게 내가 믿는 구성원이 그 열쇠로 건넨 것을 확인했습니다. 건네준 구성원이 나간 뒤에도 서로 끊기지 않게
  // 그 공간·방에만 적어 둡니다. 서명에는 공개 열쇠만 묶여 있어서, 서명 열쇠는 처음 확인한 것을 함께 적고 그 뒤로 다른 값이 오면 받지 않습니다.
  #noteLent(tk, who, version) {
    const [head, sign] = lentId(who.userId, who), left = (this.trust.left[tk] = this.trust.left[tk] || {});
    if (Object.keys(left).some((k) => k.startsWith(head) && k !== head + sign) || (left[head + sign] || 0) >= version) return;
    left[head + sign] = version;
    this.trustDirty = true;
  }
  // 적어 둔 번호(없거나, 그 사람이 나간 것을 본 뒤이거나, 서명 열쇠가 둘로 갈리면 0)
  #lentNoted(tk, who) {
    const [head, sign] = lentId(who.userId, who), left = this.trust.left[tk] || {}, v = left[head + sign] || 0;
    return v > (left[who.userId] || 0) && !Object.keys(left).some((k) => k.startsWith(head) && k !== head + sign) ? v : 0;
  }
  // bundle: 그 사람의 새 열쇠로 받아들인 묶음(있으면). 그때까지 증거로만 쓰던 다른 열쇠는 "새것으로 바꾼 옛 열쇠"로 남깁니다('gone:번호:공개 열쇠:'. 이 앱이 그 사람의 열쇠로
  // 받아들인 적이 없어 old 에는 없음). 본인이 확인한 뒤에 서버가 대신 들어왔던 사람의 열쇠로 되돌려도 다시 쓰지 않게(#refused).
  #dropLent(left, userId, bundle = null) {
    for (const k of Object.keys(left)) if (k.startsWith(`lent:${userId}:`)) {
      if (bundle && !k.startsWith(lentId(userId, bundle)[0])) left[k.replace(/^lent(:.*:).*$/, 'gone$1')] = 1;
      delete left[k];
      this.trustDirty = true;
    }
  }
  // 다른 구성원의 증거가 있어도 쓰지 않는 사람: 내가 여기의 열쇠를 건네지 않기로 했거나, 그 사람이 전에 쓰다가 새것으로 바꾼 열쇠임(서버가 잃어버린 기기의
  // 옛 열쇠와 그때의 줄로 되돌려도 새 열쇠를 주거나 받지 않게)
  #refused(kind, targetId, who) {
    return !!this.trust.denied[`grant:${kind}:${targetId}:${who.userId}:${bundleId(who)}`] || !!this.trust.users[who.userId]?.old.some((o) => o[0] === who.publicKey)
      || Object.values(this.trust.left).some((m) => m[goneId(who.userId, who)]);
  }

  #noteHolder(tk, userId, version) {
    if (userId === this.me.userId || !isVersion(version) || (this.trust.holders[tk]?.[userId] || 0) >= version) return;
    (this.trust.holders[tk] = this.trust.holders[tk] || {})[userId] = version;
    this.trustDirty = true;
  }

  // ---------- 오래 걸리는 계산을 나눠 하기
  // 서명 확인·풀기·잠그기는 순수 JS 라 하나에 1~2ms 예요. 채널이나 구성원이 많으면 모두 이어서 할 때 앱이 0.2~1초 멈춰, 사이사이 쉬어요. 규칙은 달라지지 않습니다:
  // 쉬는 동안에는 답이 정해져 있는 계산만 하고(#prepare·#whenKnown), 무엇을 믿고 받을지는 그 답을 가지고 예전처럼 쉬지 않고 한 번에 정해요. 서버의 답이 그만큼 늦게 온 것과 같습니다.
  // 쉬고 난 뒤에는 계정이 바뀌었는지(generation)부터 봐요.

  async #rest() {
    if (performance.now() - this.restedAt < this.sliceMs) return;
    await breathe();
    this.restedAt = performance.now();
  }

  // 할 일을 하나씩, 쉬어 가며 합니다. 그사이 로그아웃했거나 계정이 바뀌었으면 false
  async #each(jobs) {
    const generation = this.generation;
    for (const job of jobs) {
      await this.#rest();
      if (generation !== this.generation || !this.me) return false;
      job();
    }
    return true;
  }

  // e2ee.verify 와 같아요. 미리 해 둔 답이 있으면 그것을 씁니다. 서명 열쇠와 서명은 길이가 정해져 있어 셋을 이어도 헷갈리지 않아요.
  #verify(signPublicKey, text, sig) {
    if (typeof signPublicKey !== 'string' || typeof sig !== 'string' || signPublicKey.length !== 43 || sig.length !== 86) return e2ee.verify(signPublicKey, text, sig);
    const id = signPublicKey + sig + text, known = this.asking?.known.get(id) ?? this.ahead.get(id);
    if (known !== undefined) return known;
    if (!this.asking) return e2ee.verify(signPublicKey, text, sig);
    this.asking.need.set(id, [signPublicKey, text, sig]);
    this.asking.asked += 1;
    return false;
  }

  // fn 이 묻는 서명 확인을 쉬어 가며 미리 해 두고, 모두 안 뒤에 fn 을 한 번에 돌린 답을 돌려줍니다. 모르는 서명은 맞지 않는 것으로 치고 fn 을 돌려 무엇을 묻는지 모아요.
  // 그래서 fn 은 다시 돌려도 되고, 맞는 서명이 늘면 답이 넓어지기만 하는 것이어야 해요. 그사이 계정이 바뀌었으면 undefined
  async #whenKnown(fn) {
    const known = new Map();
    for (;;) {
      const asking = this.asking = { known, need: new Map(), asked: 0 };
      let out;
      try { out = fn(); } finally { this.asking = null; }
      if (!asking.need.size) return out;
      if (!(await this.#each([...asking.need].map(([id, x]) => () => known.set(id, e2ee.verify(...x)))))) return undefined;
    }
  }

  // ---------- 서버와 맞추기

  /** 서버가 열쇠가 바뀌었다고 알렸을 때: 조금 기다렸다가(여러 앱이 한꺼번에 몰리지 않게) 다시 맞춥니다. */
  scheduleSync() {
    if (!this.me || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.sync().catch(() => {}); // 실패하면 sync 가 스스로 다시 할 때를 잡아요
    }, this.delayMs + Math.random() * this.jitterMs);
    this.timer.unref?.();
  }

  // 알림이 없어도 이만큼 뒤에 다시 맞춥니다(만든 사람을 기다리는 새 방, 아직 건네지 못한 초대). 더 이른 것이 있으면 그것만 둡니다.
  #syncLater(ms) {
    if (!this.me || (this.laterTimer && this.laterAt <= Date.now() + ms)) return;
    clearTimeout(this.laterTimer);
    this.laterAt = Date.now() + ms;
    this.laterTimer = setTimeout(() => { this.laterTimer = null; this.scheduleSync(); }, ms);
    this.laterTimer.unref?.();
  }

  // 서버는 같은 요청을 1분 안에 두 번 알리지 않고, 상대가 다시 요청할 때만 알려요. 알림을 받고도 못 한 일은 앱이 잠시 뒤에 다시 해요.
  #missed() {
    if (this.missTries < MISS_TRIES) this.#syncLater(5000 * 2 ** (this.missTries++));
  }

  /** 방 서버가 보낸 실시간 메시지 가운데 열쇠에 관한 것을 받습니다. */
  onServerMessage(msg) {
    if (msg?.type === 'keys.changed') this.toldAt = (this.tick += 1);
    if (msg?.type === 'hello') { this.helloAt = (this.tick += 1); this.missTries = 0; }
    if (['hello', 'keys.changed', 'keys.request'].includes(msg?.type)) this.scheduleSync();
    // 누가 들어왔음: 초대한 사람이 함께 있는 동안 확인해 둬요(#lookAround). 열쇠를 통째로 다시 읽지 않고 그 사람 것만 봐요
    const who = msg?.type === 'event' && msg.event === 'member.changed' && msg.data?.member?.userId;
    if (who && this.rooms.has(msg.roomId) && !this.rooms.get(msg.roomId).members.has(who)) {
      if (!this.joinedNow.has(msg.roomId)) this.joinedNow.set(msg.roomId, new Set());
      this.joinedNow.get(msg.roomId).add(who);
      this.#lookSoon(JOIN_LOOK_MS * (1 + 4 * Math.random()));
    }
  }

  /**
   * 서버의 잠긴 열쇠를 받아 풀고, 내가 할 일(새 열쇠 만들기·바꾸기·요청하기·건네주기)을 합니다.
   * 한 번에 하나만 돕니다. 도는 중에 다시 부르면 끝난 뒤 한 번 더 돕니다.
   * 할 일 가운데 하나가 실패하면 멈추지 않고 'problem' 이벤트로 알립니다. 실패했으면(목록 읽기도) 잠시 뒤 스스로 다시 합니다(#missed).
   */
  sync() {
    if (!this.me) return Promise.resolve();
    if (this.running && this.runningGeneration === this.generation) {
      this.again = true;
      return this.running;
    }
    // 앞 계정(잠그기 전 세대)의 맞추기가 아직 돌면 그것이 끝난 뒤 이 계정의 맞추기를 새로 돌립니다(옛 promise 를 돌려주지 않음).
    const previous = this.running;
    const generation = this.generation;
    const run = (async () => {
      if (previous) await previous.catch(() => {});
      try {
        let rounds = 0;
        do {
          this.again = false;
          try { await this.#syncOnce(generation); } finally { if (generation === this.generation) { this.ahead.clear(); this.opened = []; } }
          rounds += 1;
        } while (this.again && generation === this.generation && rounds < 8);
        if (this.again && generation === this.generation) this.#missed(); // 여덟 번을 이어 하는 동안 또 알림이 옴: 그만두되 잠시 뒤에 읽어요
      } catch (e) {
        if (generation === this.generation) this.#missed(); // 누가 불렀든([승인]을 누름 등) 같아요. 그사이 잠갔거나 계정이 바뀌었으면 하지 않아요
        throw e;
      } finally {
        if (this.running === run) this.running = null;
      }
    })();
    this.running = run;
    this.runningGeneration = generation;
    return run;
  }

  // 맞추기를 멈춘 중인지 바뀌면 알립니다('held', 참·거짓). 화면은 맨 위 띠로 보여 주고 [다시 시도]로 다시 맞춰요(그래도 계속 같은 단추는 두지 않음).
  #hold(on) {
    if (this.syncHeld === on) return;
    this.syncHeld = on;
    this.emit('held', on);
  }

  // 서버의 열쇠 기억을 풉니다. 같은 것은 한 번만 풀어요(#prepare 가 먼저 풀어 봄). 풀리지 않으면 던집니다.
  #readTrust(there) {
    if (this.trustRead?.blob !== there.blob || this.trustRead.version !== there.version) this.trustRead = { version: there.version, blob: there.blob, value: e2ee.openTrust(this.me.privateKey, this.me.userId, there.version, there.blob) };
    return this.trustRead.value;
  }

  // 서버에 맡겨 둔 열쇠 기억을 읽습니다. 풀리지 않으면 false(빈 기억으로 시작하지 않고 멈춤).
  #loadTrust(remote) {
    if (this.trustBroken) return false;
    const there = remote && typeof remote === 'object' && Number.isSafeInteger(remote.version) && remote.version > 0 ? remote : null;
    const stop = (reason, local) => {
      // 조용히 받아들이지 않고 멈춥니다. 서버에 지금 있는 순서 번호를 적어 두어, 사람이 이어 가기로 하면 그 값을 덮어쓸 수 있게 합니다.
      this.trustVersion = there ? there.version : 0;
      this.trustBroken = true;
      this.trustProblem = { reason, local };
      this.emit('trust-broken', { reason, local });
      return false;
    };
    if (!this.trust) {
      // 이번 실행에서 처음 읽습니다. 이 Mac 에 둔 사본이 있으면 그것과 견줍니다.
      const kept = this.localData && this.localData.trust ? this.localData : null;
      const mine = !!kept && kept.publicKey === this.me.publicKey;
      // 사본의 version 은 이 Mac 이 서버에 올라가 있다고 확인한 번호입니다(옛 사본은 적힌 번호를 그대로 확인한 번호로 봄).
      // 확인 기록은 계정 전체의 단조 증가 순번이고 방 열쇠의 버전 상한과 무관합니다.
      this.trustConfirmed = mine && Number.isSafeInteger(kept.version) && kept.version > 0 ? kept.version : 0;
      if (kept && !mine) {
        // 내 열쇠 쌍이 바뀌었습니다(비밀번호 재설정). 서버의 예전 기억은 풀 수 없어 지워졌으므로, 이 Mac 의 기억을 이어 씁니다
        // (다른 사람의 열쇠와 내가 받아들였던 열쇠의 지문을 잊지 않게).
        this.trust = normalTrust(kept.trust);
        noteFormer(this.trust, this.me, kept, topOf(this.trust.acc)); // 옮겨 받은 때(withCarried)는 거기서 이미 적었고, 그 사본에는 서명 값이 없어 지나쳐요
        this.trustDirty = true;
      } else if (mine) {
        // 같은 Mac 에서 앱을 다시 켬(같은 계정으로 다시 로그인): 서버의 기억이 이 Mac 이 확인한 번호보다 뒤로 갔으면(없어짐·옛 값으로 되돌려짐)
        // 받아들이지 않습니다. 확인한 번호와 같고 이 Mac 에만 아직 올리지 못한 것(pending)이 있을 뿐이면 묻지 않고 합쳐 다시 올립니다(아래).
        // 서버에 올라간 것을 한 번도 확인하지 못한 사본(번호 0, pending)은 서버에 기억이 없는 것이 정상이므로 그 사본으로 이어 가 올립니다.
        // 옛 모양의 사본(pending 칸이 없음)이 번호 0 인데 내용이 있으면 확인한 번호를 알 수 없어 예전처럼 멈춥니다
        // (예전 앱은 서버 저장이 실패하면 확인한 번호를 0 으로 덮어썼으므로, 서버의 기억을 지워 그 사본을 무시하게 만들지 못하게).
        const unsure = kept.version === 0 && kept.pending === undefined && hasTrustContent(kept.trust);
        if (!there && (this.trustConfirmed > 0 || unsure)) return stop('missing', true);
        if (there && there.version < this.trustConfirmed) return stop('rollback', true);
      }
    }
    if (!there) {
      // 서버에 기억이 없을 때, 이 Mac 의 사본이 있으면 버리지 않고 그것으로 시작합니다(내용이 빈 사본뿐일 때만 여기에 옵니다).
      const keptMine = !this.trust && this.localData?.trust && this.localData.publicKey === this.me.publicKey ? this.localData.trust : null;
      if (!this.trust) {
        this.trust = keptMine ? normalTrust(keptMine) : emptyTrust();
        if (hasTrustContent(this.trust)) this.trustDirty = true; // 서버에 올리지 못했던 사본: 다시 올립니다.
      } else if (this.trustVersion > 0) this.trustDirty = true; // 서버에서 사라졌습니다. 이 앱이 가진 기억을 다시 올립니다.
      this.trustVersion = 0;
      return true;
    }
    if (this.trust && there.version === this.trustVersion) return true;
    let read;
    try {
      read = normalTrust(this.#readTrust(there));
      this.trustRead = null;
    } catch {
      if (this.trust) {
        // 이번 실행에서 이미 읽어 둔 기억이 있으면 그것을 믿고, 풀리지 않는 서버의 값은 덮어씁니다.
        this.trustVersion = there.version;
        this.trustDirty = true;
        this.emit('problem', new e2ee.E2eeError('trust_broken', 'server trust record cannot be opened; re-uploading the local copy'));
        return true;
      }
      return stop('unreadable', !!this.localData?.trust && this.localData.publicKey === this.me.publicKey);
    }
    // 이 Mac 의 사본(처음 읽을 때)이나 이번 실행의 기억과 합칩니다. 서버의 것에 없는 내용이 있으면(아직 올리지 못한 것) 다시 올립니다.
    const base = this.trust || (this.localData?.trust && this.localData.publicKey === this.me.publicKey ? normalTrust(this.localData.trust) : null);
    if (base) {
      const merged = mergeTrust(read, base);
      // 서버 쪽 기억에만 든 사람(다른 기기가 넣음)인데 이 기기가 그 사람의 지문을 기억하고 있고, 그 열쇠(지금 것·전에 믿던 것 모두)가 이 지문과
      // 이어지지 않으면 받아들이지 않아요(보안 재검토 LOW-2). 이 기기의 지문은 지키고, 서버가 주는 열쇠는 다음 견주기에서 '바뀜'이 돼요.
      // 정상적인 교체(재설정 증거로 받아들임, #approveKey)는 지문과 맞는 앞 열쇠를 '전에 믿던 열쇠'로 남기므로 이어져서 받아들여요.
      const fps = this.pins?.fp || normalPins(plain(this.localData?.pins)).fp;
      for (const [id, u] of Object.entries(merged.users)) {
        const fp = fps[id];
        if (base.users[id] || !fp) continue;
        if (![u.cur, ...u.old].some((k) => pinOf({ publicKey: k[0], signPublicKey: k[1] }) === fp)) delete merged.users[id];
      }
      this.trustDirty = this.trustDirty || canonical(merged) !== canonical(read);
      this.trust = merged;
    } else this.trust = read;
    this.trustVersion = there.version;
    // 내 열쇠로 풀린 값(순서 번호가 함께 묶여 있음)이므로 서버에 이 번호가 있었던 것이 확인됩니다. 낮은 번호를 읽어도 확인한 번호는 내리지 않습니다.
    this.trustConfirmed = Math.max(this.trustConfirmed, there.version);
    return true;
  }

  // 열쇠 기억을 이 Mac 에도 씁니다(바뀌었을 때만). 이 Mac 이 서버에 올라가 있다고 확인한 순서 번호(version), 아직 서버에 올리지 못한 변경이
  // 있는지(pending), 그때의 내 공개 열쇠를 함께 적습니다. 올리기가 실패했거나 올리기 전에 로그아웃해도 version 은 확인한 번호 그대로 남습니다.
  #saveLocal() {
    if (!this.local || !this.trust || this.trustBroken || !this.me) return;
    // signPublicKey: 나중에 비밀번호를 다시 정해 옮겨 받을 때, 그것이 정말 내 기기가 보낸 것인지 견줘요(sameOwner).
    const data = { version: this.trustConfirmed, pending: this.trustDirty, publicKey: this.me.publicKey, signPublicKey: this.me.signPublicKey, trust: this.trust };
    // 지문 기록과, 지문과 맞는 것을 확인한 열쇠 묶음(이 기기에만 둠). 옛 서버라 이번 실행에 쓰지 않았으면 전에 둔 것을 그대로 남깁니다.
    const pins = this.pins
      ? { server: true, version: this.pinsConfirmed, pending: this.pinsDirty, fp: this.pins.fp, keys: Object.fromEntries([...this.pinKeys.keys()].filter((id) => this.#pinnedKey(id)).map((id) => [id, this.pinKeys.get(id)])) }
      : this.localData?.pins;
    if (pins) data.pins = pins;
    const text = canonical(data);
    if (text === this.localSaved) return;
    try {
      if (this.local.save(data) !== false) {
        this.localSaved = text;
        this.localData = JSON.parse(text);
      }
    } catch { /* 이 Mac 에 쓰지 못해도 서버의 기억으로 이어 갑니다 */ }
  }

  async #saveTrust(generation) {
    if (!this.trustDirty || this.trustBroken || generation !== this.generation) return;
    const base = this.trustVersion;
    this.trustDirty = false;
    try {
      const blob = e2ee.sealTrust(this.me.privateKey, this.me.userId, base + 1, this.trust);
      const out = await this.api('POST', '/api/keys/trust', { base, blob });
      if (!Number.isSafeInteger(out?.version) || out.version !== base + 1) {
        throw new e2ee.E2eeError('trust_version', 'server did not confirm the new trust record sequence');
      }
      if (generation === this.generation) {
        // 올린 것이 서버에 그 번호로 들어갔습니다. 확인한 번호는 올리기만 합니다(resetTrust 만 내림). 세션 중 서버가 지워 낮은 번호로
        // 다시 올렸어도 이 Mac 이 확인한 번호는 그대로 두어, 다음 로그인에서 그보다 낮은 번호를 보이면 rollback 으로 멈춥니다.
        this.trustConfirmed = Math.max(this.trustConfirmed, out.version);
        if (this.trustVersion === base) this.trustVersion = out.version;
      }
    } catch (e) {
      if (generation !== this.generation) return;
      this.trustDirty = true;
      if (e?.code === 'trust_conflict') this.again = true; // 다른 Mac 이 먼저 고쳤습니다. 다시 읽어 합친 뒤 올립니다.
      else this.emit('problem', e);
    }
  }

  // 지문 기록을 읽습니다(새 서버, 열쇠 기억을 읽은 뒤). 이 기기 사본에서 시작해 서버의 것과 합칩니다(한쪽에만 있는 사람은 둘 다 둠).
  // 서버의 것이 없거나, 풀리지 않거나, 이 기기가 확인한 번호보다 낮아도 멈추지 않고 이 기기의 지문을 지켜 다시 올립니다
  // (미리 기억은 처음 본 값을 일찍 적어 두는 것이라, 서버가 지우거나 되돌려도 이 기기가 아는 지문은 잊지 않음).
  #loadPins(remote) {
    const there = remote && typeof remote === 'object' && Number.isSafeInteger(remote.version) && remote.version > 0 && typeof remote.blob === 'string' ? remote : null;
    if (!this.pins) {
      const kept = plain(this.localData?.pins);
      const mine = this.localData?.publicKey === this.me.publicKey;
      this.pins = normalPins(kept);
      this.pinsConfirmed = mine && Number.isSafeInteger(kept.version) && kept.version > 0 ? kept.version : 0;
      for (const [id, k] of Object.entries(plain(kept.keys))) {
        if (Array.isArray(k) && isBundle({ publicKey: k[0], signPublicKey: k[1] })) this.pinKeys.set(Number(id), [k[0], k[1]]);
      }
      if (Object.keys(this.pins.fp).length && (!mine || kept.pending)) this.pinsDirty = true;
      this.pinsVersion = 0;
    }
    if (!there) {
      if (Object.keys(this.pins.fp).length) this.pinsDirty = true;
      this.pinsVersion = 0;
      return;
    }
    if (there.version === this.pinsVersion) return;
    let read;
    try {
      read = normalPins(e2ee.openPins(this.me.privateKey, this.me.userId, there.version, there.blob));
    } catch {
      this.pinsVersion = there.version;
      this.pinsDirty = true;
      this.emit('problem', new e2ee.E2eeError('trust_broken', 'server pins record cannot be opened; re-uploading the local copy'));
      return;
    }
    const merged = mergePins(read, this.pins, this.trust);
    for (const [id, u] of Object.entries(this.trust?.users || {})) if (Array.isArray(u?.cur) && u.cur.length === 2) this.pinKeys.set(Number(id), [u.cur[0], u.cur[1]]);
    if (canonical(merged) !== canonical(read)) this.pinsDirty = true;
    this.pins = merged;
    this.pinsVersion = there.version;
    this.pinsConfirmed = Math.max(this.pinsConfirmed, there.version);
  }

  async #savePins(generation) {
    if (!this.pins || !this.pinsDirty || this.pinsTooBig || this.trustBroken || generation !== this.generation) return;
    const base = this.pinsVersion;
    this.pinsDirty = false;
    try {
      const blob = e2ee.sealPins(this.me.privateKey, this.me.userId, base + 1, this.pins);
      if (blob.length > PINS_MAX) {
        // 서버 상한을 넘어요: 매번 올리지 않고 이번 실행에서는 멈춰요(이 기기 사본에는 그대로 두고 견주는 데 계속 써요). 알림은 한 번만.
        // 범위에서 빠진 사람의 지문은 지우지 않아요(서버가 범위를 잠깐 줄였다 바꾼 열쇠로 다시 넣으면 '처음 봄'이 되지 않게).
        this.pinsTooBig = true;
        this.pinsDirty = true;
        this.emit('problem', new e2ee.E2eeError('trust_broken', 'pins record is larger than the server allows; keeping it on this device only'));
        return;
      }
      const out = await this.api('POST', '/api/keys/pins', { base, blob });
      if (!Number.isSafeInteger(out?.version) || out.version !== base + 1) {
        throw new e2ee.E2eeError('trust_version', 'server did not confirm the new pins record sequence');
      }
      if (generation === this.generation) {
        this.pinsConfirmed = Math.max(this.pinsConfirmed, out.version);
        if (this.pinsVersion === base) this.pinsVersion = out.version;
      }
    } catch (e) {
      if (generation !== this.generation) return;
      this.pinsDirty = true;
      if (e?.code === 'pins_conflict') this.again = true; // 다른 기기가 먼저 고쳤습니다. 다시 읽어 합친 뒤 올립니다.
      else this.emit('problem', e);
    }
  }

  // 구성원 열쇠를 미리 기억합니다(새 서버. 옛 서버의 #pinAll 자리). needed: 내가 열쇠를 가진 공간·방의 구성원, at: 이번 /api/keys 의 peopleAt.
  //   · 이번 실행에서 처음이면 /api/keys/people 을 끝까지 받아 견줍니다(앱을 다시 켤 때마다 예전처럼 바뀐 사람을 다시 알아봄).
  //   · 그 뒤로는 peopleAt 이 바뀌었을 때만 그때 이후 열쇠가 바뀐 사람(since)을 받습니다.
  //   · 그래도 견줄 값이 없는 구성원(열쇠가 바뀌지 않은 채 새로 들어온 사람)은 ids= 로 받습니다(100명이 넘으면 끝까지).
  // 다 받았을 때만 peopleAt 을 올립니다(중간에 실패하면 다음에 같은 범위를 다시 받음).
  async #refreshPeople(generation, needed, at) {
    const stillMine = () => generation === this.generation && !!this.me;
    const me = this.me.userId;
    const pinRows = (rows) => {
      for (const r of Array.isArray(rows) ? rows.slice(0, 1000) : []) {
        if (!Number.isSafeInteger(r?.id) || r.id === me || !needed.has(r.id)) continue;
        this.#pin(r.id, bundleOf(r), false);
      }
    };
    // 끝까지 받았으면 true, 서버가 처음부터 다시 받으라고 하면(since 를 풀 수 없거나 서버 순번이 되돌려짐) 'reset'.
    const read = async (query) => {
      let after = 0;
      for (let n = 0; n < 1000; n += 1) {
        const out = await this.api('GET', `/api/keys/people?${query}after=${after}`);
        if (!stillMine()) return false;
        if (out?.reset === true) return 'reset';
        if (!(await this.#each(list(out?.people, 1000).filter((r) => needed.has(r?.id)).map((r) => () => isBundle(r))))) return false;
        pinRows(out?.people);
        if (!out?.hasMore) return true;
        if (!Number.isSafeInteger(out.next) || out.next <= after) return false;
        after = out.next;
      }
      return false;
    };
    try {
      // at·peopleAt 은 서버가 잠가 준 순번 값이라 앱은 풀지 않고 같은지만 봐요. 이번 실행에서 처음이면 끝까지, 달라졌으면 그 뒤로 바뀐 사람만 받아요.
      // 서버가 처음부터 다시 받으라고 하면(reset) 끝까지 받아요. full 은 실제로 끝까지 받았을 때만 켜요(받지 않았는데 켜면 아래 모르는 사람 받기를 건너뜀).
      const known = this.peopleAt;
      let full = false;
      if (at !== null && (known === undefined || known === null)) {
        if ((await read('')) !== true) return;
        full = true;
      } else if (at !== null && at !== known) {
        const got = await read(`since=${encodeURIComponent(known)}&`);
        if (got === 'reset') {
          if ((await read('')) !== true) return;
          full = true;
        } else if (!got) return;
      }
      const unknown = [...needed].filter((id) => id !== me && !this.trust.users[id] && !this.pins.fp[id]);
      if (unknown.length && !full) {
        if (unknown.length > PEOPLE_IDS_MAX) {
          if ((await read('')) !== true) return;
        } else if ((await read(`ids=${unknown.join(',')}&`)) !== true) return;
      }
      if (stillMine()) this.peopleAt = at;
    } catch (e) {
      if (stillMine()) this.emit('problem', e);
    }
  }

  // 받은 줄을 "쓸 수 없어요"라고 서버에 알릴지(같은 줄은 몇 번까지만).
  #reportBroken(tk, row) {
    const id = `${tk}:${row.version}:${e2ee.sha256Hex(String(row.wrapped)).slice(0, 16)}`;
    const n = (this.brokenSeen.get(id) || 0) + 1;
    this.brokenSeen.set(id, n);
    return n <= MAX_BROKEN_REPORTS;
  }

  // 건넨 사람을 확인합니다: 'ok' · 'later'(그 사람의 새 열쇠를 아직 받아들이지 않음: 버리지 않고 두었다가 받아들인 뒤에 봄) · 'bad'
  //   'lent': 그 사람의 새 열쇠를 받아들이지는 않았지만, 여기에서 내가 믿는 구성원이 그 열쇠로 건넨 것을 확인했음(#lentNoted). 앞 번호와 이어질 때만 받습니다(#admit).
  async #signer(by, text, sig, members, target, version) {
    const tk = tkey(target.kind, target.targetId);
    if (by === this.me.userId) return this.#signedBy(by, text, sig, tk, version) ? 'ok' : 'bad';
    if (!Number.isSafeInteger(by) || !members.has(by)) return 'bad'; // 그 공간·방의 구성원이 아닌 사람이 건넨 열쇠는 받지 않습니다.
    const listed = this.people?.[by];
    // 받아들이지 않은 사람의 묶음은 이 줄의 서명과 맞을 때만 다시 써요(그사이 또 바뀌었으면 서버에 새로 물음).
    const kept = () => { const b = this.unsure.get(by); return b && this.#verify(b.signPublicKey, text, sig) ? b : null; };
    const bundleBy = async () => (listed && typeof listed === 'object' ? bundleOf(listed) : kept() || (await this.#bundleOf(by)));
    if (!this.trust.users[by]) {
      const bundle = await bundleBy();
      const pin = bundle ? this.#pin(by, bundle) : 'bad';
      if (pin === 'bad') return 'bad';
      if (pin === 'ask') return 'later'; // 본인인지 모르는 사람이 만든 열쇠로는 글을 쓰지 않아요(처음 보는 사람이어도)
    }
    if (this.#signedBy(by, text, sig, tk, version)) return 'ok';
    // 내가 믿는 열쇠로는 확인되지 않습니다. 그 사람의 열쇠가 바뀐 것인지 봅니다.
    const bundle = await bundleBy();
    const pin = bundle ? this.#pin(by, bundle) : 'bad';
    if (pin === 'same' && this.#signedBy(by, text, sig, tk, version)) return 'ok'; // 방금 받아들인 새 열쇠(이메일로 확인하고 다시 들어온 사람)
    if (!['changed', 'ask'].includes(pin) || !this.#verify(bundle.signPublicKey, text, sig)) return 'bad';
    const who = { ...bundle, userId: by };
    return pin === 'changed' && this.#lentNoted(tk, who) && !this.#refused(target.kind, target.targetId, who) ? 'lent' : 'later';
  }

  // 서버가 탈퇴 시점에 보관한 줄만 내 열쇠를 확인하는 데 씁니다.
  // 기존에 기억한 서명 열쇠가 있으면 그것을 유지하고, 탈퇴한 사람을 현재 열쇠 보유자로 등록하지 않습니다.
  #historicalGrantSigned(row, tk) {
    if (!Number.isSafeInteger(row.by) || row.by <= 0 || row.by === this.me.userId) return false;
    const bundle = row.historicalSigner;
    if (!isBundle(bundle)) return false;
    if (this.trust.users[row.by]) return this.#signedBy(row.by, row.text, row.sig, tk, row.version);
    // 미리 기억한 사람이면 기억한 지문과 같은 열쇠 묶음이어야 합니다(예전엔 열쇠 기억에 있어 위에서 확인했음).
    const fp = this.pins?.fp[row.by];
    if (fp && pinOf(bundle) !== fp) return false;
    return this.#verify(bundle.signPublicKey, row.text, row.sig);
  }

  // 이메일로 확인하고 비밀번호를 다시 정한 사람이 그 바로 앞의 열쇠로 건넨 줄인지. 본인인지 확인되지 않아 받지 않고 두었던 줄을, 확인된 뒤에 받아
  // 그동안 쓴 글을 잃지 않게 합니다. 서버는 그 열쇠로 건넨 마지막 번호까지만 앞 열쇠를 붙입니다(keyRestore.js). 앞 열쇠는 서버가 알려 준 값이라, 서버가 "이메일로 확인됨"이라고 한 사람을 받아들일 때와 같은 만큼만 믿습니다.
  #signedBefore(row, tk) {
    // 그 사람의 지금 열쇠를 받아들일 때(old[0]) 적은 번호까지만. 앱을 막 켜서 받아들였거나 옛 기록이라 적은 것이 없으면 서버가 묶은 번호만 믿어요.
    const last = this.trust.users[row.by]?.old[0]?.[2]?.[tk];
    if (last && row.version > last) return false;
    const now = plain(this.people?.[row.by]), before = row.signedBefore;
    return row.by !== this.me.userId && row.members.has(row.by) && isBundle(before) && restoreOf(now) === 'mail' && this.#pin(row.by, bundleOf(now)) === 'same' && this.#verify(before.signPublicKey, row.text, row.sig);
  }

  // 앞뒤 번호의 열쇠와 이어지는지: 'ok'(이어짐을 확인) · 'bad'(이어지지 않음) · 'unknown'(견줄 열쇠가 아직 없음)
  #chain(kind, targetId, row, key, have, links) {
    let checked = false;
    if (row.prev > 0 && have.has(row.prev)) {
      if (!e2ee.checkChainProof(row.proof, have.get(row.prev), { kind, targetId, version: row.version, prev: row.prev }, key)) return 'bad';
      checked = true;
    }
    for (const [version, link] of links) {
      if (link.prev !== row.version || !have.has(version)) continue;
      if (!e2ee.checkChainProof(link.proof, key, { kind, targetId, version, prev: row.version }, have.get(version))) return 'bad';
      checked = true;
    }
    return checked ? 'ok' : 'unknown';
  }

  /**
   * 한 공간·방의 잠긴 열쇠 줄들을 풀고, 확인된 것만 받아들입니다.
   *   rows   [{ version, wrapped, by, sig, prev, proof, own, open(): Uint8Array, text, members, now, maker, byHeld }]
   *          own: 내 몫으로 잠긴 줄(쓸 수 없으면 서버에 알려 다시 받음. 공개 채널의 줄은 report) / now: 지금 번호의 줄 / maker: 공개 채널의 지금 번호를 만든 사람과 그 확인값(#madeBy)
   *          byHeld: 건넨 사람이 올린 확인값(#giverHolds)
   * 받아들이는 조건
   *   ① 전에 받아들였다고 기억해 둔 번호면 그때와 같은 열쇠여야 합니다(다르면 버림).
   *   ② 아니면 건넨 사람의 서명이 확인돼야 하고(#signer), 앞뒤 번호의 열쇠와 이어져야 합니다(#chain).
   *      이 공간·방의 열쇠를 처음 받는 경우에만, 가장 낮은 번호 한 줄을 견줄 열쇠 없이 건넨 사람을 믿고 받습니다(나머지는 그 줄과 이어져야 함).
   *      건넨 사람의 바뀐 열쇠를 아직 받아들이지 않았으면('lent') 처음 받는 곳에는 쓰지 않고, 이어지는 것이 확인된 때만 받습니다. 그 사람을 열쇠를 가진 사람으로 적지도 않습니다.
   * @returns {{ broken: number[], pending: boolean, later: Map<number, number> }} broken: 쓸 수 없어 다시 받아야 하는 내 줄의 번호.
   *          later: 건넨 사람의 새 열쇠를 아직 받아들이지 않아 둔 번호 → 건넨 사람
   *   ③ 나간 것을 내가 본 사람이 만든 번호도 이어지면 받습니다. 정상으로 돌아온 사람과 서버에서만 되살아난 사람을 여기서는 가리지 못하는데, 막으면 정상인 사람이 묻는 창도 없이
   *      멈춰요(docs/e2ee-design.md 7절의 한계). 다시 초대된 것을 확인하기 전에는(#lookBack) 열쇠를 가진 사람으로 적지 않습니다.
   *   건넨 사람은 그 번호의 열쇠를 안다는 확인값이 틀리지 않을 때만 열쇠를 가진 사람으로 적습니다(#giverHolds). 열쇠는 그대로 받습니다.
   *   공간 열쇠로 잠긴 줄(own 이 아님)로는 올린 사람을 열쇠를 가진 사람으로 적지 않습니다: 잠긴 값에 올린 사람이 묶여 있지 않아, 남의 줄을 베껴 자기 이름으로 서명할 수 있어요.
   */
  async #admit(kind, targetId, rows, have) {
    const tk = tkey(kind, targetId);
    const links = this.links.get(tk) || new Map();
    this.links.set(tk, links);
    const acc = (this.trust.acc[tk] = this.trust.acc[tk] || {});
    // 이 Mac 이 이 공간·방의 열쇠를 한 번도 받아들인 적이 없을 때만(가진 열쇠도, 받아들였다는 기억도 없음) 견줄 열쇠 없이 받습니다.
    // 그때도 가장 낮은 번호 한 줄만이고, 나머지는 그 줄과 이어져야 합니다.
    let first = have.size === 0 && Object.keys(acc).length === 0;
    const out = { broken: [], pending: false, later: new Map() };
    const refuse = (row) => { if ((row.own || row.report) && this.#reportBroken(tk, row)) out.broken.push(row.version); };
    const take = (row, key, credited) => {
      have.set(row.version, key);
      links.set(row.version, { prev: row.prev, proof: row.proof });
      if (acc[row.version] !== e2ee.keyFingerprint(key)) {
        acc[row.version] = e2ee.keyFingerprint(key);
        this.trustDirty = true;
      }
      if (!credited) return;
      // 나간 것을 본 사람이 만든 새 번호: 열쇠는 이어지니 받지만(대화가 끊기지 않게), 다시 초대된 것을 확인하기 전에는 열쇠를 가진 사람으로 적지 않습니다(#lookBack).
      if (this.#leftAt(tk, row.by) && !this.#holderUpTo(tk, row.by)) this.returned.push([tk, row.by, row.version]);
      else this.#noteHolder(tk, row.by, row.version);
    };
    const ready = [], doubt = [];
    for (const row of [...rows].sort((a, b) => a.version - b.version)) {
      if (have.has(row.version)) continue;
      let key;
      try { key = row.open(); } catch { refuse(row); continue; }
      if (!key) continue;
      if (acc[row.version]) {
        // 전에 받아들인 번호: 같은 열쇠일 때만 다시 받습니다. 다른 열쇠가 오면 덮지 않고 버립니다.
        if (acc[row.version] === e2ee.keyFingerprint(key)) take(row, key, false);
        else {
          refuse(row);
          this.emit('problem', new e2ee.E2eeError('key_mismatch', 'a different key arrived for a known version; ignored'));
        }
        continue;
      }
      const historical = row.historicalSigner && !row.members.has(row.by);
      let who = historical ? (this.#historicalGrantSigned(row, tk) ? 'ok' : 'bad')
        : await this.#signer(row.by, row.text, row.sig, row.members, { kind, targetId }, row.version);
      const before = who === 'bad' && this.#signedBefore(row, tk);
      if (before) who = 'ok';
      if (who === 'later') { out.pending = true; out.later.set(row.version, row.by); continue; }
      if (who !== 'ok' && who !== 'lent') { refuse(row); continue; }
      // 누가 안 열린다고 알린 공개 줄(bad)은 진짜인데 막으려고 알린 것일 수 있어 버리지 않습니다. 이어진다는 것만으로는 받지 않고 따로 써 봅니다(아래).
      (row.bad ? doubt : ready).push({ row, key, credited: row.own && !historical && !before && who === 'ok' && this.#giverHolds(kind, targetId, row, key), lent: who === 'lent' });
    }
    // 공개 채널을 처음 열 때: 지금 번호를 만든 사람의 확인값이 있으면, 내 몫이든 공개 줄이든 그것과 맞는 것부터 받습니다(#madeBy). 구성원 한 명이 가짜 내 몫을 건네거나 공개 줄을
    // 바꿔 두어도 다른 열쇠를 기억하지 않게요. 맞는 것이 없으면 줄이 가짜인지 그 값이 엉터리인지 이 앱만으로는 모릅니다. 아무 줄도 받아들이지 않고 읽고 쓰는 데만 써 봅니다(#guessFrom).
    const was = this.guess.get(targetId), maker = first && rows.find((row) => row.maker)?.maker;
    const version = Math.max(0, ...rows.filter((row) => row.now).map((row) => row.version)), nowRows = () => [...ready.filter((x) => x.row.own), ...ready.filter((x) => !x.row.own), ...doubt].filter((x) => x.row.now);
    if (maker) {
      first = false;
      const found = nowRows(), good = found.find((x) => this.#madeBy(targetId, maker, x, found));
      if (good) {
        take(good.row, good.key, good.credited);
        for (const x of found) if (x.row.own && !sameKey(x.key, good.key)) refuse(x.row); // 지우고 다시 받아요. 다른 공개 줄은 #fillOpen 이 바로잡아요
      } else out.guess = this.#guessFrom(kind, targetId, version, found, [...ready, ...doubt], was, refuse);
      for (const x of found) if (ready.includes(x)) ready.splice(ready.indexOf(x), 1);
    }
    for (let progress = true; progress && ready.length;) {
      progress = false;
      for (const item of [...ready]) {
        const verdict = this.#chain(kind, targetId, item.row, item.key, have, links);
        if (verdict === 'unknown' && (!first || item.lent || (!item.row.own && ready.some((x) => x.row.own && !x.lent)))) continue; // 처음 것은 내 몫의 줄이 먼저예요
        first = false;
        ready.splice(ready.indexOf(item), 1);
        progress = true;
        if (have.has(item.row.version)) continue; // 같은 번호의 줄(내 몫과 공개 줄)이 둘이면 먼저 받은 것이 그대로예요
        if (verdict === 'bad') {
          refuse(item.row);
          this.emit('problem', new e2ee.E2eeError('key_unlinked', 'a key not chained to the previous version arrived; ignored'));
        } else take(item.row, item.key, item.credited);
      }
    }
    // 안 열린다고 알린 줄은 지금 번호를 달리 받지 못했을 때 써 봅니다. 지난 번호의 것은 이어지면 그 번호의 글을 읽는 데만 씁니다.
    if (doubt.length && !out.guess) {
      const found = have.has(doubt.find((x) => x.row.now)?.row.version) ? [] : doubt.filter((x) => x.row.now && this.#chain(kind, targetId, x.row, x.key, have, links) !== 'bad');
      out.guess = this.#guessFrom(kind, targetId, version, found, doubt, was, refuse, have, links);
    }
    if (ready.length) out.pending = true; // 견줄 앞 번호의 열쇠를 받으면 다시 봅니다.
    for (const item of ready) if (item.lent) out.later.set(item.row.version, item.row.by);
    return out;
  }

  // 지금 번호의 열쇠가 그 번호를 만든 사람이 만든 바로 그 열쇠인지(확인값 held). 구성원 한 명이 가짜 열쇠를 건네거나 공개 줄을 바꿔 두어도, 새로 들어온 앱이 그것을 처음 받는 열쇠로
  // 기억해 그 뒤로 못 여는 일이 없게 합니다. 만든 사람이 나갔거나 옛 앱이라 확인값이 없으면 maker 가 없고, 예전처럼 처음 받는 줄을 믿습니다.
  // 만든 사람이 확인값을 엉터리로 올려도 내 몫을 받은 사람은 막히지 않습니다: 만든 사람이 스스로 서명한 줄(found 가운데)에 같은 열쇠가 있으면 그 사람이 만든 열쇠예요.
  #madeBy(roomId, m, { row, key }, found) {
    if (!Number.isSafeInteger(m?.userId) || !isBundle(m)) return false;
    return e2ee.checkHoldProof(m.held, key, { kind: 'room', targetId: roomId, version: row.version, userId: m.userId, publicKey: m.publicKey, signPublicKey: m.signPublicKey })
      || (row.own && found.some((x) => x.row.by === m.userId && !x.row.historicalSigner && sameKey(x.key, key)));
  }

  // 나에게 줄을 건넨 사람이 그 안의 열쇠를 아는지(그 사람이 자기 줄에 올린 확인값). 줄의 서명은 "이 잠긴 값을 건넸다"만 말해서, 서버에 쓸 수 있는 사람이 남이 건넨 줄을 베껴 끼워 넣은
  // 계정의 이름으로 다시 서명할 수 있어요. 값은 내가 그 사람의 것으로 믿는 열쇠 묶음과 견줍니다(서버가 준 서명 열쇠로 견주면 진짜 값에 가짜 서명 열쇠를 붙일 수 있음).
  // 값이 없으면 heldRequired 에 따릅니다. 그 사람의 열쇠가 바뀌었는데 내가 아직 받아들이지 않았으면 값이 새 열쇠로 만든 것일 수 있어, 틀린 것이 아니라 없는 것으로 칩니다.
  #giverHolds(kind, targetId, row, key) {
    if (row.by === this.me.userId) return true;
    if (typeof row.byHeld !== 'string') return !this.heldRequired;
    const fits = ([publicKey, signPublicKey]) => e2ee.checkHoldProof(row.byHeld, key, { kind, targetId, version: row.version, userId: row.by, publicKey, signPublicKey });
    const cur = this.trust.users[row.by]?.cur || this.#pinnedKey(row.by), b = this.people?.[row.by];
    if (cur && fits(cur)) return true;
    return !this.heldRequired && isBundle(b) && b.signPublicKey !== cur?.[1] && fits([b.publicKey, b.signPublicKey]);
  }

  // 받아들일 수 없는 열쇠(와 거기에 이어지는 다른 번호)를 임시로 둡니다. 기억하지도, 남에게 건네거나 공개 줄을 채우거나 새 번호를 만드는 데 쓰지도 않아서, 가짜였더라도 바로잡힌 줄이나
  // 내 몫의 줄이 오면 그대로 바뀝니다. 구성원 한 명이 새로 온 사람을 막는 일(엉터리 확인값, 진짜 줄을 안 열린다고 알림)과 가짜로 속이는 일을 함께 다룹니다.
  // found: 지금 번호의 줄들. 앞의 것부터 하나씩 써 보고, 글이 하나도 열리지 않은 열쇠는 안 열린다고 알린 뒤 물립니다(refused). 물린 열쇠는 다시 써 보지 않지만, 못 여는 글만 보여 물린
  // 진짜일 수 있어 그 열쇠로 새 글이 열리면(opened, decryptForRoom) 다시 앞의 것부터 고릅니다. have·links: 이미 받아들인 번호
  #guessFrom(kind, targetId, version, found, others, was, refuse, have = new Map(), links = new Map()) {
    if (was?.version !== version) was = null;
    const refused = new Map(was?.refused), opened = new Set(was?.opened), idOf = (x) => e2ee.keyFingerprint(x.key);
    if (was?.failed && !opened.has(was.id)) for (const x of found) if (idOf(x) === was.id) { refused.set(was.id, x.key); refuse(x.row); }
    for (const id of refused.keys()) if (refused.size > REFUSED_MAX) { refused.delete(id); opened.delete(id); }
    const lead = found.find((x) => !refused.has(idOf(x)) || opened.has(idOf(x))), keys = new Map(), all = new Map(have), linked = new Map(links);
    const add = ({ row, key }) => { keys.set(row.version, key); all.set(row.version, key); linked.set(row.version, { prev: row.prev, proof: row.proof }); };
    const past = others.filter((x) => !x.row.now).sort((a, b) => a.row.version - b.row.version);
    if (lead) add(lead);
    else if (!all.size && past.length) add(past[0]); // 지금 번호가 가짜여도 지난 글은 읽어요
    for (let n = -1; n !== keys.size;) {
      n = keys.size;
      for (const x of past) if (!all.has(x.row.version) && this.#chain(kind, targetId, x.row, x.key, all, linked) === 'ok') add(x);
    }
    if (!keys.size && !refused.size) return undefined;
    const id = lead ? idOf(lead) : '';
    return { id, version, keys, opened, failed: was?.id === id && was.failed, refused };
  }

  // 받은 답에서 오래 걸리는 계산을 쉬어 가며 미리 해 둡니다. 앱의 상태는 하나도 바꾸지 않아요: 무엇을 받을지는 아래에서 예전처럼 정하고, 여기서 한 계산과 맞지 않으면 그 자리에서 다시 셈합니다.
  // 돌려주는 것: 공간·방 하나의 내 몫의 줄(own)과 공개 줄(shared)을 만드는 함수. 계정이 바뀌었으면 null
  async #prepare(data) {
    const { privateKey, publicKey, userId: me } = this.me, made = new Map(), jobs = [];
    const id = (k) => Number.isSafeInteger(k) && k > 0, by = (k) => (id(k.by) ? k.by : me);
    const once = (x, name, make) => { const key = made.get(x) || made.set(x, {}).get(x); return (key[name] ||= make()); };
    const own = (kind, x) => once(x, 'own', () => {
      const targetId = kind === 'space' ? x.spaceId : x.roomId, context = kind === 'space' ? e2ee.keyContext.space : e2ee.keyContext.room;
      return rowsOf(x.keys, x.version).map((k) => ({
        ...k, own: true,
        open: openOnce(() => { const key = e2ee.openKey(k.wrapped, privateKey, context(targetId, k.version)); this.opened.push(key); return key; }),
        text: e2ee.grantMessage.user({ kind, targetId, version: k.version, userId: me, publicKey, by: by(k), prev: k.prev, proof: k.proof, wrapped: k.wrapped }),
      }));
    });
    // 공간 열쇠로 잠긴 줄: 그 번호의 공간 열쇠가 있어야 풉니다(없으면 공간 열쇠부터 받습니다).
    const shared = (r) => once(r, 'shared', () => rowsOf(r.shared, r.version).filter((k) => isVersion(k.spaceKeyVersion) && id(r.spaceId)).map((k) => ({
      ...k, own: false, report: r.open === true && !k.retired,
      open: () => {
        const spaceKey = this.spaceKeys.get(r.spaceId)?.get(k.spaceKeyVersion);
        return spaceKey ? e2ee.unwrapKey(k.wrapped, spaceKey, e2ee.keyContext.roomBySpace(r.roomId, k.version, r.spaceId, k.spaceKeyVersion)) : null;
      },
      text: e2ee.grantMessage.shared({ roomId: r.roomId, version: k.version, spaceId: r.spaceId, spaceKeyVersion: k.spaceKeyVersion, by: by(k), prev: k.prev, proof: k.proof, wrapped: k.wrapped }),
    })));
    if (this.trustBroken) return { own, shared };
    const there = data?.trust, people = plain(plain(data).peopleNeeded || plain(data).people), known = [this.trust, plain(this.localData?.trust)];
    try { if (there && there.version !== this.trustVersion) known.push(plain(this.#readTrust(there))); } catch { /* 풀리지 않으면 #loadTrust 가 정해요 */ }
    const signs = (who) => [...new Set([who === me ? this.me.signPublicKey : null, ...known.map((t) => plain(t?.users)[who]?.cur?.[1]), people[who]?.signPublicKey])];
    const spaceKeys = new Set([...this.spaceKeys].flatMap(([spaceId, have]) => [...have.keys()].map((v) => `${spaceId}:${v}`)));
    const look = (kind, targetId, members, rows, have) => {
      for (const row of rows) {
        if (have?.has(row.version)) continue; // 이미 받은 번호
        if (row.own) jobs.push(() => { try { row.open(); if (kind === 'space') spaceKeys.add(`${targetId}:${row.version}`); } catch { /* 풀리지 않는 줄은 #admit 이 정해요 */ } });
        if (known.some((t) => plain(plain(t?.acc)[tkey(kind, targetId)])[row.version])) continue; // 전에 받아들인 번호는 서명을 보지 않아요
        const keys = row.historicalSigner && !members.has(row.by) ? [row.historicalSigner.signPublicKey] : signs(row.by);
        jobs.push(() => { if (row.own || spaceKeys.has(`${row.spaceId}:${row.spaceKeyVersion}`)) this.#verifyAhead(keys, row); });
      }
    };
    const spaces = new Map();
    for (const x of list(data?.spaces)) if (id(x?.spaceId)) {
      spaces.set(x.spaceId, idSet(x.members));
      look('space', x.spaceId, spaces.get(x.spaceId), own('space', x), this.spaceKeys.get(x.spaceId));
    }
    for (const x of list(data?.rooms)) if (id(x?.roomId)) {
      look('room', x.roomId, idSet(x.members), own('room', x), this.roomKeys.get(x.roomId));
      look('room', x.roomId, spaces.get(x.spaceId) || new Set(), shared(x).map((k) => ({ ...k, spaceId: x.spaceId })), this.roomKeys.get(x.roomId));
    }
    for (const b of Object.values(people)) jobs.push(() => isBundle(b));
    if (!this.pins) for (const k of Object.values(plain(plain(this.localData?.pins).keys))) if (Array.isArray(k)) jobs.push(() => isBundle({ publicKey: k[0], signPublicKey: k[1] })); // 이 기기가 기억하는 사람들(#loadPins 가 앱을 켠 뒤 한 번 봐요)
    return (await this.#each(jobs)) ? { own, shared } : null;
  }
  // 서명 열쇠들 가운데 맞는 것이 나올 때까지 확인해 답을 적어 둡니다(#verify 가 씀)
  #verifyAhead(keys, { text, sig }) {
    for (const k of keys) {
      if (typeof k !== 'string' || typeof sig !== 'string' || k.length !== 43 || sig.length !== 86) continue;
      const ok = this.#verify(k, text, sig);
      this.ahead.set(k + sig + text, ok);
      if (ok) return;
    }
  }

  async #syncOnce(generation) {
    // people=0: 구성원 모두의 열쇠 묶음 대신 건넨 사람 것만(peopleNeeded)과 지문 기록(pins)을 받아요. 옛 서버는 매개변수를 모르고 people 을 줘요.
    const since = (this.tick += 1);
    this.returned = [];
    const data = await this.api('GET', '/api/keys?people=0');
    if (generation !== this.generation || !this.me) return;
    if (this.local && this.localData === undefined) {
      // 이 Mac 에 둔 열쇠 기억의 사본을 읽습니다(이번 실행에서 한 번).
      const kept = await Promise.resolve().then(() => this.local.load()).catch(() => null);
      if (generation !== this.generation || !this.me) return;
      this.localData = kept || null;
    }
    if (this.carried) {
      this.localData = withCarried(this.carried, this.localData, this.me);
      this.renew = plain(this.carried.tops);
      this.carried = null;
    }
    const ready = await this.#prepare(data);
    if (!ready) return;
    if (!this.#loadTrust(data.trust)) return; // 열쇠 기억이 풀리지 않습니다. 사람이 정할 때까지 아무것도 받지도 건네지도 않습니다.
    this.#takeIntents();
    const lean = !!data && typeof data === 'object' && !('people' in data) && 'peopleNeeded' in data;
    if (lean) {
      this.pinsServer = true;
      this.#hold(false);
      this.#loadPins(data.pins);
    } else if (this.pinsServer || this.localData?.pins) {
      // 새 모양(지문 기록)으로 답하던 서버가 옛 모양으로 답해요. 그대로 따르면 미리 기억한 사람이 모두 '처음 봄'이 되어 바꿔 끼운 열쇠를
      // 받아들이게 되므로, 이번 맞추기는 아무것도 받지도 건네지도 않고 멈춰요(다음 맞추기에서 다시 봄. 이미 받은 열쇠는 그대로 씀).
      this.emit('problem', new e2ee.E2eeError('trust_broken', 'server answered without the pins record it served before; not syncing keys'));
      this.#hold(true);
      return;
    } else this.pins = null; // 옛 서버이고 이 기기가 지문 기록을 쓴 적이 없음: 예전처럼 열쇠 기억에 둡니다.
    const { userId: me } = this.me;
    // 0은 최초 생성 요청이 가능한 정상 상태입니다. 잘못된 번호로 새 열쇠를 만들지 않습니다.
    const version = (v) => (v === 0 || isVersion(v) ? v : null);
    const stillMine = () => generation === this.generation && !!this.me;
    const people = plain(lean ? data.peopleNeeded : data.people);
    // 초대 링크에서 할 일: 번호가 빠진 링크(#fillLinks)와 링크로 들어온 사람(#meetEntered)
    const invites = (x) => ({ links: list(x.links, 100).filter((l) => Number.isSafeInteger(l?.id) && isPass(l.pass)).map((l) => ({ id: l.id, from: isVersion(l.from) ? l.from : 1, has: list(l.has, MAX_ROWS), pass: l.pass })),
      // 초대의 모양(isPass·isBundle)은 #meetEntered 에서 이미 적은 사람을 거른 뒤에 봐요: 한 사람에 2ms 쯤이라, 15일 동안 받는 200명을 맞출 때마다 모두 보면 앱이 멈칫해요
      entered: list(x.entered, 200).filter((e) => Number.isSafeInteger(e?.userId) && typeof e.pass?.linkKey === 'string' && !!e.use) });
    this.people = people; // 서버가 이번에 알려 준 열쇠 묶음(건넨 사람의 열쇠를 처음 볼 때 씀. 중지된 계정의 것도 들어 있음. 새 서버는 건넨 사람 것만)
    const needed = new Set(); // 새 서버: 내가 열쇠를 가진 공간·방의 구성원(#refreshPeople 로 미리 기억)
    const held = []; // 건넨 사람의 새 열쇠를 아직 받아들이지 않아 두고 온 곳: 증거를 본 뒤 한 번 더 봅니다(#lookLent)

    // 1) 공간 열쇠: 내 개인 열쇠로 풀고, 건넨 사람과 앞 번호와의 이음을 확인합니다. 쓸 수 없는 줄은 서버에 알려 다시 받습니다.
    const spaces = new Map();
    const mine = new Map();
    const requests = []; // 받지 못한 열쇠가 있는 곳: { kind, targetId, broken }
    for (const s of list(data.spaces)) {
      if (!Number.isSafeInteger(s?.spaceId) || s.spaceId <= 0) continue;
      const members = idSet(s.members);
      const current = version(s.version);
      spaces.set(s.spaceId, { version: current, stale: current !== null && !!s.stale, isDefault: !!s.isDefault, orgHome: !!s.orgHome, renewed: s.restoreHere === true, members, ...invites(s), fresh: current === 0 && s.fresh > 0 ? Math.min(s.fresh, FRESH_MAX_MS) : 0 });
      const have = this.spaceKeys.get(s.spaceId) || new Map();
      this.spaceKeys.set(s.spaceId, have);
      const rows = ready.own('space', s).map((k) => ({ ...k, members }));
      mine.set(tkey('space', s.spaceId), new Set(rows.map((k) => k.version)));
      this.#noteLeft(tkey('space', s.spaceId), members, spaces.get(s.spaceId), this.spaces.get(s.spaceId), since);
      const { broken, later } = await this.#admit('space', s.spaceId, rows, have);
      if (!stillMine()) return;
      if (later.size) held.push({ kind: 'space', targetId: s.spaceId, rows, have, later });
      if (have.size) { if (lean) for (const id of members) needed.add(id); else this.#pinAll(members, people); }
      if (lacks(have, spaces.get(s.spaceId).version) || broken.length) requests.push({ kind: 'space', targetId: s.spaceId, broken, present: new Set(rows.map((k) => k.version)) });
    }
    // 2) 방 열쇠: 내 것은 개인 열쇠로 풉니다. 공간 열쇠로 잠긴 줄(공개 채널, 옛 공개 방의 지난 번호)은 그 번호의 공간 열쇠로 풉니다.
    const rooms = new Map();
    for (const r of list(data.rooms)) {
      if (!Number.isSafeInteger(r?.roomId) || r.roomId <= 0) continue;
      const spaceMembers = spaces.get(r.spaceId)?.members || new Set();
      const members = idSet(r.members);
      const current = version(r.version);
      rooms.set(r.roomId, { version: current, stale: current !== null && !!r.stale, spaceId: r.spaceId, joined: !!r.joined, renewed: r.restoreHere === true, members, ...invites(r), fresh: current === 0 && r.fresh > 0 ? Math.min(r.fresh, FRESH_MAX_MS) : 0 });
      const roomTk = tkey('room', r.roomId);
      if (r.dm === true) this.#noteDm(roomTk);
      const have = this.roomKeys.get(r.roomId) || new Map();
      this.roomKeys.set(r.roomId, have);
      const own = ready.own('room', r).map((k) => ({ ...k, members }));
      const sharedRows = ready.shared(r).map((k) => ({ ...k, members: spaceMembers })); // 올린 사람은 그 공간의 구성원이어야 합니다
      mine.set(tkey('room', r.roomId), new Set([...own, ...sharedRows].map((k) => k.version)));
      this.#noteLeft(tkey('room', r.roomId), members, rooms.get(r.roomId), this.rooms.get(r.roomId), since);
      const { broken, later, guess } = await this.#admit('room', r.roomId, [...own, ...sharedRows], have);
      if (!stillMine()) return;
      // 물렸다가 글을 열어 다시 쓰는 열쇠는 서버에서 줄이 지워졌어도(물릴 때 알림) 새 줄이 올 때까지 그대로 써요
      const kept = this.guess.get(r.roomId);
      const keep = !guess?.id && kept?.version === current && !have.has(current) && (kept.id ? kept.refused.has(kept.id) && kept.opened.has(kept.id) : !guess);
      if (!keep && guess) this.guess.set(r.roomId, guess); else if (!keep) this.guess.delete(r.roomId);
      if (later.size) held.push({ kind: 'room', targetId: r.roomId, rows: [...own, ...sharedRows], have, later });
      if (have.size) { if (lean) for (const id of members) needed.add(id); else this.#pinAll(members, people); }
      // 내 몫으로 잠긴 것이 빠진 번호만 요청합니다(공간 열쇠로 잠긴 번호는 공간 열쇠를 받으면 풀립니다).
      // 올린 사람이 떠났거나(retired) 풀었는데 쓸 수 없는 줄은 빠진 번호로 칩니다: 요청하면 구성원의 앱이 다시 잠가 줍니다.
      const shared = new Set(sharedRows.filter((k) => !k.retired && !broken.includes(k.version)).map((k) => k.version));
      if (sharedRows.length) rooms.get(r.roomId).shared = new Map(sharedRows.map((k) => [k.version, { wrapped: k.wrapped, spaceKeyVersion: k.spaceKeyVersion, retired: k.retired, by: k.by, sig: k.sig, text: k.text }]));
      rooms.get(r.roomId).own = new Set(own.map((k) => k.version));
      if (r.open === true && r.joined && !this.trust.left[roomTk]?.dm) Object.assign(rooms.get(r.roomId), { open: true, newcomers: idSet(r.newcomers) });
      if (r.joined && (lacks(have, rooms.get(r.roomId).version, shared) || broken.length)) requests.push({ kind: 'room', targetId: r.roomId, broken, shared, open: new Set(sharedRows.map((k) => k.version)), present: new Set(own.map((k) => k.version)) });
    }
    // 더는 볼 수 없는 공간·방의 열쇠는 메모리에서 지웁니다.
    for (const [kind, map, live] of [['space', this.spaceKeys, spaces], ['room', this.roomKeys, rooms]]) {
      for (const [id, keys] of map) if (!live.has(id)) { for (const key of keys.values()) key.fill(0); map.delete(id); this.links.delete(tkey(kind, id)); }
    }
    for (const id of this.guess.keys()) if (!rooms.has(id)) this.guess.delete(id);
    // 비밀번호를 다시 정하면 서버는 내가 있는 곳 모두를 "다음 글부터 새 열쇠"로 표시해요. 옮겨 받은 열쇠로 그대로 쓰라고 하면(표시가 없음) 그 열쇠가 서버가
    // 꾸민 것일 수 있어, 아무것도 쓰거나 건네지 않고 멈춰요(다음 맞추기에서 다시 봄). 옮겨 받은 것보다 새 번호는 그 뒤에 내 다른 기기가 새 서명으로 만든 것이라
    // (서명은 #admit 이 확인) 그대로 써요.
    if (this.renew) {
      const same = (rows, tk) => rows.some((x) => x.version > 0 && !x.stale && x.version <= (this.renew[tk(x)] || 0) && list(x.keys, MAX_ROWS).some((k) => k?.version === x.version && k.by === me));
      if (same(list(data.spaces), (s) => tkey('space', s.spaceId)) || same(list(data.rooms).filter((r) => r?.joined), (r) => tkey('room', r.roomId))) {
        this.emit('problem', new e2ee.E2eeError('trust_broken', 'server did not ask for new keys after the account keys changed; not syncing keys'));
        this.#hold(true);
        return;
      }
      this.renew = null;
    }
    this.spaces = spaces;
    this.rooms = rooms;
    this.mine = mine;
    this.#noteOpen();
    for (const [roomId, ids] of this.joinedNow) if (!rooms.has(roomId) || [...ids].every((id) => rooms.get(roomId).members.has(id))) this.joinedNow.delete(roomId);
    this.snapAt = since;
    this.myRestore = restoreOf(data) || data.restore?.how === 'some' ? { how: data.restore.how } : null;
    this.waiting = new Map(list(data.waiting).filter((w) => w && ['space', 'room'].includes(w.kind)).map((w) => [tkey(w.kind, w.targetId), !!w.review]));
    // 새 서버: 맞추기가 끝나면(아래 할 일 전에) 구성원 열쇠를 미리 기억합니다. 새 열쇠를 잠글 구성원을 고를 때 그 서명 확인에 씁니다.
    if (lean) {
      await this.#refreshPeople(generation, needed, typeof data.peopleAt === 'string' && PEOPLE_AT_RE.test(data.peopleAt) ? data.peopleAt : null);
      if (!stillMine()) return;
    }
    this.#noteEntered();
    await this.#lookLent(generation, held);
    if (!stillMine()) return;
    await this.#lookBack(generation);
    if (!stillMine()) return;
    if (!this.lookMs) await this.#lookAround(generation);
    if (!stillMine()) return;
    await this.#meetEntered(generation, list(data.requests, 200));
    if (!stillMine()) return;
    this.late = new Set(held.filter((h) => h.kind === 'room' && h.later.has(rooms.get(h.targetId).version) && !h.have.has(rooms.get(h.targetId).version)).map((h) => h.targetId));
    this.canPass = Array.isArray(data.unopened);
    this.unopenedAt = new Map(list(data.unopened).filter((u) => Number.isSafeInteger(u?.roomId) && u.ago >= 0).map((u) => [u.roomId, this.unopenedAt.get(u.roomId) || Date.now() - u.ago]));

    // 3) 내가 할 일. 하나가 실패해도 나머지는 계속합니다(다음에 맞출 때 다시 시도).
    let missed = false;
    const attempt = async (fn) => {
      if (!stillMine()) return;
      try {
        await fn();
      } catch (e) {
        if (RACE.includes(e?.code)) this.again = true; // 다른 앱이 먼저 했습니다. 다시 읽습니다.
        else { missed = true; this.emit('problem', e); }
      }
    };
    // fresh: 다른 사람이 방금 만든 공간·방. 그 사람의 앱이 첫 열쇠를 만들게 기다립니다(내가 먼저 만들면 만든 사람과 함께 초대된 사람을 물어야 해요).
    for (const [spaceId, s] of spaces) if ((s.version === 0 || s.stale) && !s.fresh) await attempt(() => this.#newSpaceKey(spaceId));
    for (const [roomId, r] of rooms) if ((r.version === 0 || r.stale) && r.joined && !r.fresh) await attempt(() => this.#newRoomKey(roomId));
    await this.#fillHeld([['space', list(data.spaces)], ['room', list(data.rooms).filter((r) => r?.joined)]], attempt);
    if (!stillMine()) return;
    const fresh = [...spaces.values(), ...[...rooms.values()].filter((r) => r.joined)].filter((x) => x.fresh).map((x) => x.fresh);
    if (fresh.length) this.#syncLater(Math.min(...fresh) + 50);
    await this.#fillOpen(list(data.requests, 200), attempt);
    if (!stillMine()) return;
    await this.#fillLinks(attempt);
    if (!stillMine()) return;
    for (const r of requests) {
      // 방금 내가 새 열쇠를 만들어 빠진 번호가 없어졌으면 요청하지 않습니다.
      const info = (r.kind === 'space' ? this.spaces : this.rooms).get(r.targetId);
      const have = (r.kind === 'space' ? this.spaceKeys : this.roomKeys).get(r.targetId);
      if (!r.broken.length && !lacks(have, info?.version || 0, r.shared)) continue;
      // 남의 요청 알림(keys.request)으로도 맞추므로, 서버에 그대로 있는 요청을 다시 보내면 함께 기다리는 앱들이 서로를 깨워 끝없이 되풀이해요.
      // 다시 연결됐거나 내 것이 바뀌었다는 알림(keys.changed)을 받은 뒤에는 한 번 더 보내요: 같은 팀에 들어가는 등 내 요청을 볼 수 있는 구성원이 늘었을 수 있어요.
      const tk = tkey(r.kind, r.targetId), late = r.kind === 'room' && this.late.has(r.targetId);
      const lacking = `${this.helloAt}:${this.toldAt}:${info?.version || 0}:${[...(have?.keys() || []), 's', ...(r.shared || [])].join()}:${late}`;
      if (!r.broken.length && this.waiting.has(tk) && this.asked.get(tk) === lacking) continue;
      await attempt(async () => {
        const out = await this.api('POST', '/api/keys/requests', { kind: r.kind, targetId: r.targetId, ...(r.broken.length ? { broken: r.broken, historicalGrants: true } : {}), ...(late ? { unopened: true } : {}) });
        if (generation !== this.generation) return;
        this.asked.set(tk, lacking);
        if (out?.pending) this.waiting.set(tk, !!out.review);
        // 내가 받지 못했는데 서버에 그 번호의 줄이 누구 것으로도 없으면, 그 열쇠는 어디에도 남아 있지 않습니다.
        const missing = new Set(Array.isArray(out?.missing) ? out.missing : []);
        const gone = new Set();
        for (let v = 1; v <= Math.min(info?.version || 0, MAX_VERSION); v += 1) {
          if (!have?.has(v) && !r.shared?.has(v) && !missing.has(v) && !(r.present.has(v) && !r.broken.includes(v)) && !r.open?.has(v)) gone.add(v); // 공개 줄이 있는 번호는 안 열려도 구성원의 앱이 바로잡아요
        }
        this.lost.set(tk, gone);
      });
    }
    // 못 연다고 알렸던 줄을 이제 열었으면 바로 지웁니다.
    for (const r of list(data.rooms)) {
      if (list(r?.keys, MAX_ROWS).some((k) => k?.unopened === true && this.roomKeys.get(r.roomId)?.has(k.version))) await attempt(() => this.api('POST', '/api/keys/requests', { kind: 'room', targetId: r.roomId, unopened: false }));
    }
    const asked = list(data.requests, 200);
    const given = await this.#giveInvited(generation, since, asked, attempt);
    if (!stillMine()) return;
    await this.#welcome(generation, attempt);
    if (!stillMine()) return;
    const wanted = new Set();
    for (const req of asked) {
      if (req && given.has(`${tkey(req.kind, req.targetId)}|${req.userId}`)) continue; // 내가 초대한 사람: 방금 건넸거나 곧 다시 건네요. 묻지 않아요
      if (req) wanted.add(askId({ type: 'grant', ...req, bundle: bundleOf(req) }));
      await attempt(() => this.#grant(req));
    }
    // 다른 구성원이 먼저 건네줘 요청이 사라졌거나 그 사람의 열쇠가 그사이 바뀌었으면, 답을 기다리던 확인 요청을 거둡니다.
    // 건네지 못하고 남은 승인도 지웁니다: 그사이 나갔다가 초대 없이 서버에서 되살아난 사람에게 쓰이지 않게.
    for (const [id, ask] of this.asks) {
      if (ask.decision === 'deny' || wanted.has(id)) continue;
      this.asks.delete(id);
      if (!ask.decision) this.emit('ask-cancelled', id);
    }
    await this.#saveTrust(generation);
    await this.#savePins(generation);
    if (generation === this.generation) {
      if (missed) this.#missed(); else this.missTries = 0;
      this.#saveLocal();
      this.emit('changed');
      if (this.lookMs) this.#lookSoon(this.lookMs * (1 + 5 * Math.random()));
    }
  }

  // 열쇠를 못 실은 초대(#openInvite)를 마저 건넵니다. 요청을 기다리지 않습니다. 돌려주는 것: 물을 필요가 없는 사람("공간·방|사용자").
  //   · 그 사람이 구성원 목록에 없으면(건네기 전에 나감) 초대를 끝냅니다. 그 뒤에 서버가 다시 끼워 넣어도 이 초대로는 열리지 않습니다.
  //   · 열쇠가 기억과 다르거나 본인인지 모르는 사람, 내가 거절한 사람에게는 건네지 않습니다(#grant 가 지금처럼 정함).
  //   · 가진 번호를 바로 건네고, 서버가 "빠진 번호 없음"이라고 하면 끝냅니다. 내가 아직 못 받은 번호가 있으면 받는 대로 나머지를 건넵니다(inviteSeen).
  async #giveInvited(generation, since, asked, attempt) {
    const done = new Set();
    let more = false;
    for (const tk of Object.keys(this.trust.left)) {
      const kind = tk.startsWith('s:') ? 'space' : 'room', targetId = Number(tk.slice(2));
      for (const userId of this.#invitedIn(tk)) {
        const who = `${tk}|${userId}`, info = (kind === 'space' ? this.spaces : this.rooms).get(targetId);
        if (!info?.members.has(userId)) {
          if (!(this.addedAt.get(who) > since)) this.#closeInvite(tk, userId);
          continue;
        }
        await attempt(async () => {
          const have = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId);
          if (!have?.size) { more = true; done.add(who); return; }
          const req = asked.find((r) => r?.kind === kind && r.targetId === targetId && r.userId === userId);
          const now = `${info.version}:${have.size}:`;
          if (!req && this.inviteSeen.get(who)?.startsWith(now)) { done.add(who); return; } // 이미 건넸고 더 달라는 요청이 없음
          const bundle = req ? bundleOf(req) : await this.#bundleOf(userId);
          if (generation !== this.generation || !this.me) return;
          if (!bundle) { more = true; done.add(who); return; }
          if (!['same', 'new'].includes(this.#pin(userId, bundle)) || this.trust.denied[`grant:${kind}:${targetId}:${userId}:${bundleId(bundle)}`]) return;
          done.add(who);
          // 받는 앱이 못 쓰는 줄을 버리고 다시 요청했으면(missing 이 달라짐) 다시 건넵니다
          const seen = `${now}${bundleId(bundle)}:${(Array.isArray(req?.missing) ? req.missing.slice(0, MAX_ROWS) : []).filter((v) => have.has(v)).join()}`;
          if (this.inviteSeen.get(who) === seen) return;
          const keys = await this.#sealFor(kind, targetId, { userId, publicKey: bundle.publicKey });
          if (!keys.length || generation !== this.generation) return;
          let out;
          try { out = await this.api('POST', '/api/keys/grants', { kind, targetId, userId, keys }); } catch (e) {
            more = true;
            if (e?.code !== 'bad_key_target') throw e; // 그사이 나갔거나 계정이 중지됨: 다음에 목록을 보고 정해요
            return;
          }
          if (generation !== this.generation) return;
          this.inviteSeen.set(who, seen);
          this.#noteHolder(tk, userId, Math.max(...keys.map((k) => k.version)));
          if (!Array.isArray(out?.missing) || !out.missing.length) this.#closeInvite(tk, userId);
        });
        if (generation !== this.generation || !this.me) return done;
      }
    }
    if (more && this.inviteTries < INVITE_TRIES) this.#syncLater(2000 * 2 ** (this.inviteTries++));
    return done;
  }

  // ---------- 공개 채널: 워크스페이스 구성원이면 누구나, 아무도 켜져 있지 않아도 엽니다(docs/e2ee-design.md 2절)
  // 채널 열쇠를 워크스페이스 열쇠로 잠근 줄을 서버에 둡니다. 공개인지는 서버 말을 믿습니다(옛 앱이 공개로 바꾼 것과 DB 에서 뒤집은 것을 구분할 수 없음, 7절의 한계).
  // 1:1 대화는 공개가 될 수 없으므로, 1:1 대화로 한 번 본 방은 서버가 무엇이라고 해도 잠그지 않습니다.
  #noteDm(tk) {
    const left = (this.trust.left[tk] = this.trust.left[tk] || {});
    if (left.dm) return;
    left.dm = 1;
    this.trustDirty = true;
  }

  // 이 방의 공개 줄을 잠글 워크스페이스 열쇠(지금 번호. 바꿔야 하거나 아직 못 받았으면 null)
  #openWith(roomId) {
    const spaceId = this.rooms.get(roomId)?.spaceId, space = this.spaces.get(spaceId);
    const key = space && !space.stale && space.version >= this.#known('space', spaceId) ? this.spaceKeys.get(spaceId)?.get(space.version) : null;
    return key ? { spaceId, version: space.version, key } : null;
  }

  #openRow(roomId, version, key, link, space) {
    const wrapped = e2ee.wrapKey(key, space.key, e2ee.keyContext.roomBySpace(roomId, version, space.spaceId, space.version));
    const sig = e2ee.sign(this.me.signKey, e2ee.grantMessage.shared({ roomId, version, spaceId: space.spaceId, spaceKeyVersion: space.version, by: this.me.userId, prev: link.prev, proof: link.proof, wrapped }));
    return { version, spaceKeyVersion: space.version, wrapped, sig, prev: link.prev, proof: link.proof };
  }

  // 이 번호가 정말 공개였는지: 서버가 준 공개 줄(올린 사람이 떠난 줄도)을 워크스페이스 열쇠로 풀어 내 열쇠와 같을 때만(두 열쇠를 다 아는 구성원이 잠갔음).
  // 돌려주는 것: 잠근 워크스페이스 열쇠의 번호, 아니면 0
  #openedBy(roomId, version) {
    const info = this.rooms.get(roomId), row = info?.shared?.get(version), mine = this.roomKeys.get(roomId)?.get(version);
    const spaceKey = row && this.spaceKeys.get(info.spaceId)?.get(row.spaceKeyVersion);
    if (!spaceKey || !mine) return 0;
    try {
      const key = e2ee.unwrapKey(row.wrapped, spaceKey, e2ee.keyContext.roomBySpace(roomId, version, info.spaceId, row.spaceKeyVersion));
      return e2ee.keyFingerprint(key) === e2ee.keyFingerprint(mine) ? row.spaceKeyVersion : 0;
    } catch { return 0; }
  }

  // 공개 줄이 내가 가진 열쇠와 다른 열쇠를 담고 있는지. 같은 줄은 한 번만 봅니다(견줄 열쇠가 아직 없으면 다음에 다시)
  #openDiffers(roomId, version) {
    const info = this.rooms.get(roomId), row = info.shared.get(version);
    if (!this.spaceKeys.get(info.spaceId)?.get(row.spaceKeyVersion) || !this.roomKeys.get(roomId)?.get(version)) return false;
    this.openSeen.set(`${roomId}|${version}`, row.sig);
    return !this.#openedBy(roomId, version);
  }

  // 비공개로 바뀐 채널의 이 번호가 정말 공개였는지. 줄이 내 열쇠와 같다는 것만으로는 모릅니다: 그 번호를 알던 사람은 내보내진 뒤에도 자기 워크스페이스 열쇠로 그런 줄을 꾸밀 수 있어요.
  //   ① 서버가 공개라고 하던 때에 내 앱이 그 번호의 줄을 풀어 봤거나(#noteOpen. 내가 공개 줄과 함께 만든 번호도 같음. 그보다 앞 번호도 함께 열려 있던 것이에요)
  //   ② 내가 이 채널의 열쇠를 가진 사람으로 확인한 구성원(나 포함)이 서명한 줄이거나
  //   ③ 공개인 것을 내가 직접 봤고 그 뒤로 비공개인 것은 보지 않은 채널에서, 워크스페이스 열쇠를 가진 사람으로 확인했고 이 채널에서 나간 것을 보지 않은 사람이 서명한 줄일 때만.
  //      스스로 들어온 사람은 채널 열쇠를 공개 줄로만 받아 ②로는 확인되지 않아요. 내가 꺼져 있던 동안 그 사람의 앱이 만든 번호에서 비공개로 바꿔도 있던 사람이 빠지지 않게 합니다.
  // 그 밖의 사람의 서명은 세지 않아요(내보낸 사람의 다른 계정이거나, 채널에 없던 구성원이 내보낸 사람을 도운 것일 수 있음).
  // 돌려주는 것: 그 줄을 잠근 워크스페이스 열쇠의 번호, 아니면 0
  #wasOpen(roomId, version) {
    const tk = tkey('room', roomId), info = this.rooms.get(roomId), row = info?.shared?.get(version), by = this.#openedBy(roomId, version);
    if (!by || info.open || this.trust.left[tk]?.open >= version) return by;
    const left = this.trust.left[tk] || {};
    const known = row.by === this.me.userId || this.#holderUpTo(tk, row.by) > 0
      || (left.open >= (left.shut || 0) && !this.#leftAt(tk, row.by) && this.#holderUpTo(tkey('space', info.spaceId), row.by) > 0);
    return known && this.#signedBy(row.by, row.text, row.sig, tk, version) ? by : 0;
  }
  // 'open' 칸: 서버가 공개라고 하던 때에 내가 공개 줄로 열리는 것을 확인했거나 공개 줄과 함께 만든 가장 큰 번호. 'shut' 칸: 그 뒤에 비공개로 새로 만든 번호를 처음 봤을 때의 번호
  #noteOpen() {
    for (const [roomId, r] of this.rooms) {
      const left = this.trust.left[tkey('room', roomId)];
      if (!r.open && !r.stale && left?.open && r.version > left.open && !(left.shut > left.open)) { left.shut = r.version; this.trustDirty = true; }
      if (!r.open || r.version <= (left?.open || 0) || !this.#openedBy(roomId, r.version)) continue;
      this.#sawOpen(roomId, r.version);
    }
  }
  #sawOpen(roomId, version) {
    const tk = tkey('room', roomId);
    (this.trust.left[tk] = this.trust.left[tk] || {}).open = version;
    this.trustDirty = true;
  }

  // 그 사람이 스스로 열 수 있는(내가 공개 줄을 채우면 되는) 번호인지: 공개 채널이거나, 비공개로 바뀌었어도 공개였던 때의 번호
  #opensItself(roomId, version) {
    return !!this.#openWith(roomId) && (!!this.rooms.get(roomId).open || this.#wasOpen(roomId, version) > 0);
  }

  // 공개 줄이 없는 번호를 채웁니다(이미 있던 공개 채널, 옛 앱이 만든 번호, 올린 사람이 떠난 줄). 사람이 할 일은 없습니다. 기다리는 사람이 있는 채널부터, 나머지는
  // 아무 순서로 합니다(여러 앱이 같은 채널을 함께 채우지 않게). 비공개로 바뀐 채널은 공개였던 번호의 줄을 올린 사람이 떠났을 때만 다시 잠급니다(그때 들어온 사람이 계속 열게).
  async #fillOpen(requests, attempt) {
    const wanted = new Set(requests.filter((r) => r?.kind === 'room').map((r) => r.targetId));
    const todo = [];
    for (const [roomId, r] of this.rooms) {
      if (!r.joined || !(r.open || r.shared) || !(r.version > 0) || !this.#openWith(roomId)) continue;
      const mine = this.mine.get(tkey('room', roomId));
      const lacking = await this.#whenKnown(() => [...(this.roomKeys.get(roomId) || new Map()).keys()].filter((v) => v <= r.version && mine?.has(v) && (r.shared?.get(v)?.retired ? r.open || this.#wasOpen(roomId, v) : r.open && !r.shared?.has(v))).sort((a, b) => a - b));
      if (!lacking) return; // 그사이 계정이 바뀜
      if (lacking.length) todo.push({ roomId, lacking, at: wanted.has(roomId) ? -1 : Math.random() });
    }
    // 이미 있는 줄이 내 열쇠와 다르면(구성원 한 명이 가짜로 채움) 바꿔 달라고 올립니다. 내 몫의 줄로 받은 번호만이고, 서버는 한 사람에게 번호마다 한 번만 받아 다툼이 되풀이되지 않아요.
    let looks = OPEN_BATCH;
    for (const [roomId, r] of this.rooms) {
      if (!r.joined || !r.open || !r.shared || !this.#openWith(roomId)) continue;
      const wrong = [];
      for (const [v, row] of r.shared) {
        if (row.retired || !row.sig || row.by === this.me.userId || !r.own?.has(v) || this.openSeen.get(`${roomId}|${v}`) === row.sig || (looks -= 1) < 0) continue;
        if (this.#openDiffers(roomId, v)) wrong.push(v);
      }
      if (wrong.length) todo.push({ roomId, lacking: wrong, differs: true, at: Math.random() });
    }
    let left = OPEN_BATCH;
    for (const { roomId, lacking, differs } of todo.sort((a, b) => a.at - b.at)) {
      for (let i = 0; i < lacking.length && left > 0; i += OPEN_SEND) {
        const versions = lacking.slice(i, i + Math.min(OPEN_SEND, left));
        left -= versions.length;
        await attempt(async () => {
          const space = this.#openWith(roomId), have = this.roomKeys.get(roomId), links = this.links.get(tkey('room', roomId));
          if (!space || !have) return;
          const out = await this.api('POST', `/api/rooms/${roomId}/keys/open`, { keys: versions.map((v) => this.#openRow(roomId, v, have.get(v), links?.get(v) || { prev: 0, proof: '' }, space)), ...(differs ? { differs: true } : {}) });
          if (out?.added > 0) this.#syncLater(OPEN_GAP_MS); // 올린 줄이 열리는 것을 봐 둬요(#noteOpen)
        });
      }
      if (left <= 0) { this.#syncLater(OPEN_GAP_MS); return; }
    }
  }

  // ---------- 초대 링크: 아무도 켜져 있지 않아도 엽니다(docs/e2ee-design.md 2절)
  // 링크의 비밀값에서 잠금 쌍과 서명 쌍을 뽑습니다(e2ee.inviteKeys). 만든 앱이 채널 열쇠를 그 잠금 쌍으로 잠가 서명한 초대와 함께 서버에 두고, 들어온 앱이 비밀값으로 열어 자기 몫으로 다시 잠급니다.
  // 서버는 비밀값을 몰라 열쇠를 열거나 초대·쓴 사람을 꾸미지 못합니다.

  // 링크 만들기: 새 비밀값과, 서버에 함께 둘 것. 채널 열쇠를 아직 하나도 못 받았거나 본인을 확인하지 않은 동안이면 예전처럼 서버가 링크를 만들게 둡니다.
  async #makeInvite(roomId, body) {
    const generation = this.generation;
    await this.sync().catch(() => {});
    if (generation !== this.generation || !this.serverId || ['ask', 'some'].includes(this.myRestore?.how)) return body;
    const secret = e2ee.newInviteSecret(), link = e2ee.inviteKeys(secret), spaceId = this.rooms.get(roomId)?.spaceId, passes = [];
    for (const [kind, targetId] of [['room', roomId], ['space', spaceId]]) {
      if (kind === 'space' && this.spaces.get(spaceId)?.isDefault) continue; // 모두가 이미 있는 곳
      const pass = await this.#passFor(kind, targetId, link); // 워크스페이스 것은 밖 사람에게 만든 링크에만 서버가 둬요
      if (generation !== this.generation) return body;
      if (pass) passes.push(pass);
      else if (kind === 'room') return body;
    }
    this.madeInvites.set(body, secret);
    return { ...body, hashes: [e2ee.sha256Hex(link.token), e2ee.sha256Hex(secret)], passes };
  }
  async #passFor(kind, targetId, link) {
    const info = (kind === 'space' ? this.spaces : this.rooms).get(targetId), { userId: by, publicKey, signPublicKey, signKey } = this.me;
    // 지금 번호를 아직 못 받았으면 가진 가장 큰 번호로 초대합니다: 바로 다 열리지는 않아도, 구성원의 앱이 이 초대를 보고 묻지 않고 이어 줘요
    const mine = this.mine.get(tkey(kind, targetId)), version = Math.max(0, ...[...((kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId) || new Map()).keys()].filter((v) => v <= info?.version && mine?.has(v)));
    if (!version) return null;
    // known: 내가 열쇠를 가진 사람으로 확인한 구성원의 지문. 들어온 앱이 혼자 새 번호를 만들어야 할 때 있던 사람을 빼지 않게 합니다.
    const here = info.members.size > LOOK_MEMBERS ? null : await this.api('GET', `/api/${kind}s/${targetId}/keys/members?evidence=1`).catch(() => null);
    if (!this.me) return null;
    const chosen = here ? await this.#recipientsOf(kind, targetId, here.members, new Set(), [], !here.stale && here.version === info.version) : [];
    if (!chosen) return null;
    const known = JSON.stringify(here ? chosen.filter((m) => m.userId !== by && !m.lent && m.upTo > 0).map((m) => [m.userId, pinOf(m)]) : []);
    const pass = { version, top: info.version + (info.stale ? 1 : 0), expiresAt: Date.now() + INVITE_PASS_MS, linkKey: link.linkKey, boxKey: link.boxKey, by, publicKey, signPublicKey };
    const text = e2ee.inviteText.pass({ serverId: this.serverId, kind, targetId, ...pass });
    const signed = { kind, ...pass, known, sig: e2ee.sign(signKey, text), linkSig: e2ee.sign(link.signKey, e2ee.inviteText.made(text, known)) }, generation = this.generation;
    const keys = await this.#sealFor(kind, targetId, { userId: by, publicKey: link.boxKey });
    return generation === this.generation ? { ...signed, keys } : null;
  }

  /** 들어가기 전에 보일 채널 이름(core/inviteLinks.mjs 의 토큰). 끝난 링크·다른 계정의 링크·이름을 주지 않는 옛 서버·끊김이면 ''. 비밀값은 서버로 보내지 않아요. */
  async inviteTitle(token) {
    try {
      const got = await this.api('POST', '/api/invite-links/open', { token: e2ee.isInviteSecret(token) ? e2ee.inviteKeys(token).token : token });
      return typeof got?.title === 'string' ? got.title.trim() : '';
    } catch { return ''; }
  }

  // 링크로 들어가기: 비밀값은 여기서 토큰으로 바꾸고 서버로 보내지 않습니다(로그인이 풀렸거나 열지 못해도).
  async #useInvite(body) {
    const link = e2ee.inviteKeys(body.token), out = { ...body, token: link.token }, generation = this.generation;
    if (!this.me || !this.serverId) return out;
    let got;
    try { got = await this.api('POST', '/api/invite-links/open', { token: link.token }); } catch (e) {
      if (!(e?.status >= 400 && e.status < 500)) throw e; // 연결 문제로 빈손으로 들어가면 링크만 써 버려요
      return out; // 쓸 수 없는 링크면 들어가는 요청이 까닭을 알려요
    }
    if (generation !== this.generation || !this.me) return out;
    const { userId, publicKey, signPublicKey } = this.me;
    out.use = e2ee.sign(link.signKey, e2ee.inviteText.use({ serverId: this.serverId, linkKey: link.linkKey, userId, publicKey, signPublicKey }));
    out.keys = {};
    out.seen = {};
    for (const p of Array.isArray(got?.passes) ? got.passes.slice(0, 2) : []) {
      const rows = (Array.isArray(p?.keys) ? p.keys.slice(0, MAX_ROWS) : []).filter((k) => isVersion(k?.version));
      out.seen[p?.kind] = Math.max(0, ...rows.map((k) => k.version));
      const keys = await this.#openPass(p, rows, link, p?.kind === 'space' ? got.spaceId : got.roomId);
      if (generation !== this.generation) return { ...body, token: link.token };
      if (keys.length) out.keys[p.kind] = keys;
    }
    return out;
  }
  // 링크에 함께 온 것을 확인하고 풀어 내 몫으로 다시 잠급니다. 만든 사람이 누구인지는 서버 말이 아니라 비밀값의 서명으로 압니다.
  // 만든 사람이 잠근 줄은 직접 초대받은 줄처럼 믿고, 나중에 다른 구성원이 채운 번호는 그것과 이어지고 그 번호를 만든 사람의 확인값과 맞을 때만 받습니다(가짜를 기억하지 않게. 빼 두면 들어온 뒤에 받아요).
  async #openPass(p, rows, link, targetId) {
    const { kind } = p, tk = tkey(kind, targetId), have = new Map(), links = new Map(), rest = [];
    if (!['room', 'space'].includes(kind) || !Number.isSafeInteger(targetId) || targetId <= 0 || !isPass(p) || p.linkKey !== link.linkKey || p.boxKey !== link.boxKey) return [];
    const text = e2ee.inviteText.pass({ serverId: this.serverId, kind, targetId, ...p });
    if (!e2ee.verify(p.signPublicKey, text, p.sig) || !e2ee.verify(link.linkKey, e2ee.inviteText.made(text, p.known), p.linkSig)) return [];
    const take = (row, key) => { have.set(row.version, key); links.set(row.version, { prev: row.prev, proof: row.proof }); };
    if (!(await this.#each(rows.map((row) => () => {
      try {
        const key = e2ee.openKey(row.wrapped, link.boxPrivate, (kind === 'space' ? e2ee.keyContext.space : e2ee.keyContext.room)(targetId, row.version));
        if (row.by === p.by && e2ee.verify(p.signPublicKey, e2ee.grantMessage.user({ kind, targetId, version: row.version, userId: p.by, publicKey: p.boxKey, by: p.by, prev: row.prev, proof: row.proof, wrapped: row.wrapped }), row.sig)) take(row, key);
        else rest.push({ row, key });
      } catch { /* 풀리지 않는 줄은 없는 것으로 쳐요 */ }
    })))) return [];
    const m = p.maker, made = ({ row, key }) => row.version !== p.current || typeof m?.held !== 'string' || !isBundle(m)
      || e2ee.checkHoldProof(m.held, key, { kind, targetId, version: row.version, userId: m.userId, publicKey: m.publicKey, signPublicKey: m.signPublicKey });
    for (let n = -1; n !== have.size;) {
      n = have.size;
      for (const x of rest) if (!have.has(x.row.version) && made(x) && this.#chain(kind, targetId, x.row, x.key, have, links) === 'ok') take(x.row, x.key);
    }
    let known = [];
    try { known = JSON.parse(p.known); } catch { /* 없는 것으로 */ }
    this.entering.set(tk, { version: p.version, known: [[p.by, pinOf(p)], ...(Array.isArray(known) ? known.slice(0, LOOK_MEMBERS) : [])] });
    return this.#sealRows(kind, targetId, [...have].map(([version, key]) => ({ version, key, link: links.get(version) })), { userId: this.me.userId, publicKey: this.me.publicKey });
  }
  // 링크로 들어온 뒤 첫 맞추기: 링크를 만든 사람과 그 사람이 알려 준 구성원을 열쇠를 가진 사람으로 적습니다. 서버가 준 지금 열쇠와 지문이 같은 사람만이에요.
  #noteEntered() {
    for (const [tk, { version, known }] of this.entering) {
      const info = (tk.startsWith('s:') ? this.spaces : this.rooms).get(Number(tk.slice(2)));
      if (!info || info.joined === false) continue;
      this.entering.delete(tk);
      this.entered.add(tk);
      for (const x of known) if (Array.isArray(x) && info.members.has(x[0]) && PIN_RE.test(x[1]) && knownPin(this.trust, this.pins?.fp, x[0]) === x[1]) this.#noteHolder(tk, x[0], version);
    }
  }
  // 링크로 막 들어온 앱이 새 번호를 만들면 열쇠를 가진 구성원이 빠지는지(구성원이 많거나 목록 뒤에 들어와 확인할 수 없음). 그러면 이 실행 동안은 만들지 않고 다른 구성원의 앱에 맡깁니다.
  #leavesOut(kind, targetId, members, chosen) {
    if (!this.entered.has(tkey(kind, targetId))) return false;
    const picked = new Set(chosen.map((m) => m.userId));
    return members.some((m) => m?.userId !== this.me.userId && Array.isArray(m?.has) && m.has.length > 0 && !picked.has(m.userId) && !this.unsure.has(m.userId));
  }

  // 서명한 초대를 믿어도 되는지: 만든 사람이 지금 구성원이고, 그 번호의 열쇠를 가진 것을 내가 확인했고, 그 사람의 서명이 맞을 때만. late: 기한이 지난 뒤에도 받는 동안
  async #passOk(kind, targetId, p, late = 0) {
    const tk = tkey(kind, targetId), info = (kind === 'space' ? this.spaces : this.rooms).get(targetId), me = this.me.userId, now = Date.now(), { generation } = this;
    if (!this.serverId || p.version > info.version || now >= p.expiresAt + late || p.expiresAt > now + 2 * INVITE_PASS_MS || (p.by !== me && !info.members.has(p.by))) return false;
    const text = e2ee.inviteText.pass({ serverId: this.serverId, kind, targetId, ...p });
    if (p.by === me) return [this.me.signPublicKey, ...(this.trust.users[me]?.old || []).filter((o) => p.version <= (o[2]?.[tk] || 0)).map((o) => o[1])].some((k) => e2ee.verify(k, text, p.sig));
    // 내가 초대했거나 방금 확인한 사람(열쇠를 다 건네는 중)이 한 초대도 받아요: 링크로 들어온 사람이 이어서 초대한 때
    if (this.#holderUpTo(tk, p.by) < p.version && !this.#invitedIn(tk).has(p.by)) {
      const seen = `pass|${tk}|${p.by}|${p.version}|${info.version}|${info.stale}`;
      if (now - (this.lentLooked.get(seen) ?? -LENT_LOOK_MS) < LENT_LOOK_MS) return false;
      const out = await this.api('GET', `/api/${kind}s/${targetId}/keys/members?evidence=1&who=${p.by}`).catch(() => null);
      if (!out || generation !== this.generation) return false;
      const chosen = await this.#recipientsOf(kind, targetId, out.members, new Set(), [p.by], !out.stale && out.version === info.version);
      if (!chosen) return false;
      this.lentLooked.set(seen, now);
      const upTo = chosen.find((m) => m.userId === p.by && !m.lent)?.upTo || 0;
      if (upTo) this.#noteHolder(tk, p.by, upTo);
      // 공개 줄로 들어와 자기 몫이 없는 사람이 만든 링크: 워크스페이스 열쇠를 가진 것으로 확인해요
      const need = upTo < p.version && info.open ? this.#openedBy(targetId, p.version) : 0;
      if (upTo < p.version && !(need && (await this.#inSpace(info.spaceId, [p.by], need)).has(p.by))) return false;
      if (generation !== this.generation) return false;
      this.lentLooked.delete(seen);
    }
    const by = this.unsure.get(p.by); // 본인인지 모르는 사람이 지금 열쇠로 한 초대는 쓰지 않아요
    return !(restoreOf(by) === 'ask' && e2ee.verify(by.signPublicKey, text, p.sig)) && this.#signedBy(p.by, text, p.sig, tk, p.version);
  }

  // 링크로 들어온 사람: 확인된 구성원이 서명한 초대이고 링크의 비밀값으로 "이 사람이 썼다"고 서명돼 있으면, 내가 직접 초대한 사람과 같이 다룹니다(#openInvite).
  // 묻지 않고 새 번호에 넣고, 가진 열쇠를 내 서명으로 건넵니다(#giveInvited). 그러면 서버가 그 사람이 스스로 잠근 줄을 내 줄로 바꿔, 이 초대를 보지 못한 앱에도 증거가 됩니다.
  // 앱마다 링크 하나를 한 번만 확인합니다: 그 뒤는 직접 초대와 같은 규칙이라, 서버가 쓴 초대를 다시 내밀어도(나간 사람을 되살리거나 다른 사람 것으로) 쓰지 않습니다.
  async #meetEntered(generation, asked) {
    const now = Date.now();
    for (const [kind, map, keys] of [['space', this.spaces, this.spaceKeys], ['room', this.rooms, this.roomKeys]]) for (const [targetId, info] of map) {
      const tk = tkey(kind, targetId), size = keys.get(targetId)?.size;
      if (!size || info.joined === false) continue;
      for (const { userId, pass, use } of info.entered || []) {
        await this.#rest(); // 처음 보는 초대는 한 사람에 5ms 쯤이에요
        if (generation !== this.generation || !this.me) return;
        const seen = `enter|${tk}|${userId}|${info.version}|${size}`, id = usedId(pass);
        const left = this.trust.left[tk] || {};
        // 링크를 만든 뒤에 나간 것을 내가 본 사람(그 뒤에 다시 넣은 적 없음): 서버가 그 링크나 구성원 줄을 되살린 것일 수 있어 쓰지 않아요. 나간 뒤에 만든 새 링크는 번호(top)가 더 커요
        if (left[`out:${userId}`] >= pass.top && !(left[`back:${userId}`] >= left[userId])) continue;
        if (userId === this.me.userId || !info.members.has(userId) || (pass.by !== this.me.userId && !info.members.has(pass.by)) || now >= pass.expiresAt + INVITE_LATE_MS || Object.keys(left).some((k) => k.startsWith(id)) || now - (this.lentLooked.get(seen) ?? -LENT_LOOK_MS) < LENT_LOOK_MS || !isPass(pass) || !isBundle(use)) continue;
        // 구성원이 많은 곳: 급하지 않으면 켜진 앱 가운데 몇 명만 해요
        if (info.members.size > LOOK_MEMBERS && !info.stale && Math.random() * info.members.size > LOOK_MEMBERS && !asked.some((r) => r?.kind === kind && r.targetId === targetId && r.userId === userId)) continue;
        if (!e2ee.verify(pass.linkKey, e2ee.inviteText.use({ serverId: this.serverId, linkKey: pass.linkKey, userId, publicKey: use.publicKey, signPublicKey: use.signPublicKey }), use.sig)) continue;
        if (!(await this.#passOk(kind, targetId, pass, INVITE_LATE_MS))) { if (generation !== this.generation || !this.me) return; continue; }
        if (knownPin(this.trust, this.pins?.fp, userId) !== pinOf(use)) {
          // 처음 보는 사람이거나, 들어온 뒤에 열쇠가 바뀐 사람(쓰던 기기의 서명이나 이메일로 확인된 것만)
          const bundle = await this.#bundleOf(userId);
          if (generation !== this.generation || !this.me) return;
          if (!bundle || !['same', 'new'].includes(this.#pin(userId, bundle)) || !(pinOf(bundle) === pinOf(use) || restoreOf(bundle) === 'mail' || this.#replacedBy(userId, bundle, use.signPublicKey))) continue;
        }
        if (generation !== this.generation || !this.me) return;
        this.lentLooked.set(seen, now);
        this.#noteBack(tk, userId);
        (this.trust.left[tk] = this.trust.left[tk] || {})[id + userId] = 1;
        this.trustDirty = true;
        this.#openInvite(tk, userId, stateNo(info));
      }
    }
  }

  // 살아 있는 링크에 빠진 번호를 채웁니다: 링크를 만든 뒤 누가 나가 새 번호가 생겨도 아무도 없이 열리게. 잠글 곳(boxKey)은 확인된 초대에 적힌 것만 씁니다.
  async #fillLinks(attempt) {
    let left = OPEN_BATCH;
    for (const [kind, map, keys] of [['space', this.spaces, this.spaceKeys], ['room', this.rooms, this.roomKeys]]) for (const [targetId, info] of map) {
      const tk = tkey(kind, targetId), mine = this.mine.get(tk);
      for (const { id, from, has, pass } of info.links || []) {
        const versions = [...(keys.get(targetId) || new Map()).keys()].filter((v) => v >= from && v <= info.version && !has.includes(v) && mine?.has(v)).sort((a, b) => b - a);
        if (info.joined === false || !versions.length || Object.keys(this.trust.left[tk] || {}).some((k) => k.startsWith(usedId(pass)))) continue;
        if (left <= 0) { this.#syncLater(OPEN_GAP_MS); return; }
        await attempt(async () => {
          if (!(await this.#passOk(kind, targetId, pass)) || !this.me) return;
          const some = versions.slice(0, left);
          left -= some.length;
          const sealed = await this.#sealFor(kind, targetId, { userId: pass.by, publicKey: pass.boxKey }, some);
          if (sealed.length) await this.api('POST', '/api/keys/invites', { id, kind, keys: sealed });
        });
        if (!this.me) return;
      }
    }
  }

  // 사람들이 이 방이 속한 워크스페이스의 열쇠를 version 번까지 가진 것을 서명으로 확인합니다(#recipients). 서버가 끼워 넣기만 한 사람은 여기서 걸러집니다.
  // 많으면 구성원 모두의 줄을 한 번에 읽습니다.
  async #inSpace(spaceId, ids, version) {
    const ok = new Set();
    for (const who of ids.length > WELCOMES ? [0] : ids) {
      const info = await this.api('GET', `/api/spaces/${spaceId}/keys/members?evidence=1${who ? `&who=${who}` : ''}`).catch(() => null);
      const chosen = this.me && info ? await this.#recipientsOf('space', spaceId, info.members, new Set(), ids) : [];
      if (!this.me || !chosen) return ok;
      for (const m of chosen) if (ids.includes(m.userId) && !m.lent && m.upTo >= version) ok.add(m.userId);
    }
    return ok;
  }

  // 공개 줄로 들어와 지금 번호의 자기 몫이 없는 사람에게 자기 몫을 건넵니다. 묻지 않습니다. 그 채널이 비공개가 되거나 옛 앱이 새 번호를 만들 때 끊기지 않게 하는 것입니다.
  // 워크스페이스 열쇠를 가진 것이 확인된 사람에게, 진짜 공개 줄이 있는 번호만 줍니다(그 사람이 이미 스스로 열 수 있는 것). 확인되지 않으면 그대로 둡니다.
  async #welcome(generation, attempt) {
    const now = Date.now(), todo = [];
    for (const [roomId, r] of this.rooms) {
      if (!r.open || r.stale || !r.newcomers?.size) continue;
      const need = this.#openedBy(roomId, r.version);
      if (!need) continue;
      for (const userId of r.newcomers) {
        const seen = `open|${roomId}|${userId}|${r.version}`;
        if (userId !== this.me.userId && r.members.has(userId) && now - (this.lentLooked.get(seen) ?? -LENT_LOOK_MS) >= LENT_LOOK_MS) todo.push({ roomId, r, userId, need, seen, at: Math.random() });
      }
    }
    todo.sort((a, b) => a.at - b.at);
    for (const { roomId, r, userId, need, seen } of todo.slice(0, WELCOMES)) {
      await attempt(async () => {
        this.lentLooked.set(seen, now);
        if (!(await this.#inSpace(r.spaceId, [userId], need)).has(userId) || generation !== this.generation) return;
        const bundle = await this.#bundleOf(userId);
        if (generation !== this.generation || !bundle || !['same', 'new'].includes(this.#pin(userId, bundle)) || this.trust.denied[`grant:room:${roomId}:${userId}:${bundleId(bundle)}`]) return;
        const keys = await this.#sealFor('room', roomId, { userId, publicKey: bundle.publicKey }, [...r.shared.keys()].filter((v) => this.#openedBy(roomId, v)));
        if (!keys.length || generation !== this.generation) return;
        await this.api('POST', '/api/keys/grants', { kind: 'room', targetId: roomId, userId, keys });
        if (generation === this.generation) this.#noteHolder(tkey('room', roomId), userId, Math.max(...keys.map((k) => k.version)));
      });
      if (generation !== this.generation || !this.me) return;
    }
    if (todo.length > WELCOMES) this.#syncLater(OPEN_GAP_MS);
  }

  // 열쇠가 바뀐 것을 내가 받아들이지 않은 구성원이, 함께 있는 방의 열쇠를 내가 믿는 구성원에게서 받은 증거가 있는지 서버에서 읽어 적어 둡니다(#lentUpTo).
  // 건네준 구성원이 나가기 전에 봐 둬야 그 뒤에도 서로 끊기지 않아요. 공간은 그 사람이 만든 열쇠를 받지 못하고 있을 때만 봅니다(전체 워크스페이스는 구성원이 많음).
  // held: 그런 사람이 만든 열쇠라 받지 않고 둔 곳들. 증거가 있으면 한 번 더 봅니다.
  async #lookLent(generation, held) {
    const changed = [...this.unsure].filter(([, b]) => restoreOf(b) !== 'ask').map(([userId, b]) => ({ ...b, userId }));
    if (!changed.length) return;
    const now = Date.now(), byId = new Map(changed.map((who) => [who.userId, who])), looks = [];
    for (const h of held) for (const by of new Set(h.later.values())) if (byId.has(by)) looks.push([h.kind, h.targetId, byId.get(by)]);
    for (const [roomId, r] of this.rooms) if (r.joined && this.roomKeys.get(roomId)?.size) for (const who of changed) if (r.members.has(who.userId)) looks.push(['room', roomId, who]);
    let left = LENT_LOOKS;
    for (const [kind, targetId, who] of looks) {
      const tk = tkey(kind, targetId), seen = `${tk}|${who.userId}|${bundleId(who)}|${(kind === 'space' ? this.spaces : this.rooms).get(targetId)?.version}`;
      if (this.#lentNoted(tk, who) || this.#refused(kind, targetId, who) || now - (this.lentLooked.get(seen) ?? -LENT_LOOK_MS) < LENT_LOOK_MS || (left -= 1) < 0) continue;
      const info = await this.api('GET', `/api/${kind}s/${targetId}/keys/members?evidence=1&who=${who.userId}`).catch(() => null);
      if (generation !== this.generation || !this.me) return;
      if (!info) continue;
      this.lentLooked.set(seen, now);
      if (!(await this.#recipientsOf(kind, targetId, info.members))) return; // 고르는 동안 확인한 증거를 적어요(#noteLent). 고른 것은 쓰지 않아요
    }
    for (const h of held) {
      if (![...h.later.values()].some((by) => byId.has(by) && this.#lentNoted(tkey(h.kind, h.targetId), byId.get(by)))) continue;
      h.later = (await this.#admit(h.kind, h.targetId, h.rows, h.have)).later;
      if (generation !== this.generation || !this.me) return;
    }
  }

  // 나간 것을 본 사람이 다시 구성원이면, 내가 믿는 구성원이 그 뒤에 다시 건넨 줄이 있는지 봐 둡니다. 있으면 정상으로 다시 초대된 사람이라 열쇠를 가진 사람으로 적어,
  // 초대한 사람이 나중에 나가도 끊기지 않습니다. 없으면(서버가 끼워 넣음) 그대로 둡니다: 요청하면 사람에게 묻습니다.
  async #lookBack(generation) {
    const now = Date.now();
    let left = LENT_LOOKS;
    for (const [kind, map, keys] of [['space', this.spaces, this.spaceKeys], ['room', this.rooms, this.roomKeys]]) for (const [targetId, info] of map) {
      const tk = tkey(kind, targetId);
      if (!keys.get(targetId)?.size || info.joined === false) continue;
      for (const id of Object.keys(this.trust.left[tk] || {})) {
        const userId = Number(id), seen = `back|${tk}|${id}|${info.version}`;
        if (!info.members.has(userId) || this.#holderUpTo(tk, userId) || now - (this.lentLooked.get(seen) ?? -LENT_LOOK_MS) < LENT_LOOK_MS || (left -= 1) < 0) continue;
        const out = await this.api('GET', `/api/${kind}s/${targetId}/keys/members?evidence=1&who=${userId}`).catch(() => null);
        if (generation !== this.generation || !this.me) return;
        if (!out) continue;
        this.lentLooked.set(seen, now);
        const chosen = await this.#recipientsOf(kind, targetId, out.members);
        if (!chosen) return;
        const upTo = chosen.find((m) => m.userId === userId && !m.lent)?.upTo || 0;
        if (!upTo) continue;
        this.#noteHolder(tk, userId, upTo);
        for (const [at, by, version] of this.returned) if (at === tk && by === userId) this.#noteHolder(tk, by, version);
      }
    }
  }

  // 내가 가진 지금 번호 가운데 서버의 내 줄에 확인값이 없는 것을 모아 올립니다. 구성원의 앱이 나를 열쇠를 가진 사람으로 알아보고(#lookAround), 내가 건넨 줄을 받은 앱이 확인하는 데
  // 씁니다(#giverHolds). 지난 번호의 것은 그 번호를 남에게 건넬 때 함께 올립니다(#sealFor).
  async #fillHeld(places, attempt) {
    const todo = [];
    for (const [kind, rows] of places) for (const x of rows) {
      const targetId = kind === 'space' ? x?.spaceId : x?.roomId, version = x?.version;
      if (!(Array.isArray(x?.keys) ? x.keys.slice(0, MAX_ROWS) : []).some((k) => k?.version === version && k.held === false)) continue;
      if ((kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.has(version)) todo.push({ kind, targetId, version });
    }
    for (let i = 0; i < todo.length; i += HOLD_SEND) await attempt(async () => {
      const list = [];
      for (const { kind, targetId, version } of todo.slice(i, i + HOLD_SEND)) {
        const key = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.get(version);
        if (key) list.push({ kind, targetId, version, held: this.#holdProof(kind, targetId, version, key) });
      }
      if (list.length) await this.api('POST', '/api/keys/held', { list });
    });
  }

  #holdProof(kind, targetId, version, key) {
    return e2ee.holdProof(key, { kind, targetId, version, userId: this.me.userId, publicKey: this.me.publicKey, signPublicKey: this.me.signPublicKey });
  }

  // 함께 있는 구성원을 미리 확인해 둡니다. 새 번호는 누가 나간 뒤에 만드는데, 그때는 늦어요: 나간 사람이 서명한 줄은 증거가 되지 못하고(그 사람이 초대한 구성원을 모두 모르게 됨),
  // 갓 들어온 앱은 자기를 초대한 사람 말고는 아무도 몰라요. 그래서 아무도 나가지 않은 동안(바꿔야 하지 않을 때) 봐 두고 열쇠를 가진 사람으로 적습니다.
  // 줄기는 지금 번호를 만든 사람입니다: 그 번호의 열쇠로 만든 확인값(held)이 맞으면 그 번호를 가진 사람이에요. 나머지는 지금처럼 그런 사람이 서명한 줄로 확인합니다(#recipients).
  // 지금 번호까지 받은 것이 확인되는 사람만 적습니다: 앞 번호의 줄만 있는 사람은 내보내졌다가 서버에서 되살아난 사람일 수 있어요.
  // 구성원이 많은 곳(비공개로 바뀐 공개 채널은 빼고. 스스로 들어온 사람은 바꾼 사람의 줄만이 증거예요)과, 누구나 워크스페이스 열쇠로 여는 공개 채널은 보지 않습니다.
  // 내가 비밀번호를 다시 정하기 전부터 있던 곳(renewed)도 보지 않아요: 누가 나갔는지의 기억까지 비어 있어, 열쇠를 다시 준 사람 말고도 많은 사람을 한꺼번에 알게 되면
  // 전에 내보낸 사람이 서버에서 되살아나 있을 때 그 사람까지 다음 번호에 넣게 돼요(docs/e2ee-design.md 7절). 본인인지 확인되지 않은 계정(ask·some)도 같아요.
  // 맞추기와 따로 돌며 한 번에 한 곳만 읽고, 이어서 LOOK_SLICE_MS 를 넘기면 쉽니다. 확인한 것은 기억에 남아 다음에 켤 때는 읽지 않아요.
  #lookSoon(ms) {
    if (!this.me || (this.lookTimer && this.lookAt <= Date.now() + ms)) return;
    clearTimeout(this.lookTimer);
    this.lookAt = Date.now() + ms;
    this.lookTimer = setTimeout(() => {
      this.lookTimer = null;
      this.#lookAround(this.generation, 1).then((more) => { if (more) this.#lookSoon(LOOK_GAP_MS * (1 + Math.random())); }).catch((e) => this.emit('problem', e));
    }, ms);
    this.lookTimer.unref?.();
  }

  // most: 읽을 곳의 수. 돌려주는 것: 볼 곳이 더 남았는지
  async #lookAround(generation, most = Infinity) {
    if (!this.me || !this.trust || this.trustBroken || this.lookRun === generation || ['ask', 'some'].includes(this.myRestore?.how)) return false;
    this.lookRun = generation;
    let since = Date.now(), did = 0;
    const alive = () => generation === this.generation && !!this.me;
    const rest = async () => {
      if (Date.now() - since < LOOK_SLICE_MS) return;
      await new Promise((resolve) => setTimeout(resolve, 0));
      since = Date.now();
    };
    try {
      let known = Object.values(this.trust.holders).reduce((n, map) => n + Object.keys(map).length, 0);
      const places = [...[...this.rooms.keys()].map((id) => ['room', id]), ...[...this.spaces.keys()].map((id) => ['space', id])];
      for (const [kind, targetId] of places.sort((a, b) => (b[0] === 'room' && this.joinedNow.has(b[1])) - (a[0] === 'room' && this.joinedNow.has(a[1])))) {
        await rest();
        if (!alive()) return false;
        const x = this.#lookable(kind, targetId);
        if (!x) continue;
        if (did >= most) return true;
        if (known > LOOK_KNOWN) break;
        did += 1;
        const n = await this.#lookAt(x, rest, alive);
        known += n;
        this.lookNew += n;
        if (!alive()) return false;
      }
      if (did) this.lookNew = LOOK_SAVE; // 다 봤으니 저장
    } finally {
      if (this.lookRun === generation) this.lookRun = -1;
      if (this.lookNew >= LOOK_SAVE && alive() && !this.running) await this.#saveLook(generation);
    }
    return false;
  }
  // 맞추기와 따로 확인한 것을 저장합니다. 맞추는 중이면 그 끝에서 함께 저장해요
  async #saveLook(generation) {
    this.lookNew = 0;
    if (this.trustDirty) { await this.#saveTrust(generation); if (generation === this.generation) this.#saveLocal(); }
  }

  // 볼 곳인지: 확인하지 못한 구성원이 있고, 바로 전에 같은 사람들을 보지 않았을 때
  #lookable(kind, targetId) {
    const info = (kind === 'space' ? this.spaces : this.rooms).get(targetId), tk = tkey(kind, targetId);
    const now = kind === 'room' ? this.joinedNow.get(targetId) : null;
    if (!info || info.stale || info.renewed || info.open || info.isDefault || info.orgHome || info.joined === false || info.members.size + (now?.size || 0) < 3 || (info.members.size > LOOK_MEMBERS && !info.shared) || !(kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.has(info.version)) return null;
    const who = [...new Set([...info.members, ...(now || [])])].filter((id) => id !== this.me.userId && !this.#holderUpTo(tk, id)), last = this.looked.get(tk);
    if (!who.length) return null;
    const sign = `${info.version}:${who.sort((a, b) => a - b).join()}`;
    return last?.sign === sign && Date.now() < last.until ? null : { kind, targetId, tk, version: info.version, who, sign };
  }

  async #lookAt({ kind, targetId, tk, version, who, sign }, rest, alive) {
    const byId = new Map(), me = this.me.userId;
    this.looked.set(tk, { sign, until: Date.now() + 10 * this.lookMs }); // 읽지 못했거나 그사이 바뀌었으면 다른 곳부터 보고 나중에
    for (const one of who.length <= LOOK_EACH ? who : [0]) {
      const out = await this.api('GET', `/api/${kind}s/${targetId}/keys/members?evidence=1${one ? `&who=${one}` : ''}`).catch(() => null);
      if (!alive()) return 0;
      if (out && (out.stale || out.version !== version)) return 0; // 그사이 바뀜: 다음에 맞춘 뒤 다시 봐요
      for (const m of Array.isArray(out?.members) ? out.members.slice(0, MAX_MEMBERS) : []) if (Number.isSafeInteger(m?.userId)) byId.set(m.userId, m);
    }
    const rows = (m) => (Array.isArray(m.rows) ? m.rows.slice(0, 20) : []);
    // 그 사람과, 그 사람에게 건넨 사람, 또 그 사람에게 건넨 사람 …(증거로 이어질 수 있는 사람만 함께 봐요. 모두를 다시 보지 않게)
    const chain = (m) => {
      const near = new Map([[m.userId, m]]);
      for (const x of near.values()) for (const row of rows(x)) if (near.size < 12 && row?.by !== me && byId.has(row?.by)) near.set(row.by, byId.get(row.by));
      return [...near.values()];
    };
    const left = new Set(who.filter((id) => byId.has(id)).sort((a, b) => !!byId.get(b).held - !!byId.get(a).held));
    const rooted = [...byId.values()].some((m) => m.held);
    let n = 0;
    for (let before = 0; left.size && left.size !== before;) {
      before = left.size;
      for (const id of [...left]) {
        await rest();
        const now = alive() && (kind === 'space' ? this.spaces : this.rooms).get(targetId);
        if (!now || now.stale || now.version !== version) return n;
        const m = byId.get(id), near = chain(m);
        if (!left.has(id) || !(m.held || near.some((x) => x !== m && this.#holderUpTo(tk, x.userId)) || rows(m).some((row) => row?.by === me))) continue;
        for (const r of this.#recipients(kind, targetId, near, new Set(), [id], true)) {
          if (r.userId !== id || r.lent || !(rooted ? r.upTo >= version : r.upTo > 0 && m.has?.includes(version))) continue;
          this.#noteHolder(tk, id, r.upTo);
          left.delete(id);
          n += 1;
        }
      }
    }
    // 아직 지금 번호를 받지 못한 사람은 곧 받을 수 있어 일찍, 나머지는 한참 뒤에 다시 봐요
    const unknown = who.filter((id) => !this.#holderUpTo(tk, id));
    this.looked.set(tk, { sign: `${version}:${unknown.join()}`, until: Date.now() + (unknown.some((id) => !byId.get(id)?.has?.includes(version)) ? LENT_LOOK_MS : LOOK_AGAIN_MS) });
    return n;
  }

  // 새 열쇠를 누구용으로 잠글지: 서버가 알려 준 구성원 가운데, 열쇠 묶음이 기억과 같고(또는 처음 봄) 아래 가운데 하나인 사람만 고릅니다.
  //   · 나 자신, 내가 이 방을 만들며 넣었거나 직접 초대했지만 아직 다 건네지 못한 사람(intended)
  //   · 내가 전에 이 공간·방의 열쇠를 건넸거나 받은 것을 확인한 사람
  //   · 그런 사람이 서명해 건넨 열쇠 줄을 가진 사람(서버가 준 줄의 서명을 내가 믿는 열쇠로 확인. 줄에는 받는 사람의 공개 열쇠가 묶여 있음).
  //     받는 사람이 나간 것을 내가 봤으면 그때까지의 줄은 세지 않습니다(#leftAt. 서버가 백업의 옛 줄까지 되살려 끼워도 새 번호가 가지 않게)
  //   · 열쇠가 바뀐 것을 내가 아직 받아들이지 않은 사람이지만, 여기에서 내가 믿는 구성원이 그 사람의 지금 열쇠로 이미 건넨 사람(#lentUpTo. 새 번호만)
  // 고르지 않은 구성원 가운데 누가 넣었는지 확인되지 않는 사람은 열쇠 요청으로 받고 그때 사람이 확인합니다. 본인인지 모르는 사람과 그 밖의 열쇠가 바뀐 사람은 그대로 둡니다(#pin).
  // look: 이미 아는 사람이어도 그 사람 몫의 줄을 다시 봐서 확인된 번호를 올릴 사람(#inSpace)
  // roots: 지금 번호를 만든 사람의 확인값(held)도 씁니다. 바꿔야 하지 않을 때 미리 볼 때만이에요(#lookAround): 누가 나간 뒤에는 나간 사람도 그 값을 만들 수 있어요.
  #recipients(kind, targetId, members, intended = new Set(), look = [], roots = false) {
    return this.#choose(kind, targetId, members, this.#pinned(members, intended), intended, look, roots);
  }
  // #recipients 와 같고, 구성원이 많아도 앱이 멈추지 않게 서명 확인을 쉬어 가며 합니다(#whenKnown). 그사이 계정이 바뀌었으면 null
  async #recipientsOf(kind, targetId, members, intended = new Set(), look = [], roots = false) {
    if (!(await this.#each(list(members, MAX_MEMBERS).map((m) => () => isBundle(m))))) return null;
    const pins = this.#pinned(members, intended);
    return (await this.#whenKnown(() => this.#choose(kind, targetId, members, pins, intended, look, roots))) ?? null;
  }
  #pinned(members, intended) {
    const me = this.me.userId;
    // 구성원 모두를 견주는 것은 미리 기억(keep=false: 지문 기록에만 둠)이에요. 내가 이 방을 만들며 넣은 사람(intended)만 직접 주고받는 사람으로 열쇠 기억에 둬요
    // (공간 열쇠를 바꿀 때 수천 명에게 잠가도 열쇠 기억이 커지지 않게. 잠가 건넨 사람은 holders 에 적혀요).
    return new Map(list(members, MAX_MEMBERS).filter((m) => Number.isSafeInteger(m?.userId)).map((m) => [m, m.userId === me ? 'same' : this.#pin(m.userId, m, intended.has(m.userId))]));
  }
  #choose(kind, targetId, members, pins, intended, look, roots) {
    const tk = tkey(kind, targetId);
    const me = this.me.userId;
    const usable = [...pins.keys()].filter((m) => ['same', 'new'].includes(pins.get(m)));
    // upTo: 그 구성원이 이 공간·방의 열쇠를 가진 것이 확인되는 번호. 줄의 서명자는 지금 구성원이어야 하고, 그 줄의 번호는 서명자에게 확인된 번호 이하여야 합니다
    // (나간 사람이 서명한 줄이나, 서명자가 알 수 없던 번호의 줄은 증거가 되지 못함).
    const upTo = new Map([[me, MAX_VERSION]]);
    // 이 번호를 알던 사람이 나간 것을 봤으면 확인값을 쓰지 않습니다(그 사람이 만들 수 있음)
    const version = roots ? (kind === 'space' ? this.spaces : this.rooms).get(targetId)?.version : 0;
    // (나간 것을 본 사람이 스스로 만든 확인값도 쓰지 않습니다: 되살아난 사람도 새 번호를 만들 수 있어요)
    const root = version > 0 && !Object.entries(this.trust.left[tk] || {}).some(([k, v]) => /^\d+$/.test(k) && v >= version) && (kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.get(version);
    for (const m of usable) {
      if (m.userId === me) continue;
      if (intended.has(m.userId)) upTo.set(m.userId, 0);
      if (this.#restoredHere(tk, m)) upTo.set(m.userId, 0); // 다시 들어온 사람: 요청을 기다리지 않고 새 번호부터 함께 건넵니다
      // 서버에 그 사람 몫의 줄이 하나도 없으면 예전 확인을 쓰지 않습니다(방을 나가면 서버가 그 사람의 줄을 지웁니다. 내 앱이 꺼져 있어
      // 나간 것을 보지 못한 사이에 서버가 그 사람을 다시 구성원으로 끼운 경우를 가립니다). 그 사람은 요청으로 받고, 그때 사람이 확인합니다.
      const held = Array.isArray(m.has) && m.has.length ? this.#holderUpTo(tk, m.userId) : 0;
      if (held > 0) upTo.set(m.userId, held);
      if (root && held < version && m.held && !this.#leftAt(tk, m.userId) && Array.isArray(m.has) && m.has.includes(version) && e2ee.checkHoldProof(m.held, root, { kind, targetId, version, userId: m.userId, publicKey: m.publicKey, signPublicKey: m.signPublicKey })) upTo.set(m.userId, version);
    }
    // 비밀번호를 다시 정해 줄이 지워졌을 뿐인 사람(restore)이 전에 서명해 건넨 줄도 남의 증거로 씁니다. 그 사람의 새 열쇠를
    // 받아들일지와는 따로예요: 그 사람이 초대했던 다른 구성원까지 새 번호에서 빠져 글을 못 보고, 엉뚱한 확인 창이 뜨지 않게 합니다.
    for (const m of Array.isArray(members) ? members.slice(0, MAX_MEMBERS) : []) {
      if (restoreOf(m) && Number.isSafeInteger(m.userId) && m.userId !== me && !(upTo.get(m.userId) > 0)) {
        const held = this.#holderUpTo(tk, m.userId);
        if (held > 0) upTo.set(m.userId, held);
      }
    }
    // short: 이미 아는 사람이지만 확인된 번호가 그 사람이 서명한 줄보다 낮은 서명자. 그 사람 몫의 줄도 같은 조건으로 봐서 번호를 올립니다(다른 구성원이 만든 번호를
    // 받은 사람이 누구를 다시 초대했을 때). 모두를 다시 보지 않는 것은 구성원이 많은 공간에서 서명 확인이 늘지 않게 하려는 거예요.
    // 이때만은 나간 사람(gone: 나가기 전에 내가 열쇠를 가진 것을 확인한 사람. 막 돌아와 있어도 같음)의 서명도 씁니다: 그 번호를 만든 사람이 바로 나가면 다른 줄이 없어요. 이미 믿는 구성원이 어느 번호까지
    // 가졌는지만 확인하는 것이고, 나간 사람의 서명만으로 새 사람을 들이지는 않습니다.
    const short = new Set(look);
    const gone = (m, row) => short.has(m.userId) && this.#holderUpTo(tk, m.userId) > 0 && this.trust.holders[tk]?.[row.by] >= row.version;
    const vouched = (m) => Math.max(0, ...(Array.isArray(m.rows) ? m.rows.slice(0, 20) : []).filter((row) => {
      if (!row || row.by === m.userId || !isVersion(row.version) || row.version <= Math.max(this.#leftAt(tk, m.userId), upTo.get(m.userId) || 0)) return false;
      if ((upTo.get(row.by) || 0) < row.version && !gone(m, row)) { if (upTo.has(row.by)) short.add(row.by); return false; }
      return this.#rowSigned(kind, targetId, m, row);
    }).map((row) => row.version));
    for (let grew = true; grew;) {
      grew = false;
      const before = short.size;
      for (const m of usable) {
        if (upTo.has(m.userId) && !short.has(m.userId)) continue;
        const v = vouched(m);
        if (v > 0) { upTo.set(m.userId, v); grew = true; }
      }
      if (short.size > before) grew = true;
    }
    // 증거로 치는 서명자: 지금 구성원이고 열쇠 묶음이 내 기억과 같은 사람(방금 처음 본 사람은 아님)
    const trusted = new Map([...pins].filter(([m, pin]) => pin === 'same' && upTo.get(m.userId) > 0).map(([m]) => [m.userId, upTo.get(m.userId)]));
    const lent = [...pins].filter(([, pin]) => pin === 'changed').map(([m]) => ({ ...m, lent: this.#lentUpTo(kind, targetId, m, trusted) })).filter((m) => m.lent > 0);
    return [...usable.filter((m) => upTo.has(m.userId)).map((m) => ({ ...m, lent: 0, upTo: upTo.get(m.userId) })), ...lent];
  }

  // 열쇠가 바뀐 것을 내가 받아들이지 않은 구성원에게, 여기의 열쇠를 내가 믿는 구성원(trusted: 번호 → 그 사람이 가진 것이 확인된 열쇠 번호)이 지금 열쇠로 건넨
  // 가장 큰 번호(없으면 0). 비밀번호를 다시 정한 뒤 다른 구성원이 다시 열어 줘 잘 쓰던 사람이, 그것을 모르는 내 앱이 새 열쇠를 만들 때마다 끊기지 않게 합니다.
  // 줄의 서명에는 공간·방과 받는 사람의 공개 열쇠가 묶여 있어, 서버가 열쇠를 바꿔치기하거나 줄만 넣어서는 꾸밀 수 없습니다. 그 사람이 나간 것을 본 뒤에는 그때까지의
  // 줄을 쓰지 않고, 내가 여기에서 거절한 사람이면 넣지 않습니다. 그 사람의 열쇠를 받아들이는 것은 아니라서 기억은 그대로 두고, 다른 공간·방에는 쓰지 않습니다.
  // 확인한 것은 적어 두어(#noteLent) 건네준 구성원이 나간 뒤에도 씁니다. 서버에 그 사람 몫의 줄이 하나도 없으면 쓰지 않습니다(위 held 와 같은 까닭).
  #lentUpTo(kind, targetId, m, trusted) {
    const tk = tkey(kind, targetId), left = this.trust.left[tk]?.[m.userId] || 0;
    if (this.#refused(kind, targetId, m) || !Array.isArray(m.has) || !m.has.length) return 0;
    const seen = Math.max(0, ...(Array.isArray(m.rows) ? m.rows.slice(0, 20) : []).filter((row) => row && row.by !== m.userId && isVersion(row.version) && row.version > left
      && (trusted.get(row.by) || 0) >= row.version && this.#rowSigned(kind, targetId, m, row)).map((row) => row.version));
    if (seen) this.#noteLent(tk, m, seen);
    return this.#lentNoted(tk, m);
  }

  // 서버가 보여 준 "그 사람이 받은 열쇠 줄"의 서명이, 줄에 적힌 건넨 사람의 것인지(받는 사람의 번호와 공개 열쇠가 묶여 있음)
  #rowSigned(kind, targetId, member, row) {
    const asked = this.asking?.asked;
    try {
      const text = e2ee.grantMessage.user({ kind, targetId, version: row.version, userId: member.userId, publicKey: member.publicKey, by: row.by, prev: row.prev ?? 0, proof: row.proof || '', wrapped: row.wrapped });
      const by = this.unsure.get(row.by); // 본인인지 모르는 사람이 지금 열쇠로 한 초대는 증거가 아니에요(대신 들어온 사람이 자기 다른 계정을 넣지 못하게)
      const ok = !(restoreOf(by) === 'ask' && this.#verify(by.signPublicKey, text, row.sig)) && this.#signedBy(row.by, text, row.sig, tkey(kind, targetId), row.version);
      return ok && this.asking?.asked === asked;
    } catch {
      return false;
    }
  }

  // 그 사람의 줄이 진짜인지(증거로 쓰는 #vouchedUpTo 와 달리, 줄이 지워진 적이 없다는 것만 봄): 내가 믿는 사람의 서명 말고도,
  // 재설정하기 전의 내가 건넨 줄과 그 사람이 재설정하며 스스로 다시 서명한 줄도 받아요.
  #realRow(req, bundle, pin, row) {
    if (!row || !isVersion(row.version)) return false;
    if (this.#rowSigned(req.kind, req.targetId, { userId: req.userId, publicKey: bundle.publicKey }, row)) return true;
    const tk = tkey(req.kind, req.targetId), me = this.me.userId;
    const keys = row.by === me ? (this.trust.users[me]?.old || []).filter((o) => row.version <= (o[2]?.[tk] || 0)).map((o) => o[1]) : row.by === req.userId && pin === 'same' ? [bundle.signPublicKey] : [];
    try {
      const text = e2ee.grantMessage.user({ kind: req.kind, targetId: req.targetId, version: row.version, userId: req.userId, publicKey: bundle.publicKey, by: row.by, prev: row.prev ?? 0, proof: row.proof || '', wrapped: row.wrapped });
      return keys.some((k) => this.#verify(k, text, row.sig));
    } catch { return false; }
  }

  // 열쇠를 바꿔야 하는데 나는 이 공간·방의 열쇠를 하나도 갖고 있지 않고 다른 구성원은 갖고 있으면, 새 열쇠 만들기는 그 구성원의 앱에 맡깁니다.
  // 내가 만들면 앞 번호와 이어지지 않아 다른 구성원의 앱이 받아들이지 않습니다(비밀번호를 재설정한 직후의 내 앱이 여기에 해당).
  // 아무도 열쇠를 갖고 있지 않을 때(혼자만 있던 방)만 내가 새로 만듭니다.
  #leaveToHolders(info, have) {
    if (!(info.version > 0) || have?.size) return false;
    // heldByOthers: 서버에 다른 사람 몫의 열쇠 줄이 있는지(계정이 중지됐거나 방을 나간 사람의 것 포함. 그 사람이 돌아오면 건네줄 수 있음)
    return !!info.heldByOthers || (Array.isArray(info.members) ? info.members : []).some((m) => m?.userId !== this.me.userId && Array.isArray(m.has) && m.has.length > 0);
  }

  // 새 번호의 열쇠와, 내가 가진 가장 큰 앞 번호의 열쇠로 만든 증거(앞 번호의 열쇠를 알던 사람이 만들었다는 것)
  #nextKey(kind, targetId, version, have) {
    if (version <= this.#known(kind, targetId)) throw new e2ee.E2eeError('key_rollback', ROLLBACK, 'core.keys.rollback');
    const key = e2ee.newKey();
    const prev = Math.max(0, ...[...(have || new Map()).keys()].filter((v) => v < version));
    return { key, prev, proof: prev ? e2ee.chainProof(have.get(prev), { kind, targetId, version, prev }, key) : '' };
  }

  // 한 사람용으로 잠근 열쇠 한 줄(서명 포함). 그 사람의 열쇠로 잠글 수 없으면 null(나머지 사람은 계속 잠급니다).
  #sealRow(kind, targetId, version, key, link, to) {
    try {
      const wrapped = e2ee.sealKey(key, to.publicKey, (kind === 'space' ? e2ee.keyContext.space : e2ee.keyContext.room)(targetId, version));
      const sig = e2ee.sign(this.me.signKey, e2ee.grantMessage.user({ kind, targetId, version, userId: to.userId, publicKey: to.publicKey, by: this.me.userId, prev: link.prev, proof: link.proof, wrapped }));
      return { wrapped, sig, prev: link.prev, proof: link.proof };
    } catch (e) {
      this.emit('problem', e);
      return null;
    }
  }

  // 새 번호를 여러 사람용으로 잠급니다(#sealRow 를 쉬어 가며). 잠글 수 없는 사람은 빠져요. 그사이 계정이 바뀌었으면 null
  // 서버가 한 번에 받는 수(MAX_SEALED)까지만: 넘으면 통째로 거절돼 아무도 받지 못해요. 나는 꼭 들어가고, 넘친 사람은 요청으로 받아요.
  async #sealAll(kind, targetId, version, key, link, members) {
    const sealed = [], me = this.me.userId;
    if (members.length > MAX_SEALED) members = [...members.filter((m) => m.userId === me), ...members.filter((m) => m.userId !== me)].slice(0, MAX_SEALED);
    return (await this.#each(members.map((m) => () => {
      const row = this.#sealRow(kind, targetId, version, key, link, m);
      if (row) sealed.push({ m, row });
    }))) ? sealed : null;
  }
  // 여러 번호를 한 사람용으로. 쉬는 사이 이 공간·방이 목록에서 빠지면 열쇠가 0 으로 지워지므로(#syncOnce) 베껴 두고 잠가요. 그사이 계정이 바뀌었으면 빈 목록
  async #sealRows(kind, targetId, keys, to) {
    const mine = keys.map((x) => ({ ...x, key: copyKey(x.key) })).sort((a, b) => a.version - b.version), out = [];
    const done = await this.#each(mine.map(({ version, key, link }) => () => {
      const row = this.#sealRow(kind, targetId, version, key, link, to);
      if (row) out.push({ version, ...row, held: this.#holdProof(kind, targetId, version, key) });
    }));
    for (const { key } of mine) key.fill(0);
    return done ? out : [];
  }

  // 끝나지 않은 초대가 있는데 목록을 읽은 뒤 열쇠 상태가 또 움직였으면, 그 사이 누가 나갔는지 다시 읽고 만듭니다(#watchInvites 가 본 상태에서만 초대를 씀)
  #movedOn(kind, targetId, info) {
    if (!this.#invitedIn(tkey(kind, targetId), true).size || stateNo(info) === stateNo((kind === 'space' ? this.spaces : this.rooms).get(targetId))) return false;
    this.again = true;
    return true;
  }

  #afterMade(kind, targetId, version, key, link, recipients) {
    const tk = tkey(kind, targetId);
    for (const id of this.#invitedIn(tk)) if (recipients.some((m) => m.userId === id)) this.trust.left[tk][`iv:${id}`] = stateNo({ version, stale: false }); // 내가 그 사람까지 넣어 바꿨어요
    this.#keep(kind === 'space' ? this.spaceKeys : this.roomKeys, targetId, version, key);
    if (!this.links.has(tk)) this.links.set(tk, new Map());
    this.links.get(tk).set(version, link);
    this.mine.set(tk, new Set([...(this.mine.get(tk) || []), version]));
    (this.trust.acc[tk] = this.trust.acc[tk] || {})[version] = e2ee.keyFingerprint(key);
    this.trustDirty = true;
    for (const m of recipients) if (!m.lent) this.#noteHolder(tk, m.userId, version); // 내 기억과 다른 열쇠로 받은 사람(lent)은 열쇠를 가진 사람으로 적지 않습니다
  }

  // 새 공간 열쇠(처음 만들기, 또는 구성원이 빠진 뒤 바꾸기): 확인된 구성원마다 그 사람의 공개 열쇠로 잠가 서명해 올립니다.
  async #newSpaceKey(spaceId) {
    const generation = this.generation;
    const info = await this.api('GET', `/api/spaces/${spaceId}/keys/members?evidence=1`);
    if (generation !== this.generation) return;
    if (info.version > 0 && !info.stale) { this.again = true; return; }
    if (this.#leaveToHolders(info, this.spaceKeys.get(spaceId))) return;
    const version = info.version + 1;
    if (this.#movedOn('space', spaceId, info)) return;
    const { key, prev, proof } = this.#nextKey('space', spaceId, version, this.spaceKeys.get(spaceId));
    const chosen = await this.#recipientsOf('space', spaceId, info.members, this.#invitedIn(tkey('space', spaceId)));
    if (!chosen || this.#leavesOut('space', spaceId, info.members, chosen)) return;
    // 서버에서 가입이 확인된 사람은 요청을 기다리지 않고 함께 잠가요(#grant 의 signupGrant 와 같은 조건). 사람마다 요청하면 큰 회사에서 요청과 알림이 몰려요.
    const { isDefault, orgHome } = this.spaces.get(spaceId) || {}, picked = new Set(chosen.map((m) => m.userId));
    if (isDefault || orgHome) {
      chosen.push(...info.members.filter((m) => m?.signupGrant === true && Number.isSafeInteger(m.userId) && !picked.has(m.userId) && !this.#refused('space', spaceId, m)
        && ['same', 'new'].includes(this.#pin(m.userId, m, false))).map((m) => ({ ...m, lent: 0 })));
    }
    const sealed = await this.#sealAll('space', spaceId, version, key, { prev, proof }, chosen);
    if (!sealed) return;
    await this.api('POST', `/api/spaces/${spaceId}/keys`, { version, held: this.#holdProof('space', spaceId, version, key), keys: sealed.map(({ m, row }) => ({ userId: m.userId, ...row })) });
    if (generation !== this.generation) return;
    this.#afterMade('space', spaceId, version, key, { prev, proof }, sealed.map((x) => x.m));
    this.spaces.set(spaceId, { ...(this.spaces.get(spaceId) || {}), version, stale: false });
  }

  // 새 방 열쇠: 확인된 구성원마다 그 사람의 공개 열쇠로 잠급니다(모든 방이 같습니다). 공개 채널이면 워크스페이스 열쇠로 잠근 한 줄을 함께 올립니다.
  // 앞 번호가 공개였는데 이번에는 공개 줄을 올리지 않으면(비공개로 바뀜), 공개 줄로 들어와 확인할 자기 몫이 없는 사람을 워크스페이스 열쇠로 확인해 함께 넣습니다.
  async #newRoomKey(roomId) {
    const generation = this.generation;
    const info = await this.api('GET', `/api/rooms/${roomId}/keys/members?evidence=1`);
    if (generation !== this.generation) return;
    if (info.version > 0 && !info.stale) { this.again = true; return; }
    const version = info.version + 1;
    const have = this.roomKeys.get(roomId);
    if (this.#leaveToHolders(info, have)) return;
    if (this.#movedOn('room', roomId, info)) return;
    const made = this.#nextKey('room', roomId, version, have);
    const space = info.open === true && !this.trust.left[tkey('room', roomId)]?.dm ? this.#openWith(roomId) : null;
    const chosen = await this.#recipientsOf('room', roomId, info.members, this.#invitedIn(tkey('room', roomId)));
    if (!chosen) return;
    const need = space ? 0 : this.#wasOpen(roomId, info.version), picked = new Set(chosen.map((m) => m.userId));
    if (need) {
      const rest = info.members.filter((m) => Number.isSafeInteger(m?.userId) && !picked.has(m.userId) && ['same', 'new'].includes(this.#pin(m.userId, m, false)));
      const ok = rest.length ? await this.#inSpace(this.rooms.get(roomId).spaceId, rest.map((m) => m.userId), need) : new Set();
      if (generation !== this.generation) return;
      chosen.push(...rest.filter((m) => ok.has(m.userId)).map((m) => ({ ...m, lent: 0 })));
    }
    if (!space && this.#leavesOut('room', roomId, info.members, chosen)) return;
    const sealed = await this.#sealAll('room', roomId, version, made.key, made, chosen);
    if (!sealed) return;
    const recipients = sealed.map((x) => x.m);
    const shared = space && this.#openRow(roomId, version, made.key, made, space);
    try {
      await this.api('POST', `/api/rooms/${roomId}/keys`, { version, held: this.#holdProof('room', roomId, version, made.key), keys: sealed.map(({ m, row }) => ({ userId: m.userId, ...row })), ...(shared ? { shared } : {}) });
    } catch (e) {
      if (!shared || e?.code !== 'bad_keys') throw e;
      this.again = true; // 그사이 비공개로 바뀌어 공개 줄을 받지 않아요: 다시 읽고 만들어요
      return;
    }
    if (generation !== this.generation) return;
    this.#afterMade('room', roomId, version, made.key, { prev: made.prev, proof: made.proof }, recipients);
    const seen = this.trust.left[tkey('room', roomId)];
    if (shared) this.#sawOpen(roomId, version); // 서버가 공개라고 한 때에 내가 공개 줄과 함께 만든 번호
    else if (info.open !== true && seen?.open && !(seen.shut > seen.open)) { seen.shut = version; this.trustDirty = true; } // 내가 비공개로 만든 번호: 다시 맞추기 전에도 적어요
    if (version === 1) for (const m of recipients) this.#closeInvite(tkey('room', roomId), m.userId); // 첫 번호라 이것으로 다 받았어요
    const now = this.rooms.get(roomId) || {};
    this.rooms.set(roomId, { ...now, version, stale: false, ...(shared ? { shared: new Map([...(now.shared || []), [version, shared]]) } : {}) });
  }

  // 요청한 사람이 이미 받은 열쇠 줄 가운데 증거가 되는 것의 가장 큰 번호(없으면 0). 증거가 되려면
  //   · 서명자가 나이거나, 서버가 알려 준 지금 구성원이면서 내가 열쇠를 가진 사람으로 확인한 사람이어야 하고(나간 사람이 서명한 줄은 안 됨)
  //   · 그 줄의 번호가 서명자가 가진 것으로 확인된 번호 이하여야 합니다(서명자가 알 수 없던 번호, 아직 없는 번호의 줄은 안 됨).
  //   · 요청한 사람이 나간 것을 내가 봤으면 그 뒤에 새로 받은 번호여야 합니다(#leftAt).
  #vouchedUpTo(req, bundle) {
    const tk = tkey(req.kind, req.targetId);
    const info = (req.kind === 'space' ? this.spaces : this.rooms).get(req.targetId);
    const have = (req.kind === 'space' ? this.spaceKeys : this.roomKeys).get(req.targetId) || new Map();
    let top = this.#leftAt(tk, req.userId);
    const out = top;
    for (const row of Array.isArray(req.evidence) ? req.evidence.slice(0, 20) : []) {
      if (!row || !isVersion(row.version) || row.by === req.userId || row.version <= top) continue;
      const known = row.by === this.me.userId ? (have.has(row.version) ? row.version : 0) : (info?.members?.has(row.by) ? this.#holderUpTo(tk, row.by) : 0);
      if (known < row.version) continue;
      if (this.#rowSigned(req.kind, req.targetId, { userId: req.userId, publicKey: bundle.publicKey }, row)) top = row.version;
    }
    return top > out ? top : 0;
  }

  // 열쇠 건네주기: 요청한 구성원이 받지 못한 번호 가운데 내가 가진 것을 그 사람의 공개 열쇠로 잠가 서명해 올립니다.
  // 누가 구성원인지는 서버가 알려 주지만, 그대로 믿고 건네지 않습니다. 서버가 대화 전체를 보관하므로(docs/e2ee-design.md 0절),
  // 서버 DB 에 쓸 수 있는 사람이 구성원으로 끼워 넣은 계정에 열쇠가 저절로 가면 그 방의 지난 대화 전체가 읽힙니다.
  //   · 묻지 않고 건네는 경우: 열쇠 묶음이 기억과 같거나 처음 보는 사람이고, 그 사람이 이 공간·방의 열쇠를 가진 것이 확인되는 번호까지입니다.
  //     확인되는 번호는 내가 전에 건넸거나 확인한 번호(#holderUpTo), 또는 내가 열쇠를 가진 사람으로 확인한 구성원(나 포함)이 서명해 건넨 줄이
  //     그 사람에게 있는 번호(#vouchedUpTo. 줄의 서명에 받는 사람의 공개 열쇠가 묶여 있어 서버가 지어낼 수 없음)입니다.
  //     초대받은 사람은 초대한 사람이 서명한 줄이 증거라, 빠진 번호를 묻지 않고 받습니다.
  //   · 이메일로 확인하고 비밀번호를 다시 정한 사람이 그 전부터 계속 여기에 있었다고 서버가 표시한 경우(#restoredHere): 묻지 않고 다시 건넵니다.
  //     내가 그 사람이 나간 것을 본 곳은 묻지도 않고 둡니다(함께 있던 다른 구성원의 앱이 건네요).
  //   · 열쇠가 바뀌었는데 확인되지 않은 사람('changed'·'ask'): 묻지도 알리지도 않고 둡니다.
  //   · 공개 채널의 번호(내가 공개 줄을 채울 수 있을 때): 묻지 않습니다. 공개 줄로 스스로 엽니다(#fillOpen).
  //   · 그 밖(서명된 줄이 없는 처음 보는 사람, 확인된 번호나 restoreSkip 처럼 그때도 받지 못했던 번호): 화면에 물어 사람이 승인한 뒤에 건넵니다.
  async #grant(req) {
    if (!req || !['space', 'room'].includes(req.kind) || !Number.isSafeInteger(req.targetId) || !Number.isSafeInteger(req.userId) || req.userId === this.me.userId) return;
    const bundle = bundleOf(req);
    const pin = this.#pin(req.userId, bundle);
    if (pin === 'changed' && req.kind === 'room' && !req.review && this.canPass) {
      // 묻지도 건네지도 않고 지나갑니다. 가진 구성원의 앱이 모두 그러면 저절로 열리지 않으니, 서버가 요청한 사람에게만 본인 확인이 필요하다고 알리게 합니다.
      const id = `${req.targetId}|${req.userId}|${bundleId(bundle)}`;
      if (Date.now() - (this.passedAt.get(id) || 0) < LENT_LOOK_MS) return;
      this.passedAt.set(id, Date.now());
      await this.api('POST', '/api/keys/requests/review', { kind: 'room', targetId: req.targetId, userId: req.userId, passed: true }).catch(() => {});
    }
    if (!['same', 'new'].includes(pin)) return;
    const tk = tkey(req.kind, req.targetId);
    const again = this.#restoredHere(tk, req);
    const skip = new Set(Array.isArray(req.restoreSkip) ? req.restoreSkip : []);
    // 서버에서 정상 가입·활성화와 첫 공개 열쇠를 확인한 기본 공간과, 그 사람 회사의 기본 워크스페이스(회사 가입자는 모두 자동으로 들어감)에만 적용합니다.
    const space = req.kind === 'space' ? this.spaces.get(req.targetId) : null;
    const signupGrant = req.signupGrant === true && (space?.isDefault === true || space?.orgHome === true) &&
      space.members.has(req.userId) && space.members.has(this.me.userId);
    const have = (req.kind === 'space' ? this.spaceKeys : this.roomKeys).get(req.targetId) || new Map();
    const mine = this.mine.get(tk); // 서버에 내 몫의 줄이 없는 번호는 승인해도 건넬 수 없으니 묻지 않습니다(#sealFor)
    const missing = (Array.isArray(req.missing) ? req.missing.slice(0, MAX_ROWS) : []).filter((v) => have.has(v) && (!mine || mine.has(v)));
    if (!missing.length) return;
    // 요청한 사람이 이미 받은 줄이 진짜인지(real)와, 증거가 되는 가장 큰 번호(vouched). 아래의 판단은 이것을 안 뒤에 한 번에 해요
    const seen = await this.#whenKnown(() => ({ real: list(req.evidence, 20).filter((row) => this.#realRow(req, bundle, pin, row)).length > 0, vouched: this.#vouchedUpTo(req, bundle) }));
    if (!seen) return;
    // 사람이 이 사람(이 열쇠)에게 이 공간·방의 열쇠를 건네지 않기로 했으면, 자동으로도 건네지 않습니다. 이메일로 확인된 사람이 전에 있던 곳은
    // 그 확인이 앞섭니다.
    const denied = `grant:${req.kind}:${req.targetId}:${req.userId}:${bundleId(bundle)}`;
    if (this.trust.denied[denied]) {
      if (!again) return;
      delete this.trust.denied[denied];
      this.trustDirty = true;
    }
    // 요청한 사람에게 서버의 줄이 하나도 없으면(evidence 가 비어 있음) 예전 확인(#holderUpTo)만으로는 건네지 않습니다: 방을 나가면 서버가 그 사람의
    // 줄을 지우므로, 줄이 없는 "전에 확인한 사람"은 나갔다가 초대 없이 다시 구성원이 된 사람일 수 있습니다(내 앱이 나간 것을 보지 못했을 때).
    // 예외: 이 실행에서 방금 이 사람의 새 열쇠를 쓰던 기기의 서명으로 확인한 경우(재설정으로 줄이 지워진 사람. #approveKey).
    // 줄은 수가 아니라 서명이 맞는 것만 셉니다(서버가 아무 줄이나 붙여 "받은 적 있음"을 꾸미지 못하게).
    const hasRows = seen.real || this.approvedNow.has(`${tk}|${req.userId}|${bundleId(bundle)}`);
    const upTo = Math.max(hasRows ? this.#holderUpTo(tk, req.userId) : 0, seen.vouched);
    let approved = null, later = null, allowed = signupGrant ? missing : missing.filter((v) => !skip.has(v) && (again || v <= upTo));
    const closed = missing.filter((v) => !allowed.includes(v) && !(req.kind === 'room' && this.#opensItself(req.targetId, v)));
    if (closed.length && (again || req.restoreHere !== true)) {
      const item = { type: 'grant', reason: 'new', isDefault: req.kind === 'space' && this.spaces.get(req.targetId)?.isDefault === true, kind: req.kind, targetId: req.targetId, targetName: String(req.targetName || ''), userId: req.userId, name: bundle.name, email: String(req.email || ''), bundle }, ask = this.#ask(item);
      if (ask?.decision === 'grant') {
        if (pin !== 'same') this.#approveKey(req.userId, bundle); // 사람이 승인했습니다. 이 사람의 열쇠를 기억합니다.
        allowed = missing.filter((v) => v <= ask.upTo || allowed.includes(v));
        approved = ask;
        this.asks.delete(ask.id);
        if (closed.some((v) => v > ask.upTo)) later = item;
      } else if (ask && !ask.decision && !req.review) {
        await this.api('POST', '/api/keys/requests/review', { kind: req.kind, targetId: req.targetId, userId: req.userId }).catch(() => {});
      }
    }
    if (!allowed.length) { if (later) this.#ask(later); return; }
    const { generation } = this, keys = await this.#sealFor(req.kind, req.targetId, { userId: req.userId, publicKey: bundle.publicKey }, allowed);
    if (!keys.length || generation !== this.generation) return;
    try { await this.api('POST', '/api/keys/grants', { kind: req.kind, targetId: req.targetId, userId: req.userId, keys }); } catch (e) {
      if (approved && generation === this.generation) this.asks.set(approved.id, approved); // 사람이 누른 승인을 잃지 않아요: 다시 할 때 또 묻지 않고 써요(APPROVAL_MS 까지)
      throw e;
    }
    if (signupGrant) {
      const id = `grant:${req.kind}:${req.targetId}:${req.userId}:${bundleId(bundle)}`;
      if (this.asks.delete(id)) this.emit('ask-cancelled', id);
    }
    if (generation !== this.generation) return;
    this.#noteHolder(tk, req.userId, Math.max(...keys.map((k) => k.version)));
    if (later) this.#ask(later); // 승인한 뒤에 생긴 번호
  }

  // 내가 가진 열쇠(versions 를 주면 그 번호만)를 한 사람의 공개 열쇠로 잠가 서명합니다. 서버에 내 몫의 줄이 없는 번호(나갔다 돌아온 뒤에도 앱이 기억하는 예전 번호)는
  // 빼요: 하나라도 실으면 서버가 그 요청(초대까지)을 통째로 거절해요. held 는 내가 그 번호를 안다는 확인값이에요: 서버가 내 줄에 적어, 받은 사람의 앱이 봐요(#giverHolds).
  // 쉬어 가며 잠그고(#sealRows), 그사이 계정이 바뀌었으면 빈 목록이에요.
  async #sealFor(kind, targetId, to, versions = null) {
    const have = (kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId) || new Map();
    const links = this.links.get(tkey(kind, targetId)) || new Map();
    const mine = this.mine.get(tkey(kind, targetId));
    return this.#sealRows(kind, targetId, [...have].filter(([v]) => (!mine || mine.has(v)) && (!versions || versions.includes(v))).map(([version, key]) => ({ version, key, link: links.get(version) || { prev: 0, proof: '' } })), to);
  }

  #keep(map, id, version, key) {
    if (!map.has(id)) map.set(id, new Map());
    map.get(id).set(version, key);
  }

  // ---------- 화면이 보내는 요청에 열쇠를 실어 보내기

  /**
   * 화면이 방 서버로 보내는 요청 가운데 새 구성원이 생기는 것에, 그 사람용으로 잠근 열쇠를 실어 줍니다.
   *   방에 초대 → 방 열쇠(지난 번호까지. 지난 대화도 보이게), 공간에 넣기 → 공간 열쇠, 가입 승인 → 전체 공간 열쇠
   * 사람이 직접 넣는 행위라 따로 묻지 않습니다. 처음 보는 사람이면 그 열쇠를 기억하고, 기억과 다르거나 본인인지 모르는 사람이면 싣지 않습니다.
   * 열쇠를 싣지 못해도(내가 아직 못 받았거나 연결 문제) 요청은 그대로 보냅니다. 새 구성원의 앱이 열쇠를 요청해 받습니다.
   */
  async beforeApi(method, path, body) {
    // 비공개로 바꾸기 직전에 한 번 맞춥니다: 그사이 다른 구성원이 만든 번호가 공개인 것을 지금 봐 둬야(#noteOpen), 그 사람이 나갔어도 스스로 들어온 사람이 새 번호에서 빠지지 않아요
    if (this.me && method === 'PATCH' && /^\/api\/rooms\/\d+$/.test(path) && body?.visibility === 'private') await this.sync().catch(() => {});
    if (method === 'POST' && path === '/api/invite-links/accept' && e2ee.isInviteSecret(body?.token)) return this.#useInvite(body);
    if (!this.me || !this.trust || this.trustBroken || method !== 'POST' || !body || typeof body !== 'object') return body;
    try {
      let m;
      if ((m = /^\/api\/rooms\/(\d+)\/invite-links$/.exec(path))) return await this.#makeInvite(Number(m[1]), body);
      if ((m = /^\/api\/rooms\/(\d+)\/members$/.exec(path))) {
        const roomId = Number(m[1]);
        const keys = await this.#keysFor('room', roomId, Number(body.userId));
        return keys.length ? { ...body, keys } : body;
      }
      if ((m = /^\/api\/spaces\/(\d+)\/members$/.exec(path))) {
        const keys = await this.#keysFor('space', Number(m[1]), Number(body.userId));
        return keys.length ? { ...body, keys } : body;
      }
      if ((m = /^\/api\/admin\/users\/(\d+)$/.exec(path)) && body.status === 'active') {
        const home = [...this.spaces].find(([, s]) => s.isDefault)?.[0];
        const spaceKeys = home ? await this.#keysFor('space', home, Number(m[1])) : [];
        return spaceKeys.length ? { ...body, spaceKeys } : body;
      }
    } catch (e) {
      this.emit('problem', e);
    }
    return body;
  }

  // version 까지 건넸으면 다 건넨 것인지: 지금 번호이고 바꿀 필요가 없고, 내가 모르는 번호가 없을 때
  #whole(kind, targetId, version) {
    const info = (kind === 'space' ? this.spaces : this.rooms).get(targetId);
    return !!info && info.version === version && !info.stale && !lacks((kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId), version);
  }

  async #keysFor(kind, targetId, userId) {
    if (!Number.isSafeInteger(userId) || userId === this.me.userId) return [];
    const generation = this.generation;
    // 건네기 전에 열쇠를 한 번 맞춥니다: 다른 구성원의 앱이 방금 만든 새 번호를 아직 받지 못한 채 초대하면 새 구성원에게 그 번호가 빠지고,
    // 빠진 번호는 서명해 건넨 줄(증거)보다 뒤라 다른 구성원의 화면에 확인 창이 뜹니다. 맞추지 못해도(연결 문제) 가진 것만으로 이어 갑니다.
    const who = `${tkey(kind, targetId)}|${userId}`;
    this.sent.delete(who);
    const synced = await this.sync().then(() => true, () => false);
    if (generation !== this.generation || !(kind === 'space' ? this.spaceKeys : this.roomKeys).get(targetId)?.size) return [];
    const bundle = await this.#bundleOf(userId);
    if (generation !== this.generation || !bundle) return [];
    if (!['same', 'new'].includes(this.#pin(userId, bundle))) return []; // 기억과 다르거나 본인인지 모르는 사람: 싣지 않습니다.
    const keys = await this.#sealFor(kind, targetId, { userId, publicKey: bundle.publicKey });
    if (keys.length) {
      // 건넨 것으로 적는 것은 요청이 성공한 뒤예요(afterApi): 거절된 초대를 건넨 것으로 알고 있으면 나중에 정상으로 넣은 사람을 새 번호에서 빼게 돼요.
      const version = Math.max(...keys.map((k) => k.version));
      this.sent.set(who, { version, full: synced && this.#whole(kind, targetId, version) });
    }
    return keys;
  }

  /**
   * 화면이 보낸 요청이 끝난 뒤: 방·1:1 대화·공간을 새로 만들었으면 바로 열쇠를 만들어 올립니다.
   * 방을 만들며 내가 넣은 사람(초대한 사람, 1:1 대화의 상대)은 적어 두었다가 그 사람용으로도 잠급니다.
   * 내가 나간 것을 본 곳에 직접 다시 넣은 사람도 적어 둡니다: 그때는 본인인지 몰라 열쇠를 싣지 못했어도 본인을 확인한 뒤에는 열리게 해요(#restoredHere).
   * 열쇠를 다 싣지 못한 초대도 적어 두고 바로 다시 해 봅니다(#openInvite). 이것을 기다리지는 않습니다: 초대는 이미 끝났어요.
   */
  async afterApi(method, path, body = null, out = null) {
    // 내가 만든 비밀값을 링크로 돌려줍니다(서버는 모름). 서버가 만든 토큰이 있으면(옛 서버) 그것을 씁니다.
    if (method === 'POST' && out && typeof out === 'object' && !out.token && this.madeInvites.has(body)) out.token = this.madeInvites.get(body);
    if (!this.me) return;
    // 공개·비공개를 바꿈: 공개 줄을 바로 채우거나, 공개 줄 없는 새 번호를 바로 만듭니다. 공개 채널에 들어감: 올려 둔 줄로 바로 엽니다.
    // 초대 링크로 들어감: 링크에서 연 열쇠를 바로 받습니다. 회사 기본 워크스페이스를 정함: 새로 만들었으면 첫 열쇠를 바로 만듭니다.
    if ((method === 'PUT' && path === '/api/org/home') || (method === 'PATCH' && /^\/api\/rooms\/\d+$/.test(path) && body?.visibility !== undefined) || (method === 'POST' && (/^\/api\/rooms\/\d+\/join-public$/.test(path) || path === '/api/invite-links/accept'))) {
      await this.sync().catch((e) => { this.emit('problem', e); this.scheduleSync(); });
      return;
    }
    if (method !== 'POST') return;
    const approved = /^\/api\/admin\/users\/(\d+)$/.exec(path);
    if (approved && this.trust && body?.status === 'active') {
      // 승인에 실은 것은 전체 워크스페이스의 열쇠뿐이에요(beforeApi). 전에 실패한 다른 워크스페이스 추가는 건넨 것이 아니에요.
      const home = [...this.spaces].find(([, s]) => s.isDefault)?.[0], who = `${tkey('space', home)}|${approved[1]}`, sent = home && this.sent.get(who);
      if (sent) {
        this.sent.delete(who);
        this.#noteHolder(tkey('space', home), Number(approved[1]), sent.version);
      }
      await this.#saveTrust(this.generation).catch(() => {});
      return;
    }
    const again = /^\/api\/(room|space)s\/(\d+)\/members$/.exec(path);
    if (again) {
      const kind = again[1], targetId = Number(again[2]), tk = tkey(kind, targetId), id = Number(body?.userId);
      if (!Number.isSafeInteger(id) || id <= 0 || id === this.me.userId) return;
      const who = `${tk}|${id}`, sent = this.sent.get(who);
      this.sent.delete(who);
      this.addedAt.set(who, (this.tick += 1));
      if (!this.trust) {
        this.#intend(tk, [id]);
      } else {
        this.#noteBack(tk, id);
        this.#forgetDenied(tk, id);
        if (sent) this.#noteHolder(tk, id, sent.version);
        const whole = sent?.full && this.#whole(kind, targetId, sent.version);
        if (!whole) this.#openInvite(tk, id, stateNo((kind === 'space' ? this.spaces : this.rooms).get(targetId)));
        this.#saveLocal();
        await this.#saveTrust(this.generation).catch(() => {});
        if (whole) return;
      }
      this.sync().catch(() => this.scheduleSync());
      return;
    }
    if (!['/api/rooms', '/api/dm', '/api/spaces'].includes(path)) return;
    const roomId = out?.room?.id;
    if (path !== '/api/spaces' && Number.isSafeInteger(roomId)) {
      const ids = path === '/api/dm' ? [Number(body?.userId)] : (Array.isArray(body?.invite) ? body.invite.slice(0, 50).map((i) => Number(i?.userId)) : []);
      // 이미 있던 1:1 대화를 다시 연 것이면(열쇠가 있음) 새로 초대한 것이 아니에요.
      if (!(this.#known('room', roomId) > 0)) {
        const tk = tkey('room', roomId);
        if (path === '/api/dm' && this.trust) this.#noteDm(tk);
        this.#intend(tk, ids.filter((id) => Number.isSafeInteger(id) && id > 0 && id !== this.me.userId), true);
        this.#takeIntents();
        this.#saveLocal(); // 열쇠를 만들기 전에 앱이 꺼져도 누구를 넣었는지 남게
      }
    }
    await this.sync().catch((e) => { this.emit('problem', e); this.scheduleSync(); }); // 실패하면 곧 다시, 그래도 안 되면 다음에 맞출 때 만듭니다.
  }
  // 내가 직접 다시 넣은 사람: 마지막으로 본 나감까지의 확인을 다시 씁니다(#holderUpTo). 상한에 닿은 표시에는 적지 않아요: 또 나가도 더 큰 수를 적을 수 없어, 나간 것을 잊게 돼요.
  #noteBack(tk, id) {
    const left = this.trust.left[tk], at = left?.[id] || 0;
    if (!at || at >= MAX_VERSION || left[`back:${id}`] >= at) return;
    left[`back:${id}`] = at;
    this.trustDirty = true;
  }
  // made: 방을 새로 만들며 넣은 사람(만든 방에는 아직 열쇠가 없음)
  #intend(tk, ids, made = false) {
    for (const id of ids) this.addedAt.set(`${tk}|${id}`, (this.tick += 1));
    this.intents.set(tk, new Map([...(this.intents.get(tk) || []), ...ids.map((id) => [id, made])]));
  }
  // 열쇠 기억을 읽은 뒤에 한 번 더 봅니다: 새로 만들었다던 방의 열쇠를 전에 받아들였으면 이미 있던 방이에요(1:1 대화를 다시 열었거나, 서버가 다른 방 번호로 답함).
  // 새 초대로 치지 않습니다: 사람이 거절한 것을 풀거나, 그 방에 있다는 사람에게 열쇠를 주면 안 돼요.
  #takeIntents() {
    if (!this.trust || this.trustBroken) return;
    for (const [tk, ids] of this.intents) for (const [id, made] of ids) {
      if (made && this.#known(tk.startsWith('s:') ? 'space' : 'room', Number(tk.slice(2))) > 0) continue;
      if (!made) this.#noteBack(tk, id);
      this.#openInvite(tk, id, made ? stateNo({ version: 0 }) : 0);
      this.#forgetDenied(tk, id);
    }
    this.intents.clear();
  }
}

const list = (value, max = MAX_TARGETS) => (Array.isArray(value) ? value.slice(0, max) : []);
const idSet = (value) => new Set(list(value, MAX_MEMBERS).filter((id) => Number.isSafeInteger(id) && id > 0));
// 서버가 준 잠긴 열쇠 줄 가운데 모양이 맞는 것
const rowsOf = (value, current) => (isVersion(current) ? list(value, MAX_ROWS) : []).filter((k) => k && isVersion(k.version) && k.version <= current && typeof k.wrapped === 'string' && Number.isSafeInteger(k.prev ?? 0) && (k.prev ?? 0) >= 0 && (k.prev ?? 0) < k.version)
  .map((k) => ({ version: k.version, wrapped: k.wrapped, by: k.by, sig: k.sig, prev: k.prev ?? 0, proof: typeof k.proof === 'string' ? k.proof : '', spaceKeyVersion: k.spaceKeyVersion, historicalSigner: k.historicalSigner, signedBefore: k.signedBefore, retired: k.retired === true, bad: k.bad === true, maker: k.maker && typeof k.maker === 'object' ? k.maker : null, now: k.version === current, byHeld: k.byHeld }));
// 열쇠를 새 메모리에 베낍니다(Buffer 의 slice 는 베끼지 않고 같은 곳을 봐요)
const copyKey = (key) => new Uint8Array(key);
// 잠긴 값을 푸는 함수를 한 번만 셈하게 합니다. 받아들인 열쇠만 나중에 지우고 받아들인 줄은 다시 풀지 않아, 같은 것을 돌려줘도 돼요.
function openOnce(open) {
  let got;
  return () => {
    if (!got) try { got = { key: open() }; } catch (error) { got = { error }; }
    if (got.error) throw got.error;
    return got.key;
  };
}

// 1 번부터 지금 번호까지 가운데 받지 못한 열쇠가 있는지. shared 는 공간 열쇠로 잠겨 있는 번호(공간 열쇠를 받으면 풀리므로 따로 요청하지 않음)입니다.
function lacks(have, version, shared = null) {
  for (let v = 1; v <= Math.min(version, MAX_VERSION); v += 1) if (!have?.has(v) && !shared?.has(v)) return true;
  return false;
}

/** 열쇠 기억 확인 창의 답을 쓸지: 물었을 때의 계정(사용자·서버)과 지금 계정이 같을 때만 씁니다(그 사이 다른 계정으로 로그인했으면 버림). */
export function trustAnswerApplies(asked, now) {
  return !!asked?.userId && !!now?.userId && asked.userId === now.userId && asked.serverUrl === now.serverUrl;
}
