// 설정 쓰기 순서 지키기(Mac·폰 공용): 키마다 한 번에 하나만 서버로 보내고, 그동안 더 고친 값은 가장 최근 것 하나로 합쳐 이어서 보냅니다.
// 그래서 PUT 이 겹쳐 순서가 뒤바뀌지 않고, 쓰는 동안 돌아온 settings.changed(내 쓰기의 되돌아온 알림)는 busy(key) 로 알아보고 무시할 수 있습니다.
// 시험: test/settingsWriter.test.mjs
/**
 * @param {{ send: (key: string, value: any, ctx: { owner: any, base: string }) => Promise<{ updatedAt: string, value?: any }>,
 *           onResult?: (key: string, result: any, info: { latest: boolean, owner: any }) => void,
 *           onError?: (key: string, error: any, ctx: { owner: any, base: string }) => void }} o
 */
export function createKeyedWriter({ send, onResult = () => {}, onError = () => {} }) {
  const state = new Map(); // key → { busy, latest, pending, owner, base }
  const at = (key) => { let s = state.get(key); if (!s) state.set(key, (s = { busy: false, latest: undefined, pending: false, owner: null, base: '' })); return s; };
  return {
    /** 쓰기 요청. 보내는 중이면 가장 최근 값으로 바꿔 둡니다. 모두 보내면 resolve. */
    async write(key, value, ctx = {}) {
      const s = at(key);
      s.latest = value;
      s.owner = ctx.owner ?? s.owner;
      if (s.busy) { s.pending = true; if (!s.base && ctx.base) s.base = ctx.base; return; }
      s.busy = true;
      s.base = ctx.base || '';
      try {
        for (;;) {
          s.pending = false;
          const sent = s.latest;
          const c = { owner: s.owner, base: s.base };
          try {
            const result = await send(key, sent, c);
            if (result?.updatedAt) s.base = result.updatedAt;
            onResult(key, result, { latest: !s.pending, owner: c.owner });
          } catch (error) {
            onError(key, error, c);
            s.pending = false; // 실패하면 더 고친 값도 이 시도에 실려 있지 않았으니 그 값으로 한 번 더 시도하지 않고 멈춤(dirty 가 가장 최근 값을 기억함)
          }
          if (!s.pending) break;
        }
      } finally { s.busy = false; }
    },
    /** 이 키를 보내는 중인지(돌아온 알림을 무시할 때) */
    busy: (key) => !!state.get(key)?.busy,
    /** 가장 최근에 쓴 기기 값(없으면 undefined) */
    latest: (key) => state.get(key)?.latest,
  };
}
