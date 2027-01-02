// 폰 → 내 Mac 에이전트 첨부를 서버에 한 번에 올려요(POST /api/me/drops, docs/remote-ai.md). 내용은 remote.js 가 파일마다 새 열쇠로 잠근 바이트예요.
// fetch 는 올라간 양을 알려 주지 않아, 웹 화면에 XMLHttpRequest 가 있으면 그것으로 보내 진행 고리를 채워요(없으면 conn.upload, 진행 없이).
// 실패는 { status, code } 가 붙은 Error(0·offline: 연결 안 됨). 화면에 그대로 보이지 않아요: remote.js 가 조각으로 다시 보내요.
import { getLocale } from '@core/i18n/index.mjs';

const PATH = '/api/me/drops';
const TIMEOUT_MS = 5 * 60e3;
const STOP_POLL_MS = 500;

// stopped(): 그만둘지(취소·계정 바뀜). 올라가는 사이사이와 STOP_POLL_MS 마다 보고, 참이면 끊고 0·cancelled 로 실패해요(서버는 받다 만 것을 지움)
export function dropUpload(conn, bytes, onSent, stopped = null, { XHR = globalThis.XMLHttpRequest, timeoutMs = TIMEOUT_MS, pollMs = STOP_POLL_MS } = {}) {
  if (typeof XHR !== 'function') return conn.upload(PATH, bytes);
  return new Promise((resolve, reject) => {
    let timer = null;
    let ended = false;
    const end = () => { ended = true; if (timer) clearInterval(timer); };
    const fail = (status, code, message) => { end(); reject(Object.assign(new Error(message || code), { status, code })); };
    const x = new XHR();
    let cancelled = false;
    const look = () => { if (!ended && !cancelled && stopped?.()) { cancelled = true; try { x.abort(); } catch { /* 이미 끝남 */ } if (!ended) fail(0, 'cancelled'); } };
    x.open('POST', conn.serverUrl + PATH);
    x.timeout = timeoutMs;
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.setRequestHeader('Accept-Language', getLocale());
    x.setRequestHeader('Content-Language', getLocale());
    x.setRequestHeader('Authorization', `Bearer ${conn.token}`);
    if (x.upload) x.upload.onprogress = (e) => { look(); try { onSent?.(e.loaded); } catch { /* 화면 쪽 오류는 올리기를 멈추지 않음 */ } };
    x.onload = () => {
      if (ended) return;
      let json = null;
      try { json = JSON.parse(x.responseText); } catch { /* 본문이 JSON 이 아님 */ }
      if (x.status >= 200 && x.status < 300 && json) { end(); resolve(json); } else fail(x.status, json?.error?.code || 'upload_failed', json?.error?.message);
    };
    x.onerror = () => { if (!ended) fail(0, 'offline'); };
    x.ontimeout = () => { if (!ended) fail(0, 'offline'); };
    x.onabort = () => { if (!ended) fail(0, cancelled ? 'cancelled' : 'offline'); };
    if (stopped) timer = setInterval(look, pollMs);
    x.send(bytes);
  });
}
