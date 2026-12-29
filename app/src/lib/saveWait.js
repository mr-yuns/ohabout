// 저장이 끝나기를 기다렸다가 이어서 하기.
// 모델·승인 방식을 바꾼 직후에 [보내기]를 누르면 "저장하고 있어요. 다시 보내 주세요"라고 시키지 않고, 저장이 끝나면 저절로 보내요.
// 누른 때 아직 저장 중이던 것만 기다려요. 이미 끝난 저장은(되지 않았어도) 나중에 누른 보내기를 막지 않아요.
// 기다리던 저장이 안 됐으면(고르지 않은 설정으로 일하지 않게) 보내지 않고 쓰던 글을 입력칸에 되돌려요. 까닭은 한 번만 보여요: 저장한 쪽이 알렸으면 그것, 아니면(untold) 보내는 쪽.

/** 저장하는 쪽: begin() 은 이번 저장(이어진 저장 포함)이 끝날 때 { ok, quiet } 로 답하는 약속을 주고, end(ok, { quiet }) 로 끝내요. quiet: 안 됐지만 저장한 쪽이 알리지 않음 */
export function saveWait() {
  let cur = null;
  return {
    begin() {
      if (!cur) { let done; const promise = new Promise((r) => { done = r; }); cur = { promise, done }; }
      return cur.promise;
    },
    end(ok, { quiet = false } = {}) { const c = cur; cur = null; c?.done({ ok: !!ok, quiet: !ok && quiet }); },
  };
}

/** 저장이 시작됐다고 적어 둠. 끝나면 스스로 비워서, 한참 뒤에 누른 보내기가 옛 결과에 막히지 않아요. */
export function noteSaving(ref, saved) {
  ref.current = saved;
  saved.then(() => { if (ref.current === saved) ref.current = null; });
}

/** 이어서 하는 쪽: 지금 저장 중인 것이 끝나기를 기다려요. 그사이 또 바꾸면 그것까지 기다리고, 저장하지 못했으면 code 'cancelled' 로 멈춰요. */
export async function afterSaved(ref) {
  while (ref.current) {
    const p = ref.current;
    const { ok, quiet } = await p;
    if (ref.current === p) ref.current = null;
    if (!ok) throw Object.assign(new Error('cancelled'), { code: 'cancelled', untold: quiet });
  }
}

/** 설정 칸이 사라질 때 남은 저장: 앞 저장(inFlight)이 끝나면 아직 보내지 않은 마지막 값(waiting)을 저장해요. 남은 것이 없으면 null */
export function lastSave({ waiting, inFlight, save }) {
  if (!waiting) return inFlight || null;
  return Promise.resolve(inFlight).catch(() => {}).then(() => save(waiting));
}
