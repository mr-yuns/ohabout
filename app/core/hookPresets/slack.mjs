// Slack 연결(서비스 봇 설계안 4.3 Slack·4.4·6.2.1, 9절 PR 11)의 이름표·앱 매니페스트·글 바꾸기·채널 규칙. 방 핵심의 순수 함수만 둬요.
// 방 서버(server/src/hookPresets/slack.mjs, 같은 사본: app/test/hookPresets.test.mjs 가 견줌)가 앱 만들기·받기·답 쓰기에, Mac 화면이 규칙 시트·문장에 써요.
//
//   SLACK_BOT_SCOPES·SLACK_BOT_EVENTS  봇마다 만드는 Slack 앱의 범위·구독 이벤트(최소: 멘션·DM·들어간 채널 글 읽기, 답 쓰기, 받음 표시, 이름 보이기)
//   slackManifest     apps.manifest.create/update 에 보낼 매니페스트(이름 = 봇 이름, 표시 이름 = 핸들, 이벤트·버튼 주소 = 우리 서버)
//   slackPlain        Slack 글(mrkdwn: <@U…>·<#C…|이름>·<주소|글>·&amp;) → 평문(에이전트에게 줄 자료)
//   toMrkdwn          에이전트 답(마크다운) → Slack mrkdwn(굵게·링크·제목·목록·코드)
//   cleanSlackRule    트리거 events 모양: { channels(채널 번호), words(낱말), people(Slack 사람 번호), threads(스레드 답도), skipOwn(기본 켬) }
//   slackRuleSkip     규칙 하나에 채널 새 글이 맞는지(맞으면 '', 아니면 까닭)
// 사람 번호는 `<팀 번호>:<사용자 번호>`(외부 계정 잇기와 같음), 채널은 Slack 채널 번호(C…·G…·D…)예요.
import { clean, hookError, rawCard } from './events.mjs';

/** 봇 앱의 범위(봇 토큰). 사용자 범위는 [Slack 계정 잇기](사람 번호 확인)에만 써요. */
export const SLACK_BOT_SCOPES = ['app_mentions:read', 'chat:write', 'channels:history', 'groups:history', 'im:history', 'channels:read', 'groups:read', 'reactions:write', 'users:read'];
export const SLACK_USER_SCOPES = ['users:read'];
export const SLACK_BOT_EVENTS = ['app_mention', 'message.im', 'message.channels', 'message.groups', 'app_uninstalled', 'tokens_revoked'];
/** 화면에 보일 범위 칩(내 계정 연결·봇 연결 흐름) */
export const SLACK_SCOPE_CHIPS = ['멘션 읽기', '다이렉트 메시지 읽기', '들어간 채널 글 읽기', '글 쓰기', '반응 달기', '채널·사람 이름']; // hangul-ok: Slack 권한 이름(서버가 돌려주는 한국어 원본, 화면은 쓰지 않아요)

/** 실행 이벤트 이름표(PC 작업 확인 "Slack 이벤트(채널 새 글)") */
export const SLACK_EVENT_LABEL = { mention: '멘션', dm: '다이렉트 메시지', thread: '스레드 이어 말하기', message: '채널 새 메시지' }; // hangul-ok: 한국어 원본 이벤트 이름(데이터): 카드는 hooks.* 사전으로 그리고(hookCards 시험이 견줌) 에이전트 자료에도 써요

export const isSlackTeam = (v) => typeof v === 'string' && /^[TE][A-Z0-9]{2,20}$/.test(v);
export const isSlackChannel = (v) => typeof v === 'string' && /^[CGD][A-Z0-9]{2,20}$/.test(v);
export const isSlackUser = (v) => typeof v === 'string' && /^[UWB][A-Z0-9]{2,20}$/.test(v);
/** Slack 사람 번호(외부 계정): `<팀>:<사용자>` */
export const isSlackPerson = (v) => typeof v === 'string' && /^[TE][A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$/.test(v);
export const isSlackTs = (v) => typeof v === 'string' && /^\d{6,12}\.\d{1,8}$/.test(v);

const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));
const cut = (v, n) => [...str(v)].slice(0, n).join('');

/**
 * 봇 앱 매니페스트. base 는 서버 공개 주소, path 는 그 봇의 받기 경로(`/hooks/slack/<연결>/<봇>`).
 * events: false 면 이벤트·버튼 주소 없이(앱을 처음 만들 때: 서명 비밀값을 받기 전이라 주소 확인에 답할 수 없어서. 받은 뒤 update 로 켬)
 */
export function slackManifest({ name, handle, base, path, events = true }) {
  let end = str(base).length;
  while (str(base)[end - 1] === '/') end -= 1;
  const b = str(base).slice(0, end);
  const display = cut(str(handle).toLowerCase().replace(/[^a-z0-9._-]/g, '-'), 80) || 'ohabout-bot';
  return {
    display_information: { name: cut(str(name).trim() || display, 35), description: cut(`Oh! About 서비스 봇 ‘${str(name).trim()}’`, 140), background_color: '#264cb4' }, // hangul-ok: Slack 앱 매니페스트 설명(Slack 에 붙여 넣는 바깥 글)
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: display, always_online: true },
    },
    oauth_config: { redirect_urls: [`${b}/o/slack/callback`], scopes: { bot: SLACK_BOT_SCOPES, user: SLACK_USER_SCOPES } },
    settings: {
      ...(events ? {
        event_subscriptions: { request_url: `${b}${path}`, bot_events: SLACK_BOT_EVENTS },
        interactivity: { is_enabled: true, request_url: `${b}${path}/actions` },
      } : {}),
      org_deploy_enabled: false, socket_mode_enabled: false, token_rotation_enabled: false,
    },
  };
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>' };
/**
 * Slack 글 → 평문. names: { users: { U…: 이름 }, channels: { C…: 이름 } } 가 있으면 이름으로.
 * 우리 봇 멘션(botUser)은 지워요(부른 말만 남게).
 * Slack 은 글자로 쓴 < 를 &lt; 로 보내서 꺾쇠 안에 < 가 없어요. 식에서도 빼 두어야 여는 꺾쇠만 이어진 긴 글에서 느려지지 않아요.
 */
export function slackPlain(text, { names = {}, botUser = '' } = {}) {
  let t = str(text).replace(/\r\n?/g, '\n');
  if (botUser) t = t.replace(new RegExp(`<@${botUser}(?:\\|[^<>]*)?>[\\s,:：]*`, 'g'), '');
  t = t
    .replace(/<@([UW][A-Z0-9]+)(?:\|([^<>]*))?>/g, (m, id, label) => `@${names.users?.[id] || label || id}`)
    .replace(/<#([CG][A-Z0-9]+)(?:\|([^<>]*))?>/g, (m, id, label) => `#${names.channels?.[id] || label || id}`)
    .replace(/<!(here|channel|everyone)(?:\|[^<>]*)?>/g, '@$1')
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^<>]*))?>/g, (m, label) => label || '@그룹') // hangul-ok: Slack 글을 평문으로 바꿀 때 이름 없는 그룹 멘션의 자리 글(본문 데이터)
    .replace(/<((?:https?|mailto):[^|<>\s]+)\|([^<>]*)>/g, '$2 ($1)')
    .replace(/<((?:https?|mailto):[^<>\s]+)>/g, '$1')
    .replace(/&(amp|lt|gt);/g, (m) => ENT[m]);
  return t.trim().slice(0, 8000);
}
/** 글에 우리 봇 멘션이 있는지 */
export const mentionsBot = (text, botUser) => !!botUser && new RegExp(`<@${botUser}(?:\\|[^<>]*)?>`).test(str(text));

/**
 * [글](주소) → <주소|글>. 식 하나로 찾으면 [ 만 이어진 긴 글에서 여는 괄호마다 끝까지 다시 읽어 길이의 제곱으로 느려져요.
 * 글이 끝나는 자리(] 나 줄바꿈)와 주소가 끝나는 자리(빈칸이나 닫는 괄호)를 한 번씩만 찾아요.
 */
function slackLinks(text) {
  const LABEL_END = /[\]\n]/g, URL_START = /\]\(https?:\/\//y, URL_END = /[\s)]/g;
  const next = (re, from) => { re.lastIndex = from; return re.exec(text)?.index ?? text.length; };
  let out = '', done = 0, urlEnd = 0;
  for (let open = text.indexOf('['); open >= 0;) {
    const labelEnd = next(LABEL_END, open + 1);
    URL_START.lastIndex = labelEnd;
    let from = labelEnd; // 여기까지의 다른 [ 도 같은 자리에서 끝나니 건너뛰어요
    if (labelEnd > open + 1 && URL_START.test(text)) {
      const url = URL_START.lastIndex;
      if (urlEnd < url) urlEnd = next(URL_END, url);
      if (urlEnd > url && text[urlEnd] === ')') {
        out += `${text.slice(done, open)}<${text.slice(labelEnd + 2, urlEnd)}|${text.slice(open + 1, labelEnd).replace(/[|<>]/g, ' ')}>`;
        from = done = urlEnd + 1;
      }
    }
    open = text.indexOf('[', from);
  }
  return out + text.slice(done);
}

const esc = (s) => str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/**
 * 마크다운 → Slack mrkdwn. 코드 블록·줄 코드 안은 그대로(꺾쇠만 이스케이프), 밖은 **굵게** → *굵게*, [글](주소) → <주소|글>, # 제목 → *제목*, - 목록 → •.
 */
export function toMrkdwn(md) {
  const parts = str(md).replace(/\r\n?/g, '\n').split(/(```[\s\S]*?```)/g);
  return parts.map((p, i) => {
    if (i % 2 === 1) return esc(p);
    return p.split(/(`[^`\n]+`)/g).map((q, j) => {
      if (j % 2 === 1) return esc(q);
      return slackLinks(esc(q))
        .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
        .replace(/__([^_\n]+)__/g, '*$1*')
        .replace(/~~([^~\n]+)~~/g, '~$1~')
        .replace(/^#{1,6}[ \t]+(.+)$/gm, '*$1*')
        .replace(/^([ \t]*)[-*+][ \t]+/gm, '$1• ');
    }).join('');
  }).join('');
}

/** 그대로 올리기(4.1) 문장과 에이전트에게 줄 이벤트 설명(채널 새 글) */
export function slackEventText(ev) {
  const where = ev.channelName ? `#${ev.channelName}` : ev.channel;
  // 그대로 올리기 글: 쓴 쪽 언어(rawText, 서버는 'ko' 로 만들고 svcConnect.receive 가 봇 주인 언어로 다시 그림)와 보는 사람 언어로 그릴 재료(rawL10n, i18n hooks 영역)
  const { rawText: raw, rawL10n } = rawCard('hooks.event.slack', { where: where ?? '', who: ev.sender?.name ? clean(ev.sender.name, 40) : '', text: clean(ev.text, 300), url: ev.url || '' });
  const facts = [`이벤트: 채널 새 메시지(${ev.event})`, `채널: ${where}`, ev.sender?.name ? `누가: ${clean(ev.sender.name, 60)}` : '', ev.url ? `주소: ${ev.url}` : ''].filter(Boolean).join('\n'); // hangul-ok: 에이전트(AI)에게 넘기는 자료 글
  return { rawText: raw, rawL10n, text: ev.text ? `${facts}\n\n글:\n${ev.text}` : facts }; // hangul-ok: 에이전트(AI)에게 넘기는 자료 글
}

// ---------- 규칙(트리거 events): 봇이 들어간 채널의 새 글(설계안 4절 Slack 줄)

const LIST_MAX = 50;
const cleanList = (v, test, what) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > LIST_MAX) throw hookError('errors.hookListMax', { what, max: LIST_MAX });
  const out = [...new Set(v.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean))];
  const bad = out.find((x) => !test(x));
  if (bad) throw hookError('errors.hookBad', { what, value: bad.slice(0, 40) });
  return out;
};
const WORD_RE = /^[^\u0000-\u001f]{1,60}$/;

/** 트리거 events 모양 확인(던지면 400). 채널은 하나 이상 골라야 해요(모든 채널의 모든 글로 깨우지 않게). */
export function cleanSlackRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw hookError('errors.bad_events');
  const known = ['channels', 'words', 'people', 'threads', 'skipOwn'];
  const extra = Object.keys(raw).find((k) => !known.includes(k));
  if (extra) throw hookError('errors.hookUnknownField', { field: extra.slice(0, 30) });
  const channels = cleanList(raw.channels, (x) => isSlackChannel(x) && !x.startsWith('D'), 'channels');
  if (!channels.length) throw hookError('errors.hookPickChannel');
  for (const k of ['threads', 'skipOwn']) if (raw[k] !== undefined && typeof raw[k] !== 'boolean') throw hookError('errors.hookBadToggle');
  return {
    channels, words: cleanList(raw.words, (x) => WORD_RE.test(x), 'words'), people: cleanList(raw.people, isSlackPerson, 'people'),
    threads: raw.threads === true, skipOwn: raw.skipOwn !== false,
  };
}
/** 규칙 하나에 채널 새 글이 맞는지. ev: { channel, text, sender: { id }, thread: 스레드 답인지 }, who: { own } → '' 또는 까닭 */
export function slackRuleSkip(rule, ev, who = {}) {
  const r = rule || {};
  if (!(r.channels || []).includes(ev.channel)) return 'channel';
  if (ev.inThread && !r.threads) return 'thread';
  if (r.people?.length && !r.people.includes(ev.sender?.id)) return 'person';
  if (r.words?.length) {
    const t = str(ev.text).toLowerCase();
    if (!r.words.some((w) => t.includes(w.toLowerCase()))) return 'word';
  }
  if (r.skipOwn !== false && who.own) return 'own_action';
  return '';
}
/** 규칙 미리 보기 문장. channelName(번호 → 이름) */
export function slackRuleSentence(rule, { room = '', action = 'ai', replySource = false, channelName = (c) => c } = {}) {
  const r = rule || {};
  // hangul-ok-start: 한국어 원본 규칙 문장: 화면은 src/lib/svcText.js 가 bots.rule.* 로 그리고 ko 가 같은지 시험이 봐요
  const where = (r.channels || []).map((c) => `#${channelName(c)}`).join(', ') || '선택한 채널';
  const words = r.words?.length ? `‘${r.words.join('’·‘')}’ 낱말이 든 ` : '';
  const to = room || '봇 화면';
  const did = action === 'raw' ? `그대로 ${to}에 올려요` : `에이전트가 살펴 ${to}에 올려요`;
  return `Slack ${where}에 ${words}새 메시지${r.threads ? '(스레드 답 포함)' : ''}가 오면 → ${did}.${replySource ? ' 그 메시지의 스레드에도 답해요.' : ''}${r.skipOwn === false ? ' 내 글로도 시작해요.' : ''}`;
  // hangul-ok-end
}
