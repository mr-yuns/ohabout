// 홈 세션의 이 Mac 전용 정보(이름 캐시·폴더·마지막 사용·Codex 승인 방식·확인한 폴더·최근 쓴 폴더)를 두는 곳입니다.
// 대화의 원본은 Claude·Codex 의 세션 저장소에 있고, 여기에는 플랫폼이 남기지 않는 것(멈춘 답의 끝 글, cuts)만 둡니다. 방 서버로는 아무것도 보내지 않습니다.
//   <앱 데이터 폴더>/solo/<서버 주소 해시>-<사용자 번호>.json   (나만 읽고 쓰는 파일 0600)
// 계정·서버마다 따로 두고, 로그아웃해도 지우지 않습니다(방별 상태·내 AI 기록과 같은 기준). "이 Mac 에서 내 자료 지우기"로 지웁니다.
// Electron 을 쓰지 않습니다(시험: test/soloStore.test.mjs).
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import crypto from 'node:crypto';
import { isAcpPlatform } from './agentPlatforms.mjs';
import { normSessionId, parseSolo, rowKey } from './soloScope.mjs';
import { kept } from './keptSave.mjs';

export const SOLO_SESSIONS_MAX = 500; // 정보를 들고 있는 세션 수(빼지 않는 것은 세지 않음. 넘으면 원본이 따로 있는 Claude·Codex 줄부터, 그다음 오래 쓰지 않은 ACP 대화를 뺌)
export const RECENT_FOLDERS_MAX = 12;
export const STOPPED_MAX = 200; // 멈춘 되풀이를 적어 두는 세션 수(넘으면 먼저 멈춘 것부터 뺌)
export const FORKS_MAX = 500; // 복사해 만든 Claude 세션이 어디서 왔는지 적어 두는 수(넘으면 먼저 만든 것부터 뺌)
export const RULES_MAX = 200; // 예약이 남은 세션의 승인 규칙을 적어 두는 수(넘으면 먼저 적은 것부터 뺌)
const KNOWN_MAX = 2000; // 목록이 깨진 뒤 승인 규칙이 없다고 확인한 세션 수(넘으면 먼저 확인한 것부터 빼고, 그 세션은 한 번 더 물음)
export const ARCHIVED_MAX = 20000; // ohabout 쪽에서 보관 표시를 들고 있는 세션 수(넘으면 오래 보관한 것부터 뺌)
// moved: 플랫폼 기록에 적힌 폴더(작업 공간의 사본) 대신 cwd 에서 일함(작업 공간 작업의 분기)
// homeOk: 홈 폴더 전체에서 일하는 세션을 이어 가도 된다고 확인 창에서 승인함(그 세션에만)
// failed: 마지막 차례가 끝나지 못함(사람이 멈춘 것·한도 기다림은 아님). 다음 차례가 시작되면 지워요(목록의 '실패'). failedAt: 끝나지 못한 때(종의 새 소식을 가름)
// cuts: 멈추거나 실패한 최근 차례의 쓰다 만 끝 글(soloSessions.mjs withCuts). 다시 켠 뒤에도 멈춘 줄에 보여요
// stops: 앱을 끄며 함께 멈춘 백그라운드 작업(done: 답 뒤에 끝난 Codex 명령) [{ title, at, done? }](soloSessions.mjs withStops)
// routine: 예약 작업(반복·시각·요청 글·마지막 실행, soloRoutine.mjs). 요청 글도 이 파일(0600)에 둡니다.
const KEYS = ['ai', 'sessionId', 'cwd', 'name', 'custom', 'pending', 'access', 'fresh', 'submitted', 'n', 'at', 'options', 'homeOk', 'moved', 'unreadReply', 'unreadDigest', 'unreadTurn', 'failed', 'failedAt', 'pinned', 'routine', 'nameAt', 'cuts', 'stops', 'rewound'];
const SID = /^[a-z0-9-]+:[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/; // `${ai}:${세션 번호}`(Claude·ACP 의 보관 표시)
const names = (a) => (Array.isArray(a) ? a.filter((n) => typeof n === 'string') : []);

/** 읽지 못해 옆에 남겨 둔 목록 파일들(<목록 이름>.kept-<때>.json) */
export function keptLists(file) {
  try { return readdirSync(dirname(file)).filter((f) => f.startsWith(`${basename(file, '.json')}.kept-`)).map((f) => join(dirname(file), f)); } catch { return []; }
}

const LIST_FILE = /^[0-9a-f]{10}-\d+(?:\.kept-\d+)?\.json$/; // 이 폴더에 있는 계정의 목록(남겨 둔 것도)
const isList = (raw) => !!raw && typeof raw === 'object' && !Array.isArray(raw);
const parsed = (text) => { try { return JSON.parse(text); } catch { return undefined; } };

const NO_WAY = ['EACCES', 'EPERM', 'EISDIR', 'ELOOP']; // 기다려도 읽히지 않는 까닭

/** 목록 파일의 글(없거나 적힌 것이 없으면 '', 읽지 못하면 null). 권한이 없으면 나만 읽게 바꿔 다시 읽어요. 나중에는 읽힐 수 있는 것(열린 파일이 너무 많음, 디스크 오류)이면 두 번 더 읽어 보고 onLater 를 불러요 */
function readList(file, onLater = () => {}) {
  for (let left = 2; ; left -= 1) {
    try {
      const text = readFileSync(file, 'utf8');
      return /[^\s\0]/.test(text) ? text : '';
    } catch (e) {
      if (e.code === 'ENOENT') return '';
      if (!NO_WAY.includes(e.code)) { if (left) continue; onLater(e); return null; }
      if (!left || !['EACCES', 'EPERM'].includes(e.code)) return null;
      try { chmodSync(file, 0o600); } catch { return null; }
    }
  }
}

const rulesOf = (raw) => Object.fromEntries(Object.entries(isList(raw) ? raw : {}).filter(([, v]) => Array.isArray(v?.crons) && v.crons.every((x) => Array.isArray(x) && Array.isArray(x[1]))));

/** 읽지 못해 새로 시작하는 목록의 글에서 예약의 승인 규칙(sessionRules)을 되읽어요. whole 이 false 면 rows 에 없는 세션에 규칙이 있었는지 알 수 없어요. */
function savedRules(text) {
  const raw = parsed(text);
  if (isList(raw)) return { rows: rulesOf(raw.sessionRules), whole: !raw.rulesLost };
  const rows = {};
  const head = '"sessionRules":{';
  const at = text ? text.lastIndexOf(head) : -1;
  if (at < 0) return { rows, whole: false };
  const one = /,?("(?:[^"\\]|\\.){0,400}":\{[^{}]*\})/y;
  let end = one.lastIndex = at + head.length;
  try {
    for (let m; (m = one.exec(text)) && parsed(`{${m[1]}}`); end = one.lastIndex) Object.assign(rows, rulesOf(parsed(`{${m[1]}}`)));
  } catch { return { rows, whole: false }; } // 깨진 자리가 아주 길면 정규식이 실패해요
  return { rows, whole: text[end] === '}' && !text.includes('"rulesLost":{') };
}

/**
 * 목록 파일에 적힌 대화들: { chats: `${ai}:${세션 번호}` 의 모음(보관한 것도), whole, left }. 읽을 길이 없으면 null.
 * left 는 계정의 목록이 아니라 지우기로 하고 남긴 기록의 이름들이에요(accountScope.mjs keepChatKeys).
 * 깨졌으면 글에서 찾은 것만 담고 whole 이 false 예요(잃은 자리에 무엇이 있었는지는 몰라요).
 * blank: 계정이 지금 쓰는 목록인데 비었거나 목록이 아니에요(앱은 이렇게 적지 않아요). 그 계정이 다시 로그인해 새로 적을 때까지는 무엇이 있었는지 몰라요.
 */
export function listedChats(file) {
  const text = readList(file);
  if (text === null) return null;
  const raw = parsed(text);
  const chats = new Set();
  const add = (ai, id) => { if (typeof ai === 'string' && typeof id === 'string' && id) chats.add(`${ai}:${normSessionId(id)}`); };
  const listed = (list) => {
    for (const v of Object.values(list.sessions || {})) add(v?.ai, v?.sessionId);
    for (const key of Object.keys(list.archived || {})) if (SID.test(key)) chats.add(key);
  };
  const late = kept.value(file); // 디스크가 가득 차 아직 적지 못한 것까지
  if (late) listed(late);
  if (isList(raw)) listed(raw);
  else {
    for (const part of text.split(/(?="solo:[a-z0-9-]+:[^":]+":\{)/)) {
      const ai = /^"solo:([a-z0-9-]+):/.exec(part)?.[1] || /"ai":"([a-z0-9-]+)"/.exec(part)?.[1];
      add(ai, /"sessionId":"([^"\\]+)"/.exec(part)?.[1]);
    }
    for (const [, key] of text.matchAll(/"([^"\\]+)":(?:\d|$)/g)) if (SID.test(key)) chats.add(key);
  }
  return { chats, whole: !text || raw !== undefined, blank: !isList(raw) && !basename(file).includes('.kept-'), left: raw?.left === true };
}

/** dir 에 있는 계정들의 목록 가운데 mine(파일들)과 지우기로 하고 남긴 이름들(left)을 뺀 것에 적힌 대화들(listedChats). 읽을 길이 없는 목록은 { at: 마지막으로 적은 때(ms), 모르면 Infinity } */
export function chatsElsewhere(dir, mine) {
  let names = [];
  try { names = readdirSync(dir); } catch { /* 아직 목록이 없음 */ }
  const file = (f) => { try { return statSync(f).isFile(); } catch { return true; } }; // 폴더 등은 목록이 아니에요(링크는 가리키는 것). 볼 수 없으면 목록으로 봐요
  names = [...new Set([...names, ...kept.names(dir)])]; // 디스크가 가득 차 아직 파일이 없는 목록도
  return names.filter((f) => LIST_FILE.test(f)).map((f) => join(dir, f)).filter((f) => !mine.includes(f) && file(f)).map((f) => listedChats(f) || { at: lstatSync(f, { throwIfNoEntry: false })?.mtimeMs ?? Infinity }).filter((x) => !x.left);
}

/** 멈춘 글(cuts)은 모든 세션을 합쳐 CUTS_TOTAL 자까지만: 저장할 때마다 이 파일을 통째로 다시 쓰므로, 넘으면 오래된 것부터 빼요. now: 방금 멈춘 글(시계가 뒤로 갔어도 남김) */
const CUTS_TOTAL = 200000;
function trimCuts(sessions, now) {
  let left = CUTS_TOTAL;
  const all = Object.values(sessions).flatMap((s) => (s.cuts || []).map((cut) => ({ s, cut }))).sort((a, b) => (b.cut === now) - (a.cut === now) || (b.cut?.at || 0) - (a.cut?.at || 0));
  const out = new Set(all.filter(({ cut }) => (left -= cut?.text?.length || 0) < 0).map(({ cut }) => cut));
  if (!out.size) return;
  for (const s of new Set(all.map((x) => x.s))) {
    s.cuts = s.cuts.filter((cut) => !out.has(cut));
    if (!s.cuts.length) delete s.cuts;
  }
}

/** 읽지 못한 동안 메모리에만 둔 목록(now)에, 이제 읽힌 파일의 목록(was)을 합쳐요. 같은 것은 나중에 적은 now 가 이겨요 */
function merge(now, was) {
  const sessions = { ...was.sessions };
  for (const [key, v] of Object.entries(now.sessions)) {
    const same = Object.hasOwn(sessions, key) ? key : v.sessionId && Object.keys(sessions).find((k) => sessions[k].ai === v.ai && normSessionId(sessions[k].sessionId) === normSessionId(v.sessionId));
    const old = same ? sessions[same] : {};
    if (same) delete sessions[same]; // 같은 세션이 다른 이름으로 적혀 있었으면 지금 쓰는 이름 하나로
    sessions[key] = { ...old, ...v };
  }
  const uniq = (...lists) => [...new Set(lists.flat())];
  const known = now.rulesLost?.known || []; // 그사이 규칙이 없다고 확인한 세션들
  const servers = Object.entries(now.folderServers).map(([real, v]) => {
    const old = was.folderServers[real] || { ok: [], off: [], marks: {} };
    const marks = { ...old.marks, ...v.marks };
    for (const n of v.off) delete marks[n];
    return [real, { ok: uniq(old.ok.filter((n) => !v.off.includes(n)), v.ok), off: uniq(old.off.filter((n) => !v.ok.includes(n)), v.off), marks }];
  });
  const stopped = Object.entries(now.stoppedRepeats).map(([id, list]) => [id, [...(was.stoppedRepeats[id] || []).filter((x) => !list.some((y) => y.id === x.id)), ...list]]);
  Object.assign(now, {
    sessions,
    rulesLost: was.rulesLost && { known: uniq(was.rulesLost.known, known).slice(-KNOWN_MAX) },
    sessionRules: { ...Object.fromEntries(Object.entries(was.sessionRules).filter(([k]) => !known.includes(k))), ...now.sessionRules },
    folders: uniq(now.folders, was.folders).slice(0, RECENT_FOLDERS_MAX),
    folderServers: { ...was.folderServers, ...Object.fromEntries(servers) },
    okFolders: uniq(was.okFolders, now.okFolders).slice(-200),
    seq: Math.max(now.seq, was.seq),
    archived: { ...was.archived, ...now.archived },
    stoppedRepeats: { ...was.stoppedRepeats, ...Object.fromEntries(stopped) },
    forks: { ...was.forks, ...now.forks },
  });
}

/** 목록 → 파일을 어떻게 읽었는지 { unread: 적힌 것이 있는데 목록이 아니거나 읽을 길이 없음, later: 지금만 읽지 못함(까닭) } */
const how = new WeakMap();

export class SoloStore {
  /**
   * onBack(): 읽지 못하던 목록이 다시 읽혀 합쳐졌음
   * onDrop(정보): 수를 넘어 뺀 세션. 뺀 것을 파일에 적은 뒤, 같은 대화가 이 목록이나 다른 계정의 목록에 없을 때만 불러요(기록은 계정마다 따로 두지 않아요)
   * keep(): 지금 돌거나 열어 둔 세션의 키들(빼지 않음)
   */
  constructor(dir, { onDrop = null, keep = null, onBack = null } = {}) {
    this.dir = dir;
    this.onDrop = onDrop;
    this.onBack = onBack;
    this.keep = keep;
    this.dropped = []; // 뺐지만 아직 파일에 적지 않은 것
    this.file = '';
    this.data = null;
    /** ACP 세션에 남의 글이 만든 예약이 남았을 때의 승인 규칙(acp.mjs AcpPool). 채널의 세션도 여기에 세션 번호로 두고, scope 로 채널을 지울 때 함께 지워요.
     *  목록이 깨져 규칙이 있었는지 모르는 세션이면 get 이 { lost: true } 예요. 규칙이 없다고 적으면(set 의 row 가 null) 그 세션은 풀려요. */
    this.sessionRules = {
      get: (ai, sid) => {
        const { sessionRules, rulesLost } = this.load();
        const k = `${ai}:${normSessionId(sid)}`;
        return sessionRules[k] || (rulesLost && !rulesLost.known.includes(k) ? { lost: true } : null);
      },
      set: (ai, sid, scope, row) => {
        if (!this.file) return;
        const { sessionRules: all, rulesLost } = this.load();
        const k = `${ai}:${normSessionId(sid)}`;
        if (!row && rulesLost && !rulesLost.known.includes(k)) rulesLost.known = [...rulesLost.known, k].slice(-KNOWN_MAX);
        else if (!row && !Object.hasOwn(all, k)) return;
        delete all[k];
        if (row) all[k] = { ...row, scope };
        for (const old of Object.keys(all).slice(0, -RULES_MAX)) delete all[old];
        this.save();
      },
    };
  }

  /** 로그인하면 그 서버·계정의 파일을 엽니다(로그아웃하면 닫습니다). */
  setScope(serverUrl, userId) {
    this.data = null;
    this.dropped = []; // 적지 못했으면 그 계정의 파일에는 아직 있어요
    this.file = serverUrl && userId ? join(this.dir, `${crypto.createHash('sha1').update(String(serverUrl)).digest('hex').slice(0, 10)}-${Number(userId)}.json`) : '';
  }

  load() {
    if (this.data) return this.data;
    const late = this.file && kept.value(this.file); // 디스크가 가득 차 아직 적지 못한 채 계정을 바꿨다 돌아옴
    this.data = late || this.open(this.file);
    if (!late && how.get(this.data).later) this.write(); // 읽힐 때까지 스스로 다시 해요(그때 합쳐 적음)
    return this.data;
  }

  open(file) {
    let later = null;
    const text = file ? readList(file, (e) => { later = e; }) : '';
    const read = parsed(text);
    const raw = isList(read) ? read : {};
    const unread = text !== '' && !isList(read);
    // 승인 규칙을 되읽을 글: 이 파일이 깨졌거나 비었으면(앱은 빈 목록을 쓰지 않아요) 이 글, 멀쩡한데 되읽은 적이 없으면(rulesLost 칸이 없음) 옆에 남겨 둔 것들
    const broken = unread || (text === '' && !!file && existsSync(file));
    const saved = (broken ? [text] : file && raw.rulesLost === undefined ? keptLists(file).sort().map((f) => readList(f)) : []).map(savedRules);
    const sessions = {};
    // 지원하지 않는 AI 의 세션 키(예전 판의 solo:llm:… 등)는 parseSolo 가 받지 않아 읽을 때 뺍니다.
    for (const [key, v] of Object.entries(raw?.sessions && typeof raw.sessions === 'object' ? raw.sessions : {})) {
      if (parseSolo(key) && v && typeof v === 'object') sessions[key] = v;
    }
    const data = {
      // 끝이 잘려도 남게 앞에 둬요. rulesLost: 되읽지 못한 규칙이 있을 수 있음 → { known: 규칙이 없다고 확인한 세션들 }, 없으면 null
      rulesLost: isList(raw.rulesLost) ? { known: names(raw.rulesLost.known) } : saved.some((x) => !x.whole) ? { known: [] } : null,
      sessionRules: Object.assign({}, ...saved.map((x) => x.rows), rulesOf(raw.sessionRules)),
      sessions,
      folders: (Array.isArray(raw?.folders) ? raw.folders : []).filter((f) => typeof f === 'string' && f.startsWith('/')).slice(0, RECENT_FOLDERS_MAX),
      // 폴더에 적힌 MCP 서버를 확인 창에서 물은 답: 실제 경로 → { ok: 사용할 이름, off: 사용하지 않을 이름, marks: 승인한 내용의 지문(이름 → 최근 것들) }
      folderServers: Object.fromEntries(Object.entries(raw?.folderServers && typeof raw.folderServers === 'object' ? raw.folderServers : {}).filter(([f]) => f.startsWith('/')).slice(-200).map(([f, v]) => [f, { ok: names(v?.ok), off: names(v?.off), marks: Object.fromEntries(Object.entries(v?.marks && typeof v.marks === 'object' ? v.marks : {}).map(([n, a]) => [n, names(a)])) }])),
      okFolders: (Array.isArray(raw?.okFolders) ? raw.okFolders : []).filter((f) => typeof f === 'string' && f.startsWith('/')).slice(-200),
      seq: Number.isSafeInteger(raw?.seq) && raw.seq > 0 ? raw.seq : 0,
      // ohabout 쪽 보관 표시(Claude 처럼 플랫폼에 보관 기능이 없는 세션): `${ai}:${세션 번호}` → 보관한 때
      archived: Object.fromEntries(Object.entries(raw?.archived && typeof raw.archived === 'object' ? raw.archived : {}).filter(([k, v]) => SID.test(k) && Number.isFinite(v))),
      // 사람이 멈춘 되풀이(Claude 세션을 다시 열면 되살아나 막음): 세션 번호 → [{ id, prompt }]. 홈에서 멈추고 채널로 옮겨도 이어지게 세션 번호로 적어요.
      stoppedRepeats: Object.fromEntries(Object.entries(raw?.stoppedRepeats && typeof raw.stoppedRepeats === 'object' ? raw.stoppedRepeats : {}).filter(([, v]) => Array.isArray(v))),
      // 복사해 만든 Claude 세션(갈래·되감기): 새 세션 번호 → { from: 원래 세션, times: 복사하며 때가 달라진 말의 원래 때 { 말 번호: 때 } }
      forks: Object.fromEntries(Object.entries(isList(raw.forks) ? raw.forks : {}).filter(([, v]) => typeof v?.from === 'string').map(([k, v]) => [k, { from: v.from, times: isList(v.times) ? v.times : {} }])),
    };
    how.set(data, { unread, later });
    return data;
  }

  // 일괄 처리(보관·삭제 수천 개) 동안은 파일 쓰기를 모아 둡니다: hold() 뒤의 save() 는 표시만 하고, flush()·release() 가 한 번에 씁니다.
  hold() {
    this.held = (this.held || 0) + 1;
  }

  flush() {
    if (!this.dirty) return;
    this.dirty = false;
    this.write();
  }

  release() {
    this.held = Math.max(0, (this.held || 0) - 1);
    if (!this.held) this.flush();
  }

  save() {
    if (this.held) { this.dirty = true; return; }
    this.write();
  }

  /** 적지 못한 채로 하면 안 되는 일 앞에서(예약 작업의 회차): 모아 둔 것과 못 적은 것까지 지금 적고, 못 적으면 던져요. 다 적혀 있으면 아무것도 하지 않아요 */
  settle() {
    this.flush();
    if (!kept.saved(this.file)) kept.now(this.file, () => this.writeTo(this.file, this.data));
  }

  write() {
    if (!this.file || !this.data) return;
    const { file, data } = this; // 나중에 다시 적을 때는 다른 계정의 것이 열려 있을 수 있어요
    kept.keep(file, () => this.writeTo(file, data), { value: data });
  }

  /** 못 적으면 던져요(위 write 가 들고 있다가 다시 적음). */
  writeTo(file, data) {
    const read = how.get(data);
    if (read.later) { // 지금만 읽지 못하던 목록: 덮지도 옆에 두지도 않고, 읽히면 합쳐서 적어요
      const disk = this.open(file), now = how.get(disk);
      if (now.later) throw now.later;
      merge(data, disk);
      Object.assign(read, now);
      if (this.data === data) this.onBack?.();
    }
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    // 읽지 못한 목록은 덮지 않고 옆에 둬요. 거기에만 적힌 대화의 기록도 지우지 않게 돼요(settleDropped)
    if (read.unread && existsSync(file)) renameSync(file, `${file.slice(0, -5)}.kept-${Date.now()}.json`);
    renameSync(tmp, file);
    read.unread = false;
    if (this.data === data) this.settleDropped();
  }

  settleDropped() {
    const gone = this.dropped.splice(0).filter((v) => v.sessionId && !this.keyOf(v.ai, v.sessionId));
    if (!gone.length) return;
    // 이 Mac 의 다른 계정이 같은 대화를 목록이나 보관에 두었으면 기록을 남겨요. 읽지 못하거나 깨진 목록이 있으면 둔 것으로 봐요(사람이 지우라고 한 것이 아니에요)
    const others = chatsElsewhere(this.dir, [this.file]);
    for (const v of gone) if (others.every((x) => x?.whole && !x.chats.has(`${v.ai}:${normSessionId(v.sessionId)}`))) this.onDrop?.(v);
  }

  /** 그 범위의 정보(없으면 null). */
  get(key) {
    const s = this.load().sessions;
    return Object.hasOwn(s, key) ? { ...s[key] } : null;
  }

  readReply(key, id) {
    if (!this.file || !parseSolo(key) || typeof id !== 'string' || !id) return false;
    const current = this.get(key);
    if (!current || current.unreadReply !== id) return false;
    this.put(key, { unreadReply: undefined, unreadDigest: undefined, unreadTurn: undefined });
    return true;
  }

  setPinned(key, pinned, initial = null) {
    if (!this.file || !parseSolo(key) || typeof pinned !== 'boolean') return false;
    const current = this.get(key);
    if (!current && !initial?.sessionId) return false;
    if (current && !current.sessionId && !current.fresh) return false;
    if (!!current?.pinned === pinned) return true;
    this.put(key, { ...(current ? {} : initial), pinned: pinned || undefined });
    return true;
  }

  /** 정보를 고칩니다(아는 칸만). 처음이면 첨부 폴더에 쓸 번호(n)를 붙입니다. 고친 정보를 돌려줍니다. */
  put(key, patch) {
    if (!this.file || !parseSolo(key)) return null;
    const d = this.load();
    const cur = Object.hasOwn(d.sessions, key) ? d.sessions[key] : { n: (d.seq += 1) };
    const next = { ...cur };
    for (const k of KEYS) if (k !== 'n' && Object.hasOwn(patch || {}, k)) { if (patch[k] === undefined) delete next[k]; else next[k] = patch[k]; }
    d.sessions[key] = next;
    if (patch?.cuts?.length) trimCuts(d.sessions, patch.cuts.at(-1));
    if (Object.keys(d.sessions).length > SOLO_SESSIONS_MAX) {
      // ACP 대화는 여기서 빠지면 기록까지 지워져 되살릴 수 없어요: 보관한 것·안 읽은 답이 있는 것·고정·예약·돌거나 열어 둔 것은 빼지도 세지도 않고(세면 그만큼 요즘 대화가 대신 빠져요), 나머지도 Claude·Codex 줄 다음에 빼요
      const held = this.keep?.() || new Set();
      const own = (v) => isAcpPlatform(v.ai) && !!v.sessionId;
      const removable = Object.entries(d.sessions)
        .filter(([k, v]) => !v.pinned && !v.routine && !v.unreadReply && !held.has(k) && !(own(v) && this.isArchived(v.ai, v.sessionId)))
        .sort(([, a], [, b]) => own(a) - own(b) || (a.at || 0) - (b.at || 0));
      const over = removable.length - SOLO_SESSIONS_MAX;
      if (over > 0) for (const [k, v] of removable.filter(([k]) => k !== key).slice(0, over)) { this.dropped.push(v); delete d.sessions[k]; }
    }
    this.save();
    return { ...next };
  }

  /** 정보를 지웁니다(아직 한 번도 보내지 않은 새 세션을 다른 플랫폼으로 바꿀 때). */
  remove(key) {
    if (!this.file || !parseSolo(key)) return;
    const d = this.load();
    if (!Object.hasOwn(d.sessions, key)) return;
    delete d.sessions[key];
    this.save();
  }

  /** 모든 범위의 정보: [key, meta][] */
  all() {
    return Object.entries(this.load().sessions).map(([k, v]) => [k, { ...v }]);
  }

  /** Claude·Codex 의 세션 번호로 범위 이름을 찾습니다(ohabout 에서 새로 시작한 세션은 임시 번호의 이름을 그대로 씀). 없으면 ''. */
  keyOf(ai, sessionId) {
    if (!sessionId) return '';
    const want = normSessionId(sessionId);
    for (const [k, v] of Object.entries(this.load().sessions)) if (v.ai === ai && normSessionId(v.sessionId) === want) return k;
    return '';
  }

  /** 정보가 없는 세션에 줄 범위 이름: 다른 세션이 쓰는 이름은 주지 않아요(rowKey). */
  freeKey(ai, sessionId) {
    const s = this.load().sessions;
    return rowKey(ai, sessionId, (key) => (Object.hasOwn(s, key) ? normSessionId(s[key].sessionId || '') : undefined));
  }

  stoppedRepeats(sessionId) {
    return this.load().stoppedRepeats[normSessionId(sessionId)] || [];
  }

  setStoppedRepeats(sessionId, list) {
    const id = normSessionId(sessionId);
    if (!this.file || !id) return;
    const all = this.load().stoppedRepeats;
    delete all[id];
    if (list.length) all[id] = list;
    for (const old of Object.keys(all).slice(0, -STOPPED_MAX)) delete all[old];
    this.save();
  }

  /** 복사해 만든 Claude 세션이 어디서 왔는지 { from, times }. 복사한 것이 아니거나 모르면 null */
  forkOf(sessionId) {
    const { forks } = this.load(), id = normSessionId(sessionId || '');
    return Object.hasOwn(forks, id) ? forks[id] : null;
  }

  setFork(sessionId, from, times = {}) {
    const id = normSessionId(sessionId);
    if (!this.file || !id) return;
    const { forks } = this.load();
    delete forks[id];
    forks[id] = { from: normSessionId(from), times };
    for (const old of Object.keys(forks).slice(0, -FORKS_MAX)) delete forks[old];
    this.save();
  }

  /** 복사하며 달라진 때를 원래 때로 바꾼 말들(지난 대화의 순서와 걸린 시간이 원래와 같게) */
  onTime(sessionId, messages) {
    const times = this.forkOf(sessionId)?.times;
    return times && Object.keys(times).length ? messages.map((m) => (Object.hasOwn(times, m.uuid) ? { ...m, timestamp: times[m.uuid] } : m)) : messages;
  }

  /** 최근에 쓴 폴더(새 세션의 폴더 고르기에 보임). */
  recentFolders() {
    return [...this.load().folders];
  }

  touchFolder(cwd) {
    if (!this.file || typeof cwd !== 'string' || !cwd.startsWith('/')) return;
    const d = this.load();
    d.folders = [cwd, ...d.folders.filter((f) => f !== cwd)].slice(0, RECENT_FOLDERS_MAX);
    this.save();
  }

  /** 최근 쓴 폴더에서 하나를 뺍니다(폴더·세션·확인받은 기록은 그대로). 뺐으면 true. */
  forgetFolder(cwd) {
    if (!this.file || typeof cwd !== 'string') return false;
    const d = this.load();
    if (!d.folders.includes(cwd)) return false;
    d.folders = d.folders.filter((f) => f !== cwd);
    this.save();
    return true;
  }

  /** 이 폴더에서 내 AI 를 써도 된다고 확인받은 적이 있는지(폴더 고르기 창에서 골랐거나 확인 창에서 승인). */
  folderOk(cwd) {
    return this.load().okFolders.includes(cwd);
  }

  markFolderOk(cwd) {
    if (!this.file || typeof cwd !== 'string' || !cwd.startsWith('/') || this.folderOk(cwd)) return;
    const d = this.load();
    d.okFolders = [...d.okFolders, cwd].slice(-200);
    this.save();
  }

  /** 그 폴더(실제 경로)의 MCP 서버를 물은 답 { ok, off, marks }. okFolders 에는 묻지 않고 적은 보통 폴더도 있어, 서버를 켜는 데는 이것만 봐요. */
  folderServers(real) {
    return this.load().folderServers[real] || { ok: [], off: [], marks: {} };
  }

  /** 물은 이름들을 사용할지(use) 적어요. 나중 답이 이겨요. has: 이름 → 지금 내용의 지문. 작업 사본마다 다를 수 있어 최근 다섯을 둬요. */
  markServers(real, list, use, has = {}) {
    if (!this.file || typeof real !== 'string' || !real.startsWith('/') || !list.length) return;
    const d = this.load();
    const { ok, off, marks } = this.folderServers(real);
    const kept = { ...marks };
    for (const n of list) { if (!use) delete kept[n]; else if (has[n]) kept[n] = [...(kept[n] || []).filter((x) => x !== has[n]), has[n]].slice(-5); }
    const rest = (a) => a.filter((n) => !list.includes(n));
    const { [real]: _, ...others } = d.folderServers;
    d.folderServers = Object.fromEntries([...Object.entries(others), [real, { ok: use ? [...rest(ok), ...list] : rest(ok), off: use ? rest(off) : [...rest(off), ...list], marks: kept }]].slice(-200));
    this.save();
  }

  /** ohabout 쪽에서 보관한 세션인지(`${ai}:${세션 번호}`, 번호는 한 모양으로 맞춘 값). */
  isArchived(ai, sessionId) {
    return Object.hasOwn(this.load().archived, `${ai}:${normSessionId(sessionId)}`);
  }

  /** ohabout 쪽에서 보관한 세션 번호들(그 AI 의 것). */
  archivedIds(ai) {
    return new Set(Object.keys(this.load().archived).filter((k) => k.startsWith(`${ai}:`)).map((k) => k.slice(ai.length + 1)));
  }

  /** 보관 표시를 두거나 뺍니다. 세션 파일은 건드리지 않습니다. */
  setArchived(ai, sessionId, on, at = Date.now()) {
    const k = `${ai}:${normSessionId(sessionId)}`;
    if (!this.file || !SID.test(k)) return;
    const d = this.load();
    if (on) {
      d.archived[k] = at;
      const keys = Object.keys(d.archived);
      if (keys.length > ARCHIVED_MAX) for (const x of keys.sort((a, b) => d.archived[a] - d.archived[b]).slice(0, keys.length - ARCHIVED_MAX)) delete d.archived[x];
    } else if (Object.hasOwn(d.archived, k)) delete d.archived[k];
    else return;
    this.save();
  }

  /** 삭제한 세션: 그 세션을 가리키는 정보(이름·폴더·보관 표시)를 모두 뺍니다. */
  forget(ai, sessionId) {
    if (!this.file || !sessionId) return;
    const d = this.load();
    const want = normSessionId(sessionId);
    let changed = false;
    for (const [k, v] of Object.entries(d.sessions)) if (v.ai === ai && normSessionId(v.sessionId) === want) { delete d.sessions[k]; changed = true; }
    if (Object.hasOwn(d.archived, `${ai}:${want}`)) { delete d.archived[`${ai}:${want}`]; changed = true; }
    if (Object.hasOwn(d.sessionRules, `${ai}:${want}`)) { delete d.sessionRules[`${ai}:${want}`]; changed = true; }
    if (ai === 'claude' && Object.hasOwn(d.stoppedRepeats, want)) { delete d.stoppedRepeats[want]; changed = true; }
    if (ai === 'claude' && Object.hasOwn(d.forks, want)) {
      for (const x of Object.values(d.forks)) if (x.from === want) x.from = d.forks[want].from; // 이 세션에서 또 복사한 것은 그 앞의 원래 세션으로 이어요
      delete d.forks[want];
      changed = true;
    }
    if (changed) this.save();
  }

  /** 삭제된 채널의 세션에 적어 둔 승인 규칙을 지웁니다. */
  dropRoomRules(roomId) {
    const all = this.load().sessionRules;
    const gone = Object.keys(all).filter((k) => all[k].scope === `room:${roomId}`);
    for (const k of gone) delete all[k];
    if (gone.length) this.save();
  }

  /** 이 계정이 이 Mac 에 남긴 홈 세션 정보를 모두 지웁니다. */
  wipe() {
    if (!this.file) return;
    this.data = null;
    kept.drop(this.file);
    for (const f of [this.file, `${this.file}.tmp`, ...keptLists(this.file)]) { try { if (existsSync(f)) rmSync(f, { force: true }); } catch {} }
    this.dropped = [];
  }
}
