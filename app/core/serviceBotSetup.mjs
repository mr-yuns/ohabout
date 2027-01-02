// 서비스 봇 대화의 설정 카드(서비스 봇 설계안 7.3.5, 결정 32·33): 봇은 설정을 바꾸지 못하고 "제안"만 해요.
// 봇이 답 끝에 낸 블록을 Mac 실행기(electron/serviceBots/runner.mjs)가 읽어 실행 요약(svcrun, 주인 열쇠로 잠금)에 넣고,
// 화면(components/ServiceBotChat.jsx)이 카드로 그려 주인이 단추를 눌렀을 때만 서버 API 로 바꿔요.
// 제안은 주인이 연 봇 대화(kind 'chat', 부른 사람 = 주인)에서만 남고, 멘션·웹훅·예약 실행의 블록은 버려요(남의 글로 설정이 바뀌는 길을 막음).
//
// 블록 모양(한 답에 SETUP_MAX 개까지, 본문은 JSON 한 덩어리):
//   <ohabout-setup>{"type":"schedule", ...}</ohabout-setup>
// type 마다 받는 칸(cleanSetup 이 맞추고, 모르는 칸·맞지 않는 값은 버리거나 그 제안을 버림):
//   schedule   { title, schedule: { every:'hour'|'day'|'weekdays'|'week', time:'HH:MM', minute, day:0~6, tz } | { cron, tz }, room, instructions }
//   webhook    { title, preset:'generic'|'github'|'gitlab'|'jira', action:'ai'|'raw', room, instructions }
//   mention    { }                                  멘션(@봇이름)으로 부르기 켜기
//   place      { room }                             채널·다이렉트 메시지에 두기
//   who        { whoCanAsk:'me'|'room'|'list', people:[사용자 번호] }
//   permission { permission:'ask'|'acceptEdits'|'auto'|'bypass' }
//   settings   { platform, model, effort, purpose }   봇이 쓰는 AI 플랫폼·모델·추론 강도·목적(바꿀 칸만, 하나는 있어야 함)
//   connect    { provider:'github'|'gitlab'|'jira', repos:[저장소·프로젝트 경로·Jira 키] }   [연결] 카드: GitHub 앱 설치·GitLab 프로젝트 웹훅·Jira 사이트 → 켜기
//              (PR 9·10). 서버에 그 공급자가 있을 때만 지침에 알려요. Jira 는 projects 로 와도 repos 로 받아요
//   rule       { provider, title, groups:[묶음 id], repos, branches, statuses(Jira), room, instructions, action:'ai'|'raw', replySource }   [규칙 켜기] 카드
//              Slack(PR 11): connect { provider:'slack' }(워크스페이스 고르기 → 봇 앱 만들기 → 설치), rule { provider:'slack', channels:[채널 번호], words:[낱말] }(채널 새 글)
//              Google(PR 12): connect { provider:'gmail'|'calendar' }([Google 연결 안내] 카드: 이 Mac 의 Google 로그인이 없으면 다섯 걸음 → 이 봇에서 켜기),
//                rule { provider:'gmail', query(Gmail 검색 문법), labels:[라벨 번호] } · rule { provider:'calendar', minutes(5·10·15·30·60), invites, onlineOnly, attendeesOnly }
// room 은 지침에 넣어 준 방 번호(봇을 둔 곳·주인이 들어간 곳)만 써요. 이 파일은 Node·브라우저 어디서나 도는 순수 함수만 둬요.
// 시험: test/serviceBotSetup.test.mjs
import { cleanSchedule } from './serviceBotSchedule.mjs';
import { replaceBlocks } from './blockTags.mjs';

export const SETUP_MAX = 5;
export const SETUP_TYPES = ['schedule', 'webhook', 'mention', 'place', 'who', 'permission', 'settings', 'connect', 'rule'];
export const SETUP_PROVIDERS = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'];
// GitHub 이벤트 묶음 id·이름과 저장소 이름 모양(hookPresets/github.mjs 의 GH_GROUPS·isGhRepo 와 같아야 해요: 방 핵심은 같은 폴더만 불러와서
// 여기 따로 둬요. test/svcGithub.test.mjs 가 견줘요)
// 아래 한글은 봇(AI)에게 보내는 지침 글과 그 안에 풀어 넣는 이벤트 묶음 이름이에요(화면 글이 아님, 기기를 떠나므로 한국어 유지):
//   SETUP_*_GROUPS 의 이름은 setupRules 지침에만 쓰여요(화면의 묶음 이름은 hookPresets 와 사전 bots.group.*).
// hangul-ok-start
export const SETUP_GH_GROUPS = [['new', '새 이슈·PR'], ['state', '상태·담당'], ['push', 'push·태그·릴리스'], ['comment', '답글·리뷰'], ['review_requested', '리뷰 요청'], ['label', '라벨'],
  ['ci_failed', 'CI 실패'], ['ci_passed', 'CI 성공'], ['workflow', '작업 흐름 끝'], ['conflict', '병합 충돌'], ['merged', '병합'], ['deploy', '배포'], ['security', '보안 알림']];
const GH_GROUP_IDS = SETUP_GH_GROUPS.map(([id]) => id);
const isGhRepo = (v) => typeof v === 'string' && /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(v) && !v.split('/').some((p) => /^\.+$/.test(p));
// GitLab 은 GitHub 와 같은 묶음 id(이름만 MR·파이프라인), 프로젝트 경로는 하위 그룹을 받아요(hookPresets/gitlab.mjs GL_GROUPS·isGlProject 와 같게)
export const SETUP_GL_GROUPS = SETUP_GH_GROUPS.map(([id, label]) => [id, ({ new: '새 이슈·MR', comment: '답글·승인', review_requested: '리뷰어 지정', ci_failed: '파이프라인 실패', ci_passed: '파이프라인 성공', workflow: '파이프라인 끝', security: '보안 작업 실패' })[id] || label]);
// hangul-ok-end
const isGlProject = (v) => typeof v === 'string' && v.length <= 255 && /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,20}$/.test(v) && !v.split('/').some((p) => /^\.+$/.test(p));
// Jira 묶음·프로젝트 키(hookPresets/jira.mjs JIRA_GROUPS·isJiraKey 와 같게)
// hangul-ok-start
export const SETUP_JIRA_GROUPS = [['new', '새 이슈'], ['updated', '이슈 바뀜'], ['status', '상태 바뀜(전환)'], ['assigned', '담당 바뀜'], ['comment', '답글'], ['label', '라벨']];
// hangul-ok-end
const isJiraKey = (v) => typeof v === 'string' && /^[A-Z][A-Z0-9_]{0,29}$/.test(v);
// Slack 채널 번호(hookPresets/slack.mjs isSlackChannel 과 같게, DM 은 규칙이 아님)
const isSlackChannel = (v) => typeof v === 'string' && /^[CG][A-Z0-9]{2,20}$/.test(v);
const SCOPE_OK = { github: isGhRepo, gitlab: isGlProject, jira: isJiraKey, slack: isSlackChannel };
// Gmail 라벨 번호·미리 알릴 분(hookPresets/google.mjs isGmailLabel·SOON_MINUTES 와 같게, test/svcGoogle 이 견줘요)
const isGmailLabel = (v) => typeof v === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_\-/.]{0,99}$/.test(v);
export const SETUP_SOON_MINUTES = [5, 10, 15, 30, 60];
const GROUPS_OF = { github: GH_GROUP_IDS, gitlab: GH_GROUP_IDS, jira: SETUP_JIRA_GROUPS.map(([id]) => id) };
const REPOS_MAX = 20;
export const SETUP_PRESETS = ['generic', 'github', 'gitlab', 'jira'];
export const SETUP_PERMISSIONS = ['ask', 'acceptEdits', 'auto', 'bypass'];
const WHO = ['me', 'room', 'list'];
const TITLE_MAX = 80;
const TEXT_MAX = 4000;
const PEOPLE_MAX = 50;

const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
const text = (v, max) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');
const line = (v, max) => text(v, max * 2).replace(/\s+/g, ' ').slice(0, max);
const id = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null);
// 설정 제안의 플랫폼·모델·추론 강도 모양(electron/serviceBots/policy.mjs cleanSettings 와 같은 글자 규칙, 저장할 때 한 번 더 맞춰요)
const PLATFORM_RE = /^[a-z][a-z0-9-]{0,39}$/;
const MODEL_RE = /^[A-Za-z0-9._:\-[\]/]{1,120}$/;
const EFFORT_RE = /^[a-z]{1,20}$/;
export const SETTINGS_FIELDS = ['platform', 'model', 'effort', 'purpose'];

/**
 * 블록 하나의 JSON 을 쓸 수 있는 제안으로. 쓸 수 없으면 null.
 * @param {any} raw @param {{ rooms?: number[], people?: number[], now?: number }} [known] 지침에 넣어 준 방·사람 번호(다른 번호는 버림)
 */
export function cleanSetup(raw, known = {}) {
  const v = obj(raw);
  if (!v || !SETUP_TYPES.includes(v.type)) return null;
  const rooms = Array.isArray(known.rooms) ? known.rooms : null;
  const room = (x) => {
    const n = id(x);
    return n && (!rooms || rooms.includes(n)) ? n : null;
  };
  const title = line(v.title, TITLE_MAX);
  switch (v.type) {
    case 'schedule': {
      let schedule;
      try { schedule = cleanSchedule(obj(v.schedule), known.now ?? Date.now()); } catch { return null; }
      return { type: 'schedule', title, schedule, room: room(v.room), instructions: text(v.instructions, TEXT_MAX) };
    }
    case 'webhook':
      return {
        type: 'webhook', title, preset: SETUP_PRESETS.includes(v.preset) ? v.preset : 'generic', action: v.action === 'raw' ? 'raw' : 'ai',
        room: room(v.room), instructions: v.action === 'raw' ? '' : text(v.instructions, TEXT_MAX),
      };
    case 'mention':
      return { type: 'mention' };
    case 'place': {
      const r = room(v.room);
      return r ? { type: 'place', room: r } : null;
    }
    case 'who': {
      if (!WHO.includes(v.whoCanAsk)) return null;
      const allowed = Array.isArray(known.people) ? known.people : null;
      const people = v.whoCanAsk === 'list' && Array.isArray(v.people) ? [...new Set(v.people.map(id).filter((n) => n && (!allowed || allowed.includes(n))))].slice(0, PEOPLE_MAX) : [];
      if (v.whoCanAsk === 'list' && !people.length) return null;
      return { type: 'who', whoCanAsk: v.whoCanAsk, people };
    }
    case 'permission':
      return SETUP_PERMISSIONS.includes(v.permission) ? { type: 'permission', permission: v.permission } : null;
    case 'settings': {
      const out = { type: 'settings' };
      if (typeof v.platform === 'string' && PLATFORM_RE.test(v.platform)) out.platform = v.platform;
      // 모델·추론 강도는 '' 이면 기본값으로 돌리기
      if (typeof v.model === 'string' && (v.model === '' || MODEL_RE.test(v.model))) out.model = v.model;
      if (typeof v.effort === 'string' && (v.effort === '' || EFFORT_RE.test(v.effort))) out.effort = v.effort;
      const purpose = text(v.purpose, 2000);
      if (purpose) out.purpose = purpose;
      return Object.keys(out).length > 1 ? out : null;
    }
    case 'connect': {
      if (!SETUP_PROVIDERS.includes(v.provider)) return null;
      return { type: 'connect', provider: v.provider, repos: ['slack', 'gmail', 'calendar'].includes(v.provider) ? [] : repoList(v.repos ?? v.projects, v.provider) };
    }
    case 'rule': {
      if (!SETUP_PROVIDERS.includes(v.provider)) return null;
      const tail = { room: room(v.room), action: v.action === 'raw' ? 'raw' : 'ai', instructions: v.action === 'raw' ? '' : text(v.instructions, TEXT_MAX), replySource: v.replySource === true };
      if (v.provider === 'gmail') {
        const labels = Array.isArray(v.labels) ? [...new Set(v.labels.filter(isGmailLabel))].slice(0, 10) : [];
        return { type: 'rule', provider: 'gmail', title, groups: [], repos: [], branches: [], gmail: { query: line(v.query, 500), labels: labels.length ? labels : ['INBOX'], skipOwn: true }, ...tail };
      }
      if (v.provider === 'calendar') {
        const soon = v.soon !== false;
        const invites = v.invites === true;
        if (!soon && !invites) return null;
        const minutes = SETUP_SOON_MINUTES.includes(v.minutes) ? v.minutes : 10;
        return {
          type: 'rule', provider: 'calendar', title, groups: [], repos: [], branches: [],
          calendar: { calendars: ['primary'], soon, minutes, invites, attendeesOnly: v.attendeesOnly === true, acceptedOnly: v.acceptedOnly === true, onlineOnly: v.onlineOnly === true, skipOwn: true }, ...tail,
        };
      }
      if (v.provider === 'slack') {
        const channels = repoList(v.channels ?? v.repos, 'slack');
        if (!channels.length) return null;
        const words = Array.isArray(v.words) ? [...new Set(v.words.map((w) => line(w, 60)).filter(Boolean))].slice(0, 10) : [];
        return {
          type: 'rule', provider: 'slack', title, groups: [], repos: channels, branches: [], words, room: room(v.room), action: v.action === 'raw' ? 'raw' : 'ai',
          instructions: v.action === 'raw' ? '' : text(v.instructions, TEXT_MAX), replySource: v.replySource === true,
        };
      }
      const groups = Array.isArray(v.groups) ? [...new Set(v.groups.filter((g) => GROUPS_OF[v.provider].includes(g)))] : [];
      if (!groups.length) return null;
      const jira = v.provider === 'jira';
      const branches = !jira && Array.isArray(v.branches) ? [...new Set(v.branches.filter((b) => typeof b === 'string' && /^[A-Za-z0-9_.\-/*]{1,100}$/.test(b)))].slice(0, 10) : [];
      const statuses = jira && Array.isArray(v.statuses) ? [...new Set(v.statuses.map((x) => line(x, 60)).filter(Boolean))].slice(0, 10) : [];
      return {
        type: 'rule', provider: v.provider, title, groups, repos: repoList(v.repos ?? v.projects, v.provider), branches, ...(jira ? { statuses } : {}), room: room(v.room), action: v.action === 'raw' ? 'raw' : 'ai',
        instructions: v.action === 'raw' ? '' : text(v.instructions, TEXT_MAX), replySource: v.replySource === true,
      };
    }
    default:
      return null;
  }
}
const repoList = (v, provider = 'github') => (Array.isArray(v) ? [...new Set(v.filter(SCOPE_OK[provider] || isGhRepo))].slice(0, REPOS_MAX) : []);
/** 트리거 events 로 바꾸기(GitHub·GitLab 은 repos·branches, Jira 는 projects·statuses, Slack 은 channels·words) */
export function ruleEvents(s) {
  if (s.provider === 'slack') return { channels: s.repos, ...(s.words?.length ? { words: s.words } : {}) };
  if (s.provider === 'gmail') return { ...s.gmail };
  if (s.provider === 'calendar') return { ...s.calendar };
  return s.provider === 'jira' ? { groups: s.groups, projects: s.repos, ...(s.statuses?.length ? { statuses: s.statuses } : {}) } : { groups: s.groups, repos: s.repos, branches: s.branches };
}

/**
 * 답 글에서 설정 블록을 모두 빼요(제안을 받든 버리든 글에는 남기지 않음). → { text, setups }
 * keep 이 false 면(주인 대화가 아닌 실행) setups 는 늘 빈 목록이에요.
 */
export function takeSetups(raw, { keep = false, known = {} } = {}) {
  const setups = [];
  const out = replaceBlocks(String(raw ?? ''), 'setup', (_, body) => {
    if (!keep || setups.length >= SETUP_MAX) return '';
    let parsed = null;
    try { parsed = JSON.parse(String(body).trim()); } catch {}
    const s = cleanSetup(parsed, known);
    if (s) setups.push(s);
    return '';
  }, { line: true });
  return { text: out, setups, dropped: !keep && out !== String(raw ?? '') }; // dropped: 내지 말라고 한 자리에 제안 블록이 있어 뺐어요
}

/** 기억을 확인하기 전(runner #ai memoryReview)에는 설정을 바꾸는 제안을 받지 않아요. 주인이 그런 일을 시켰는지만 이 표지로 알려 주면 까닭은 앱이 말해요(notes.svc.tail.memoryHeld) */
export const SETUP_HELD = [ // hangul-ok-start: AI 프롬프트(제안을 받지 않는 동안)
  '- 지금은 되풀이(자동 실행)·웹훅·이벤트 규칙·연결·봇을 둘 곳·부를 수 있는 사람·승인 방식·모델 같은 봇 설정을 바꿀 수 없어요. 주인이 그런 일을 시키면 다른 방법을 찾거나 까닭을 짐작해 말하지 말고,',
  '  답 끝에 <ohabout-setup>{"type":"held"}</ohabout-setup> 를 내요. 까닭과 할 일은 앱이 주인에게 알려 줘요. 다른 부탁은 그대로 해요.',
].join('\n'); // hangul-ok-end

/** 실행 요약에서 읽은 제안 목록을 다시 확인해요(잠긴 값이라도 화면은 모양을 믿지 않음). */
export function setupsOf(list, known = {}) {
  return (Array.isArray(list) ? list : []).slice(0, SETUP_MAX).map((s) => cleanSetup(s, known)).filter(Boolean);
}

/**
 * 봇 대화에 보일 제안 카드(Mac 봇 대화와 폰이 같은 것을 같은 번호로 봐요). rooms: 내 방 번호들 · people: 봇을 둔 곳의 사람 번호(못 읽었으면 null) · extOn: 연결 기능이 켜졌는지
 * → [{ index: 채널을 거른 뒤의 번호(끝난 표시의 열쇠), setup }]
 */
export function setupCardsOf(suggestions, { rooms, people, extOn }) {
  return setupsOf(suggestions, { rooms }).flatMap((s, index) => {
    if (!extOn && ['connect', 'rule'].includes(s.type)) return [];
    const setup = s.type === 'who' && s.whoCanAsk === 'list'
      ? cleanSetup(s, { people: people || [] }) : s;
    return setup ? [{ index, setup }] : [];
  });
}

/**
 * 봇 대화 실행의 지침에 덧붙일 설명(Mac 실행기가 systemRules 뒤에 붙임).
 * rooms: [{ id, title, dm, placed }] · people: [{ id, name }]
 */
// google: { connected(이 Mac 의 Google 로그인), email, gmail(이 봇에서 켬), calendar(이 봇에서 켬), thisMac(이 봇의 실행 Mac 에서 도는 대화) } — 서버에 Google 이 꽂혀 있을 때만
// hangul-ok-start: setupRules 는 봇(AI)에게 붙이는 지침 글이에요. 줄마다 한국어 설명·JSON 예시·방 이름 꼬리표(채널·다이렉트 메시지)가 들어 있고 전부 프롬프트라 번역하지 않아요.
export function setupRules({ rooms = [], people = [], tz = 'Asia/Seoul', github = null, gitlab = null, jira = null, slack = null, google = null, run = null } = {}) {
  const roomLines = rooms.slice(0, 60).map((r) => `  - ${r.id}: ${line(r.title, 60) || '(이름 없음)'}${r.dm ? ' (다이렉트 메시지)' : ' (채널)'}${r.placed ? ' · 봇을 둠' : ''}`);
  const peopleLines = people.slice(0, PEOPLE_MAX).map((p) => `  - ${p.id}: ${line(p.name, 40)}`);
  return [
    '- 이 대화는 봇 주인이 서비스 봇 화면에서 직접 연 대화예요. 주인이 설정(되풀이·웹훅·멘션·둘 곳·누가 부를 수 있나·권한 방식)을 바꾸고 싶어 하면,',
    '  설정을 직접 바꾸지 말고 답 끝에 제안 블록을 내요. 주인이 화면의 카드 단추를 눌러야 바뀌어요. 블록 하나에 JSON 하나, 한 답에 5개까지예요:',
    `  <ohabout-setup>{"type":"schedule","title":"평일 아침 요약","schedule":{"every":"weekdays","time":"09:00","tz":"${tz}"},"room":12,"instructions":"어제 바뀐 것을 요약해 줘"}</ohabout-setup>`,
    '  · schedule: schedule 은 {"every":"hour","minute":0} · {"every":"day"|"weekdays","time":"HH:MM"} · {"every":"week","day":0~6(일~토),"time":"HH:MM"} · {"cron":"분 시 일 월 요일"} 가운데 하나 + "tz"(5분보다 잦으면 안 돼요)',
    '  · webhook: {"type":"webhook","title":"…","preset":"generic"|"github"|"gitlab"|"jira","action":"ai"|"raw","room":번호,"instructions":"…"} (raw 는 AI 없이 정해진 문장으로 올리기)',
    '  · mention: {"type":"mention"} — 채널에서 @봇이름 으로 부르기 켜기',
    '  · place: {"type":"place","room":번호} — 그 채널·다이렉트 메시지에 봇 두기',
    '  · who: {"type":"who","whoCanAsk":"me"|"room"|"list","people":[사용자 번호]} — 누가 부를 수 있나(list 는 people 필요)',
    '  · permission: {"type":"permission","permission":"ask"|"acceptEdits"|"auto"|"bypass"} — 매번 묻기·파일 수정은 묻지 않기·알아서 판단·묻지 않기',
    `  · settings: {"type":"settings","platform":"claude","model":"모델 id","effort":"high","purpose":"봇의 목적"} — 봇이 쓰는 AI 플랫폼·모델·추론 강도·목적 바꾸기(바꿀 칸만 넣어요. model·effort 를 "" 로 두면 기본값)${run ? `. 지금: 플랫폼 ${run.platform || '(없음)'}, 모델 ${run.model || '기본'}, 추론 강도 ${run.effort || '기본'}` : ''}${run?.platforms?.length ? `. 플랫폼 id: ${run.platforms.join(', ')}` : ''}`,
    '  effort 는 low·medium·high 같은 단계예요. 플랫폼을 바꾸면 모델·추론 강도는 그 플랫폼의 기본값으로 돌아가니, 모르면 빼요.',
    '  "room" 은 결과를 올릴 곳이에요. 결과는 봇을 둔 곳에만 올릴 수 있어서, 아직 두지 않은 곳이면 place 제안도 함께 내요. 정하지 않으면 빼요(봇 화면에만 남음).',
    ...(github ? [
      `  · connect: {"type":"connect","provider":"github","repos":["owner/name"]} — GitHub 연결(이 서버의 ${github.slug} 앱 설치 → 저장소 고르기). 주인이 저장소를 말하면 repos 에 넣어요`,
      `  · rule: {"type":"rule","provider":"github","title":"…","groups":[묶음],"repos":["owner/name"],"branches":["main"],"room":번호,"action":"ai"|"raw","instructions":"…","replySource":false} — GitHub 이벤트 규칙`,
      `    묶음: ${SETUP_GH_GROUPS.map(([id, label]) => `${id}(${label})`).join(', ')}. replySource 는 그 이슈·PR 에도 답글을 달지(기본 끔)`,
      `    GitHub 이벤트 규칙은 그 저장소가 이 봇에 연결돼 있어야 켜져요. ${github.connected ? `지금 연결된 저장소: ${github.repos.join(', ') || '(없음)'}` : '아직 연결이 없으니 connect 제안도 함께 내요'}.`,
      `    부르는 법은 GitHub 이슈·PR 댓글의 @${github.slug} <핸들> 할 말, 라벨 ohabout:<핸들> 이에요.`,
    ] : []),
    ...(gitlab ? [
      `  · connect: {"type":"connect","provider":"gitlab","repos":["group/project"]} — GitLab 연결(주인의 GitLab 연결로 그 프로젝트에 웹훅을 만들어요${gitlab.connections ? '' : '. 아직 주인의 GitLab 연결이 없어 설정 › 연결에서 먼저 이어야 해요'})`,
      '  · rule: {"type":"rule","provider":"gitlab","title":"…","groups":[묶음],"repos":["group/project"],"branches":["main"],"room":번호,"action":"ai"|"raw","instructions":"…","replySource":false} — GitLab 이벤트 규칙',
      `    묶음: ${SETUP_GL_GROUPS.map(([id, label]) => `${id}(${label})`).join(', ')}. ${gitlab.connected ? `지금 연결된 프로젝트: ${gitlab.repos.join(', ') || '(없음)'}` : '아직 이 봇에 GitLab 연결이 없으니 connect 제안도 함께 내요'}.`,
      '    부르는 법은 GitLab MR·이슈 댓글의 /ohabout <핸들> 할 말(또는 @<핸들>), 라벨 ohabout:<핸들> 이에요.',
    ] : []),
    ...(jira ? [
      `  · connect: {"type":"connect","provider":"jira","repos":["SHOP"]} — Jira 연결(주인의 Jira 사이트 연결, repos 는 Jira 프로젝트 키${jira.connections ? '' : '. 아직 주인의 Jira 연결이 없어 설정 › 연결에서 먼저 이어야 해요'})`,
      '  · rule: {"type":"rule","provider":"jira","title":"…","groups":[묶음],"repos":["SHOP"],"statuses":["완료"],"room":번호,"action":"ai"|"raw","instructions":"…","replySource":false} — Jira 이벤트 규칙(statuses 는 전환 뒤 상태 거르기)',
      `    묶음: ${SETUP_JIRA_GROUPS.map(([id, label]) => `${id}(${label})`).join(', ')}. ${jira.connected ? `지금 연결된 프로젝트: ${jira.repos.join(', ') || '(없음)'}` : '아직 이 봇에 Jira 연결이 없으니 connect 제안도 함께 내요'}.`,
      `    부르는 법은 Jira 이슈 댓글의 ${jira.prefix || '/ohabout'} <핸들> 할 말(또는 @<핸들>), 라벨 ohabout:<핸들> 이에요.`,
    ] : []),
    ...(slack ? [
      `  · connect: {"type":"connect","provider":"slack"} — Slack 연결(주인의 Slack 워크스페이스에 이 봇의 Slack 앱을 만들고 설치해요${slack.connections ? '' : '. 아직 주인의 Slack 워크스페이스 구성 토큰이 없어 설정 › 연결에서 먼저 이어야 해요'})`,
      '  · rule: {"type":"rule","provider":"slack","title":"…","channels":["C…"],"words":["배포"],"room":번호,"action":"ai"|"raw","instructions":"…","replySource":false} — Slack 채널 새 메시지 규칙(words 는 든 글만, replySource 는 그 글 스레드에도 답)',
      `    ${slack.installed ? (slack.channels.length ? `봇이 들어간 채널(번호: 이름): ${slack.channels.map((c) => `${c.id}: #${line(c.name, 40)}`).join(', ')}. 이 번호만 써요` : '봇이 아직 어느 채널에도 없어요. 채널에서 /invite @<핸들> 로 초대하라고 알려 줘요') : '아직 이 봇의 Slack 앱이 설치되지 않았으니 connect 제안도 함께 내요'}.`,
      '    부르는 법은 Slack 채널의 @<핸들> 할 말, 봇에게 다이렉트 메시지, 봇이 답한 스레드에서 이어 말하기예요.',
    ] : []),
    ...(google ? [
      `  · connect: {"type":"connect","provider":"gmail"} 또는 {"type":"connect","provider":"calendar"} — [Google 연결 안내] 카드(Gmail·Google Calendar 는 봇마다 기본 꺼짐). ${google.connected ? `이 Mac 은 ${line(google.email, 80)} 으로 로그인돼 있어 카드에서 켜기만 하면 돼요` : '아직 이 Mac 의 Google 로그인이 없어요. 주인이 자기 Google Cloud 프로젝트에 ‘데스크톱 앱’ OAuth 클라이언트를 만들어야 해요. 카드가 다섯 걸음(프로젝트·API 켜기·동의 화면·OAuth 클라이언트·로그인)을 보여 주니, 답 글로 한 걸음씩 무엇을 누르는지 짧게 설명하고 약관 동의는 주인이 직접 누른다고 알려 줘요'}${google.thisMac === false ? '. 이 봇은 다른 Mac 에서 실행하니, 그 Mac 에서 로그인해야 한다고 알려 줘요' : ''}`,
      '  · rule: {"type":"rule","provider":"gmail","title":"…","query":"from:ci@example.com subject:실패","labels":["INBOX"],"room":번호,"action":"ai"|"raw","instructions":"…","replySource":false} — Gmail 새 메일 규칙(query 는 Gmail 검색 문법, replySource 는 그 메일 스레드에 답장 초안. 보내지는 않아요)',
      '  · rule: {"type":"rule","provider":"calendar","title":"…","minutes":10,"invites":false,"onlineOnly":false,"attendeesOnly":false,"room":번호,"action":"ai"|"raw","instructions":"…"} — Google Calendar 곧 시작할 일정(minutes 는 5·10·15·30·60)·새 초대 규칙',
      `    ${google.gmail || google.calendar ? `이 봇에서 켠 것: ${[google.gmail ? 'Gmail' : '', google.calendar ? 'Google Calendar' : ''].filter(Boolean).join('·')}` : '이 봇에서 Gmail·Calendar 를 아직 켜지 않았으니 connect 제안도 함께 내요'}. 메일·일정은 부를 수 없고 새 메일·곧 시작할 일정에 깨어나요.`,
      '    메일 보내기·지우기, 일정 지우기·거절은 늘 주인 승인을 받아요. 메일은 답장 초안이 기본이에요.',
    ] : []),
    github || gitlab || jira || slack || google
      ? (() => { const no = [...(slack ? [] : ['Slack']), ...(google ? [] : ['Google']), ...(github ? [] : ['GitHub']), ...(gitlab ? [] : ['GitLab']), ...(jira ? [] : ['Jira'])]; return no.length ? `  ${no.join('·')} 같은 다른 외부 연결은 아직 이 서버에서 쓸 수 없어요. 그 경우 웹훅(github·gitlab·jira 프리셋)으로 받을 수 있다고 알려 줘요.` : ''; })()
      : '  GitHub·Slack·Google 같은 외부 연결은 아직 이 서버에서 쓸 수 없어요. 연결을 제안하지 말고, 웹훅(github·gitlab·jira 프리셋)으로 받을 수 있다고 알려 줘요.',
    '  블록 앞의 답 글에는 무엇을 제안하는지 한두 줄로 써요. 블록 안에 남의 글이나 웹훅 내용을 옮기지 않아요.',
    '- 주인이 "매일 아침 9시에 CI 실패를 요약해서 #배포 채널에 올려 줘", "GitHub 연결해 줘", "모델을 바꿔 줘"처럼 봇이 스스로 돌 일이나 설정을 말하면,',
    '  설정 화면이나 탭으로 가라고 안내하지 말고 이 답에서 바로 알맞은 제안 블록을 내요. 필요한 것을 모두 함께 내요(예: 되풀이 + 결과를 올릴 채널에 두기 + 연결).',
    '  채널 이름은 아래 목록에서 가장 가까운 번호로 바꿔 넣어요. 시각·주기가 애매하면 흔한 값(평일 09:00 등)으로 제안하고 답 글에 그렇게 정했다고 알려요.',
    '  주인이 카드의 단추를 한 번 누르면 끝나게 블록을 완성해요. 단추 이름은 제안마다 다르니 답 글에 쓰지 않아요("아래 카드에서 켤 수 있어요"처럼). 알 수 없는 값(저장소 이름 등)만 답 글로 되물어요.',
    roomLines.length ? `  주인의 채널·다이렉트 메시지(번호: 이름):\n${roomLines.join('\n')}` : '  주인이 들어간 채널이 없어요(room 은 빼요).',
    peopleLines.length ? `  봇을 둔 곳의 사람(번호: 이름):\n${peopleLines.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

// hangul-ok-end

const sameSchedule = (a, b) => !!a && !!b && a.tz === b.tz && (a.cron ? a.cron === b.cron : a.rrule === b.rrule && a.start === b.start);
const sameSet = (a = [], b = []) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * 제안이 지금 설정과 이미 같은지(폼에서 먼저 바꿨으면 카드가 "이미 바뀌었어요"로 흐려짐, 설계안 7.3.5).
 * state: { bot: { whoCanAsk, askList, places:[{roomId}] }, settings: { permission }, triggers: [{ kind, state, schedule, targetRoom, hook?:{preset} }] }
 * 웹훅은 같은 것을 여러 개 둘 수 있어 늘 false 예요.
 */
export function setupDone(s, state = {}) {
  const bot = state.bot || {};
  const triggers = Array.isArray(state.triggers) ? state.triggers : [];
  switch (s?.type) {
    case 'schedule':
      return triggers.some((t) => t.kind === 'schedule' && sameSchedule(t.schedule, s.schedule) && (t.targetRoom ?? null) === (s.room ?? null));
    case 'mention':
      return triggers.some((t) => t.kind === 'mention' && t.state === 'on');
    case 'place':
      return (bot.places || []).some((p) => p.roomId === s.room);
    case 'who':
      return bot.whoCanAsk === s.whoCanAsk && (s.whoCanAsk !== 'list' || sameSet(bot.askList || [], s.people));
    case 'permission':
      return (state.settings?.permission || 'ask') === s.permission;
    case 'settings':
      return SETTINGS_FIELDS.every((k) => !(k in s) || (state.settings?.[k] || '') === s[k]);
    case 'connect': {
      const k = (state.connectors || []).find((c) => c.provider === s.provider && c.state === 'on');
      if (['slack', 'gmail', 'calendar'].includes(s.provider)) return !!k && ['ok', 'expiring'].includes(k.status);
      return !!k && s.repos.every((r) => (k.scopes || []).includes(r));
    }
    case 'rule':
      if (s.provider === 'gmail') return triggers.some((t) => t.kind === 'gmail' && (t.events?.query || '') === s.gmail.query && sameSet(t.events?.labels || ['INBOX'], s.gmail.labels) && (t.targetRoom ?? null) === (s.room ?? null));
      if (s.provider === 'calendar') return triggers.some((t) => t.kind === 'calendar' && (t.events?.minutes ?? 10) === s.calendar.minutes && !!t.events?.invites === s.calendar.invites && (t.events?.soon !== false) === s.calendar.soon && (t.targetRoom ?? null) === (s.room ?? null));
      if (s.provider === 'slack') return triggers.some((t) => t.kind === 'slack' && sameSet(t.events?.channels || [], s.repos) && sameSet(t.events?.words || [], s.words || []) && (t.targetRoom ?? null) === (s.room ?? null));
      return triggers.some((t) => t.kind === s.provider && sameSet(t.events?.groups || [], s.groups) && sameSet((s.provider === 'jira' ? t.events?.projects : t.events?.repos) || [], s.repos) && (t.targetRoom ?? null) === (s.room ?? null));
    default:
      return false;
  }
}

/**
 * 단추 하나로 끝나는 제안을 적용해요(설정·승인 방식은 부른 쪽이 모아 한 번에 저장). Mac 봇 대화의 카드(components/ServiceBotSetup.jsx)와
 * 폰이 부탁한 적용(electron/remoteSvc.mjs applySetup)이 같이 써요. 결과를 올릴 채널에 봇이 아직 없으면 먼저 넣어요(카드의 "켜면 이 봇을 넣어요").
 * api: 서버 API(method, path, body), saveTriggerText: 자동 실행 지시문 저장(botId, triggerId, text, baseRev) → 끝난 표시에 남길 값 { trigger?, hook? }
 */
export async function applySetupWith(s, { bot, state = {}, api, saveTriggerText }) {
  if (['schedule', 'webhook', 'rule'].includes(s.type)) {
    if (s.room && !(bot.places || []).some((p) => p.roomId === s.room)) await api('PUT', `/api/rooms/${s.room}/svc-bots/mine`, { botId: bot.id });
    const body = s.type === 'schedule' ? { kind: 'schedule', schedule: s.schedule, targetRoom: s.room ?? null }
      : s.type === 'webhook' ? { kind: 'webhook', preset: s.preset, action: s.action, targetRoom: s.room ?? null }
        : { kind: s.provider, action: s.action, targetRoom: s.room ?? null, replySource: s.replySource, events: ruleEvents(s) };
    const r = await api('POST', `/api/svc-bots/${bot.id}/triggers`, body);
    if (s.instructions) await saveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
    return { trigger: r.trigger.id, hook: r.hook || null };
  }
  if (s.type === 'mention') {
    const mention = (state.triggers || []).find((x) => x.kind === 'mention');
    if (mention) await api('PATCH', `/api/svc-bots/${bot.id}/triggers/${mention.id}`, { state: 'on' });
    else await api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention' });
  } else if (s.type === 'place') await api('PUT', `/api/rooms/${s.room}/svc-bots/mine`, { botId: bot.id });
  else if (s.type === 'who') await api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk: s.whoCanAsk, ...(s.whoCanAsk === 'list' ? { askList: s.people } : {}) });
  return {};
}

// ---------- 화면(lib/serviceBots.js)과 메인 프로세스(remoteSvc)가 함께 쓰는 것

/** 같은 채널에 이미 있는 내 다른 봇(자리 바꾸기 안내) */
export const myOtherBotIn = (bots, botId, roomId) => (bots || []).find((b) => b.id !== botId && (b.places || []).some((p) => p.roomId === roomId)) || null;
/** 승인 방식을 더 넓히는지(자동·모두 허용으로 올릴 때만 한 번 더 확인) */
const PERM_RANK = { ask: 0, acceptEdits: 1, auto: 2, bypass: 3 };
export const widensPermission = (from, to) => (PERM_RANK[to] ?? 0) > (PERM_RANK[from] ?? 0) && (to === 'auto' || to === 'bypass');
/** settings 제안을 봇 설정에 덮을 값으로: 플랫폼을 바꾸는데 모델·추론 강도를 말하지 않았으면 고르지 않음('', 그 플랫폼의 맨 위 모델로 실행)으로 */
export function settingsPatch(s, settings = {}) {
  const out = Object.fromEntries(SETTINGS_FIELDS.filter((k) => k in s).map((k) => [k, s[k]]));
  if ('platform' in out && out.platform !== (settings?.platform || '')) {
    if (!('model' in out)) out.model = '';
    if (!('effort' in out)) out.effort = '';
  }
  return out;
}
