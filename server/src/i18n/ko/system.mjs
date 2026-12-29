// 채널 안내 줄(kind 'system') 문구(한국어). 사람이 있는 줄은 이름이 든 것(named)과 이름이 없는 것(plain)을 한 문장씩 둬요.
// 글을 고르는 규칙은 core/systemText.mjs 에 있어요.

import { josa } from '../../roomTerms.mjs';

// "(으)로": 받침이 없거나 ㄹ 받침이면 '로', 그 밖의 받침이면 '으로'. 한글로 끝나지 않으면 '(으)로'(서버가 저장하는 stageRoles.mjs 의 stageMovedText 와 같은 규칙).
const toward = (word) => (/[가-힣]$/.test(String(word || '').trim()) ? josa(word, '으로/로') : '(으)로');
// 서비스 봇 줄(roomTerms.mjs serviceBotNote 와 같은 글). 봇·주인 이름은 사용자 글이고, 이름이 없으면 '서비스 봇'.
const bot = (p) => String(p.bot || '').trim() || '서비스 봇';
const place = (p) => `서비스 봇 ‘${bot(p)}’${josa(bot(p), '을/를')} 넣었어요`;
const replace = (p) => `서비스 봇을 ‘${String(p.prev || '').trim() || '서비스 봇'}’에서 ‘${bot(p)}’${josa(bot(p), '으로/로')} 바꿨어요`;
const removeOwn = (p) => `서비스 봇 ‘${bot(p)}’${josa(bot(p), '을/를')} 뺐어요`;
const removeOf = (p) => `${p.owner}님의 ${removeOwn(p)}`;
const left = (p) => `${p.owner ? `${p.owner} 님이 나가서 ` : ''}서비스 봇 ‘${bot(p)}’도 빠졌어요`;
const named = (f) => (p) => `${p.name} 님이 ${f(p)}`;
// 떠난 단계의 담당자가 넘긴 사람과 다를 때만 뒤 문장이 붙어요(core/systemText.mjs).
const stage = (p) => `진행 단계를 ‘${p.label}’${toward(p.label)} 넘겼어요.${p.owner ? ` ‘${p.from}’ 단계의 담당자는 ${p.owner} 님이었어요.` : ''}`;
// 담당자를 맡은 줄: 고른 시작 방식과 앞 담당자(있었으면). 둘 다 없으면 서버가 저장하는 본문(stageRoles.mjs stageAcceptedText)과 같은 글이에요.
const accepted = (p) => `‘${p.label}’ 단계의 담당자를 맡았어요${p.mode === 'handoff' ? '(이어서 진행)' : p.mode === 'fresh' ? '(처음부터 시작)' : ''}.${p.previous ? ` 앞 담당자는 ${p.previous} 님이었어요.` : ''}`;

// 채널 봇 글(core/systemText.mjs roomBotParts): {bot} 관리자가 정한 봇 이름(비면 '채널 도우미'), {name} 들어온·나간·부른 사람 이름들, {text} 관리자가 쓴 문구(이름·채널을 채운 글).
// 문구를 열 수 없으면(text 가 빔) event 로 기본 문구를 그려요.
const roomBotName = (p) => String(p.bot || '').trim() || '채널 도우미';
const roomBotWho = (p) => String(p.name || '').trim() || '누군가';
const roomBotText = (p) => p.text || (p.event === 'join' ? `${roomBotWho(p)} 님, 환영해요!` : p.event === 'leave' ? `${roomBotWho(p)} 님이 나갔어요.` : '매크로 내용을 열 수 없어요.');

export default {
  memberJoin: { named: '{name} 님이 채널에 들어왔어요.', plain: '채널에 들어왔어요.' },
  memberLeave: { named: '{name} 님이 채널에서 나갔어요.', plain: '채널에서 나갔어요.' },
  // 채널 관리자가 내보냄: {name} 빠진 사람(줄의 글쓴이), {by} 내보낸 사람(meta.by, 모르면 빈 글)
  memberRemoved: {
    named: (p) => (p.by ? `${p.by} 님이 ${p.name} 님을 채널에서 내보냈어요.` : `${p.name} 님이 채널에서 내보내졌어요.`),
    plain: (p) => (p.by ? `${p.by} 님이 채널에서 내보냈어요.` : '채널에서 내보내졌어요.'),
  },
  aiGuide: {
    first: { named: '{name} 님이 이 채널의 봇 지침을 올렸어요.', plain: '이 채널의 봇 지침을 올렸어요.' },
    changed: { named: '{name} 님이 이 채널의 봇 지침을 바꿨어요.', plain: '이 채널의 봇 지침을 바꿨어요.' },
    cleared: { named: '{name} 님이 이 채널의 봇 지침을 삭제했어요.', plain: '이 채널의 봇 지침을 삭제했어요.' },
  },
  link: {
    put: { named: '{name} 님이 이 채널의 링크를 넣었어요.', plain: '이 채널의 링크를 넣었어요.' },
    changed: { named: '{name} 님이 이 채널의 링크를 바꿨어요.', plain: '이 채널의 링크를 바꿨어요.' },
    cleared: { named: '{name} 님이 이 채널의 링크를 삭제했어요.', plain: '이 채널의 링크를 삭제했어요.' },
  },
  flowOn: { named: '{name} 님이 할 일과 차례 알림을 켰어요.', plain: '할 일과 차례 알림을 켰어요.' },
  flowOff: { named: '{name} 님이 할 일과 차례 알림을 껐어요.', plain: '할 일과 차례 알림을 껐어요.' },
  direction: {
    proposed: { named: '{name} 님이 이 채널의 방향을 제안했어요.', plain: '이 채널의 방향을 제안했어요.' },
    changed: { named: '{name} 님이 이 채널의 방향을 수정했어요.', plain: '이 채널의 방향을 수정했어요.' },
    agreed: '이 채널의 방향이 합의됐어요.',
    see: '보기',
  },
  botChainOn: { named: '{name} 님이 봇끼리 서로 부르기를 켰어요.', plain: '봇끼리 서로 부르기를 켰어요.' },
  botChainOff: { named: '{name} 님이 봇끼리 서로 부르기를 껐어요.', plain: '봇끼리 서로 부르기를 껐어요.' },
  visibilityPublic: { named: '{name} 님이 이 채널을 공개로 바꿨어요.', plain: '이 채널을 공개로 바꿨어요.' },
  visibilityPrivate: { named: '{name} 님이 이 채널을 비공개로 바꿨어요.', plain: '이 채널을 비공개로 바꿨어요.' },
  // 이어서 바꾼 설정 줄을 한 줄로 묶은 글(app/src/lib/settingRuns.js). 누르면 하나씩 펼쳐요
  settingsRun: '{name} 님이 채널 설정 {n}개를 바꿨어요',
  historyOn: { named: '{name} 님이 새 구성원에게 이전 메시지 보이기를 켰어요.', plain: '새 구성원에게 이전 메시지 보이기를 켰어요.' },
  historyOff: { named: '{name} 님이 새 구성원에게 이전 메시지 보이기를 껐어요.', plain: '새 구성원에게 이전 메시지 보이기를 껐어요.' },
  questionContextOn: { named: '{name} 님이 질문 조사 때 최근 메시지 참고를 켰어요.', plain: '질문 조사 때 최근 메시지 참고를 켰어요.' },
  questionContextOff: { named: '{name} 님이 질문 조사 때 최근 메시지 참고를 껐어요.', plain: '질문 조사 때 최근 메시지 참고를 껐어요.' },
  questionContextAdmin: '앱 관리자가 막아 최근 메시지 참고가 꺼졌어요.',
  // {label}: 진행 단계 이름(사용자 글이라 그대로). 단계 이름 번역은 stageLabel 자리(core/systemText.mjs)에서 해요.
  stage: { named: (p) => `${p.name} 님이 ${stage(p)}`, plain: stage },
  // 지목받은 사람이 담당자 지정을 거절함. plain 은 서버가 저장하는 본문(stageRoles.mjs stageDeclinedText)과 같은 글이에요.
  stageAssign: {
    declined: { named: '{name} 님이 ‘{label}’ 단계의 담당자 지정을 거절했어요.', plain: '‘{label}’ 단계의 담당자 지정을 거절했어요.' },
    accepted: { named: (p) => `${p.name} 님이 ${accepted(p)}`, plain: accepted },
  },
  // 멈춘 사람의 이름은 글쓴이의 지금 이름이고(이름을 바꾸면 서버가 저장한 본문의 옛 이름과 다를 수 있어요), 서버가 남긴 본문과 글자 하나까지 같아요(되풀이 줄은 '님' 앞에 띄어쓰기가 없어요).
  botChainStop: { stop: '{name} 님이 봇끼리 대화를 멈췄어요.', repeat: '같은 내용이 되풀이되어 {name}님의 봇이 봇끼리 대화를 멈췄어요.' },
  serviceBot: {
    place: { named: named(place), plain: place },
    replace: { named: named(replace), plain: replace },
    removeOwn: { named: named(removeOwn), plain: removeOwn },
    removeOf: { named: named(removeOf), plain: removeOf },
    left: { named: left, plain: left }, // 이 줄은 나간 사람(주인) 이름이 이미 들어 있어 글쓴이 이름을 또 붙이지 않아요(예전에는 "다나 님이 모아 님이 나가서 …"처럼 두 번 나왔어요)
  },
  roomBot: {
    name: '채널 도우미',
    names: (p) => [].concat(p.names ?? []).join(', '),
    thisChannel: '이 채널',
    text: roomBotText,
    said: (p) => `${roomBotName(p)}: ${roomBotText(p)}`,
    macroBy: '{name}님의 /{macro}',
  },
  // 서버가 남긴 본문 그대로(어떤 줄인지 모르는 글). {text}는 저장된 본문이에요.
  unknown: { named: '{name} 님이 {text}' },
};
