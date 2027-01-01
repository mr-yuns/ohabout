import { cardMail } from '../../core/myName.mjs';
import { aiMentionStatus, aiMentionStatusLabel } from '../../electron/aiMentionText.mjs';
// 구성원 목록과 프로필 창에 보일 것을 정합니다(순수 함수, 시험: test/members.test.mjs). 화면(components/Members.jsx, dialogs/ProfileDialog.jsx)은 그리기만 합니다.
// 구성원 자료는 방 서버가 주는 줄(userId, name, email, title, statusText, role, ai, aiStatus, disabled)이고, 방 구성원이 아닌 사람은 가진 필드만 씁니다.
import { aiLabelOf, nameHint } from './format.js';
import { botNameOf, myNameIn } from '../../core/botName.mjs';
import { thisRoom } from '../../core/roomTerms.mjs';
import { t } from '../../core/i18n/index.mjs';
import { roleLabel } from './stages.js';
import { statusOf } from './profiles.js';
// 질문 받을 사람 규칙은 Mac·폰·메인 프로세스가 같이 쓰는 core/botName.mjs 한곳에 둬요(0단계 검토 R-3·R-12).
export { askableMembers } from '../../core/botName.mjs';

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko') || (a.userId || 0) - (b.userId || 0);

/** 구성원 순서: 접속 중인 사람이 위, 그다음 이름순(같은 이름은 번호순). online 을 모르면(null) 이름순만. */
export function sortMembers(members, online = null) {
  const on = (m) => (online?.has?.(m.userId) ? 0 : 1);
  return [...(members || [])].sort((a, b) => on(a) - on(b) || byName(a, b));
}

/** 이름 아래의 한 줄: 역할 · 직무(같은 이름이 또 있으면 메일 앞부분도). 없으면 빈 글자. 기본 역할은 보는 사람의 언어로. */
export const memberSub = (m, dups = null) => [...new Set([roleLabel(m?.role, t), roleLabel(m?.title, t), nameHint({ ...m, title: roleLabel(m?.title, t) }, dups)].map((x) => String(x || '').trim()).filter(Boolean))].join(' · ');

/** 구성원 목록의 줄들 [{ userId, name, me, online, disabled, sub }]. online: Set(모르면 null, 접속 점을 그리지 않음) */
export function memberRows(members, { online = null, meId = null, dups = null } = {}) {
  return sortMembers(members, online).map((m) => ({
    userId: m.userId, name: m.name || '', me: m.userId === meId, online: !!online?.has?.(m.userId), disabled: !!m.disabled, sub: memberSub(m, dups),
  }));
}

/**
 * 여러 채널의 사람을 한곳에 모을 때의 이름: 사람 번호 → 이름. groups: [{ company, members: [{ userId, name }] }] (company: 그 채널이 회사 워크스페이스의 것인지)
 * 같은 사람이 회사 워크스페이스와 그 밖에서 이름이 다를 수 있어요. 둘 다 있으면 회사 밖에서 보이는 이름을 써요(진짜 이름이 회사 밖 자리에 섞이지 않게).
 */
export function namesAcross(groups) {
  const out = new Map();
  for (const { company = false, members } of groups || []) for (const m of members || []) {
    const had = out.get(m.userId);
    if (!had || (had.company && !company)) out.set(m.userId, { name: m.name, company: !!company });
  }
  return new Map([...out].map(([id, x]) => [id, x.name]));
}

/**
 * 이 방에서 보이는 나: 이름을 그 방의 구성원 줄에서 가져와요(core/botName.mjs myNameIn). 이름이 같거나 줄이 없으면 받은 me 를 그대로 돌려줘요.
 * 방 화면에 내려 주는 내 정보는 모두 이걸 거쳐요(보내는 중인 글·게임·투표·강조·초대 글이 그 방의 이름으로 나오게).
 */
export function meIn(me, members) {
  const name = me ? myNameIn(members, me) : '';
  if (!me || name === (me.name || '')) return me;
  // 그릴 때마다 불러도 같은 이름이면 같은 객체예요(memo 가 깨지지 않게)
  if (!placed.has(me)) placed.set(me, new Map());
  const byName = placed.get(me);
  if (!byName.has(name)) byName.set(name, { ...me, name });
  return byName.get(name);
}
const placed = new WeakMap();

/** 접속 중인 구성원 수(접속 정보를 모르면 null). */
export const onlineCount = (members, online) => (online?.has ? (members || []).filter((m) => online.has(m.userId)).length : null);

/**
 * 프로필 창에 띄울 사람. 방 구성원이면 그 줄을 쓰고(inRoom), 아니면 넘겨받은 것(person: 글쓴이 이름, 접속 목록의 줄)과
 * 기억해 둔 프로필(profile: 상태 메시지)·내 계정(me)에서 가진 필드만 모읍니다.
 * 상태 메시지는 얼굴 번호를 싣는 서버면 기억해 둔 프로필(늘 가장 새것), 옛 서버면 방 구성원 줄 → 넘겨받은 줄(방금 읽은 접속 목록) → 내 계정 → 기억해 둔 프로필 순으로
 * 처음 "값이 실린" 것을 씁니다(lib/profiles.js statusOf. 비운 상태 메시지('')도 실린 값이라 그대로 따릅니다).
 */
export function profilePerson({ userId, person = null, members = [], profile = null, me = null }) {
  const id = Number(userId);
  const member = (members || []).find((m) => m.userId === id) || null;
  const mine = me && me.id === id ? { ...me, email: cardMail(me) } : null;
  const pick = (k) => String(member?.[k] ?? person?.[k] ?? mine?.[k] ?? '').trim();
  return {
    userId: id,
    name: pick('name'),
    email: pick('email'),
    title: pick('title'),
    statusText: String(statusOf(profile, member?.statusText ?? person?.statusText ?? mine?.statusText)).trim(),
    inRoom: !!member,
    role: member ? roleLabel(String(member.role || '').trim(), t) : '', // 보일 이름(기본 역할은 보는 사람의 언어로)
    ai: member?.ai || '',
    botAlias: member?.botAlias || '',
    aiMentionStatus: member ? aiMentionStatus(member) : '',
    disabled: !!(member?.disabled ?? person?.disabled),
    me: !!mine,
  };
}

/** 프로필 창의 줄 [{ key, label, value, copy? }]. 빈 필드는 빼고, 방 맥락이 있을 때만 이 방에서의 역할과 쓰는 AI 를 보입니다. dm: 다이렉트 메시지인지(줄 이름의 "이 채널"/"이 다이렉트 메시지", core/roomTerms.mjs) */
export function profileLines(p, { dm = false } = {}) {
  const lines = [];
  if (p.title) lines.push({ key: 'title', label: t('room.profile.title'), value: p.title });
  if (p.statusText) lines.push({ key: 'status', label: t('room.profile.status'), value: p.statusText });
  if (p.email) lines.push({ key: 'email', label: t('room.profile.email'), value: p.email, copy: true });
  if (p.inRoom && !p.disabled) {
    lines.push({ key: 'role', label: t('room.profile.roleIn', { room: thisRoom(dm, '에서의', t), dm }), value: p.role || t('room.profile.roleNone') }); // hangul-ok: phase 4.4 (core josa argument)
    // 봇을 켠 사람: 값 글과 함께 조각(봇 이름 · 플랫폼 · 상태)을 넘겨 화면이 플랫폼 이름 앞에 아이콘을 그려요(플랫폼은 어디서나 아이콘과 함께)
    if (!p.ai || p.ai === 'none') lines.push({ key: 'ai', label: t('room.profile.bot'), value: t('room.profile.botOff', { room: thisRoom(dm, '에서', t), dm }) }); // hangul-ok: phase 4.4 (core josa argument)
    else {
      const parts = [botNameOf(p, t), { platform: p.ai, text: aiLabelOf(p.ai) || p.ai }, aiMentionStatusLabel(p)];
      lines.push({ key: 'ai', label: t('room.profile.bot'), value: parts.map((x) => (typeof x === 'string' ? x : x.text)).join(' · '), parts });
    }
  }
  return lines;
}

/** 프로필 창의 단추: 나 자신이면 'edit'(프로필 고치기), 다른 사람이면 'dm'(1:1 대화). 사용 중지된 계정이거나 이미 그 사람과의 1:1 대화 안이면 없음. */
export function profileAction(p, { dmHere = false } = {}) {
  if (p.me) return 'edit';
  if (p.disabled || dmHere || !p.userId) return null;
  return 'dm';
}

/** 접속 여부 한 줄(접속 정보를 모르면 빈 글자). */
export const presenceText = (online, userId) => (!online?.has ? '' : online.has(userId) ? t('room.presence.online') : t('room.presence.offline'));

/** @이름 을 누르면 열 구성원: 그 이름이 방에 한 명일 때만(같은 이름이 둘 이상이면 누구인지 알 수 없어 열지 않음). */
export function mentionTarget(name, members) {
  const hit = (members || []).filter((m) => m.name === name);
  return hit.length === 1 ? hit[0] : null;
}
