// 닫힌 채널의 [본인 확인하기](main.mjs 의 identity:*): 로그인한 채 이메일 인증번호로 비밀번호를 새로 정하고, 이 Mac 의 로그인을 새것으로 이어 가요.
// 이메일은 화면에서 받지 않고 지금 로그인한 계정의 것만 써요. Electron 을 쓰지 않아 그대로 시험해요.
// 서버는 재설정을 마치며 이 계정의 모든 로그인을 끊고 나서 답해요. 그 끊김이 답보다 먼저 와도 로그인 화면으로 보내지 않고 답을 보고 정해요(hold).
//   me() 지금 계정({ email }) 또는 null · mark() 지금 로그인의 표시(그사이 바뀌면 그만둠 → changed())
//   connect() 로그인 없이 서버에 묻는 연결(api) · reset(api, { email, code, newPassword }) 비밀번호를 새로 정해 새 로그인을 받음
//   close() 옛 로그인을 이 Mac 에서 닫음 · open(새 로그인) 새 로그인으로 엶 · expire(까닭) 로그인 화면으로
export function createIdentityRenewal({ me, mark, changed, connect, reset, close, open, expire, onError = () => {} }) {
  let ended = null; // 마치는 중이면 글자('' 또는 그동안 온 끊김의 까닭), 아니면 null
  const mine = () => { const who = me(); if (!who?.email) throw changed(); return who.email; };
  return {
    /** 마치는 중에 온 끊김이면 붙잡아 두고 true */
    hold(reason) {
      if (ended === null) return false;
      ended ||= reason || 'expired';
      return true;
    },
    start: async () => connect()('POST', '/api/password/recovery/start', { email: mine() }),
    check: async (code) => connect()('POST', '/api/password/recovery/check', { email: mine(), code }),
    async finish(code, newPassword) {
      if (ended !== null) throw changed();
      const email = mine(), before = mark();
      ended = '';
      let out;
      try {
        out = await reset(connect(), { email, code, newPassword });
      } catch (e) {
        // 답을 받지 못했는데 로그인이 끊겼으면 서버에서는 이미 바뀐 것이에요. 아니면 로그인한 그대로 있어요.
        const reason = ended;
        ended = null;
        if (reason && mark() === before) await expire(reason);
        throw e;
      }
      try {
        if (mark() !== before) throw changed();
        await close();
        await open(out);
      } catch (e) {
        out.privateKey?.fill(0);
        out.signKey?.fill(0);
        ended = null;
        // 비밀번호는 이미 바뀌었어요. 새 비밀번호로 로그인하게 해요(그사이 다른 계정으로 바뀌었으면 그 계정은 건드리지 않음).
        if (e?.code !== 'session_changed') { onError(e); await expire('password_recovered'); }
        throw e;
      }
      ended = null;
      return out.user;
    },
  };
}
