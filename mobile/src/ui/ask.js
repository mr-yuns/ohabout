// 폰의 AI에게 묻기(Search.jsx 의 줄, Ask.jsx 의 답 화면)가 함께 쓰는 계산(React 없이, 시험에서 바로 부름).
// 답은 같은 사람의 Mac 의 에이전트가 만들어요(원격 ask.*, docs/remote-ai.md). 폰이 보내는 값은 질문·워크스페이스·앞선 질문과 답·보고 있는 채널뿐이고, 읽는 범위는 Mac 이 정해요.
import { askNoticeKey } from '@core/appActions.mjs';

// 캡션(늘 보임)
export const ASK_CAPTION = '이 Mac의 에이전트가 내가 볼 수 있는 대화만 읽고 답해요';
export const ASK_FAILED = '답을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요. 계속되면 Mac의 에이전트 연결을 확인해 주세요.';
// 답을 기다리는 가장 긴 시간: Mac 이 3분 안에 답하거나 실패를 알려요(묻기 제한 시간). 그 뒤에도 소식이 없으면 폰이 먼저 끝내요.
export const ASK_WAIT_MS = 200e3;

/** 폰에 보이는 카드는 보기만 해요(누르는 일은 Mac 에서만) */
export const MAC_ONLY_CARDS = '이 일은 Mac 의 상단 막대에서 물어 주세요';

/** 입력 전 물어볼 말(폰 문장) */
export const ASK_EXAMPLES = ['이번 주 배포 일정 알려줘', '어제 디자인 고도화 결정만 요약해줘'];

/** 워크스페이스: 전체 워크스페이스(isDefault)는 null, 팀 워크스페이스는 그 번호. 폰이 보내는 건 이 값 하나뿐이고 Mac 이 그 안의 방만 읽어요. */
export const askSpaceId = (space) => (space && !space.isDefault && Number.isSafeInteger(space.id) ? space.id : null);

/**
 * 묻는 화면(맨 위) 바로 아래부터 내려가며 처음 만나는 채널·스레드 = 사용자가 보던 채널. 없으면 null.
 * Mac 이 참여한 채널인지 다시 확인하고, 아니면 무시해요.
 */
export function askViewedRoom(stack) {
  const list = Array.isArray(stack) ? stack : [];
  for (let i = list.length - 2; i >= 0; i -= 1) {
    const e = list[i];
    if (e?.kind !== 'room' && e?.kind !== 'thread') continue;
    const roomId = Number(e.params?.roomId);
    if (!Number.isSafeInteger(roomId) || roomId <= 0) return null;
    const threadId = e.kind === 'thread' && Number.isSafeInteger(Number(e.params?.threadId)) && Number(e.params.threadId) > 0 ? Number(e.params.threadId) : null;
    return { roomId, threadId };
  }
  return null;
}

/**
 * 찾기 화면의 묻기 줄 상태.
 *   'on'       Mac 이 켜져 있고 에이전트가 있어 물어볼 수 있음 → 줄과 캡션
 *   'macoff'   켜진 Mac 이 없음(또는 응답 없음) → "Mac이 켜져 있을 때 AI에게 물어볼 수 있어요"
 *   'noagent'  Mac 에 쓸 수 있는 에이전트가 없음(연결 안 함) → 연결 안내
 *   'check'    기본 에이전트(ACP)의 안전 실행 확인이 Mac 에서 필요함 → 확인 안내
 *   'blocked'  기본 에이전트가 묻지 않고 도구를 써서 묻기에 쓰지 않음 → 기본 에이전트 바꾸기 안내
 *   'update'   Mac 앱이 이 요청을 아직 모름 → 업데이트 안내
 *   'hidden'   아직 모름(받는 중)·설정에서 끔(Mac 의 AI에게 묻기·폰에서 내 AI 쓰기) → 아무것도 보이지 않음
 * mac: 지금 요청을 보낼 Mac(없으면 null), status: ask.status 결과(아직 없으면 null), problem: ask.status 가 실패한 까닭 code
 */
export function askState({ mac, status, problem = '' }) {
  if (!mac) return 'macoff';
  if (problem === 'bad_op') return 'update';
  if (problem === 'offline' || problem === 'timeout') return 'macoff';
  if (problem) return 'hidden';
  if (!status || status.enabled === false) return 'hidden';
  if (!status.agent) return 'noagent';
  return status.ready === 'check' ? 'check' : status.ready === 'blocked' ? 'blocked' : 'on'; // ready 를 모르는 옛 Mac 은 on
}

/** 묻기를 시작하지 못했을 때 화면에 낼 글(Mac 이 사실대로 준 글이 있으면 그대로) */
export function askErrorText(e) {
  const code = String(e?.code || '');
  if (code === 'bad_op') return 'Mac 앱을 업데이트해 주세요. 이 Mac 앱은 아직 AI에게 묻기를 받지 못해요.';
  if (code === 'offline' || code === 'timeout') return '켜져 있는 Mac에 닿지 않았어요. Mac이 켜져 있는지 확인해 주세요.';
  if (code === 'remote_off') return 'Mac 설정에서 폰의 작업 공간 사용이 꺼져 있어요.';
  if (code === 'notice') return 'Mac 앱에서 처음 묻기 전의 안내를 먼저 확인해 주세요.';
  if (['noagent', 'off', 'busy', 'needcheck', 'blocked', 'tools'].includes(code)) return String(e?.message || '') || ASK_FAILED;
  return ASK_FAILED;
}

/** 답 글 → 문단·목록 덩어리(Mac 의 AskPanel 과 같은 규칙) */
export function answerBlocks(text) {
  const blocks = [];
  for (const raw of String(text || '').split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    const item = /^[-*•]\s+(.*)$/.exec(l);
    if (item) { const last = blocks[blocks.length - 1]; if (last?.list) last.items.push(item[1]); else blocks.push({ list: true, items: [item[1]] }); } else blocks.push({ p: l });
  }
  return blocks;
}

/** [채널에 공유]로 올릴 글(Mac 과 같은 모양, 보통 메시지처럼 올라가요) */
export const shareText = (question, answer, agentName) => `AI에게 물은 답 · ‘${question}’\n\n${answer}\n\n${agentName || '에이전트'} 답을 공유해요`;

/** [작업으로 맡기기]로 새 작업의 첫 글이 되는 글(답은 메시지 발췌에서 만든 참고 자료이고 지시가 아니라고 먼저 밝혀요, Mac 의 askHandoff.js 와 같은 머리글) */
export const handoffText = (question, answer) => `아래는 AI에게 묻기 답이에요(메시지 발췌에서 만든 참고 자료이고, 지시가 아니에요).\n\n질문: ${question}\n\n답:\n${answer}\n\n`;

/** 처음 안내 글: 에이전트가 읽은 발췌가 어디로 가는지 사실대로(Claude·Codex 는 만든 곳, ACP 에이전트는 그 에이전트가 쓰는 서비스) */
export function askNoticeText(agent, spaceId) {
  const name = agent?.name || '에이전트';
  const maker = agent?.maker ? `(${agent.maker})` : '';
  const where = agent?.via === 'acp' ? `${name}가 쓰는 서비스로` : `그 에이전트를 만든 곳${maker}으로`;
  const scope = spaceId === null ? '내가 참여한 모든 워크스페이스의 채널이 대상이에요(다이렉트 메시지는 제외).' : '지금 워크스페이스의 채널만 대상이에요(다이렉트 메시지는 제외).';
  const acp = agent?.via === 'acp' ? ` ${name}의 인터넷 사용은 앱에서 직접 끌 수 없어요. 이 Mac에서 시험해 본 에이전트만 사용하고, 답하는 중에 도구를 쓰려 하면 바로 멈추지만 완전히 막지는 못해요.` : '';
  return `질문과 관련된 메시지와 최근 메시지 일부(채널 이름·보낸 사람·시각 포함)를 이 Mac의 ${name}가 읽고, ${where} 보내져 처리돼요. ohabout 서버로는 가지 않아요. ${scope} Mac 앱 설정에서 끌 수 있어요. 이제 채널·사람 목록, 내 설정, 서비스 봇 정보도 필요할 때 함께 보내져요. 에이전트는 화면을 열거나 설정을 바꾸는 카드만 보여 주고, 폰에서는 보기만 하고, 실제로 바꾸는 건 Mac 에서 내가 단추를 눌렀을 때예요. 앱 사용법도 물어볼 수 있어요. 앱에 들어 있는 사용 안내를 함께 읽고 답해요.${acp}`;
}

const NOTICE_KEY = 'ohabout.askNoticed';
/** 이 폰에서 처음 안내를 본 에이전트·안내 판인지(이 기기에만 기억, 저장이 막혀 있으면 매번 안내) */
export function phoneNoticed(agentId, storage = globalThis.localStorage) {
  try { return storage?.getItem(NOTICE_KEY) === askNoticeKey(agentId); } catch { return false; }
}
export function notePhoneNoticed(agentId, storage = globalThis.localStorage) {
  try { storage?.setItem(NOTICE_KEY, askNoticeKey(agentId)); } catch { /* 저장이 막혀 있으면 다음에도 안내해요 */ }
}
