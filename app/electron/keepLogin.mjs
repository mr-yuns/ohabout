// 로그인 유지(계정별). 계정 목록 항목의 keep === false 인 계정은 앱을 끌 때와 켤 때 이 Mac 의 로그인(토큰·계정 열쇠 파일·목록 항목)을 지웁니다.
// Electron 없이 시험합니다(test/keepLogin.test.mjs). main.mjs 가 저장소·열쇠 파일·서버 로그아웃을 이어 줍니다.

/** 계정을 세울 때 쓸 keep: 지금 로그인에서 정한 값이 있으면 그것, 없으면(저장된 로그인을 이어 갈 때) 그 계정의 목록 항목 값(없으면 유지). */
export function resolveKeep(explicit, entry) {
  return explicit ?? entry?.keep !== false;
}

/**
 * deps.list()  계정 목록 · deps.drop(id)  목록 항목과 계정 열쇠 파일 지우기 · deps.token() 지금 저장된 토큰 · deps.forgetCurrent() 저장된 토큰·지금 열쇠 파일 지우기
 * deps.logout(account, ms)  서버 로그인 끝내기(실패해도 던지지 않음) · deps.wipeIndex?.()  지운 계정의 찾기 색인 정리
 */
export function createKeepPurge(deps) {
  let started = false;
  const unkept = () => deps.list().filter((a) => a.keep === false);
  // 이 Mac 에서만 지웁니다(동기). 지금 저장된 토큰이 지울 계정의 것이면 저장된 로그인과 열쇠 파일도 지웁니다.
  function dropLocal(list = unkept()) {
    for (const a of list) {
      if (a.token && deps.token() === a.token) deps.forgetCurrent();
      deps.drop(a.id);
    }
  }
  // 서버 로그인도 짧게 끝내 봅니다(전체 ms 안, 닿지 못해도 무시).
  async function logoutAll(list = unkept(), ms = 2000) {
    let timer;
    await Promise.race([Promise.allSettled(list.map((a) => deps.logout(a, ms))), new Promise((r) => { timer = setTimeout(r, ms + 200); })]);
    clearTimeout(timer);
  }
  return {
    unkept,
    dropLocal,
    logoutAll,
    /** 앱을 켠 처음 한 번(auth:restore 앞). 비정상 종료로 남은 keep=false 계정을 비밀번호 없이 이어 가기 전에 지웁니다. 지운 계정 목록을 돌려줍니다. */
    async purgeOnStart() {
      if (started) return [];
      started = true;
      const gone = unkept();
      if (!gone.length) return [];
      dropLocal(gone);
      deps.wipeIndex?.();
      await logoutAll(gone);
      return gone;
    },
  };
}
