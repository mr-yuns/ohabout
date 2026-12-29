// 작업 공간 서버 동기화(docs/features.md "작업 공간"): 서버 room_workspaces 에는 있음·상태·플랫폼만 평문으로,
// 보이기용 값(방 이름·브랜치 이름·폴더 이름·최근 요약 3줄)은 내 열쇠로 잠근 sealed(app/core/sealed.mjs, 키 ws:<방>)로만 올려요.
// 폴더 경로·세션 번호·작업 기억은 올리지 않아요(이 Mac 의 workspace.json 에만). 기준은 이 Mac 의 레코드이고, 서버 판이 앞서 있으면(다른 기기에서 쓴 적 없음,
// 지난 실행의 쓰기) 그 판 위에 다시 올려요. 서버에 경로가 없으면(옛 서버, 404) 이번 실행 동안 올리지 않아요(6.1절).
// 서버가 작업 공간을 모르면(features.workspaces 가 아님) 올리지 않아요. 시작·다시 연결 때 한 번 맞춰요(reconcile): 꺼진 동안 닫았거나
// 앱이 죽어 서버에 남은 줄('working' 포함)을 이 Mac 의 레코드에 맞춰요. 지우는 것은 이 Mac 이 올린 줄(잠근 값 안의 device 가 이 Mac)만이에요.
// 작업 공간은 방 × 사람마다 하나예요(재검토 R3): 서버 줄이 다른 Mac 의 것(잠근 값의 device 가 다름)이면 덮지도 지우지도 않고 onElsewhere 로 알려요
// (이 Mac 의 작업 공간은 그대로 둠, 패널에 알림 줄). 열 때는 owner() 로 먼저 보고 다른 Mac 의 줄이 있으면 열지 않아요(orchestrator.openWorkspace).
import { openAtRest, sealAtRest } from '../core/sealed.mjs';

const DELAY_MS = 800;
const clip = (s, n) => [...String(s || '')].slice(0, n).join('');

/** 잠가 올릴 보이기용 값(순수). */
export function workspaceShown(rec, { title = '', recent = [], device = '', deviceName = '' } = {}) {
  return {
    title: clip(title, 100),
    device: clip(device, 80),
    deviceName: clip(deviceName, 60),
    mode: rec.mode,
    branchLabel: clip(rec.branch || '', 80),
    folderLabel: clip(String(rec.folder || '').replace(/\/+$/, '').split('/').pop(), 80),
    recent: (Array.isArray(recent) ? recent : []).slice(-3).map((t) => clip(t, 120)),
  };
}

/** 넘겨받기 승인을 쓰는 기간(3a-2 C1): 그 뒤에는 다시 확인해요. */
export const TAKEOVER_MS = 7 * 24 * 3600e3;

export class WorkspaceSync {
  /**
   * save(roomId, patch): 레코드에 저장(넘겨받기 승인 takeover 를 PUT 이 성공할 때까지 남겨 둠). 없으면 이번 실행 동안 메모리에만.
   */
  constructor({ api, me, record, save = null, recent = () => [], title = () => '', enabled = () => true, device = () => '', deviceName = () => '', onElsewhere = () => {}, warn = () => {}, delayMs = DELAY_MS, timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t) } }) {
    Object.assign(this, { api, me, record, saveRecord: save, recentOf: recent, titleOf: title, enabled, deviceOf: device, deviceNameOf: deviceName, onElsewhere, warn, delayMs, timers });
    this.pending = new Map(); // 방 번호 → 타이머
    this.takeovers = new Map(); // 방 번호 → { device }: 레코드에 저장하지 못했을 때의 넘겨받기 승인(이번 실행 동안)
    this.chain = Promise.resolve();
    this.unsupported = false;
  }

  /** 바뀐 방을 잠시 모았다가 올려요(차례 하나에 여러 번 바뀌어도 한 번). */
  schedule(roomId) {
    if (this.unsupported || !this.enabled()) return;
    const id = Number(roomId);
    if (this.pending.has(id)) this.timers.clear(this.pending.get(id));
    const t = this.timers.set(() => { this.pending.delete(id); this.chain = this.chain.then(() => this.push(id)).catch(() => {}); }, this.delayMs);
    t?.unref?.();
    this.pending.set(id, t);
  }

  /** 서버 줄(GET 결과)이 다른 Mac 의 것이면 { name }(이름을 모르면 ''), 이 Mac 의 것·없음·열어 볼 수 없음이면 null. */
  otherOf(row, roomId, me = this.me()) {
    if (!row?.exists || !row.sealed || !me) return null;
    let shown = null;
    try { shown = openAtRest(row.sealed, me, { key: `ws:${Number(roomId)}`, rev: Number(row.rev) || 0 }); } catch { return null; }
    const mine = this.deviceOf();
    return shown?.device && mine && shown.device !== mine ? { name: String(shown.deviceName || ''), device: String(shown.device), at: String(row.updatedAt || ''), rev: Number(row.rev) || 0 } : null;
  }

  /**
   * 넘겨받기(재검토 N1): Mac 의 확인 창에서 [이 Mac에서 열기]를 누른 뒤에만 부르는 한 길이에요(orchestrator.openWorkspace 의 confirmTakeover).
   * 그 방의 서버 줄이 바로 그 다른 Mac(device)의 것일 때 한 번 덮어요. IPC·폰 요청으로는 이 값을 넣을 수 없어요.
   * 승인 사실은 레코드(takeover)에 남겨, 오프라인으로 PUT 이 실패한 채 오래 지나 다시 붙어도 덮을 수 있게 해요(3a-2 C1). PUT 이 성공하면 지워요.
   * 확인 창에서 본 서버 줄(seen: { device, rev, at })을 함께 적어, 그 줄이 그대로일 때만 덮어요(그사이 그 Mac 이 다시 올렸으면 승인을 지우고 다시 확인).
   * 승인은 7일까지만 써요(TAKEOVER_MS).
   */
  allowTakeover(roomId, seen) {
    const s = seen && typeof seen === 'object' ? seen : {};
    if (!s.device) return;
    const id = Number(roomId);
    const take = { device: String(s.device), rev: Number(s.rev) || 0, seenAt: String(s.at || ''), at: new Date().toISOString() };
    let saved = null;
    try { saved = this.saveRecord?.(id, { takeover: take }) || null; } catch { saved = null; }
    if (!saved) this.takeovers.set(id, take); else this.takeovers.delete(id);
  }

  /** 그 방에 남은 넘겨받기 승인(레코드 → 이번 실행의 메모리 차례). → { device } | null */
  takeoverOf(roomId, rec) {
    const t = rec?.takeover && typeof rec.takeover === 'object' && typeof rec.takeover.device === 'string' && rec.takeover.device ? rec.takeover : null;
    return t || this.takeovers.get(Number(roomId)) || null;
  }

  clearTakeover(roomId, rec) {
    this.takeovers.delete(Number(roomId));
    if (rec?.takeover !== undefined) { try { this.saveRecord?.(Number(roomId), { takeover: undefined }); } catch {} }
  }

  /** 열기 전에: 이 방의 서버 줄이 다른 Mac 의 것인지. → { name } | null(아님·옛 서버) | { unknown: true }(두 번 물어도 확인하지 못함, MR-19) */
  async owner(roomId) {
    if (this.unsupported || !this.enabled() || !this.me()) return null;
    for (let tries = 0; ; tries += 1) {
      try { return this.otherOf(await this.api('GET', `/api/rooms/${Number(roomId)}/workspace`), roomId); } catch (e) {
        if (e?.status === 404) return null; // 이 길이 없는 옛 서버
        if (tries) return { unknown: true };
      }
    }
  }

  /** 지금 그 방의 레코드를 서버에 맞춰요. → 'put' | 'deleted' | 'other'(다른 Mac 의 줄이라 건드리지 않음) | 'skip' */
  async push(roomId) {
    if (this.unsupported || !this.enabled()) return 'skip';
    const me = this.me();
    if (!me) return 'skip';
    const path = `/api/rooms/${Number(roomId)}/workspace`;
    try {
      const rec = this.record(roomId);
      if (rec?.orphan) return 'skip'; // 대화가 없어진 뒤 남긴 작업 폴더: 서버 줄은 나갈 때 이미 지워졌어요
      let cur = await this.api('GET', path);
      if (!rec) {
        if (this.otherOf(cur, roomId, me)) return 'other'; // 다른 Mac 의 작업 공간 줄은 지우지 않아요
        if (!cur?.exists) return 'deleted';
        await this.api('DELETE', path);
        return 'deleted';
      }
      for (let i = 0; i < 3; i += 1) {
        const other = this.otherOf(cur, roomId, me);
        let take = this.takeoverOf(roomId, rec);
        // 승인한 뒤 7일이 지났거나, 그 Mac 의 줄이 확인 창에서 본 것과 달라졌으면(다시 올림) 승인을 지우고 다시 확인하게 해요
        if (take && other && (Date.now() - Date.parse(take.at || '') > TAKEOVER_MS || !(Date.parse(take.at || '') > 0) || take.device !== other.device || take.rev !== other.rev || take.seenAt !== other.at)) {
          this.clearTakeover(roomId, rec);
          take = null;
        }
        const taking = !!(other && take);
        if (other && !taking) { this.onElsewhere(Number(roomId), other); return 'other'; }
        const rev = Number(cur?.rev) || 0;
        const sealed = sealAtRest(workspaceShown(rec, { title: this.titleOf(roomId), recent: this.recentOf(roomId), device: this.deviceOf(), deviceName: this.deviceNameOf() }), me, { key: `ws:${Number(roomId)}`, rev: rev + 1 });
        try {
          await this.api('PUT', path, { baseRev: rev, state: rec.state || 'idle', platform: rec.platform || '', sealed });
          if (take) this.clearTakeover(roomId, rec); // 덮었거나(taking) 그사이 그 줄이 없어졌으면 승인은 다 썼어요
          if (rec.elsewhere) this.onElsewhere(Number(roomId), null);
          return 'put';
        } catch (e) {
          if (e?.status !== 409 || e?.code !== 'stale') throw e;
          cur = e.detail || await this.api('GET', path);
        }
      }
      return 'skip';
    } catch (e) {
      if (e?.status === 404 && e?.code !== 'no_room') { this.unsupported = true; return 'skip'; }
      if (e?.status === 404 || e?.status === 403) return 'skip'; // 나갔거나 없어진 대화: 올릴 곳이 없음
      this.warn('작업 공간 상태를 서버에 올리지 못했어요', e); // hangul-ok: log
      return 'skip';
    }
  }

  /**
   * 시작·다시 연결 때 한 번: 이 Mac 의 레코드를 모두 올리고(localRooms), 서버에만 남은 내 줄 가운데 이 Mac 이 올린 것(device 가 같음)은 지워요.
   * 다른 Mac 이 올린 줄·열어 볼 수 없는 줄은 건드리지 않아요. → { put, deleted }
   */
  async reconcile(localRooms = []) {
    const out = { put: 0, deleted: 0 };
    if (this.unsupported || !this.enabled()) return out;
    const me = this.me();
    if (!me) return out;
    for (const id of localRooms) if ((await this.push(id)) === 'put') out.put += 1;
    let list;
    try { list = await this.api('GET', '/api/me/workspaces'); } catch (e) {
      if (e?.status === 404 && e?.code !== 'no_room') return out; // 목록 경로가 없는 서버: 지울 것은 맞추지 않음
      this.warn('작업 공간 목록을 받지 못했어요', e); // hangul-ok: log
      return out;
    }
    const mine = new Set(localRooms.map(Number));
    const device = this.deviceOf();
    for (const row of Array.isArray(list?.rows) ? list.rows : []) {
      const id = Number(row?.roomId);
      if (!Number.isSafeInteger(id) || id <= 0 || mine.has(id) || !device) continue;
      let shown = null;
      try { shown = openAtRest(row.sealed, me, { key: `ws:${id}`, rev: Number(row.rev) || 0 }); } catch { shown = null; }
      if (shown?.device !== device) continue;
      try { await this.api('DELETE', `/api/rooms/${id}/workspace`); out.deleted += 1; } catch (e) { this.warn('남은 작업 공간 줄을 지우지 못했어요', e); } // hangul-ok: log
    }
    return out;
  }
}
