// 설정 쓰기 순서 지키기(createKeyedWriter 는 폰이 씀, Mac 은 app/src/lib/sharedPrefs.js 가 스스로. 아래 나머지는 함께 씀): 키마다 한 번에 하나만 서버로 보내고, 그동안 더 고친 값은 가장 최근 것 하나로 합쳐 이어서 보냅니다.
// 그래서 PUT 이 겹쳐 순서가 뒤바뀌지 않고, 쓰는 동안 돌아온 settings.changed(내 쓰기의 되돌아온 알림)는 busy(key) 로 알아보고 무시할 수 있습니다.
// 시험: test/settingsWriter.test.mjs
/**
 * @param {{ send: (key: string, value: any, ctx: { owner: any, base: string, at: number }) => Promise<{ updatedAt: string, value?: any }>,
 *           onResult?: (key: string, result: any, info: { latest: boolean, owner: any, value: any }) => void,
 *           onIdle?: (key: string) => void,
 *           onError?: (key: string, error: any, ctx: { owner: any, base: string, at: number, value: any, latest: boolean }) => void }} o
 *   at: 사람이 그 값을 고른 때(ms, 모르면 0) · value: 보낸 값 · onIdle: 그 키를 다 보내 busy 가 아니게 된 때(성공·실패 모두). 실패하면 가장 최근에 고른 때를 돌려줘요(core/settingsSync.mjs 의 picked)
 */
export function createKeyedWriter({ send, onResult = () => {}, onError = () => {}, onIdle = () => {} }) {
  const state = new Map(); // key → { busy, latest, pending, owner, base, at }
  const at = (key) => { let s = state.get(key); if (!s) state.set(key, (s = { busy: false, latest: undefined, pending: false, owner: null, base: '', at: 0 })); return s; };
  return {
    /** 쓰기 요청. 보내는 중이면 가장 최근 값으로 바꿔 둡니다. 모두 보내면 resolve. */
    async write(key, value, ctx = {}) {
      const s = at(key);
      s.latest = value;
      s.owner = ctx.owner ?? s.owner;
      s.at = ctx.at || 0;
      if (s.busy) { s.pending = true; if (!s.base && ctx.base) s.base = ctx.base; return; }
      s.busy = true;
      s.base = ctx.base || '';
      try {
        for (;;) {
          s.pending = false;
          const sent = s.latest;
          const c = { owner: s.owner, base: s.base, at: s.at };
          try {
            const result = await send(key, sent, c);
            if (result?.updatedAt && !result.kept) s.base = result.updatedAt; // kept: 서버가 쓰지 않고 다른 기기가 나중에 고른 것을 돌려줌. 이어 보낼 것도 그것과 견주게 바탕을 그대로 둬요
            onResult(key, result, { latest: !s.pending, owner: c.owner, value: sent });
          } catch (error) {
            onError(key, error, { ...c, at: s.at, value: sent, latest: !s.pending }); // latest: 보낸 뒤 더 고치지 않았는지
            s.pending = false; // 실패하면 더 고친 값도 이 시도에 실려 있지 않았으니 그 값으로 한 번 더 시도하지 않고 멈춤(dirty 가 가장 최근 값을 기억함)
          }
          if (!s.pending) break;
        }
      } finally { s.busy = false; }
      onIdle(key);
    },
    /** 이 키를 보내는 중인지(돌아온 알림을 무시할 때) */
    busy: (key) => !!state.get(key)?.busy,
    /** 가장 최근에 쓴 기기 값(없으면 undefined) */
    latest: (key) => state.get(key)?.latest,
  };
}

/**
 * 서버에 저장되지 않은 것이 분명한 실패인지: 방 서버가 받지 않는다고 답했거나(4xx·바쁨), 보내기 전에 이미 이 기기가 인터넷에 없었음(offline). 그 밖(보낸 뒤 끊김·시간 넘김·서버 오류·앞단의 답)은 저장하고 답만 잃었을 수 있어요.
 * offline 은 부르는 쪽이 보내기 직전에 재요: 실패를 안 때 재면 저장된 뒤 끊긴 것도 저장되지 않은 것으로 봐요.
 */
export const notStored = (error, offline = false) => offline || (!['server_busy', 'not_room_server', 'offline'].includes(error?.code) && (Number(error?.status) === 503 || (Number(error?.status) >= 400 && Number(error?.status) < 500)));
/** 서버가 이 값은 받지 않는다고 한 실패(모양이 틀림·너무 큼). 로그인·권한이나 예전 서버가 모르는 설정은 아니에요. Mac 화면에는 코드만 와요. */
export const valueRefused = (error) => error?.code === 'bad_setting' || [400, 413, 422].includes(Number(error?.status));
/**
 * 서버가 받지 않은 값의 기억.
 *   이번 실행: 다시 연결돼도 같은 값은 올리지 않아요(add·has). 앱을 켜면 비어 있어 조용히 한 번 다시 올려 봐요. 계정을 바꾸면 restart.
 *   기기(store): 이 설정을 알렸는지(told). 서버와 다시 맞을 때까지(drop) 설정마다 한 번만 알려요(first).
 * store: 기기에 남기는 곳 { get(key), set(key, 글), delete(key) }
 */
export function refusedValues(store = new Map()) {
  const now = new Map();
  const told = (key) => store.get(key) != null;
  return {
    add(key, value) { now.set(key, JSON.stringify(value)); },
    has: (key, value) => now.get(key) === JSON.stringify(value),
    told,
    first(key) { if (told(key)) return false; store.set(key, '1'); return true; },
    drop(key) { now.delete(key); store.delete(key); },
    restart() { now.clear(); },
  };
}
/** 거절된 값을 저장된 값으로 되돌려도 되는지: 방금 바꾼 것 하나일 때만. 전부터 올리지 못해 쌓인 것(waiting)이나 서버에 아직 없는 것(base 없음)은 되돌리면 모두 사라지니 기기에 둬요. */
export const canRestore = ({ waiting, base }) => !waiting && !!base;

export const RETRY_WAITS = [5e3, 30e3, 300e3];
/** 기다렸다 다시 하면 될 수 있는 실패인지: 닿지 못함·서버 잘못·너무 잦음. 서버가 받지 않는 값·권한(4xx, 바쁨 408·429 는 빼고)은 다시 해도 같은 답이에요. Mac 화면에는 상태 번호 없이 코드만 와서 코드로도 봐요. */
export const mayWorkLater = (error) => {
  const status = Number(error?.status) || 0;
  return status ? status >= 500 || status === 408 || status === 429
    : !/^(bad|unknown|unauthorized|forbidden|session)(_|$)|too_(big|large)$/.test(error?.code || '');
};
/**
 * 저장에 실패한 것을 사람에게 시키지 않고 잠시 뒤 스스로 다시 하기(5초 → 30초 → 그 뒤로 5분마다). 설정·봇 기억·끝내지 못한 로그아웃이 함께 써요.
 * 되풀이해도 두 번 남지 않는 일에만 써요(보내기·승인은 안 됨). 다시 해도 같은 답(mayWorkLater 가 아님)이면 기다리지 않아요.
 * 그중 서버가 받지 않은 설정(valueRefused)은 부르는 쪽이 한 번 알리고, 방금 바꾼 것이면 저장된 값으로 되돌려요(canRestore).
 * @param {() => any} run 다시 할 일(예: 서버 값을 읽어 못 올린 것을 다시 올림). 또 실패하면 그쪽에서 failed 를 다시 불러요
 */
export function createRetry(run, waits = RETRY_WAITS) {
  let tries = 0;
  let timer = null;
  return {
    failed(error) {
      if (timer || !mayWorkLater(error)) return;
      timer = setTimeout(() => { timer = null; run(); }, waits[Math.min(tries, waits.length - 1)]);
      timer.unref?.();
      tries += 1;
    },
    done() { tries = 0; },
    stop() { clearTimeout(timer); timer = null; tries = 0; },
  };
}
