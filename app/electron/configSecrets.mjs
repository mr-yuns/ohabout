// 설정 파일(config.json)의 로그인 토큰(token, accounts[].token)을 이 Mac 키체인(Electron safeStorage)으로 잠가 두는 곳(보안 검토 4).
// 앱 자료 폴더를 읽은 다른 프로그램(내 계정으로 도는 AI 에이전트의 셸 명령 등)이 토큰을 그대로 가져가지 못하게 합니다.
// - 디스크에는 "ss1:" + 잠근 값(base64)만 씁니다. 메모리(store 의 cache)에는 푼 값을 둡니다.
// - 잠그기·풀기는 비동기(safeBox)입니다. 아직 잠그지 못한 새 토큰은 그 칸을 비워 쓰고, 잠근 뒤 다시 씁니다(평문이 디스크에 남지 않게).
// - 키체인을 쓸 수 없는 Mac(basic_text 등)은 예전처럼 0600 파일에 평문으로 두고, 앱 기록에 한 줄 남깁니다.
// - 풀지 못한 값(키체인 접근을 거절함 등)은 지우지 않고 그대로 둡니다. 그동안은 로그인하지 않은 것으로 보입니다.
// 화면에서 쓰는 store.get 은 잠긴 값을 빈 글자로 돌려줍니다(잠긴 값을 토큰으로 서버에 보내지 않게).
import { safeBox } from './keyStore.mjs';

export const SEALED_HEAD = 'ss1:';
export const isSealed = (v) => typeof v === 'string' && v.startsWith(SEALED_HEAD);

/** 토큰 칸마다 fn(값) 을 적용한 사본(token 과 accounts[].token 만 바꿈). */
function mapTokens(data, fn) {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  if (typeof out.token === 'string' && out.token) out.token = fn(out.token);
  if (Array.isArray(out.accounts)) out.accounts = out.accounts.map((a) => (a && typeof a === 'object' && typeof a.token === 'string' && a.token ? { ...a, token: fn(a.token) } : a));
  return out;
}

/** 데이터 안의 토큰 값 목록. */
export function tokenValues(data) {
  const out = [];
  mapTokens(data, (v) => { out.push(v); return v; });
  return out;
}

/** 화면·코드에 돌려줄 값: 잠긴 토큰은 빈 글자로(키 하나만 봄). */
export function viewValue(key, value) {
  if (key === 'token') return isSealed(value) ? '' : value;
  if (key === 'accounts' && Array.isArray(value)) return value.map((a) => (a && typeof a === 'object' && isSealed(a.token) ? { ...a, token: '' } : a));
  return value;
}

/**
 * @param {object} safe Electron safeStorage(시험에서는 같은 모양의 가짜, 없으면 잠그지 않음)
 * @param {{ warn?: (message: string, err?: unknown) => void, ready?: () => Promise<unknown> }} o
 */
export function createConfigSecrets(safe, { warn = () => {}, ready = async () => {} } = {}) {
  const box = safeBox(safe);
  const sealedOf = new Map(); // 평문 → 잠근 값
  let mode = 'unknown'; // 'on' | 'off' | 'unknown'
  let checking = null;
  let warned = false;

  function check() {
    checking ||= (async () => {
      await ready();
      const ok = !!safe && (await box.available());
      mode = ok ? 'on' : 'off';
      if (!ok && !warned) {
        warned = true;
        warn('키체인을 쓸 수 없어 로그인 토큰을 예전처럼 0600 파일에 둡니다'); // hangul-ok: 이 Mac 의 기록(appLog)
      }
      return ok;
    })();
    return checking;
  }

  return {
    mode: () => mode,
    /**
     * 디스크에 쓸 사본. 아직 잠그지 못한 평문 토큰은 칸을 비우고 pending 에 담습니다(키체인을 쓸 수 없으면 평문 그대로).
     * @returns {{ out: object, pending: string[] }}
     */
    diskCopy(data) {
      const pending = [];
      const out = mapTokens(data, (v) => {
        if (isSealed(v) || mode === 'off') return v;
        if (sealedOf.has(v)) return sealedOf.get(v);
        pending.push(v);
        return '';
      });
      return { out, pending };
    },
    /** 평문 토큰들을 잠가 둡니다(다음 diskCopy 에 잠근 값이 들어감). 잠갔거나 평문으로 둘 것이 정해지면 true. */
    async seal(values) {
      const ok = await check();
      if (!ok) return true;
      for (const v of new Set(values)) {
        if (sealedOf.has(v)) continue;
        try {
          sealedOf.set(v, SEALED_HEAD + Buffer.from(await box.seal(v)).toString('base64'));
        } catch (e) {
          // 잠그지 못하면 그 토큰은 평문으로 둡니다(로그인이 끊기지 않게). 앱 기록에 남깁니다.
          mode = 'off';
          warn('로그인 토큰을 잠그지 못해 0600 파일에 평문으로 둡니다', e); // hangul-ok: 이 Mac 의 기록(appLog)
          return true;
        }
      }
      return true;
    },
    /**
     * 켤 때 한 번: 메모리의 잠긴 토큰을 풀어 둡니다(data 를 고침). 풀지 못한 것은 잠긴 채로 둡니다.
     * @returns {Promise<{ plain: number, opened: number, failed: number }>} plain: 잠그지 않은 채 남아 있던 토큰 수(옮겨 잠글 것)
     */
    async openAll(data) {
      const values = tokenValues(data);
      const sealed = values.filter(isSealed);
      const plain = values.length - sealed.length;
      if (!sealed.length) { if (plain) await check(); return { plain, opened: 0, failed: 0 }; }
      const ok = await check();
      const plainOf = new Map();
      let failed = 0;
      for (const v of new Set(sealed)) {
        if (!ok) { failed += 1; continue; }
        try {
          const text = await box.open(Buffer.from(v.slice(SEALED_HEAD.length), 'base64'));
          plainOf.set(v, text);
          sealedOf.set(text, v);
        } catch (e) {
          failed += 1;
          warn('잠가 둔 로그인 토큰을 풀지 못했어요(다시 로그인하면 새로 잠가요)', e); // hangul-ok: 이 Mac 의 기록(appLog)
        }
      }
      const opened = mapTokens(data, (v) => (plainOf.has(v) ? plainOf.get(v) : v));
      if ('token' in opened) data.token = opened.token;
      if ('accounts' in opened) data.accounts = opened.accounts;
      return { plain, opened: plainOf.size, failed };
    },
  };
}
