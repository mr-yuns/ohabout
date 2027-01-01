// 예약 전송: 채널·다이렉트 메시지 입력칸에서 정한 시각에 보낼 일반 메시지(텍스트)를 앱이 들고 있다가 그 시각에 보냅니다. 방 서버는 바꾸지 않습니다.
// 본문은 보내기 전까지 이 Mac 에만 둡니다. 서버·계정마다 따로, 열쇠 기억(trustStore.mjs)·대화 보관소와 같은 방식으로 잠가 둡니다.
//   <앱 데이터 폴더>/scheduled/<서버 주소의 해시>/<사용자 번호>/
//     key.bin        이 파일을 잠그는 열쇠(32바이트)를 safeStorage 로 잠근 것
//     scheduled.bin  예약 목록을 그 열쇠로 잠근 것(AES-256-GCM, 사용자 번호를 함께 묶어 다른 계정 폴더의 파일을 끼워 넣으면 풀리지 않음)
// 같은 메시지가 두 번 나가지 않게: 예약마다 clientId 를 하나 정해 두고 보낼 때마다 그대로 씁니다(방 서버는 같은 clientId 를 한 번만 만듦).
// 보내기 전에 '보내는 중'으로 적어 두고, 그 사이 앱이 꺼지면 다음에 켤 때 같은 clientId 로 다시 보냅니다(이미 올라갔으면 서버가 그 메시지를 돌려줌).
// 로그아웃해도 지우지 않습니다(같은 계정으로 다시 로그인하면 이어서 보냄). "이 Mac에 남은 내 자료 지우기"·방 정리·채널 나가기에서 지웁니다.
// Electron 을 쓰지 않는 순수 모듈입니다(safeStorage 는 생성자로 받음).
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import * as e2ee from './e2ee.mjs';
import { safeBox } from './keyStore.mjs';
import { t } from '../core/i18n/index.mjs';
import { PEOPLE_MAX } from '../core/people.mjs';
import { localError } from './localError.mjs';
import { kept } from './keptSave.mjs';

const KIND = 'local.scheduled';
export const SCHEDULE_MAX = 100; // 한 계정에 걸어 둘 수 있는 예약 수
const MAX_AHEAD_MS = 366 * 864e5; // 1년 넘게 뒤의 시각은 받지 않습니다(다시 알림과 같음).
const PAST_SLACK_MS = 60e3; // 고르는 사이 지난 1분은 받아 줍니다(바로 보냄).
export const LATE_MS = 5 * 60e3; // 정한 시각보다 5분 넘게 늦게 보냈으면 알림 줄로 알립니다.
export const RETRY_MS = 60e3; // 서버가 바쁘거나 요청이 닿지 않았을 때 다시 보내기까지
export const MAX_TRIES = 5; // 그만큼 닿지 않으면 '보내지 못함'으로 둡니다.
const STATES = ['waiting', 'sending', 'failed'];

const validItem = (x) => x && typeof x.id === 'string' && /^s[\w-]{8,62}$/.test(x.id) && Number.isSafeInteger(x.roomId) && x.roomId > 0
  && Number.isFinite(Date.parse(x.at)) && STATES.includes(x.state) && x.payload?.kind === 'chat' && typeof x.payload.body === 'string';

/** 예약 하나의 식별자이자 방 서버로 보낼 clientId(영문·숫자·-·_ 8~64자) */
export const newScheduleId = () => `s${randomBytes(12).toString('base64url')}`;

/**
 * 화면이 넘긴 보낼 내용에서 일반 메시지에 쓰는 칸만 골라 다시 만듭니다(그 밖의 칸은 버림).
 * 질문·첨부·스레드 답글·답장은 받지 않습니다. 멘션은 일반 메시지와 같게 넘깁니다(보낼 때 내용 계층이 그때의 구성원으로 다시 맞춤).
 */
export function cleanPayload(raw, textMax) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw localError(t('main.scheduled.messageScheduleIsntValid'));
  if (raw.kind !== 'chat' || raw.asAi) throw localError(t('main.scheduled.onlyRegularMessagesScheduled'));
  const meta = raw.meta && typeof raw.meta === 'object' && !Array.isArray(raw.meta) ? raw.meta : {};
  if ((Array.isArray(raw.files) && raw.files.length) || raw.threadId != null || raw.parentId != null || meta.replyTo != null || raw.quotes != null) {
    throw localError(t('main.scheduled.attachmentsThreadRepliesReplies'));
  }
  const body = typeof raw.body === 'string' ? raw.body.trim() : '';
  if (!body) throw localError(t('main.scheduled.messageScheduleEmpty'));
  if (body.length > textMax) throw localError(t('main.scheduled.messageTooLong'));
  const ids = (v, max) => (Array.isArray(v) ? [...new Set(v.filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, max) : []);
  const ai = ids(meta.aiMentions, 50);
  // 글을 쓸 때의 이름(core/people.mjs saidNames): 보내기 전에 그 사람이 이름을 바꿔도 누구인지 알아봐요
  const names = Object.fromEntries(Object.entries(raw.names && typeof raw.names === 'object' ? raw.names : {})
    .filter(([id, name]) => /^[1-9]\d{0,14}$/.test(id) && typeof name === 'string' && name.length <= 200 && body.includes(`@${name}`)).slice(0, PEOPLE_MAX));
  return {
    kind: 'chat', body, mentions: ids(raw.mentions, 500), files: [], ...(Object.keys(names).length ? { names } : {}),
    meta: { ...(meta.mentionAll === true ? { mentionAll: true } : {}), ...(ai.length ? { aiMentions: ai } : {}) },
  };
}

/** 고른 시각(ISO)을 확인합니다. 맞지 않으면 오류. */
export function checkAt(at, now = Date.now()) {
  const ms = typeof at === 'string' ? Date.parse(at) : NaN;
  if (!Number.isFinite(ms) || ms < now - PAST_SLACK_MS || ms > now + MAX_AHEAD_MS) throw localError(t('main.scheduled.sendTimeIsntValid'));
  return new Date(ms).toISOString();
}

/** 지금 보낼 차례인 것: 기다리는 중이고, 시각이 됐고, 다시 보낼 때를 기다리는 중이 아닌 것(이른 시각 차례). */
export function dueItems(items, now = Date.now()) {
  return (items || []).filter((x) => x.state === 'waiting' && Date.parse(x.at) <= now && !(x.tryAfter > now))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** 다음에 깨어날 시각(밀리초). 기다리는 것이 없으면 null. */
export function nextWake(items) {
  const times = (items || []).filter((x) => x.state === 'waiting').map((x) => Math.max(Date.parse(x.at), x.tryAfter || 0));
  return times.length ? Math.min(...times) : null;
}

/**
 * 보내기 요청이 실패한 예약을 어떻게 둘지. 연결이 없거나 서버가 바빠 닿지 않았으면 기다림으로 돌려 다시 보내고(같은 clientId 라 겹치지 않음),
 * 그 밖(권한·보관된 채널·내용 문제)이거나 너무 여러 번 닿지 않았으면 '보내지 못함'으로 둡니다.
 */
export function afterFailure(item, error, now = Date.now(), connected = true) {
  const tries = (item.tries || 0) + 1;
  const status = Number(error?.status) || 0;
  const unreachable = !connected || error?.code === 'offline' || !status || status >= 500 || status === 429;
  // 연결이 끊긴 동안은 셈하지 않습니다(다시 연결되면 보냄).
  if (unreachable && !connected) return { ...item, state: 'waiting', tryAfter: 0 };
  if (unreachable && tries < MAX_TRIES) return { ...item, state: 'waiting', tries, tryAfter: now + RETRY_MS };
  return { ...item, state: 'failed', tries, error: String(error?.message || t('main.scheduled.couldntSend')).slice(0, 300) };
}

/** 앱을 켤 때: 보내는 중에 꺼진 것은 다시 보냅니다(같은 clientId 라 이미 올라갔으면 서버가 새로 만들지 않음). */
export function restoreOnLoad(items) {
  return (items || []).filter(validItem).map((x) => (x.state === 'sending' ? { ...x, state: 'waiting', tryAfter: 0 } : x));
}

/** 정한 시각보다 늦게 보냈는지(앱이 닫혀 있었거나 Mac 이 잠자고 있었음) */
export const sentLate = (item, sentAt = Date.now()) => sentAt - Date.parse(item.at) > LATE_MS;

/** 화면에 넘길 모양: 보낼 내용 가운데 본문만 넘깁니다. */
export const itemView = (x) => ({ id: x.id, roomId: x.roomId, at: x.at, text: x.payload.body, state: x.state, error: x.error || '' });

export class Scheduled {
  /**
   * @param {object} o
   * @param {string} o.dir 둘 폴더(앱 데이터 폴더의 scheduled)
   * @param {object} o.safeStorage Electron 의 safeStorage(시험에서는 같은 모양의 가짜)
   */
  constructor({ dir, safeStorage }) {
    this.dir = dir;
    this.box = safeBox(safeStorage);
    this.scope = null; // { id, dir, key, about, items }
    this.generation = 0;
  }

  static scopeDir(dir, serverUrl, userId) {
    return join(dir, createHash('sha256').update(String(serverUrl || '')).digest('hex').slice(0, 16), String(userId));
  }

  /** 이 서버·계정의 예약을 엽니다. 잠가 둘 수 없거나 열 수 없으면 false(그 동안 예약을 받지 않음, 있던 파일은 덮어쓰지 않음). */
  async open(serverUrl, userId) {
    const generation = ++this.generation;
    this.scope = null;
    if (!serverUrl || !Number.isSafeInteger(userId) || userId <= 0 || !(await this.box.available())) return false;
    const dir = Scheduled.scopeDir(this.dir, serverUrl, userId);
    const about = { roomId: userId, kind: KIND, keyVersion: 1 };
    const keyFile = join(dir, 'key.bin');
    let key = null;
    try {
      if (existsSync(keyFile)) {
        const saved = JSON.parse(await this.box.open(readFileSync(keyFile)));
        const k = Buffer.from(String(saved.key || ''), 'base64url');
        if (saved.v === 1 && k.length === 32) key = k;
      } else {
        const fresh = e2ee.newKey();
        const sealed = await this.box.seal(JSON.stringify({ v: 1, key: fresh.toString('base64url') }));
        if (generation !== this.generation) return false;
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(keyFile, sealed, { mode: 0o600 });
        key = fresh;
      }
    } catch {}
    if (!key || generation !== this.generation) return false;
    let items = [];
    const file = join(dir, 'scheduled.bin'), late = kept.value(file);
    if (late) items = restoreOnLoad(late.items); // 디스크가 가득 차 아직 적지 못한 채 계정을 바꿨다 돌아옴
    else if (existsSync(file)) {
      try {
        items = restoreOnLoad(JSON.parse(e2ee.decryptBytes(key, readFileSync(file), about).toString('utf8')));
      } catch {
        return false; // 풀리지 않는 파일은 덮어쓰지 않습니다(다음에 켤 때 다시 봄).
      }
    }
    this.scope = { id: JSON.stringify([serverUrl, userId]), dir, key, about, items };
    return true;
  }

  close() {
    this.generation += 1;
    this.scope = null;
  }

  /** 지금 열린 계정(없으면 null). 보내는 사이 계정이 바뀌었는지 견줄 때 씁니다. */
  get scopeId() { return this.scope?.id || null; }

  items() { return (this.scope?.items || []).map((x) => ({ ...x })); }
  get(id) { const x = this.scope?.items.find((i) => i.id === id); return x ? { ...x } : null; }

  add(roomId, payload, at, now = Date.now()) {
    const scope = this.#need();
    if (scope.items.length >= SCHEDULE_MAX) throw localError(t('main.scheduled.haveScheduledMessages', { scheduleMax: SCHEDULE_MAX }));
    const item = { id: newScheduleId(), roomId, at: checkAt(at, now), payload, state: 'waiting', tries: 0, createdAt: new Date(now).toISOString() };
    this.#save(scope, [...scope.items, item]);
    return { ...item };
  }

  /** 한 예약을 바꿉니다(fn 이 새 값을 돌려줌, null 이면 뺌). 그 예약이 없거나 그사이 계정이 바뀌었으면 false. */
  update(id, fn, scopeId = this.scopeId) {
    const scope = this.scope;
    if (!scope || scope.id !== scopeId) return false;
    const cur = scope.items.find((x) => x.id === id);
    if (!cur) return false;
    const next = fn({ ...cur });
    this.#save(scope, next ? scope.items.map((x) => (x.id === id ? next : x)) : scope.items.filter((x) => x.id !== id));
    return true;
  }

  /**
   * 보낼 차례인 것 가운데 가장 이른 하나를 '보내는 중'으로 적고(디스크까지) 돌려줍니다. 없으면 null. 같은 것을 두 번 꺼내지 않습니다.
   * 디스크가 가득 차 적지 못해도 꺼냅니다: 켤 때는 '보내는 중'도 기다림으로 돌리니(restoreOnLoad) 디스크에 어느 쪽이 남아도 같고, 다시 보내도 같은 clientId 라 서버가 한 번만 만듭니다.
   * 한 번에 하나씩 꺼내므로, 앞의 것을 보내는 사이 지운 예약(내 자료 지우기·대화 나가기·취소)은 꺼내지 않고, 아직 꺼내지 않은 예약은 취소할 수 있습니다.
   */
  claimNext(now = Date.now()) {
    const scope = this.scope;
    const [next] = scope ? dueItems(scope.items, now) : [];
    if (!next) return null;
    this.#save(scope, scope.items.map((x) => (x.id === next.id ? { ...x, state: 'sending' } : x)));
    return { ...next, state: 'sending' };
  }

  /** 채널 나가기·방 정리·다이렉트 메시지 나가기: 그 채널의 예약을 지웁니다. 지운 것이 없으면 false. */
  dropRoom(roomId) {
    const scope = this.scope;
    if (!scope || !scope.items.some((x) => x.roomId === roomId)) return false;
    this.#save(scope, scope.items.filter((x) => x.roomId !== roomId));
    return true;
  }

  /** "이 Mac에 남은 내 자료 지우기": 이 계정의 예약을 지우고 빈 목록으로 이어 갑니다(열쇠는 그대로). */
  wipe() {
    const scope = this.scope;
    if (!scope) return;
    const file = join(scope.dir, 'scheduled.bin');
    kept.drop(file);
    try { rmSync(file, { force: true }); } catch {}
    scope.items = [];
  }

  #need() {
    if (!this.scope) throw localError(t('main.scheduled.scheduledMessagesCantKept'));
    return this.scope;
  }

  // 못 적어도 앱이 켜져 있는 동안은 바뀐 목록으로 이어 가고 스스로 다시 적습니다(keptSave.mjs).
  #save(scope, items) {
    scope.items = items;
    const file = join(scope.dir, 'scheduled.bin');
    kept.keep(file, () => this.#write(scope, file), { value: scope });
  }

  // 잠가서 임시 파일에 쓰고 디스크까지 내린 뒤 바꿔 넣습니다. 쓰지 못하면 던집니다.
  #write(scope, file) {
    mkdirSync(scope.dir, { recursive: true, mode: 0o700 });
    const fd = openSync(`${file}.tmp`, 'w', 0o600);
    try {
      writeSync(fd, e2ee.encryptBytes(scope.key, Buffer.from(JSON.stringify(scope.items), 'utf8'), scope.about));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(`${file}.tmp`, file);
  }
}
