// 설정 파일(config.json)의 로그인 토큰(token, accounts[].token, leftLogins[].token)을 이 Mac 키체인(Electron safeStorage)으로 잠가 두는 곳(보안 검토 4).
// 앱 자료 폴더를 읽은 다른 프로그램(내 계정으로 도는 AI 에이전트의 셸 명령 등)이 토큰을 그대로 가져가지 못하게 합니다.
// - 디스크에는 "ss1:" + 잠근 값(base64)만 씁니다. 메모리(store 의 cache)에는 푼 값을 둡니다.
// - 잠그기·풀기는 비동기(safeBox)입니다. 아직 잠그지 못한 새 토큰은 그 칸을 비워 쓰고, 잠근 뒤 다시 씁니다(평문이 디스크에 남지 않게).
//   이미 평문으로 적혀 있던 토큰은 잠근 값으로 바꿔 쓸 때까지 그대로 둡니다(그 사이 앱이 꺼져도 로그인이 끊기지 않게).
// - 키체인을 쓸 수 없는 Mac(basic_text 등)은 예전처럼 0600 파일에 평문으로 두고, 앱 기록에 한 줄 남깁니다.
// - 잠그기가 한 번 실패한 토큰은 그것만 평문으로 둡니다. 저장할 때마다 키체인을 부르지 않고, 잠자기에서 깰 때나 키체인이 다시 될 때 잠급니다.
// - 풀지 못한 값(키체인 접근을 거절함 등)은 지우지 않고 그대로 둡니다. 그동안은 로그인하지 않은 것으로 보입니다.
// - leftLogins(끊긴 채 로그아웃해 서버에서 아직 끝나지 않은 로그인)는 키체인을 쓸 수 없으면 평문으로 두지 않고 비워 씁니다(켜져 있는 동안만 다시 끝냄).
// 화면에서 쓰는 store.get 은 잠긴 값을 빈 글자로 돌려줍니다(잠긴 값을 토큰으로 서버에 보내지 않게).
import { safeBox } from './keyStore.mjs';

export const SEALED_HEAD = 'ss1:';
export const isSealed = (v) => typeof v === 'string' && v.startsWith(SEALED_HEAD);

// 항목마다 토큰이 있는 목록
const TOKEN_LISTS = ['accounts', 'leftLogins'];

/** 토큰 칸마다 fn(값, 칸 이름) 을 적용한 사본(token 과 TOKEN_LISTS 의 token 만 바꿈). */
function mapTokens(data, fn) {
  if (!data || typeof data !== 'object') return data;
  const out = { ...data };
  if (typeof out.token === 'string' && out.token) out.token = fn(out.token, 'token');
  for (const key of TOKEN_LISTS) {
    if (Array.isArray(out[key])) out[key] = out[key].map((a) => (a && typeof a === 'object' && typeof a.token === 'string' && a.token ? { ...a, token: fn(a.token, key) } : a));
  }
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
  if (TOKEN_LISTS.includes(key) && Array.isArray(value)) return value.map((a) => (a && typeof a === 'object' && isSealed(a.token) ? { ...a, token: '' } : a));
  return value;
}

/**
 * @param {object} safe Electron safeStorage(시험에서는 같은 모양의 가짜, 없으면 잠그지 않음)
 * @param {{ warn?: (message: string, err?: unknown) => void, ready?: () => Promise<unknown> }} o
 */
export function createConfigSecrets(safe, { warn = () => {}, ready = async () => {} } = {}) {
  const box = safeBox(safe);
  const sealedOf = new Map(); // 평문 → 잠근 값
  const failed = new Set(); // 잠그기에 실패한 평문: 다시 해 볼 때(retry)까지 키체인을 부르지 않아요
  const bare = new Set(); // 디스크에 평문으로 적혀 있는 토큰: 잠글 때까지 평문을 지켜요
  let mode = 'unknown'; // 'on' | 'off' | 'unknown'
  let asking = null; // 지금 묻는 중(겹쳐 불러도 한 번만 물음)
  let warned = false;

  /** 키체인을 쓸 수 있는지. 한 번 답을 받으면 그대로 쓰고, again 이면 쓸 수 없다던 답만 다시 물어요. */
  function check({ again = false } = {}) {
    if (asking) return asking;
    if (mode === 'on' || (mode === 'off' && !again)) return Promise.resolve(mode === 'on');
    asking = (async () => {
      await ready();
      const ok = !!safe && (await box.available());
      mode = ok ? 'on' : 'off';
      if (!ok && !warned) {
        warned = true;
        warn('키체인을 쓸 수 없어 로그인 토큰을 예전처럼 0600 파일에 둡니다'); // hangul-ok: 이 Mac 의 기록(appLog)
      }
      return ok;
    })().finally(() => { asking = null; });
    return asking;
  }

  return {
    mode: () => mode,
    /** 설정 파일을 막 읽음: 평문으로 적혀 있던 토큰을 기억해요(leftLogins 는 평문으로 두지 않으니 빼요). */
    adopt(data) {
      mapTokens(data, (v, key) => { if (!isSealed(v) && key !== 'leftLogins') bare.add(v); return v; });
    },
    /**
     * 디스크에 쓸 사본. 아직 잠그지 못한 새 토큰은 칸을 비우고 pending 에 담습니다(키체인을 쓸 수 없으면 평문 그대로).
     * @returns {{ out: object, pending: string[] }}
     */
    diskCopy(data) {
      const pending = [];
      const out = mapTokens(data, (v, key) => {
        if (isSealed(v)) return v;
        if (sealedOf.has(v)) return sealedOf.get(v);
        if (mode !== 'off' && !failed.has(v)) pending.push(v);
        if (key === 'leftLogins' || (mode !== 'off' && !bare.has(v))) return '';
        bare.add(v);
        return v;
      });
      return { out, pending };
    },
    /** 평문 토큰들을 잠가 둡니다(다음 diskCopy 에 잠근 값이 들어감). */
    async seal(values) {
      if (!(await check())) return;
      const before = [...failed];
      let worked = false;
      for (const v of new Set(values)) {
        if (sealedOf.has(v) || failed.has(v)) continue; // 줄 서 있는 사이 이미 해 본 것
        try {
          sealedOf.set(v, SEALED_HEAD + Buffer.from(await box.seal(v)).toString('base64'));
          bare.delete(v);
          failed.delete(v);
          worked = true;
        } catch (e) {
          // 잠그지 못하면 그 토큰만 평문으로 둡니다(로그인이 끊기지 않게).
          warn('로그인 토큰을 잠그지 못해 0600 파일에 평문으로 두고 나중에 다시 잠가요', e); // hangul-ok: 이 Mac 의 기록(appLog)
          failed.add(v);
          bare.add(v);
        }
      }
      if (worked) for (const v of before) failed.delete(v); // 키체인이 다시 되니 앞에서 못 잠근 것도 이어서 잠가요
    },
    /** 잠자기에서 깰 때: 잠그지 못한 토큰이 있으면 키체인을 한 번만 다시 물어요. 다시 써 볼 만하면 true. */
    async retry(data) {
      if (!tokenValues(data).some((v) => !isSealed(v) && !sealedOf.has(v))) return false;
      failed.clear();
      return check({ again: true });
    },
    /**
     * 켤 때, 그리고 풀지 못한 계정을 다시 고를 때: 메모리의 잠긴 토큰을 풀어 둡니다(data 를 고침). 풀지 못한 것은 잠긴 채로 둡니다.
     * 앞에서 키체인을 쓰지 못했으면 다시 물어봅니다(거절했다가 허용할 수 있게).
     * @returns {Promise<{ plain: number, opened: number, failed: number }>} plain: 잠그지 않은 채 남아 있던 토큰 수(옮겨 잠글 것)
     */
    async openAll(data) {
      const values = tokenValues(data);
      const sealed = values.filter(isSealed);
      const plain = values.length - sealed.length;
      if (!sealed.length) { if (plain) await check(); return { plain, opened: 0, failed: 0 }; }
      const ok = await check({ again: true });
      const plainOf = new Map();
      let shut = 0;
      for (const v of new Set(sealed)) {
        if (!ok) { shut += 1; continue; }
        try {
          const text = await box.open(Buffer.from(v.slice(SEALED_HEAD.length), 'base64'));
          plainOf.set(v, text);
          sealedOf.set(text, v);
        } catch (e) {
          shut += 1;
          warn('잠가 둔 로그인 토큰을 풀지 못했어요(다시 로그인하면 새로 잠가요)', e); // hangul-ok: 이 Mac 의 기록(appLog)
        }
      }
      if (plainOf.size) failed.clear();
      // 묻는 동안 바뀐 것은 그대로 두고, 그때도 잠겨 있는 칸만 풀어요
      const opened = mapTokens(data, (v) => (plainOf.has(v) ? plainOf.get(v) : v));
      for (const key of ['token', ...TOKEN_LISTS]) if (key in opened) data[key] = opened[key];
      return { plain, opened: plainOf.size, failed: shut };
    },
  };
}
