// 임시 비밀번호로 들어온 사람이 새 비밀번호를 정하는 두 걸음: 본인 확인(인증번호) → 새 비밀번호. Mac·폰이 같이 써요.
// 임시 비밀번호는 관리자도 알아서, 번호 없이는 새 비밀번호를 정할 수 없어요.
// 번호는 다 넣는 대로 서버에 물어 맞을 때만 둘째 걸음으로 가요. 틀렸으면 번호 칸 바로 아래에 알려요.
// 비밀번호를 정하는 사이 번호가 지났으면 첫 걸음으로 돌아오고, 번호를 다시 넣으면 정해 둔 비밀번호로 이어서 마쳐요(again).
import { whenText } from './format.js';

export const CODE_LEN = 8;
// bad: 번호가 틀림(붉은 칸) · unsent: 번호를 보내지 못함 · note: 번호를 확인하지 못했거나 막혀 있음
export const TEMP_START = { step: 'mail', code: '', bad: '', unsent: '', note: '', again: false };

export function tempReset(s, a) {
  switch (a.type) {
    case 'code': return { ...s, code: a.value, bad: '', unsent: '', note: '' };
    case 'ok': return { ...s, step: 'pw' };
    case 'back': return TEMP_START;
    case 'sent': return { ...s, code: '', bad: '', unsent: '', note: '' };
    case 'unsent': return { ...s, bad: '', unsent: a.message, note: '' };
    case 'note': return { ...TEMP_START, note: a.message, again: s.again };
    case 'refused': return { ...TEMP_START, bad: a.message, again: true };
    default: return s;
  }
}

// 번호를 보낸 곳(서버와 이메일)마다 다시 보낼 수 있는 때(ms). 화면을 나갔다 오거나 주소를 바꿨다 돌아와도 곧바로 또 보내지 않고 방금 받은 번호를 그대로 써요.
const sentAt = new Map();
export const setResendAt = (to, until) => { sentAt.set(to, until); };
export const resendAtOf = (to, now = Date.now()) => (sentAt.get(to) > now ? sentAt.get(to) : 0);

/** 못 들어간 까닭이 번호인지(틀림·지남·너무 많이 틀림). */
export const codeRefused = (err) => ['bad_recovery_code', 'recovery_limited'].includes(err?.code);

/** 언제부터 다시 되는지. '내일 오후'와 '9:29'가 다른 줄로 갈라지지 않게 붙여요. */
export const openFrom = (iso) => whenText(iso).replace(/ /g, '\u00a0');

/** 쓰던 기기에서 거절해 막힌 때: 언제부터 다시 되는지까지 알려요. 그 밖의 오류면 빈 글이에요. alone: 기기에 부탁하면 안 되는 때(그 기기가 남의 것일 수 있음)라 때만 알려요.
    회사 관리자가 임시 비밀번호를 만들어 줄 수 있는 계정이면(orgCanReset) 그 길도 함께 알려요. */
export const blockedText = (err, t, alone = false) => {
  if (err?.code !== 'recovery_rejected' || !err.detail?.until) return '';
  const org = err.detail.orgCanReset === true;
  const key = alone ? (org ? 'auth.recovery.blockedFromOrg' : 'auth.recovery.blockedFrom') : org ? 'auth.recovery.blockedOrg' : 'auth.recovery.blocked';
  return t(key, { when: openFrom(err.detail.until) });
};
/** 막힌 채 기기의 승인을 기다리는 화면: 로그인된 기기가 없으면 어떻게 하면 되는지. */
export const noDeviceText = (blocked, t) => t(blocked.orgCanReset ? 'auth.recovery.noDeviceOrg' : 'auth.recovery.noDeviceFrom', { when: openFrom(blocked.until) });

/** 임시 비밀번호로 온 사람의 번호 확인: 막혀 있다는 답은 번호가 맞다는 뜻이라 넘어가요. 그 뒤에 만든 임시 비밀번호면 마칠 수 있고, 되는지는 마칠 때 서버가 정해요. */
export const passBlocked = (err) => { if (err?.code !== 'recovery_rejected') throw err; return null; };

/** 어느 주소로 보냈는지 알아볼 만큼만: external@outside.example → ex***@outside.example */
export function maskEmail(email) {
  const m = /^(.+)@([^@]+)$/.exec(String(email || '').trim());
  if (!m) return String(email || '');
  const id = [...m[1]];
  return `${id.slice(0, id.length > 2 ? 2 : 1).join('')}***@${m[2]}`;
}
