// 앱이 대신 채널에 올리는 메모(봇·작업 흐름·서비스 봇 카드)와, 그 일을 하는 메인 프로세스가 이 Mac 의 사람에게만 보이는 글(notes.local.*).
// 채널에 올리는 글은 이 사전(ko)으로 text 를 만들고 같은 키·params 를 번역 칸(l10n)으로 함께 잠가요(core/l10n.mjs).
// 그래서 ko 값은 예전 글과 한 글자도 달라지면 안 돼요(옛 앱·찾기·AI 맥락이 text 를 읽음).
// 이 영역의 함수는 params 수 값으로 되풀이하거나 크기를 정하지 않아요(app/test/l10n.test.mjs).
import { withJosa } from '../josa.mjs';
import { josa as roomJosa, roomKind, roomKindName, roomPlace, roomWord, thatRoom, thisRoom } from '../../roomTerms.mjs';
import bots from './bots.mjs';
import main from './main.mjs';
import hooks from './hooks.mjs';
import agents from './agents.mjs';

// 이 Mac 에서 일할 준비가 안 된 까닭 글(code 가 없거나 모르면 빈 글)
const whyText = (p) => (p && Object.hasOwn(main.notReady, p.code) ? main.notReady[p.code](p) : '');

// 내 기록에만 남는 안전 실행 결과의 이름(notes.local.orch.secret*), 판정 이름표(notes.local.orch.decided)
const WHAT = { summary: '요약' };
const OUTCOME = {
  tech: { approve: '가능', conditional: '조건부 가능', reject: '불가' },
  review: { approve: '동의', conditional: '조건부 동의', reject: '반대' },
};

// 실행부 한도 종류 이름(notes.local.status.limit*): 모르는 종류는 이름 없이
const LIMIT = { five_hour: '5시간', seven_day: '주간', seven_day_opus: '주간 · Opus', seven_day_sonnet: '주간 · Sonnet', seven_day_overage_included: '주간', overage: '추가 사용량' };
// 풀리는 시각: 읽는 쪽의 시간대·ICU 와 무관하게 같은 글이 되도록 보낸 쪽 시간대(p.tz, 없으면 Asia/Seoul)로 직접 짭니다(훅 달력 when 과 같은 방식).
const resetAt = (p) => {
  const ms = Number(p.at);
  if (!(ms > 0)) return '';
  const zone = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch { return ''; } };
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: (typeof p.tz === 'string' && zone(p.tz)) || 'Asia/Seoul', hourCycle: 'h23', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const hour = Number(parts.hour) % 24;
  return `${Number(parts.month)}월 ${Number(parts.day)}일 ${hour < 12 ? '오전' : '오후'} ${hour % 12 || 12}:${String(parts.minute).padStart(2, '0')}`;
};

// 작업 공간이 있는 곳의 이름 + '의'(core/workspaceText.mjs sessionRoomOf 와 같은 꼴): title 은 방 이름, room 은 'dm'|'channel'|''
const placeOf = (p) => (p.title || roomKind(p.room) ? roomPlace(p.room, p.title, '의') : '다른 곳의');

// 서비스 봇 진행 카드의 걸음: '@이름'(앱이 정한 걸음, 수가 있으면 '@이름:a:b')은 사전 글로, 그 밖(에이전트가 알린 진행)은 그대로.
// 에이전트가 알린 진행 줄('@pg:이름:값'): 보는 사람 언어로 그려요. 값(도구·서버 이름)은 URI 로 인코딩해 둬요.
const safeDecode = (v) => { try { return decodeURIComponent(v); } catch { return String(v); } };
const STEP = {
  prepare: '준비하는 중',
  queued: bots.homeTab.queued,
  readLinks: '연결·저장소를 읽는 중',
  pickSuggest: '둘러보고 제안을 고르는 중',
  tidyMemory: '기억을 정리하는 중',
  writeMemory: '정리한 기억을 쓰는 중',
  readMention: '부른 메시지를 읽는 중',
  readChat: '앞 대화를 읽는 중',
  worktree: '작업 폴더를 만드는 중',
  allowed: '주인이 허용해 이어서 일하는 중',
  resume: '이어서 일하는 중',
  safe: '살펴보는 중',
  work: '일하는 중',
  push: '바꾼 것을 올리는 중',
  more: (a, b) => `앞 메시지를 더 읽는 중 (${a}/${b})`,
  pg: (a, b) => {
    const who = safeDecode(b);
    const line = Object.hasOwn(agents.progress, a) ? agents.progress[a] : null;
    return typeof line === 'function' ? line({ server: who, name: who }) : typeof line === 'string' ? line.replaceAll('{server}', () => who).replaceAll('{name}', () => who) : STEP.work;
  },
};
// 주인의 확인을 기다리는 일(카드의 "· ○○"): '@이름' 은 사전 글, 그 밖(에이전트 도구 이름)은 그대로.
const WAIT = {
  pcWork: '서비스 봇 PC 작업',
  push: 'push·PR 만들기',
  reply: '원본에 답 보내기',
  gmailSend: '이메일 보내기',
  prText: 'PR 제목·본문',
  gmailDraft: 'Gmail 답장 초안',
  calNote: 'Calendar 일정 메모',
  permission: (what) => (what === 'gitConfig' ? 'git 설정 확인' : '승인 방식 확인'),
  settings: '봇 설정 확인',
  gitConfig: 'git 설정 확인',
};
const named = (table, v) => {
  if (typeof v !== 'string' || !v.startsWith('@')) return v == null ? '' : String(v);
  const [id, a = '', b = ''] = v.slice(1).split(':');
  if (!Object.hasOwn(table, id)) return v;
  const out = table[id];
  return typeof out === 'function' ? out(a, b) : out;
};
const stepText = (v) => named(STEP, v);
const waitText = (v) => named(WAIT, v);
// 걸린 시간 "6분"·"40초"·"1시간 5분"(ms 는 날것의 수)
const took = (ms) => {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) return `${s}초`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ''}`;
};
const CARD_TEXT_MAX = 12000;
const clip = (t) => (t.length > CARD_TEXT_MAX ? `${t.slice(0, CARD_TEXT_MAX)}\n…(나머지는 봇 실행 기록에서 볼 수 있어요)` : t);
const failText = (code, branch) => {
  const text = typeof code === 'string' && Object.hasOwn(bots.fail, code) ? bots.fail[code] : bots.fail.run_error;
  return typeof text === 'function' ? text({ branch }) : text;
};
const chipLine = (p) => [p.pr ? `PR #${p.pr} ${p.url}` : p.branch ? `브랜치 ${p.branch}` : '', p.files ? `파일 ${p.files}개 바뀜` : '', p.ms ? took(p.ms) : ''].filter(Boolean).join(' · ');
const HANDOFF_POINTER = '넘길 내용은 진행 단계에서 볼 수 있어요.';
// 결과 카드의 원본 답 한 줄(serviceBots/runner.mjs): where 는 곳 이름(없으면 src 로 '원본'·'그 이메일'·'그 일정'), reason·error 는 까닭 글.
const SRC = { mail: '그 이메일', event: '그 일정' };
// 답하지 않은 까닭(reason): '@secret' 은 비밀값, code(원본 답 도구 connectTools 가 준 까닭 코드)는 아래 글로, 모르는 코드·옛 값은 까닭 글 그대로.
// 나가는 글 검사에 걸린 것(코드를 쉼표로 이음, main.extGuard.problem 의 이름). 옛 카드의 한국어 이름표 목록은 그대로 읽어요.
const problemNames = (codes) => String(codes || '').split(',').map((c) => c.trim()).filter(Boolean).map((c) => (Object.hasOwn(main.extGuard.problem, c) ? main.extGuard.problem[c] : c));
const HELD = { secret: '비밀값을 가리지 못함', owner: '주인 확인', outbound: (p) => problemNames(p.problems).join(', ') };
// connectTools.replyBack 의 code(ownerCheck·outboundProblems)도 같은 까닭이에요.
const HELD_ALIAS = { ownerCheck: 'owner', outboundProblems: 'outbound' };
const heldWhy = (p) => {
  const raw = p.code || (typeof p.reason === 'string' && p.reason.startsWith('@') ? p.reason.slice(1) : '');
  const id = HELD_ALIAS[raw] || raw;
  if (!Object.hasOwn(HELD, id)) return p.reason || '';
  return typeof HELD[id] === 'function' ? HELD[id](p) : HELD[id];
};
// Google 원본 답 실패의 까닭(serviceBots/google/service.mjs): '@코드' 또는 '@코드:상태'(Google API 의 HTTP 상태). 글은 google/service.mjs·store.mjs 의 오류 글과 같고, 모르는 코드는 'Google 오류'로.
const GOOGLE = {
  google: (p, status) => (status ? `Google이 ${status}로 답했어요.` : 'Google에 닿지 못했어요.'),
  network: (p) => `Google에 닿지 못했어요(${typeof p.detail === 'number' ? `${p.detail}초` : p.detail || 'network'}).`, // detail: 시간 초과면 초(수), 아니면 연결 오류 코드
  no_target: (p) => (p.src === 'mail' ? '답할 메일을 찾지 못했어요.' : '메모를 달 일정을 찾지 못했어요.'),
  scope: (p, status) => (status ? `Google이 ${status}로 답했어요.` : p.src === 'mail' ? 'Google 로그인에 메일 보내기 동의가 없어요.' : 'Google 로그인에 일정 수정 동의가 없어요.'),
  draft_scope: () => 'Google 로그인에 답장 초안 동의가 없어요.',
  not_connected: () => 'Google에 로그인하지 않았어요.',
  keychain: () => '이 Mac 키체인을 쓸 수 없어 Google 연결을 열 수 없어요.',
};
const googleWhy = (p) => {
  if (typeof p.error !== 'string' || !p.error.startsWith('@')) return '';
  const [id, status = ''] = p.error.slice(1).split(':');
  return Object.hasOwn(GOOGLE, id) ? GOOGLE[id](p, /^\d{3}$/.test(status) ? status : '') : '';
};
const at = (p) => p.place || p.where || (Object.hasOwn(SRC, p.src) ? SRC[p.src] : '원본');
// 원본 곳 이름: rWhere 는 저장한 이름표(쓴 사람 언어), rWk·rW<이름> 은 그 재료(hooks.extLabel, electron/serviceBots/post.mjs).
// 재료가 있으면 어느 언어든 재료로 그려요(ko 는 이름표와 같은 글이라 옛 글 그대로, 재료와 글이 맞는지 l10nMatches 가 봐요). 없거나 빠지면 rWhere.
const WHERE_PARAMS = ['lk', 'repo', 'tail', 'subject', 'title', 'none', 'ms', 'tz', 'day'];
const place = (p, h) => {
  const f = typeof p.rWk === 'string' && Object.hasOwn(hooks.extLabel, p.rWk) ? hooks.extLabel[p.rWk] : null;
  const s = typeof f === 'function' ? f(Object.fromEntries(WHERE_PARAMS.map((n) => [n, p[`rW${n}`]])), h) : f;
  return typeof s === 'string' ? s : '';
};
const REPLY = {
  sent: (p) => `${at(p)}에 답했어요.`,
  held: (p) => `${at(p)}에 답하지 않았어요(${heldWhy(p)}).`,
  failed: (p) => `${at(p)}에 답하지 못했어요. 봇 화면에서 [다시 보내기]를 눌러 주세요.`,
  stopped: (p) => `${at(p)}에 답하지 않았어요(실행을 멈춤).`,
  unsure: (p) => `${at(p)}에 ${p.src === 'event' ? '메모를 남겼는지' : '답했는지'} 확인하지 못했어요.`,
  noGoogle: (p) => `${at(p)}에 답하지 못했어요(이 Mac에 Google 연결이 없어요).`,
  mailEmpty: () => '봇이 답장 글을 쓰지 않아 초안을 만들지 않았어요.',
  mailOutbound: () => '답장 초안에 이 Mac의 경로·내부 주소 같은 것이 있어 주인이 만들지 않았어요.',
  mailSent: (p) => `${at(p)}에 답장을 보냈어요(주인이 허용).`,
  mailNotSent: (p) => `${at(p)} 스레드에 답장 초안을 만들었어요. 주인이 보내기를 허용하지 않아 보내지 않았어요.`,
  mailDraft: (p) => `${at(p)} 스레드에 답장 초안을 만들었어요(보내지 않음).${p.sendOff ? ' 봇에서 [보내기 허용]이 꺼져 있어 보내지 않았어요.' : ''}`,
  writeOff: () => '[일정 수정 허용]이 꺼져 있어 일정에 메모를 남기지 않았어요.',
  noteSecret: () => '비밀값을 다 가리지 못해 일정에 메모를 남기지 않았어요.',
  noteOutbound: () => '일정 메모에 이 Mac의 경로·내부 주소 같은 것이 있어 주인이 남기지 않았어요.',
  noteDone: (p) => `${at(p)} 설명 끝에 메모를 남겼어요.`,
  notOrganizer: (p) => `${at(p)}${roomJosa(at(p), '은/는')} 내가 만든 일정이 아니라 메모를 남기지 않았어요.`,
  relogin: (p) => `${at(p)}에 답하지 못했어요. Google 다시 로그인이 필요해요.`,
  googleError: (p) => `${at(p)}에 답하지 못했어요(${googleWhy(p) || p.reason || 'Google 오류'}).`, // reason: 모르는 코드일 때 Google 쪽 오류 글 그대로(en 도 같이 보여요)
};
// 카드 params 의 원본 답(reply: 종류, rWhere·rSrc·rReason·rError·rSendOff) → 한 줄
const replyLine = (p) => (typeof p.reply === 'string' && Object.hasOwn(REPLY, p.reply) ? REPLY[p.reply]({ place: place(p), where: p.rWhere, src: p.rSrc, reason: p.rReason, code: p.rCode, problems: p.rProblems, error: p.rError, detail: p.rDetail, sendOff: p.rSendOff }) : '');
// 작업 폴더(worktree) 메모(serviceBots/worktree.mjs, runner.mjs wtNote 가 코드를 맞춤): noteCode 가 아는 코드면 아래 글(nBranch·nMr·nMissing 은 날것의 값), 아니면 note 글 그대로.
// blocked 의 nProblem 은 문제 코드(main.worktree.note.blocked*)이고, 옛 카드는 한국어 문제 글이에요.
const blockedNote = (p) => (typeof p.nProblem === 'string' && /^blocked[A-Z]\w*$/.test(p.nProblem) && Object.hasOwn(main.worktree.note, p.nProblem) ? main.worktree.note[p.nProblem] : '');
// 필터·LFS 때문에 브랜치에만 남긴 것: 글이 main 과 같아요. nFiles 는 파일 이름(세 개까지), nMore 는 나머지 수, nKept 는 남긴 작업 폴더
const same = (note) => (p) => note({ branch: p.nBranch, files: p.nFiles || '', more: p.nMore || 0, kept: p.nKept || '' });
const WT = {
  blocked: (p) => `${blockedNote(p) || (/^blocked[A-Z]\w*$/.test(p.nProblem) ? p.note : `${p.nProblem}. 커밋·push 하지 않았어요.`)}${p.nLeft ? ` 이미 커밋한 것은 브랜치 ${p.nLeft}에 남겨 뒀어요.` : ''}${p.nKept ? ` 한 일은 지우지 않고 봇 폴더의 ${p.nKept}에 남겨 뒀어요.` : ''}`, // 이 앱이 모르는 코드면 보낸 쪽의 글
  keptFolder: same(main.worktree.note.keptFolder),
  commitDeclined: (p) => main.worktree.note.commitDeclined({ kept: p.nKept, left: p.nLeft }),
  filterLeft: same(main.worktree.note.filterLeft),
  filterLeftLfs: same(main.worktree.note.filterLeftLfs),
  filterLeftOther: same(main.worktree.note.filterLeftOther),
  filterKept: same(main.worktree.note.filterKept),
  filterKeptLfs: same(main.worktree.note.filterKeptLfs),
  filterKeptOther: same(main.worktree.note.filterKeptOther),
  filterCommitted: same(main.worktree.note.filterCommitted),
  filterCommittedLfs: same(main.worktree.note.filterCommittedLfs),
  filterCommittedOther: same(main.worktree.note.filterCommittedOther),
  filterUnchecked: same(main.worktree.note.filterUnchecked),
  lfsNoTool: same(main.worktree.note.lfsNoTool),
  lfsMoved: same(main.worktree.note.lfsMoved),
  ownLeft: (p, h) => main.worktree.note.ownLeft({ branch: p.nBranch, own: p.nOwn }, h),
  apart: same(main.worktree.note.apart),
  noRemote: (p) => `원격 저장소(origin)가 없어 브랜치 ${p.nBranch}에만 커밋했어요.`,
  pushStopped: (p) => `git 설정이 도중에 바뀌어 push 하지 않고 브랜치 ${p.nBranch}에만 커밋했어요.`,
  prStopped: (p) => `브랜치 ${p.nBranch}를 올렸어요. git 설정이 도중에 바뀌어 ${p.nMr ? 'MR' : 'PR'}은 만들지 않았어요.`,
  pushHeld: (p) => `주인이 push·PR 을 허용하지 않아 브랜치 ${p.nBranch}에만 커밋해 뒀어요.`,
  pushFailed: (p) => `브랜치 ${p.nBranch}를 올리지 못했어요(주인 git 로그인을 확인해 주세요).`,
  pushLfs: (p) => `Git LFS 파일이 원격 저장소에 없어 브랜치 ${p.nBranch}를 올리지 못했어요. 이 Mac의 저장소에서 git push origin ${p.nBranch}를 하면 함께 올라가요.`,
  pushRefused: (p) => `원격 저장소가 브랜치 ${p.nBranch}를 받지 않았어요(저장소 규칙을 확인해 주세요).`,
  pushMoving: (p) => `확인하는 사이 올릴 내용이 계속 바뀌어 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${p.nBranch}에 있어요.`,
  pushBehind: (p) => `원격 저장소의 브랜치에 다른 커밋이 있어 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${p.nBranch}에 있어요.`,
  pushError: (p) => `브랜치 ${p.nBranch}를 올리지 못했어요(인터넷 연결과 원격 저장소 주소를 확인해 주세요).`,
  notForge: (p) => `브랜치 ${p.nBranch}를 올렸어요. GitHub·GitLab 저장소가 아니라 PR은 만들지 않았어요.`,
  noPrUrl: (p) => `브랜치 ${p.nBranch}를 올렸어요. ${p.nMr ? 'MR' : 'PR'} 주소를 받지 못했어요.`,
  prFailed: (p) => `브랜치 ${p.nBranch}를 올렸어요. ${p.nMr ? 'MR' : 'PR'}은 만들지 못했어요(${p.nMissing ? `${p.nMr ? 'glab' : 'gh'}을 찾지 못함` : '주인 로그인을 확인해 주세요'}).`,
};
const wtNote = (p, h) => (typeof p.noteCode === 'string' && Object.hasOwn(WT, p.noteCode) ? WT[p.noteCode](p, h) : p.note);
// 이어 고쳐 달라고 한 앞 브랜치가 끝나 새 브랜치에서 한 까닭(nOver). PR 을 알면 그 번호로, 모르면 브랜치 이름으로. 그 브랜치에 올리지 않은 커밋이 남았으면(nOverLeft) 그것도
const OVER = { merged: '병합돼', closed: '닫혀', deleted: '삭제돼' };
const overNote = (p, h) => (typeof p.nOver === 'string' && Object.hasOwn(OVER, p.nOver) ? `앞 ${p.nOverPr ? `${p.nOverMr ? `MR(!${p.nOverPr})` : `PR(#${p.nOverPr})`}이` : `브랜치(${p.nOverBranch})가`} ${OVER[p.nOver]} 새 브랜치에서 했어요.${p.nOverLeft ? ` 올리지 않은 커밋 ${h.number(p.nOverLeft)}개는 브랜치 ${p.nOverBranch}에 그대로 있어요.` : ''}` : '');
const noteLine = (p, h) => [overNote(p, h), wtNote(p, h), replyLine(p)].filter(Boolean).join('\n');
// 결과 글(result): '@이름' 은 앱이 쓴 결과(rN 은 수), 그 밖(봇이 쓴 답)은 그대로. tail 은 끝에 붙는 한 줄(남이 시작한 실행을 PC 에서 잇지 못한 까닭).
const RESULT = {
  noLook: () => '둘러볼 연결·저장소가 없어 에이전트를 부르지 않았어요.',
  suggested: (p) => `제안 ${p.rN}개를 남겼어요.`,
  noSuggest: () => '제안할 것이 없어요.',
  noMemory: () => '정리할 기억이 없었어요.',
  sameMemory: () => '바꿀 것이 없었어요.',
  keptMemory: () => '기억을 그대로 뒀어요.',
  tidied: () => '기억을 정리했어요.',
};
const TAIL = {
  acpSafe: '(남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 이어 일하지 않아요. 이 일을 PC에서 하려면 봇 플랫폼을 Claude Code·Codex 로 바꿔 주세요.)',
  pcDenied: '(봇 주인이 이 Mac에서 하는 작업을 허용하지 않았어요.)',
  memoryHeld: '(밖에서 온 글을 읽고 기억이 바뀌어 아직 할 수 없어요. ‘확인할 것’에서 바뀐 기억을 확인한 뒤 다시 말해 주세요.)',
};
const resultText = (p) => (typeof p.result === 'string' && p.result.startsWith('@') && Object.hasOwn(RESULT, p.result.slice(1)) ? RESULT[p.result.slice(1)](p) : p.result == null ? '' : String(p.result));
const runText = (p) => (typeof p.tail === 'string' && Object.hasOwn(TAIL, p.tail) ? `${resultText(p)}\n\n${TAIL[p.tail]}`.trim() : resultText(p));

export default {
  // 받은 질문 조사(orchestrator.mjs)
  question: {
    // 화면(questionStates.js)이 이 키로 알아보고 연달아 온 질문을 "질문이 많아 조사하지 않음"으로 묶어요(옛 글은 머리말로).
    limit: '질문이 많아 {name}님의 에이전트가 {asker}님의 질문을 잠시 조사하지 않아요.',
    stopped: '조사를 멈췄어요. {name} 님이 직접 답하거나 다시 조사할 거예요.',
    failed: '질문을 조사하지 못했어요. {name} 님이 직접 답하거나 다시 조사할 거예요.',
    changed: '질문이 수정되어 {name}님의 에이전트가 이번 조사 결과를 올리지 않았어요. 수정된 질문으로 다시 조사할 수 있어요.',
    redraft: '답을 다시 조사해 달라고 했어요.',
  },
  // 봇 호출의 답(orchestrator.mjs)
  bot: {
    // 채널 봇의 에이전트 매크로를 맡지 못한 까닭(부른 사람의 봇 답, orchestrator answerMention). 보는 사람의 언어로 보여요.
    macroGone: '이 매크로가 삭제됐거나 꺼져 있어 맡지 못했어요. 채널 설정 › 채널 도우미에서 확인해 주세요.',
    macroChanged: '보낸 뒤 매크로 내용이 바뀌어 맡지 않았어요. / 목록에서 다시 선택해 보내 주세요.',
    macroLocked: '매크로 내용을 열 수 없어 맡지 못했어요. 잠시 뒤 다시 보내 주세요.',
  },
  // 작업 흐름(flow.mjs doneBody): 할 일을 끝낸 글. 화면(flow.js flowDoneNote)이 이 키로 제목과 요약을 나눠 그려요.
  flow: {
    done: (p) => `「${p.title}」 할 일을 끝냈어요.\n\n${p.summary}${p.handoff ? `\n\n${HANDOFF_POINTER}` : ''}`.trim(),
    handoffPointer: HANDOFF_POINTER,
  },
  // 서비스 봇 진행 카드(serviceBots/post.mjs cardText). 화면(serviceBots.js cardOf)이 이 키·params 로 카드를 그려요.
  svc: {
    card: {
      running: (p) => [`⏳ 일하는 중 · ${stepText(p.step) || STEP.prepare}`, ...[p.s1, p.s2, p.s3].map(stepText).filter(Boolean).map((s) => `· ${s}`)].join('\n'),
      needsOwner: (p) => `🟠 주인의 확인을 기다려요${p.wait ? ` · ${waitText(p.wait)}` : ''}`,
      done: (p, h) => clip([runText(p) || '끝났어요.', noteLine(p, h) ? `(${noteLine(p, h)})` : '', chipLine(p) ? `— ${chipLine(p)}` : ''].filter(Boolean).join('\n\n')),
      cancelled: '⏹ 실행을 멈췄어요.',
      requeued: '⏸ 주인 Mac이 실행을 멈춰 다시 기다려요.',
      failed: (p) => `❌ 실행하지 못했어요: ${failText(p.code, p.nBranch)}`,
    },
    cardFailed: (p) => `❌ ${failText(p.code, p.nBranch)}`, // 위 failed 를 화면에 보일 때(core/l10n.mjs SHOWN)
    // 화면이 카드 조각을 그릴 때(걸음·기다리는 일·칩·걸린 시간)
    done: '끝났어요.',
    step: (p) => stepText(p.step),
    wait: (p) => waitText(p.wait),
    chips: (p) => chipLine(p),
    branchChip: '브랜치 {branch}',
    filesChip: '파일 {n}개 바뀜',
    took: (p) => took(p.ms),
    // 결과 글(봇의 답 또는 '@이름' 결과 + tail). 카드 없이 올리는 결과 글·실행 요약(serviceBotText.mjs runSummaryView)이 같은 재료로 그려요.
    runText: (p) => runText(p),
    tail: TAIL,
    // 원본 답 한 줄(실행 기록의 덧붙임 글을 한국어로 남길 때, koT). 카드는 done 의 reply params 로 그려요.
    reply: REPLY,
    note: (p, h) => noteLine(p, h),
  },
  // 파일만 보낸 메시지의 본문(content.mjs): 파일이 둘 이상이면 "파일 N개"
  files: {
    count: '파일 {n}개',
  },
  // 이 Mac 의 사람에게만 보이는 글(승인 카드·알림·오류). 방에 올라가지 않아요. 메인 프로세스가 보일 때 t() 로 그려요.
  local: {
    flowRun: {
      blockedResearch: '조사 중 승인되지 않은 일을 막았어요.',
      recheckIncomplete: '다른 원문 항목의 추가 검토를 마치지 못했어요.',
      stageClosed: '진행 단계가 바뀌어 이 조사를 닫았어요.',
      folderClosed: '참고 폴더가 바뀌어 이 조사를 닫았어요.',
      guideClosed: '채널의 봇 지침이나 참고 링크가 바뀌어 이 조사를 닫았어요.',
      conditionsClosed: '담당이나 채널의 작업 조건이 바뀌어 이 조사를 닫았어요.',
      planFormat: '답 형식이 달라 할 일을 확인해 주세요.',
      missingSource: '읽지 못한 자료가 있어요.',
      notRegistered: '아직 등록되지 않았어요.',
      ambiguousAsk: '같은 이름이나 역할의 사람이 여러 명이에요. 질문을 받을 사람을 선택해 주세요.',
      resultFormat: '답 형식이 달라 채널에 올릴 결과를 확인해 주세요.',
      noEvidence: '검증 단계인데 실행 증거가 없어요.',
      shownLatest: '채널에 있는 최신 공개본을 표시했어요.',
      notPosted: '아직 게시되지 않았어요.',
      answerChangedCompare: '받은 답변이 바뀌었어요.',
      autoJoined: '내 차례가 와서 내 에이전트가 이 채널의 할 일을 제안해요.',
      autoLeft: '내 에이전트가 이 채널의 할 일을 더 제안하지 않아요.',
      questionGone: (p) => `「${p.title}」에서 기다리던 질문을 볼 수 없어요.`,
      questionUnanswered: (p) => `「${p.title}」 할 일이 기다리던 질문에 답이 오지 않았어요.`,
      advanceFailed: (p) => `단계를 넘기지 못했어요. ${p.error}`,
      answerHeld: '현재 보류 조건에 답하거나, 자료가 바뀌었으면 조건 다시 조사를 눌러 주세요.',
      kept: '자료와 진행 상태가 같아서 이전 판단을 유지했어요.',
      planLimit: (p, h) => `에이전트의 자동 할 일 제안은 1시간에 ${h.number(p.limit)}번까지예요. 직접 요청하면 바로 해요.`,
      planFailed: (p) => `‘${p.stage}’ 단계의 할 일을 판단하지 못했어요.`,
      // 단계 넘기기·참여 확인 창과 제안 기록 한 줄(작업 흐름). 단계 이름은 보는 사람 언어의 이름을 부르는 쪽이 넣어요(기록 글은 날것 한국어 이름).
      advanceAsk: (p) => (p.unanswered
        ? `‘${p.room}’ 채널의 ‘${p.from}’ 단계에 ${p.judged ? '등록된 할 일이 없어요' : '담당자의 할 일이 등록되지 않았어요'}. ‘${p.to}’ 단계로 넘길까요?`
        : p.reviewer
          ? `‘${p.room}’ 채널에서 ${p.reviewer} 님${Number(p.reviewers) > 1 ? ` 외 ${Number(p.reviewers) - 1}명` : ''}이 제안을 확인하는 중인데 ‘${p.to}’ 단계로 넘길까요?`
          : p.empty ? `‘${p.room}’ 채널을 할 일 없이 ‘${p.to}’ 단계로 넘길까요?` : `‘${p.room}’ 채널을 ‘${p.to}’ 단계로 넘길까요?`),
      passed: (p) => `‘${p.stage}’ 단계에서는 내 역할이 할 일이 없다고 판단했어요.${p.why ? ` ${p.why}` : ''}`,
      dupDone: (p) => `끝낸 할 일과 비슷해요: ${p.list}.`,
      dupOpen: (p) => `이미 올라온 할 일과 비슷해요: ${p.list}.`,
      joinAsk: (p) => `‘${p.room}’ 채널에서 내 차례가 오면 내 에이전트가 할 일을 제안할까요?`,
      planSummary: (p, h) => {
        const items = Number(p.items) || 0;
        const questions = Number(p.questions) || 0;
        if (!items && !questions) return Number(p.held) > 0 ? `‘${p.stage}’ 단계에서 보류한 일이 ${h.number(p.held)}개 있어요.` : '지금 제안할 할 일이나 질문이 없어요.';
        const parts = [items ? `할 일 ${h.number(items)}개` : '', questions ? `질문 ${h.number(questions)}개` : ''].filter(Boolean).join('와 ');
        return `‘${p.stage}’ 단계에서 ${parts}를 제안했어요.\n${p.lines || ''}`.trim();
      },
      researchStopped: '자료 조사를 중단했어요.',
      briefFormat: '에이전트의 답을 읽지 못해 할 일을 제안하지 않았어요. ‘다시 시도’를 눌러 주세요.',
      retryStopped: (p) => `「${p.title}」 할 일이 다른 사람에 의해 바뀌어 자동 재시도를 멈췄어요.`,
      workStopped: '할 일 작업을 멈췄어요.',
      ownerBusy: '담당자가 일하고 있어 넘기지 않았어요.',
      serverPost: '게시하려면 서버 업데이트가 필요해요.',
      accountOrChannel: '계정이나 채널이 바뀌었어요.',
      baseDocFailed: '봇 지침과 링크를 조사하지 못해 할 일을 제안하지 않았어요. ‘다시 시도’를 눌러 주세요.',
      baseDocBlocked: '할 일을 제안하지 못했어요. {reason} 다른 작업 공간 플랫폼을 선택하거나 설정을 확인해 주세요.',
      baseDocBlockedWhy: '이 작업 공간 플랫폼으로는 지금 이 단계의 일을 할 수 없어요.',
      doneCantHand: '끝낸 할 일이 있어 담당을 넘길 수 없어요. 남은 할 일을 ‘안 함’으로 바꿔 주세요.',
      onlyMine: '내가 맡은 할 일만 작업 공간에서 진행할 수 있어요.',
      noOwnerToTake: '넘겨받을 담당이 없어요.',
      changedByOther: '다른 사람이 이 할 일을 바꿨어요.',
      ownerNotHere: '담당자를 이 채널에서 찾을 수 없어요.',
      ownerStarted: '담당하는 사람이 이미 일을 시작해 넘겨받을 수 없어요.',
      badFormat: '답 형식이 달라 할 일이 있는지 판단하지 못했어요.',
      answerRequired: '답을 입력해 주세요.',
      waitChanged: '대기 조건이 바뀌었어요.',
      addRequired: '더할 지시를 입력해 주세요.',
      notesFull: '더한 지시가 많이 모였어요. 앞의 지시가 끝난 뒤 다시 보내 주세요.',
      waitingMessages: '메시지를 기다리는 중이에요. 다른 구성원이 접속하면 보여요.',
      unchecked: '미확인 자료나 질문이 남았어요.',
      guideChanged: '봇 지침·참고 링크 또는 담당이 바뀌어 이 제안을 닫았어요.',
      unverified: '에이전트가 제안한 할 일을 원문에서 확인하지 못해 모두 뺐어요.',
      onlySplitReturn: '분담 요청받은 내 할 일만 돌려보낼 수 있어요.',
      approveSplit: '분담 요청은 먼저 승인해 주세요.',
      pickSplit: '분담할 사람을 다시 선택해 주세요.',
      editRequired: '수정할 내용을 입력해 주세요.',
      approvalUnknown: '승인 결과를 확인하지 못했어요.',
      onlyWithdraw: '아직 승인되지 않은 내 분담 요청만 거둘 수 있어요.',
      cantOpenYet: '아직 채널 내용을 열 수 없어요.',
      emptyPost: '올릴 내용이 비어 있어요.',
      noQuestionDiscard: '올릴 질문이 없어요.',
      noQuestion: '올릴 질문이 없어요.',
      noTodoReject: '올릴 할 일이 없어요.',
      answerOrDiscard: '이 결과에는 답을 적어 이어 하거나 버려 주세요.',
      channelGone: '이 채널을 더 이상 열 수 없어요.',
      tooManyQuestions: '이 할 일로 올린 질문이 많아 더 올리지 않았어요.',
      alreadyDone: (p) => (p.title ? `「${p.title}」 할 일은 이미 끝났어요.` : '이미 끝난 할 일이에요.'),
      duplicate: '이미 등록된 할 일이 있어요.',
      startedNoReturn: '이미 시작한 할 일은 돌려보낼 수 없어요.',
      alreadyHandling: '이미 처리하고 있어요.',
      resultHandled: '이미 처리한 결과예요.',
      handledPublic: '이미 처리한 결과의 공개 글을 열 수 없어요.',
      suggestionHandled: '이미 처리한 제안이에요.',
      todoHandled: '이미 처리한 할 일이에요.',
      staleBrief: '이미 처리했거나 지난 요약이에요.',
      notStopped: '작업 공간의 작업이 멈추지 않았어요.',
      serverSuggest: '제안을 등록하려면 서버 업데이트가 필요해요.',
      sourceMissing: '제안의 근거가 되는 원문을 찾지 못했어요.',
      answerTooLong: '조건에 대한 답을 4,000자 이내로 입력해 주세요.',
      noStage: '지금 단계를 찾을 수 없어요.',
      stageChanged: '진행 단계가 바뀌어 이 제안을 닫았어요.',
      folderChanged: '참고 폴더가 바뀌어 이 제안을 닫았어요.',
      membershipChanged: '채널 참여 상태가 바뀌었어요.',
      checkLatest: '최신 답변을 확인하고 승인해 주세요.',
      mismatch: '판단과 제안 목록이 서로 달라 업무를 확정할 수 없어요.',
      titleRequired: '할 일 제목을 입력해 주세요.',
      todoRequired: '할 일을 입력해 주세요.',
      todoNotFound: '할 일을 찾을 수 없어요.',
      todoGone: '할 일이 없어졌거나 내 것이 아니에요.',
      pendingResult: '확인할 결과가 있어요.',
      // 할 일 제안 검토 기록의 안내(flowRunner.mjs). 제목은 짧게 자른 것, titles 는 남긴 것 밖의 제목들
      recipientUnknown: (p) => `‘${p.question}’${roomJosa(String(p.question).replace(/[\s?!.。…]+$/, ''), '을/를')} 다른 단계의 누구에게 물을지 자료에서 확인할 수 없어요. 수신자를 선택해 주세요.`,
      ownerUnknown: (p) => `「${p.title}」의 담당자 ‘${p.owner}’${roomJosa(p.owner, '을/를')} 확인할 수 없어 제안에서 뺐어요.`,
      alreadyListed: (p) => `「${p.title}」${roomJosa(p.title, '은/는')} 같은 담당자에게 같은 완료 기준으로 이미 등록되어 있어요.`,
      trimmed: (p, h) => `지금 할 일이 많아 앞의 ${h.number(p.max)}개만 남겼어요: ${[].concat(p.titles ?? []).map((x) => `「${x}」`).join(', ')}.`,
      // 보류 줄("무엇 | 누구·무엇을 기다림")의 뒤 칸
      heldDecision: '담당자의 결정이 필요해요.',
      heldEnv: '담당자의 작업 환경 연결 또는 실행 결과가 필요해요.',
      heldUnread: '원문 확인이 필요해요.',
      // 작업 공간 기록의 줄(조사·정리 차례, 내가 시킨 차례, 결과 검토)
      briefTask: (p) => `‘${p.stage}’ 단계 자료 조사(봇 지침·링크·폴더)`,
      planTask: (p) => `‘${p.stage}’ 단계의 할 일 정리`,
      rowExtra: (p) => `「${p.title}」 할 일에 지시를 더했어요. 이어서 진행해 주세요.`,
      rowAnswered: (p) => `「${p.title}」 할 일에 답이 왔어요. 이어서 진행해 주세요.`,
      rowStart: (p) => `「${p.title}」 할 일을 진행해 주세요.`,
      askSelf: (p) => `「${p.title}」 할 일이 막혀 내 답이 필요해요.`,
      askSelfConsult: (p) => `「${p.title}」 정할 것이 있어 내 답이 필요해요.`,
      blockedNoAsker: (p) => `「${p.title}」 할 일이 막혔는데 물어볼 담당자를 찾지 못했어요.`,
      selfLater: (p) => `나에게 하는 질문은 다른 사람의 답을 받은 뒤 다시 물어요: ${p.text}`,
      blockedAsk: (p) => `「${p.title}」 할 일이 막혀 ${[].concat(p.names ?? []).map((n) => `${n} 님`).join(', ')}에게 물어보려고 해요.`,
      done: (p) => `「${p.title}」 할 일을 끝냈어요.`,
      answerKept: (p) => `「${p.title}」 답은 남겨 뒀어요.`,
      busyHere: '내 에이전트가 이 채널에서 다른 일을 하고 있어요.',
      askPostFailedTo: (p) => `${p.name} 님에게 질문을 올리지 못했어요. ${p.error}`,
      // 넘길 내용 끝에 붙이는 실행 증거의 머리(다음 담당자와 그 AI가 봄)
      proofHead: '실행 증거:',
    },
    solo: {
      // 작업 공간에서 쓰는 에이전트 작업(place: 방 이름 title·종류 room 'dm'|'channel'|'')
      inUse: (p) => `${placeOf(p)} 작업 공간에서 사용 중이에요.`,
      inUseOpenThere: (p) => `${placeOf(p)} 작업 공간에서 사용 중이에요.`,
      inUseContinueThere: (p) => `${placeOf(p)} 작업 공간에서 사용 중이에요.`,
      wsPlatformOnly: (p) => `${thisRoom(p.room, '의')} 작업 공간에서는 ${p.ai} 작업만 이어 갈 수 있어요.`,
      otherRow: '에이전트 화면의 다른 줄에서 사용하는 작업이에요.',
      otherRowSendLater: '에이전트 화면의 다른 줄에서 사용하는 작업이에요.',
      agentNotOnMac: (p) => `${withJosa(p.name, '을를')} 이 Mac에서 사용할 수 없어요.`,
      cantRunNow: (p) => `이 Mac에서 ${withJosa(p.name, '을를')} 실행할 수 없어서 지금은 사용할 수 없어요.`,
      cantRunWork: (p) => `이 Mac에서 ${withJosa(p.name, '을를')} 실행할 수 없어서 에이전트가 일할 수 없어요.`,
      codexOnly: (p) => `/${p.op} 명령은 Codex에서만 사용할 수 있어요.`,
      whyBusy: '에이전트가 일하는 중이에요.',
      whyElsewhere: '다른 앱(Claude 앱·Claude Code)에서 열려 있어요.',
      whyLocked: '이 폴더에서는 이어 갈 수 없어요.',
      openInClaudeCode: 'Claude Code에서도 열려 있어요. Mac에서 이어 가 주세요.',
      sendOnMacFirst: '이 폴더를 처음 쓸 때는 Mac에서 먼저 보내 주세요.',
      cantImportAgent: '가져올 수 없는 에이전트예요.',
      importNotFound: '가져올 작업을 찾지 못했어요.',
      accountChangedRequest: '계정이 바뀌어 요청을 취소했어요.',
      accountChangedPin: '계정이 바뀌어 작업 고정을 취소했어요.',
      badPin: '고정 상태가 맞지 않아요.',
      openElsewhere: '다른 앱에서 닫으면 이어 갈 수 있어요.',
      nothingToUndo: '되돌릴 수 있는 변경이 없어요.',
      signInChanged: '로그인 상태가 바뀌었어요.',
      signInFirst: '로그인한 뒤 사용해 주세요.',
      newNotSent: '아직 보내지 않은 새 작업은 이어 갈 수 없어요.',
      agentViewBusy: '에이전트 화면에서 이 작업으로 일하는 중이에요.',
      busyTapAgain: '에이전트가 일하는 중이에요.',
      busyTryAgain: '에이전트가 일하는 중이에요.',
      busyBranch: '에이전트가 일하는 중이에요. 끝난 뒤에 복사해 주세요.',
      requestFailed: '요청을 처리하지 못했어요.',
      noBranch: '이 에이전트는 복사해서 이어 하기를 지원하지 않아요.',
      connectToUse: '이 에이전트를 연결한 뒤 사용해 주세요.',
      connectToStart: '이 에이전트를 연결한 뒤 작업을 시작해 주세요.',
      connectToOpen: '이 에이전트를 연결한 뒤 작업을 열어 주세요.',
      sendOnceToOpen: '이 작업에서 한 번 보낸 뒤에 열 수 있어요.',
      openAsOtherRow: '이 작업은 목록의 다른 줄로 열려 있어요.',
      archiving: '이 작업을 보관하거나 삭제하는 중이에요.',
      notContinued: '이 작업을 이어 가지 않았어요.',
      wrongAgentCommand: '이 작업의 에이전트와 맞지 않는 명령이에요.',
      folderNotOnMac: '이 작업의 폴더를 이 Mac에서 찾지 못했어요.',
      folderNotUsed: '이 폴더에서 에이전트를 사용하지 않았어요.',
      badTaskId: '작업 번호가 맞지 않아요.',
      nameRequired: '작업 이름을 입력해 주세요.',
      pinFailed: '작업을 고정하지 못했어요.',
      cleaningUp: '작업을 정리하는 중이에요.',
      copiedFrom: '복사해서 이어 간 작업을 먼저 삭제해 주세요.',
      notFoundSelect: '작업을 찾지 못했어요.',
      notFoundRefresh: '작업을 찾지 못했어요.',
      notFoundNew: '작업을 찾지 못했어요.',
      nothingToClean: '정리할 작업이 없어요.',
      badPlatform: '플랫폼 이름이 맞지 않아요.',
      sendOnceToBranch: '한 번 보낸 뒤 복사해서 이어 할 수 있어요.',
      homeNoSecrets: '홈 폴더 작업에서는 로그인 정보·앱 데이터 폴더의 파일을 열지 않아요.',
      homeConfirmOpen: '홈 폴더 작업은 확인 창에서 계속을 누른 뒤에 열 수 있어요.',
      homeConfirmContinue: '홈 폴더 작업은 확인 창에서 계속을 누른 뒤에 이어 갈 수 있어요.',
      homeNotContinued: '홈 폴더 작업을 이어 가지 않았어요.',
      // 확인 창·알림(soloRunner 가 쓰는 때에 만듦)
      homeAsk: '홈 폴더 전체에서 에이전트를 쓸까요?',
      narrowed: '‘묻지 않기’로 쓰던 작업이라 읽기 전용·매번 묻기로 이어 가요.',
      deleteAsk: (p, h) => `${p.name ? `‘${p.name}’ 작업을` : p.count === 1 ? '이 작업을' : `작업 ${h.number(p.count)}개를`} 삭제할까요? 되돌릴 수 없어요.`,
      continueHere: '이 작업을 여기서 이어 갈까요? Claude Code에서도 열려 있어요.',
      // warn: '' 괜찮음 · 'disk' 디스크 전체 · 'home' 홈의 큰 폴더(dir) · 'other'
      folderAsk: (p) => `‘${p.name}’ 폴더에서 ${p.terminal ? '터미널을 열까요?' : '에이전트를 쓸까요?'}${p.warn === 'disk' ? ' 디스크 전체예요.' : p.warn === 'home' ? ` ~/${p.dir} 전체예요.` : ''}`,
      // here: "이 작업의 폴더" 대신 "이 폴더"(새 작업을 만들 때)
      folderUnknown: (p) => `이 ${p.here ? '' : '작업의 '}폴더를 알 수 없어요.`,
      folderGone: (p) => `이 ${p.here ? '' : '작업의 '}폴더를 찾을 수 없어요(옮겼거나 삭제됐어요).`,
      folderBlocked: (p) => `이 ${p.here ? '' : '작업의 '}폴더에서는 에이전트를 사용할 수 없어요. ${p.reason}`,
    },
    orch: {
      // 이 Mac 에서 일할 준비가 안 됐을 때(code·name·room: main.notReady). 까닭 뒤에 이어지는 문장
      notReadyCheck: (p) => `${whyText(p)} 작업 공간에서 확인해 주세요.`,
      notReadyResearch: (p) => `${whyText(p)} ${p.again ? '다시 조사할' : '조사할'} 수 없어요.`,
      notReadyWsUse: (p) => `${whyText(p)} 지금은 작업 공간을 사용할 수 없어요.`,
      notReadySummary: (p) => `${whyText(p)} 지금은 요약할 수 없어요.`,
      tool: {
        handoff: '작업 공간 넘기기',
        flowTask: '진행 단계의 할 일',
        shareAnswer: (p) => `${roomKindName(p.room)} 답변 공유`,
      },
      joinToOpen: (p) => `${roomWord(p.room, '에')} 참여한 뒤 작업 공간을 열 수 있어요.`,
      handoffMembership: (p) => `${roomWord(p.room)} 참여 상태가 바뀌어 넘기지 않았어요.`,
      botOff: (p) => `${thisRoom(p.room, '에서는')} 봇이 쉬고 있어요.`,
      agentOff: '작업 공간 플랫폼이 없어요. 설정에서 작업 공간 기본 플랫폼을 선택해 주세요.',
      adoptNoWs: '작업 공간을 연 뒤에 에이전트 작업을 가져올 수 있어요.',
      adoptOtherFolder: '이 작업 공간과 다른 폴더의 작업이에요.',
      adopted: (p) => `에이전트 화면에서 사용하던 ${p.name ? `‘${p.name}’ ` : ''}작업을 ${thisRoom(p.room, '의')} 작업 공간에서 이어 가요.`,
      newSession: '새 작업을 시작했어요.',
      folderNewTask: '참고 폴더를 바꿔서 다음 요청부터 새 작업으로 시작해요.',
      flowPlatform: '할 일을 제안할 수 있게 이 채널의 봇 플랫폼을 바꿨어요({name}).',
      refereeBotOff: (p) => `${thisRoom(p.room, '에서')} 봇이 쉬고 있어 심판을 볼 수 없어요.`,
      botCallStopped: '봇 부르기를 멈췄어요.',
      // 질문 조사의 질문한 사람(조사 프롬프트와 승인 창). bot 이면 그 사람의 봇이 물은 것
      asker: (p) => `${p.alias || `${p.name}${p.bot ? '님의 봇' : ' 님'}`}${p.role ? ` (${p.role})` : ''}`,
      mentionReason: (p) => `${p.name || '구성원'}${p.bot ? '' : '님'}의 질문 · ${p.question}`,
      secretWithheld: (p) => `${WHAT[p.what] || p.what}에 비밀값처럼 보이는 것(${p.kinds})을 다 가리지 못해 보여 드리지 않아요.`,
      secretHidden: (p) => `${WHAT[p.what] || p.what}에 비밀값처럼 보이는 것(${p.kinds})이 있어 가렸어요.`,
      askNoIsolation: '이 Mac에서는 안전하게 실행할 수 없어 AI에게 묻기에 사용하지 않아요.',
      askNeedsCheck: (p) => `${p.name}의 안전 확인이 필요해요.`,
      decided: (p) => `${p.name} 님이 ‘${p.title}’에 ${p.replied ? '답변으로 정했어요.' : p.outcome === 'chosen' ? (p.label ? `${p.label}안으로 정했어요.` : '하나를 골라 정했어요.') : `${OUTCOME[p.kind]?.[p.outcome] || ''} 판정을 했어요.`}${p.note ? ` 메모: ${p.note}` : ''}`,
      stuck: '멈춤 신호를 받고도 끝나지 않아 정리했어요.',
      stopped: '멈췄어요.',
      timedOut: (p) => `${p.ms >= 3600000 && p.ms % 3600000 === 0 ? `${p.ms / 3600000}시간` : `${Math.round(p.ms / 60000)}분`}이 넘게 걸려 멈췄어요.`,
      quitStopped: '앱을 끄면서 작업을 멈췄어요.',
      taskStopped: '작업을 멈췄어요.',
      consentOff: '에이전트에 보내는 자료 허용을 철회해서 멈췄어요.',
      taskFailed: '작업을 끝내지 못했어요. {msg}',
      codexOnly: (p) => `/${p.op} 명령은 Codex에서만 사용해요.`,
      gateCard: '다른 사람의 글이 든 차례예요. 확인 카드를 거쳐야 실행해요.',
      gateStart: '다른 사람의 글이 든 차례예요. [시작]을 다시 눌러 확인해 주세요.',
      agentUnavailable: (p) => `이 Mac에서 ${withJosa(p.name, '을를')} 사용할 수 없어요.`,
      attachFailed: '첨부를 준비하지 못했어요.',
      attachment: '첨부 파일',
      unreadAttach: (p, h) => `확인하지 못한 첨부 ${h.number(p.n)}개가 있어요(${p.names}${p.more ? ' 외' : ''}).`,
      questionTask: (p) => `${p.alias || `${p.name}${p.bot ? '님의 봇' : p.role ? ' 님' : '님'}`}${p.role ? ` (${p.role})` : ''}의 질문 · ${p.title}`,
      partial: '프로젝트 조사가 일부만 끝났어요.',
      secretReview: (p) => `답에서 비밀값처럼 보이는 것(${p.kinds})을 가렸어요.`,
      blockedSecret: '조사 중 비밀값이 든 파일 읽기를 막았어요.',
      blockedOther: '조사 중 승인되지 않은 일을 막았어요.',
      missingLinks: (p, h) => `질문에서 지정한 참고 링크 ${h.number(p.n)}개의 본문을 확인하지 못했어요.`,
      badFormat: '답 형식이 달라 공유할 부분을 확인해 주세요.',
      sensitive: (p) => `비밀값처럼 보이는 부분이 있어요: ${p.kind}${p.hint ? ` — ${p.hint}` : ''}. 비밀값이 아니면 그대로 올려 주세요.`,
      recheckBeforePost: '게시하기 전에 현재 질문을 다시 확인해요.',
      postFailed: (p) => `${roomWord(p.room, '에')} 올리지 못했어요(${p.error}).`,
      postedBeforeDelete: (p) => `질문이 삭제되기 전에 ${roomWord(p.room, '에')} 올라간 답이에요.`,
      changedQuestion: '질문이 수정되어 이전 조건으로 조사한 답은 올리지 않았어요.',
      unknownBasis: '질문이 수정됐고 이 초안이 어느 질문을 기준으로 했는지 확인할 수 없어요.',
      questionDeleted: '원 질문이 삭제되어 검토가 끝났어요.',
      reresearchEdited: '수정된 질문으로 다시 조사를 요청했어요.',
      answerChanged: (p) => `${roomWord(p.room, '이나/나')} 계정이 바뀌어 답 처리를 멈췄어요.`,
      serverForResult: '전송 결과를 확인하려면 서버 업데이트가 필요해요.',
      alreadyPosted: (p) => `이미 ${roomWord(p.room, '에')} 올라간 답이에요.`,
      shownAsPosted: (p) => `먼저 ${roomWord(p.room, '에')} 올라간 내용으로 표시했어요.`,
      postToChannelFailed: '채널에 올리지 못했어요.',
      sideCantStart: (p) => `${thisRoom(p.room, '에서')} 곁 질문을 시작할 수 없어요.`,
      sideRoomChanged: (p) => `${roomWord(p.room, '이나/나')} 계정이 바뀌어 곁 질문을 멈췄어요.`,
      summaryAsk: (p, h) => `놓친 내용 요약해 줘 (안 읽은 메시지 ${h.number(p.n)}개)`,
      polishStopped: '문장 다듬기를 멈췄어요.',
      polishFailed: '문장을 다듬지 못했어요.',
      requestDropped: '요청한 일을 그만뒀어요.',
      noWorkspace: (p) => `${thisRoom(p.room, '에는')} 작업 공간이 없어요.`,
      agentBusy: '에이전트 화면에서 이 작업으로 일하는 중이에요.',
      isolationFailed: (p) => `${p.owner ? '내 봇이' : `${p.bot ? withJosa(p.caller, '이가') : `${p.caller || '구성원'} 님이`} 부른 봇이`} 안전 실행을 하지 못했어요. 설정 › 봇 › 안전 확인을 봐 주세요.`,
      limitSkipped: (p, h) => `${p.asker ? `${p.asker} 님이 보낸 질문이` : '내 에이전트가 받은 질문이'} 1시간에 ${h.number(p.n)}개를 넘어 이 질문은 조사하지 않았어요.`,
      limitPaused: (p, h) => `${p.asker ? `${p.asker} 님이 보낸 질문이` : '내 에이전트가 받은 질문이'} 1시간에 ${h.number(p.n)}개를 넘어 조사를 잠시 멈췄어요.`,
      bgEdited: '백그라운드 작업이 파일 {n}개를 고쳤어요.',
      unknownPlatform: '알 수 없는 플랫폼이에요.',
      pickFolder: '작업 공간 폴더를 먼저 선택해 주세요.',
      folderMissing: '폴더를 찾지 못했어요.',
      signInFirst: '로그인한 뒤 사용해 주세요.',
      noHandoffEntry: '다시 할 넘겨받은 요청을 찾지 못했어요.',
      handoffDone: '이미 끝낸 요청이에요.',
      noResumeEntry: '이어 할 항목을 찾지 못했어요.',
      stillRunning: '아직 하고 있는 일이에요.',
      noResult: '올릴 결과를 찾지 못했어요.',
      nameNeeded: '작업 이름을 입력해 주세요.',
      noSessionYet: '한 번 물어본 뒤에 이름을 바꿀 수 있어요.',
      noSessionToResume: '이어 갈 작업을 찾지 못했어요.',
      refereeSecret: '심판 답에 비밀값처럼 보이는 것이 있어 올리지 않았어요.',
      refereeNoAgent: '이 Mac에서 이 에이전트를 사용할 수 없어 심판을 볼 수 없어요.',
      emptyBotAnswer: '봇이 빈 답변을 보냈어요.',
      noAgent: '이 Mac에 연결된 에이전트가 없어요.',
      answerSecret: '답에 비밀값처럼 보이는 것이 있어 보여 드리지 못했어요.',
      claimedElsewhere: '다른 기기에서 이 질문을 조사하고 있어요.',
      requestGone: '이미 시작했거나 없는 요청이에요.',
      requestSending: '지금 보내는 중인 요청이에요.',
      answerExists: '이미 조사한 답이 있어요.',
      badMode: '알 수 없는 실행 방식이라 실행하지 않았어요.',
      requestStopped: '요청을 멈췄어요.',
      platformChanged: '플랫폼이 바뀌어 명령을 보내지 않았어요.',
      sessionInUse: '에이전트 화면에서 이 작업을 사용하고 있어요.',
      sessionManaging: '에이전트 화면에서 이 작업을 정리하는 중이에요.',
      foreignIsolated: '다른 사람의 글을 다루는 실행은 안전 실행으로만 해요.',
      chatForeignTitle: '봇 지침·참고 링크를 읽는 작업 공간 요청',
      readNeedsCheck: (p) => `${withJosa(p.name, '으로로')} 조사하려면 설정 › 봇 › 안전 확인에서 먼저 확인해 주세요.`,
      readBlocked: (p) => `${withJosa(p.name, '은는')} 묻지 않고 인터넷을 쓸 수 있어 조사에 쓰지 않아요.`,
      backgroundBusy: '작업 공간의 백그라운드 작업이 끝난 뒤 다시 시작해 주세요.',
      accountChanged: '계정이 바뀌었어요.',
      questionLocked: '질문을 열 수 없어요.',
      messageWaiting: '메시지를 기다리는 중이에요. 다른 구성원이 접속하면 보여요.',
      signInChanged: '로그인 상태가 바뀌었어요.',
      alreadyResearching: '이미 이 질문을 조사하고 있어요.',
      redraftExists: '다시 조사한 답이 있어요.',
      answerAccountChanged: '계정이나 채널이 바뀌어 답 처리를 멈췄어요.',
      answerQuestionGone: '원 질문이 삭제되어 답을 올릴 수 없어요.',
      shareUnknown: '공유 결과를 확인할 수 없어요.',
      answerSources: '조사한 곳: {sources}',
      answerOtherWindow: '다른 창에서 이 답을 처리하고 있어요.',
      researchHandled: '이미 처리한 조사예요.',
      researching: '이 질문을 조사하고 있어요.',
      answerHandled: '이미 처리한 답이에요.',
      postEmpty: '올릴 내용이 비어 있어요.',
      badCommand: '명령 모양이 맞지 않아요.',
      sendEmpty: '보낼 내용이 비어 있어요.',
      commandNeeded: '실행할 명령을 입력해 주세요.',
      cwdNeeded: '작업 폴더를 먼저 정해 주세요.',
      askNeeded: '물어볼 내용을 입력해 주세요.',
      connectAgent: '이 Mac에서 이 에이전트를 연결한 뒤 사용해 주세요.',
      sideOnlyCc: '곁 질문은 Claude Code·Codex 작업에서만 사용할 수 있어요.',
      sideChanged: '작업이나 계정이 바뀌어 곁 질문을 멈췄어요.',
      sideStopped: '곁 질문을 멈췄어요.',
      sideClosed: '곁 질문을 닫았어요.',
      cantStop: '지금은 멈출 수 없어요.',
      workAreaBusy: '작업 공간에서 일하는 중이에요.',
      positionChanged: '이어 가기 전에 작업 위치가 바뀌었어요.',
      pageFailed: '작업 기록의 다음 페이지를 읽지 못했어요.',
      terminalUnknown: '터미널이 이 작업을 사용하는지 확인할 수 없어요.',
      sessionChanged: '작업이 바뀌었어요.',
      nothingToSummarize: '요약할 새 메시지가 없어요.',
      summaryHeld: '메시지를 쓴 사람이 에이전트에 보내기를 허용하지 않아 요약할 수 없어요.',
      rewindPlatform: '이 작업의 플랫폼과 맞지 않아 되감을 수 없어요.',
      rewindNotCurrent: '지금 이어 가는 작업의 말이 아니라 되감을 수 없어요.',
      sessionTidying: '이 작업을 정리하는 중이에요.',
      rewindChanged: '계정이나 작업이 바뀌어 되감기를 멈췄어요.',
      rewindNotFound: '작업에서 이 말을 찾지 못해 되감을 수 없어요.',
      rewindingNow: '이 작업을 되감는 중이에요.',
      rewindStuck: '하던 일이 멈추지 않아 되감지 못했어요.',
      rewindUnchecked: '실행 중인 명령을 확인하지 못했어요. 잠시 뒤 다시 해 주세요.',
      nothingToUndo: '되돌릴 수 있는 변경이 없어요.',
      polishBusy: '작업 공간에서 일하는 중이에요.',
      polishSignIn: '로그인 상태가 바뀌어 문장 다듬기를 취소했어요.',
      polishSecret: '다듬은 글에 비밀값처럼 보이는 것이 있어 쓰지 않았어요.',
      polishCancelled: '문장 다듬기를 취소했어요.',
      shareEmpty: '공유할 내용이 비어 있어요.',
      sendFromCard: '보내기는 검토 카드에서 해 주세요.',
      taskRunning: '작업 공간에서 이 일을 하고 있어요. 먼저 멈춰 주세요.',
      probeNoAgent: '이 Mac에서 이 에이전트를 사용할 수 없어요.',
      probeLimit: '시험이 묻기 한도에 닿아 끝까지 보지 못했어요.',
    },
    // 작업 흐름(flowRunner.mjs): 멈춘 할 일의 까닭(flow.held 의 '@이름')과 알림
    // 실행부가 알려 주는 상태 한 줄(electron/ai/statusLine.mjs 의 notice): limit 은 한도 종류 코드, at 은 풀리는 때(ms), 모델·설정 이름은 날것
    status: {
      retrying: '다시 시도하고 있어요',
      retryingN: (p) => `다시 시도하고 있어요 · ${p.n}번째`,
      compacting: '기록을 줄이고 있어요',
      modelMetadata: (p) => `모델 ${p.model} 정보를 찾지 못해 기본 정보로 계속해요.`,
      configIgnored: (p, h) => `Codex 설정의 알 수 없는 항목 ${h.number(p.n)}개${p.keys ? `(${p.keys})` : ''}는 무시돼요.`,
      configDeprecated: (p) => `Codex 설정의 ${p.key} 항목은 더 이상 사용되지 않아요.`,
      configWarning: (p) => `Codex 설정 경고: ${p.summary}`,
      rerouted: (p) => `${p.from || '선택한 모델'} 대신 ${withJosa(p.to, '으로로')} 답해요.`,
      compactFailed: '기록을 줄이지 못했어요.',
      compactedAuto: '기록이 길어 앞부분을 요약해 줄였어요.',
      compacted: '기록을 요약해 줄였어요.',
      limitHit: (p, h) => `${Object.hasOwn(LIMIT, p.limit) ? `${LIMIT[p.limit]} ` : ''}사용 한도에 닿았어요.${resetAt(p, h) ? ` ${resetAt(p, h)}에 풀려요.` : ''}`,
      limitWarn: (p, h) => `${Object.hasOwn(LIMIT, p.limit) ? `${LIMIT[p.limit]} ` : '사용 '}한도${typeof p.pct === 'number' ? `의 ${p.pct}%를` : '를 거의 다'} 썼어요.${resetAt(p, h) ? ` ${resetAt(p, h)}에 다시 채워져요.` : ''}`,
    },
    flow: {
      held: {
        stopped: '멈췄어요.',
        timeout: '20분이 넘게 걸려 멈췄어요.',
        fails: '두 번 연달아 끝내지 못했어요.',
        questionGone: '기다리던 질문이 없어졌어요.',
        askFailed: '질문받은 사람의 에이전트가 조사하지 못했어요.',
        hourLimit: '1시간 한도를 넘어 멈췄어요.',
        changed: '다른 사람이 이 할 일을 바꿨어요.',
        researchLimit: '조사 한도에서 멈추고 부분 결과를 남겼어요.',
        unconfirmedStatus: '에이전트가 완료를 확인하지 않았어요.',
        noAsker: '막혔는데 물어볼 담당자를 찾지 못했어요.',
        askPostFailed: '막혔는데 질문을 올리지 못했어요.',
        discarded: '결과를 버렸어요.',
      },
      retry: '「{title}」 할 일을 {why}',
      // 할 일을 제안받을 수 없는 까닭(flow.mjs planCheck 의 why). notReady 는 이 Mac 에서 일할 준비가 안 된 까닭(code·name·room)과 함께
      planWhy: {
        not_feature: '기능 개발 채널에서만 할 일을 제안받을 수 있어요.',
        archived: '보관된 채널이에요.',
        no_stage: '진행 단계를 찾을 수 없어요.',
        no_guide: '이 채널의 봇 지침(기획)이나 링크를 먼저 올려 주세요.',
        not_member: '이 채널의 구성원만 사용할 수 있어요.',
        not_assignee: '지금 단계의 담당자만 할 일을 제안받을 수 있어요.',
        busy: '작업 공간에서 일하고 있어요.',
        pending: '확인할 제안이 이미 있어요.',
        other: '지금은 할 일을 제안받을 수 없어요.',
      },
      notReadyPlan: (p) => `${whyText(p)} 내 에이전트가 일할 수 없어요. 작업 공간에서 확인해 주세요.`,
      // 할 일 제안을 원문 근거와 맞춰 본 안내, 질문을 올리지 않은 까닭(flow.mjs). 질문·줄은 한 줄로 줄인 것
      ungrounded: (p) => `「${p.title}」의 문서 근거를 확인할 수 없어 제외했어요.`,
      docSwap: (p) => `「${p.title}」${roomJosa(p.title, '은/는')} 원문이 요구한 결과를 문서 작성으로 바꿔 제안에서 제외했어요.`,
      ownerConflict: (p) => `「${p.title}」에 서로 다른 담당자가 제안되어 제외했어요.`,
      credential: '인증 정보의 원문을 요청하는 질문을 제외했어요.',
      askNone: (p) => `‘${p.name}’ 님을 이 채널에서 찾지 못해 질문을 올리지 않았어요. 질문: ${p.text}`,
      askAmbiguous: (p) => `‘${p.name}’ 님이 이 채널에 여러 명이라 질문을 올리지 않았어요. 질문: ${p.text}`,
      askMe: (p) => `나에게 하는 질문이라 올리지 않았어요. 질문: ${p.text}`,
      askUnknown: (p) => `누구에게 묻는지 알 수 없어 올리지 않았어요: ${p.text}`,
      heldCredential: '접근 권한 확인 | 인증 정보를 관리하는 담당자의 확인이 필요해요.',
    },
    svc: {
      // 봇 폴더(electron/serviceBots/home.mjs)의 오류: 화면이 토스트로 보여요
      home: {
        badBotId: '봇 번호가 맞지 않아요.',
        signInFirst: '로그인한 뒤에 쓸 수 있어요.',
        tidiedTooLong: '정리한 기억이 너무 길어요.',
        badRunId: '실행 번호가 맞지 않아요.',
        noFolder: '이 Mac에 봇 폴더가 없어요.',
        noFolderRunFirst: '이 Mac에 봇 폴더가 없어요. 이 Mac에서 한 번 실행한 뒤에 고칠 수 있어요.',
        notLatest: '가장 최근 기억 정리만 되돌릴 수 있어요.',
        reverted: '이미 되돌린 기억 정리예요.',
        noRevisionHere: '되돌릴 기억이 이 Mac에 없어요.',
        changedSince: '기억 정리 뒤에 기억이 더 바뀌었어요. 되돌리면 그 뒤에 더한 내용도 함께 사라져요.',
        changedMeanwhile: '고치는 사이 봇이 이 글을 바꿨어요. 바뀐 글을 확인한 뒤 다시 저장해 주세요.',
        purposeTooLong: '목적 글이 너무 길어요.',
        memoryTooLong: '기억 글이 너무 길어요.',
        noRevision: '되돌릴 기억이 없어요.',
        memoryHidden: '다른 사람이 부른 일을 하는 동안에는 기억 파일을 열 수 없어요. 일이 끝난 뒤에 열어 주세요.',
        memoryLocked: '지금은 봇의 기억을 열 수 없어요. 잠시 뒤에 다시 시도해 주세요.',
        noFile: '아직 만들어지지 않은 파일이에요. 봇이 한 번 일하면 생겨요.',
      },
      roomTitle: '{name} · 서비스 봇',
      // 결과 올릴 채널이 없는 실행의 "어디서"(policy.mjs sourceWhere)와 PC 작업 확인 앞말(누가·무엇이 시작했나)
      where: {
        chat: '봇 대화',
        manual: '지금 하기',
        webhook: '웹훅',
        schedule: '되풀이',
        mention: '멘션',
        email: '메일',
        other: '외부',
        event: (p) => (p.event ? `${p.provider} 이벤트(${p.event})` : `${p.provider} 이벤트`),
      },
      who: {
        event: '{what}로 시작한',
        asker: '{asker} 님이 부른',
        place: '{place}에서 부른',
        webhook: '웹훅으로 시작한',
      },
      stopped: '멈췄어요.',
      leaseLost: '이 Mac이 맡은 요청이 아니게 됐어요.',
      notReady: '아직 준비 중이에요. 잠시 뒤 다시 시도해 주세요.',
      pcWorkReason: (p) => `${p.who || '웹훅으로 시작한'} ‘${p.bot}’${roomJosa(p.bot, '이/가')} 이 Mac에서 일하려고 해요${p.why ? ` · ${p.why}` : ''}`,
      pcWorkDetail: (p) => [p.plan, '', '**봇이 지금까지 쓴 답**', '', p.text || '(없음)'].join('\n'),
      restored: (p) => `‘${p.bot}’ 실행이 ${p.files}${roomJosa(p.last, '을/를')} 고쳐 되돌렸어요.`,
      soulKept: '‘{bot}’의 성격과 규칙이 바뀌었어요. 직접 고치지 않았으면 봇 홈에서 봐 주세요.',
      memoryChanged: '‘{bot}’ 기억이 밖에서 온 글을 읽은 뒤 바뀌었어요. 봇 홈의 ‘확인할 것’에서 확인해 주세요.',
      // 비밀번호를 다시 정한 뒤 등, 봇 설정이 이 Mac 에서 확인한 것과 다르거나 처음 볼 때 한 번 물어요
      ownerCheckChanged: '‘{bot}’ 봇의 설정이 이 Mac에서 마지막으로 확인한 것과 달라요. 내가 바꾼 것이 맞으면 이 설정으로 하게 해 주세요. 같은 설정은 다시 묻지 않아요. 안전 모드로 두면 읽기만 해요.',
      ownerCheckNew: '‘{bot}’ 봇의 설정을 이 Mac에서 아직 확인하지 못했어요. 내가 저장한 것이 맞으면 이 설정으로 하게 해 주세요. 같은 설정은 다시 묻지 않아요. 안전 모드로 두면 읽기만 해요.',
      ownerCheckDetail: (p) => [
        p.permission && `승인 방식: ${p.permission}`,
        p.noConfirm && '남이 부른 답 보내기 전 확인: 끔',
        p.platform && `플랫폼: ${p.platform}`,
        p.folder && `폴더: ${p.folder}`,
        p.repo && `저장소: ${p.repo}`,
        p.purpose && `목적: ${p.purpose}`,
        p.instructions && `지시문:\n${p.instructions}`,
        p.trigger && `트리거 지시문:\n${p.trigger}`,
      ].filter(Boolean).join('\n\n'),
      resaveSettings: '‘{bot}’ 봇 설정을 이 Mac에서 확인하지 못해 읽기만 하는 안전 모드로 돌았어요. Mac에서 봇 설정을 한 번 다시 저장해 주세요.',
      resaveTrigger: '‘{bot}’ 봇의 트리거 지시문을 이 Mac에서 확인하지 못해 읽기만 하는 안전 모드로 돌았어요. Mac에서 그 트리거를 한 번 다시 저장해 주세요.',
      unsignedAsk: '‘{bot}’에게 온 요청이 내 기기에서 보낸 것인지 확인하지 못해 안전 모드로 돌았어요. 폰과 Mac의 Oh! About을 최신으로 업데이트해 주세요.',
      permissionWider: (p) => `‘${p.bot}’ 봇의 승인 방식이 다른 기기에서 ‘${p.to}’${roomJosa(p.to, '으로/로')} 넓어졌어요. 이 Mac에서는 지금까지 ‘${p.from}’${roomJosa(p.from, '이었/였')}어요. 이 권한으로 실행할까요? 허용하지 않으면 이번에는 ‘${p.from}’${roomJosa(p.from, '으로/로')} 실행해요.`,
      suggested: (p, h) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} 할 일을 찾아 제안 ${h.number(p.n)}개를 남겼어요.`,
      upkeepRestored: (p) => `‘${p.bot}’ 기억 정리가 ${p.files}${roomJosa(p.last, '을/를')} 고쳐 되돌렸어요.`,
      moreFiles: '…그 밖에 {n}개',
      gitConfig: '봇이 일하는 동안 ‘{repo}’의 설정이 바뀌었어요.',
      gitConfigMine: '봇이 일하는 동안 내 git 설정이 바뀌었어요.',
      pushForeign: '남의 글로 시작한 ‘{bot}’ 실행이 바꾼 파일 {n}개를 저장소에 올리고(브랜치 {branch}) PR을 만들려고 해요.',
      pushCi: (p) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} CI·빌드 스크립트·저장소 설정 파일을 바꿨어요. 저장소에 올리기 전에 확인해 주세요.`,
      pushCiFiles: (p) => `CI·빌드 스크립트·저장소 설정 파일이 바뀌었어요: ${p.files}${p.more ? ' 외' : ''}. 올리면 CI 가 저장소 비밀값과 함께 돌 수 있어요.`,
      pushOwn: (p, h) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} 만들지 않은 커밋 ${h.number(p.n)}개도 함께 올라가요.`,
      pushOwnUnsure: (p, h) => `누가 만들었는지 확인하지 못한 커밋 ${h.number(p.n)}개도 함께 올라가요.`, // 봇의 것인지 주인의 것인지 모르는 것이 있을 때 pushOwn 대신
      pushOwnUnseen: '그 커밋이 바꾼 파일을 모두 확인하지 못했어요. CI·빌드 스크립트가 들어 있을 수 있어요.',
      pushMoved: (p) => `암호화하던 파일이 삭제되고 암호화되지 않은 새 파일이 생겼어요: ${p.files}${p.more ? ' 외' : ''}. 올리면 내용이 그대로 보여요.`,
      pushUnsure: (p) => `암호화되지 않은 채 커밋됐을 수 있는 파일이 있어요: ${p.files}${p.more ? ' 외' : ''}. 올리면 내용이 그대로 보일 수 있어요.`,
      pushUnfiltered: (p) => `git 필터를 거쳤는지 확인하지 못한 파일이 있어요: ${p.files}${p.more ? ' 외' : ''}.`,
      pushBranchOnly: '허용하지 않으면 이 Mac의 브랜치에만 커밋해 둬요.',
      outboundAsk: (p) => `${p.what}에 ${problemNames(p.problems).join(', ')}${roomJosa(problemNames(p.problems).at(-1), '이/가')} 들어 있어요. 그래도 쓸까요?`,
      replyAsk: (p) => `${p.where}에 보낼 답에 ${problemNames(p.problems).join(', ')}${roomJosa(problemNames(p.problems).at(-1), '이/가')} 들어 있어요. 그래도 보낼까요?`,
      replyCheck: (p) => `${p.mixed ? '남의 글이 섞인 스레드에서 부른' : '남이 시작한'} 실행의 답을 ${p.where}에 보내기 전에 확인해요. 봇의 기억·지시문·읽을 폴더 내용이 들어 있지 않은지 봐 주세요(규칙·봇 설정에서 끌 수 있어요).`,
      that: {
        mail: '그 이메일',
        event: '그 일정',
      },
      mailSendAsk: (p) => `‘${p.bot}’${roomJosa(p.bot, '이/가')} ${p.where}에 답장을 보내려고 해요. 허용하면 방금 만든 초안을 보내요.`,
    },
  },
};
