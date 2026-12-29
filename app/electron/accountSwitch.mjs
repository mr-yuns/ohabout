// 계정 바꾸기의 차례(main.mjs 의 account:switch). 새 계정이 정말 이어지는지 먼저 확인한 뒤에만 지금 계정을 세워 두고 자리를 바꿔요.
// 확인에 실패하면 지금 계정·연결·저장된 로그인은 아무것도 건드리지 않아요(stayed). Electron 을 쓰지 않아 그대로 시험해요.
//   unlock()  이 Mac 에 잠가 둔 그 로그인을 풂(키체인을 다시 물음). 풀지 못하면 서버에 묻지 않고 sealed: 로그인이 끝난 것이 아니라 아무것도 지우지 않음
//   check()   다른 연결로 새 계정을 확인({ status: ok|offline|expired|locked, user, keys, reason })
//   mark()    지금 로그인의 표시. 확인하는 사이 바뀌면(로그아웃·만료) 그만둬요 → changed()
//   park()    지금 계정을 세워 둠(할 수 없으면 던짐: 아무것도 바뀌지 않음) · open(r) 새 계정을 엶
//   close()   여는 중에 실패한 것을 닫음(두 계정 모두 목록에 남음)
//   drop()    로그인이 끝난 새 계정을 목록에서 뺌. 서버가 끝났다고 답했거나 열쇠가 서버와 다를 때만이고, 이 Mac 에 열쇠만 없는 것(noKeys)은 그대로 둬요
export async function runAccountSwitch({ unlock = async () => true, check, mark, changed, signedIn, park, open, close, drop, onError = () => {} }) {
  const before = mark();
  if (!(await unlock())) return { status: 'sealed', stayed: !!signedIn() };
  const r = await check();
  const wipe = () => { r.keys?.privateKey?.fill(0); r.keys?.signKey?.fill(0); };
  if (mark() !== before) { wipe(); throw changed(); }
  if (r.status !== 'ok') {
    if (r.status !== 'offline' && !r.noKeys) await drop(r);
    return { status: r.status, ...(r.reason ? { reason: r.reason } : {}), ...(r.noKeys ? { noKeys: true } : {}), stayed: !!signedIn() };
  }
  try { await park(); } catch (e) { wipe(); throw e; }
  try {
    await open(r);
    return { status: 'ok', user: r.user };
  } catch (e) {
    onError(e);
    await close().catch(onError);
    return { status: 'failed', message: e.message };
  }
}
