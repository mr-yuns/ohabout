// 홈 세션의 이 Mac 전용 정보(이름 캐시·폴더·마지막 사용·Codex 승인 방식·확인한 폴더·최근 쓴 폴더)를 두는 곳입니다.
// 대화의 원본은 Claude·Codex 의 세션 저장소에 있고, 여기에는 대화 내용을 두지 않습니다. 방 서버로는 아무것도 보내지 않습니다.
//   <앱 데이터 폴더>/solo/<서버 주소 해시>-<사용자 번호>.json   (나만 읽고 쓰는 파일 0600)
// 계정·서버마다 따로 두고, 로그아웃해도 지우지 않습니다(방별 상태·내 AI 기록과 같은 기준). "이 Mac 에서 내 자료 지우기"로 지웁니다.
// Electron 을 쓰지 않습니다(시험: test/soloStore.test.mjs).
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { normSessionId, parseSolo } from './soloScope.mjs';

export const SOLO_SESSIONS_MAX = 500; // 정보를 들고 있는 세션 수(넘으면 오래 쓰지 않은 것부터 뺌. Claude·Codex 의 세션은 그대로)
export const RECENT_FOLDERS_MAX = 12;
export const ARCHIVED_MAX = 20000; // ohabout 쪽에서 보관 표시를 들고 있는 세션 수(넘으면 오래 보관한 것부터 뺌)
// homeOk: 홈 폴더 전체에서 일하는 세션을 이어 가도 된다고 확인 창에서 승인함(그 세션에만)
// routine: 예약 작업(반복·시각·요청 글·마지막 실행, soloRoutine.mjs). 요청 글도 이 파일(0600)에 둡니다.
const KEYS = ['ai', 'sessionId', 'cwd', 'name', 'custom', 'pending', 'access', 'fresh', 'submitted', 'n', 'at', 'options', 'homeOk', 'unreadReply', 'unreadDigest', 'unreadTurn', 'pinned', 'routine'];
const SID = /^[a-z0-9-]+:[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/; // `${ai}:${세션 번호}`(Claude·ACP 의 보관 표시)

export class SoloStore {
  constructor(dir) {
    this.dir = dir;
    this.file = '';
    this.data = null;
  }

  /** 로그인하면 그 서버·계정의 파일을 엽니다(로그아웃하면 닫습니다). */
  setScope(serverUrl, userId) {
    this.data = null;
    this.file = serverUrl && userId ? join(this.dir, `${crypto.createHash('sha1').update(String(serverUrl)).digest('hex').slice(0, 10)}-${Number(userId)}.json`) : '';
  }

  load() {
    if (this.data) return this.data;
    let raw = {};
    try { if (this.file) raw = JSON.parse(readFileSync(this.file, 'utf8')); } catch {}
    const sessions = {};
    // 지원하지 않는 AI 의 세션 키(예전 판의 solo:llm:… 등)는 parseSolo 가 받지 않아 읽을 때 뺍니다.
    for (const [key, v] of Object.entries(raw?.sessions && typeof raw.sessions === 'object' ? raw.sessions : {})) {
      if (parseSolo(key) && v && typeof v === 'object') sessions[key] = v;
    }
    this.data = {
      sessions,
      folders: (Array.isArray(raw?.folders) ? raw.folders : []).filter((f) => typeof f === 'string' && f.startsWith('/')).slice(0, RECENT_FOLDERS_MAX),
      okFolders: (Array.isArray(raw?.okFolders) ? raw.okFolders : []).filter((f) => typeof f === 'string' && f.startsWith('/')).slice(-200),
      seq: Number.isSafeInteger(raw?.seq) && raw.seq > 0 ? raw.seq : 0,
      // ohabout 쪽 보관 표시(Claude 처럼 플랫폼에 보관 기능이 없는 세션): `${ai}:${세션 번호}` → 보관한 때
      archived: Object.fromEntries(Object.entries(raw?.archived && typeof raw.archived === 'object' ? raw.archived : {}).filter(([k, v]) => SID.test(k) && Number.isFinite(v))),
    };
    return this.data;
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

  write() {
    if (!this.file || !this.data) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, this.file);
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
    const keys = Object.keys(d.sessions);
    if (keys.length > SOLO_SESSIONS_MAX) {
      const removable = keys.filter((k) => k !== key && d.sessions[k]?.pinned !== true && !d.sessions[k]?.routine) // 예약 작업이 있는 세션은 빼지 않음
        .sort((a, b) => (d.sessions[a].at || 0) - (d.sessions[b].at || 0));
      for (const k of removable.slice(0, Math.max(0, keys.length - SOLO_SESSIONS_MAX))) delete d.sessions[k];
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
    if (changed) this.save();
  }

  /** 이 계정이 이 Mac 에 남긴 홈 세션 정보를 모두 지웁니다. */
  wipe() {
    if (!this.file) return;
    this.data = null;
    for (const f of [this.file, `${this.file}.tmp`]) { try { if (existsSync(f)) rmSync(f, { force: true }); } catch {} }
  }
}
