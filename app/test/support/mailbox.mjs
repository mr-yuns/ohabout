// 시험 서버가 보낸 메일을 모아, 비밀번호를 다시 정할 때 넣을 인증번호를 꺼내요. createRoomServer({ mailer: box.mailer }) 로 써요.
export function mailbox() {
  const mails = [];
  return {
    mailer: { send: async (mail) => mails.push(mail) },
    code: async (api, email) => {
      await api('POST', '/api/password/recovery/start', { email });
      return mails.filter((m) => m.to === email).at(-1).subject.match(/[0-9]{8}$/)[0];
    },
  };
}
