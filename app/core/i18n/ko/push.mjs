// push (ko). 폰 알림(푸시)에 보이는 본문 문구와 메일 알림이 아닌 알림 기본 문구예요. 서버가 받는 사람의 언어로 만들어 보내요.
// 값 p 는 알림 자료(보낸 사람 from·봇이면 fromBot·서비스 봇이면 fromSvc …)예요. 조사는 원래 서버가 쓰던 방식 그대로예요.
import { josa } from '../../roomTerms.mjs';

// 알림 문구의 주어: 봇이면 이름 끝 받침에 맞춰 "이·가"(도우미가·○○님의 봇이), 사람이면 "○○ 님이"
// 서비스 봇 글이면(fromSvc) "서비스 봇 ‘CI 지킴이’가"
const subject = (p) => {
  if (!p.fromBot) return `${p.from} 님이`;
  const w = String(p.from || ''); const c = w.charCodeAt(w.length - 1) - 0xac00;
  const josaOf = c >= 0 && c <= 11171 && c % 28 ? '이' : '가';
  return p.fromSvc ? `서비스 봇 ‘${w}’${josaOf}` : w + josaOf;
};
const botOf = (p) => p.botName || '서비스 봇';

export default {
  fallback: '새 알림이 있어요',
  // iOS 알림 확장이 실행되지 못할 때 OS 가 그대로 보여 주는 문구(대화·보낸 사람 이름을 넣지 않아요)
  hidden: '새 알림이 있어요.',
  // 별칭 없는 사람의 봇 이름(서버가 보낸 사람 name 을 botOwner 로 실어 줘요)
  botOf: '{name}님의 봇',
  botNameless: '알 수 없음님의 봇',
  chat: (p) => `${subject(p)} 메시지를 보냈어요`,
  mention: (p) => `${subject(p)} 나를 멘션했어요`,
  reply: (p) => `${subject(p)} 내 메시지에 답장했어요`,
  thread: (p) => `${subject(p)} 답글을 남겼어요`,
  question: (p) => `${subject(p)} 질문했어요`,
  decision_request: '판정 요청이 왔어요',
  answer: (p) => (p.fromBot ? `${subject(p)} 내 질문에 답했어요` : '내 질문에 답이 왔어요'),
  decision: (p) => (p.outcome === 'chosen' ? `${p.from} 님이 골랐어요` : p.outcome === 'reject' ? `${p.from} 님이 반려했어요` : p.outcome === 'conditional' ? `${p.from} 님이 조건부로 확정했어요` : `${p.from} 님이 확정했어요`),
  due: (p) => (p.phase === 'over' ? '판정 기한이 지났어요' : '판정 기한이 하루 남았어요'),
  turn: '내 차례가 됐어요',
  // gameName: 서버가 종류(gameType)로 찾은 게임 이름
  game_turn: (p) => `${p.gameName}에서 내 차례예요`,
  flow_start: '할 일이 왔어요',
  bot_handoff: '봇이 작업 공간으로 넘길지 물어요',
  assign: (p) => `${p.from} 님이 할 일을 맡겼어요`,
  returned: (p) => `${p.from} 님이 할 일을 돌려보냈어요`,
  // 단계 담당자로 지목받음: 단계 이름은 서버가 받는 사람의 언어로 그려 넣어요(기본 단계)
  stage_nominated: (p) => `${p.from} 님이 ${p.stageLabel ? `‘${p.stageLabel}’ 단계를` : '단계를'} 맡아 달라고 요청했어요`,
  invited: (p) => `${p.from} 님이 채널에 초대했어요`,
  space_added: (p) => `${p.from} 님이 워크스페이스에 추가했어요`,
  joined: (p) => `${p.name} 님이 가입했어요`,
  pending: (p) => `${p.name} 님이 가입을 신청했어요`,
  org_pending: '회사 가입 신청이 왔어요',
  // 새 기기 로그인 요청(비밀번호 재설정). 새 기기가 댄 이름은 믿을 수 없어 싣지 않아요.
  device_request: '새 기기에서 로그인하려고 해요. 내가 한 일이 아니면 거절해 주세요',
  // 로그인이 끊기기 직전에 본인의 폰에 한 번(비밀번호 재설정, 관리자의 임시 비밀번호)
  signed_out: '비밀번호를 새로 정해 로그아웃됐어요. 본인이 아니면 이메일 계정부터 확인해 주세요',
  temp_password: '관리자가 임시 비밀번호를 만들어 로그아웃됐어요. 부탁한 적이 없으면 운영자에게 알려 주세요',
  feedback: (p) => `${p.from} 님이 의견을 보냈어요`,
  // 서비스 봇: 남이 내 봇을 뺌(제목은 채널)
  svc_bot_removed: (p) => { const n = botOf(p); return `${p.from} 님이 서비스 봇 ‘${n}’${josa(n, '을/를')} 뺐어요`; },
  // 여기부터 셋은 제목이 봇 이름이라 상태만: 확인을 기다림, Mac 이 꺼져 있어 기다리던 요청이 만료됨, 되풀이의 시각을 읽을 수 없음
  svc_needs_owner: '확인을 기다려요',
  svc_run_expired: 'Mac이 꺼져 있어 요청한 일을 하지 못했어요',
  svc_schedule_broken: '되풀이 하나를 멈췄어요. 저장된 시각을 읽을 수 없어요',
  // 목록 밖 외부 요청·고리 한도 멈춤: 누가 어디서 불렀는지만(요청 내용은 봉해 둠)
  svc_ext_ask: (p) => {
    const n = botOf(p);
    if (p.reason === 'batch') return `서비스 봇 ‘${n}’에 확인할 요청이 ${Number(p.count) || 1}개 더 왔어요`;
    return p.reason === 'loop' ? `서비스 봇 ‘${n}’${josa(n, '이/가')} 같은 곳에서 너무 자주 불려 멈췄어요. 이어 갈지 확인해 주세요` : `${p.who || '외부 사람'} 님이 ${p.provider || '외부'}${p.where ? ` ${p.where}` : ''}에서 ‘${n}’${josa(n, '을/를')} 불렀어요`;
  },
  // 외부 계정 잇기를 다른 Oh! About 계정이 로그인으로 가져감
  svc_identity_moved: (p) => `${p.provider || '외부'} 계정${p.label ? ` ${p.label}` : ''}의 연결이 다른 Oh! About 계정으로 옮겨졌어요. 내가 한 일이 아니면 설정 › 연결한 서비스에서 확인해 주세요`,
  // 내 에이전트 세션(Mac 이 알림): 제목은 세션 제목만(Mac 이 보낸 값, 한 줄 80자, 서버는 저장·기록하지 않음, 2026-12-21 플랫폼 이름 뺌), 본문은 상태만(대화 내용은 싣지 않음)
  // 에이전트 알림 제목: 세션 제목이 없을 때
  agent_untitled: '에이전트 작업',
  agent_done: (p) => (p.state === 'failed' ? '작업을 끝내지 못했어요' : p.state === 'limit' ? '사용 한도에 걸려 멈췄어요' : p.state === 'skipped' ? '이번 되풀이를 건너뛰었어요' : '작업이 끝났어요'),
  agent_needs_you: (p) => (p.need === 'question' ? '답을 기다려요' : p.need === 'plan' ? '계획 확인을 기다려요' : '승인을 기다려요'),
  // 설정 › 폰 알림의 [시험 알림](이 폰에만)
  test: '알림이 잘 와요.',
};
