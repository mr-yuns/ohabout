import { dateText, agoText } from './format.js';
import { keptValue } from './keptDraft.js';
import { googleCan } from '../../core/hookPresets/google.mjs';

// 바깥 서비스 연결의 상태를 한 줄로: 봇 설정 › 연결, 설정 › 연결한 서비스, 대화 속 카드가 같은 규칙을 써요.
// 잘 되고 있으면 상태를 말하지 않아요. 문제일 때만 색(tone)과 할 일(act)이 있고, 그 줄이 맨 위로 와요(DM-209).

export const isGoogle = (id) => id === 'gmail' || id === 'calendar';
/** 고르는 것의 단위: 저장소·채널·프로젝트 */
export const unitOf = (id) => (id === 'github' ? 'repo' : id === 'slack' ? 'channel' : 'project');
export const usableConn = (c) => ['ok', 'expiring'].includes(c?.status);
/** 메일 스레드에 답장 초안을 만들려면 Google 에 더 허락받아야 하는지(k: 봇의 Gmail 연결) → '' 필요 없음 · 'ask' 이 Mac 에서 물어요 · 'far' 봇이 일하는 다른 Mac 에서 */
export const draftNeed = (k, bot) => (!k?.connection?.google || googleCan(k.connection.google.scopes, { draft: true }) ? '' : bot?.thisMac === false ? 'far' : 'ask');

/** 서비스별 자료에서 내 연결 목록(주소·계정이 든 것) */
export function connsOf(id, src) {
  if (id === 'gitlab') return src.gl?.data?.connections || [];
  if (id === 'jira') return src.jr?.data?.connections || [];
  if (id === 'slack') return src.sl?.data?.connections || [];
  return [];
}
/** 봇의 서비스별 자료(웹훅 상태·Slack 앱 등) */
export const botDataOf = (id, src) => (id === 'github' ? src.gh : id === 'gitlab' ? src.glBot : id === 'jira' ? src.jrBot : id === 'slack' ? src.slBot : null) || null;
/** 내 연결의 이름: 회사 주소나 워크스페이스, 계정을 알면 뒤에(같은 주소의 연결이 둘일 때 가리게, MA6b-26) */
export const connName = (c) => c?.teamName || [c?.host, c?.user?.username ? `@${c.user.username}` : c?.account].filter(Boolean).join(' · ');

const ORDER = { gone: 0, relogin: 1, removed: 1, deaf: 2, hook: 2, unfinished: 3, expiring: 4, admin: 5, waiting: 5, ok: 6, off: 7 };
/** 손으로 넣는 웹훅의 값을 [다 넣었어요]라고 한 자리. 첫 소식이 오면 서버가 상태를 바꿔요(앱을 다시 켜면 잊어서, 그때도 소식이 없으면 다시 알려요) */
export const hookPut = (provider, connectionId) => `hookput:${provider}:${connectionId}`;

/**
 * 봇에서 켠 연결 하나의 상태.
 *   gone 내 연결이 끊김 · relogin 다시 로그인 · removed Slack 에서 봇이 빠짐 · unfinished Slack 에 아직 넣지 않음 · admin 관리자 승인 대기
 *   hook 웹훅을 손으로 넣는 일이 남음 · waiting 다 넣고 첫 소식을 기다림 · deaf 웹훅을 만들지 못함 · expiring 곧 끝남 · ok · off 이 봇에서 끔
 */
export function connState(k, src = {}) {
  if (k.gone || !k.connection) return 'gone';
  if (k.state === 'off') return 'off';
  const d = botDataOf(k.provider, src)?.data;
  if (k.provider === 'slack') {
    if (d?.app?.pendingAdmin) return 'admin';
    if (d?.app?.revoked) return 'removed';
    if (k.need || (d && !d.app?.installed)) return 'unfinished';
  }
  if (k.status === 'ok') {
    const hooks = k.provider === 'gitlab' ? (d?.hooks || []).map((h) => h.state) : k.provider === 'jira' && d?.hook ? [d.hook.state] : [];
    if (hooks.includes('manual') && !keptValue(hookPut(k.provider, k.connectionId))) return 'hook';
    if (hooks.includes('failed')) return 'deaf';
    if (hooks.includes('manual')) return 'waiting';
  }
  return k.status;
}
// 같은 상태끼리는 아래 "연결할 수 있는 것"과 같은 차례예요(연결했다고 서비스의 자리가 섞이지 않게)
const SERVICE_ORDER = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'];
export const sortConns = (list, src) => [...list].sort((a, b) => ORDER[connState(a, src)] - ORDER[connState(b, src)] || SERVICE_ORDER.indexOf(a.provider) - SERVICE_ORDER.indexOf(b.provider));

/** 연결 하나의 상태 한 줄 → { state, tone: '' | 'bad' | 'warn', text, act: '' | 'again' | 'renew' | 'more' | 'values' | 'retry' | 'on' } */
export function connText(k, { t, src = {}, name }) {
  const s = connState(k, src);
  const say = (tone, key, act = '', p = {}) => ({ state: s, tone, text: t(`bots.svcList.${key}`, { name, ...p }), act });
  if (s === 'gone') return say('bad', 'gone', 'again');
  if (s === 'relogin') return say('bad', 'relogin', 'again');
  if (s === 'removed') return say('bad', 'removed', 'again');
  if (s === 'hook') return say('warn', 'hookLeft', 'more');
  if (s === 'waiting') return say('', 'waiting', 'values');
  if (s === 'deaf') return say('warn', 'deaf', 'retry');
  if (s === 'unfinished') return say('warn', 'unfinished', 'more');
  if (s === 'admin') return say('warn', 'admin', 'more');
  if (s === 'off') return say('', 'off', 'on');
  if (s === 'expiring') { const at = k.connection.expiresAt || k.tokenExpiresAt; return at ? say('warn', 'ends', 'renew', { day: dateText(at) }) : say('warn', 'endsSoon', 'renew'); }
  const g = isGoogle(k.provider);
  const here = src.gg?.st?.device;
  const far = g && here && k.connection.google && k.connection.google.device !== here ? t('bots.svcList.onMac', { mac: k.connection.google.deviceName || 'Mac' }) : '';
  const mine = connsOf(k.provider, src);
  const n = (k.scopes || []).length;
  const where = g ? k.connection.extAccount : mine.length > 1 ? connName(mine.find((c) => c.id === k.connectionId)) || k.connection.label : !n ? k.connection.label : '';
  const empty = k.provider === 'slack' && src.slBot?.data?.app?.installed && src.slBot.data.channels?.length === 0; // 부르려면 채널에 먼저 초대해요
  if (empty) return say('', 'inviteFirst');
  const count = !g && n ? t(`bots.svcList.count.${unitOf(k.provider)}`, { n }) : '';
  const last = k.lastEventAt ? t(g ? 'bots.svcList.heard' : 'bots.svcList.called', { ago: agoText(k.lastEventAt) }) : '';
  return { state: s, tone: '', text: [where, far, count, last].filter(Boolean).join(' · '), act: '' };
}
