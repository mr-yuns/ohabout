// 작업 공간 플랫폼 전환(docs/ACP.md "작업 공간 플랫폼 전환")의 화면 글. Mac(WorkspacePanel·WorkspaceParts)과 폰(WorkspaceScreen)이 같은 말·모양을 써요.
// 구분 줄은 작업 공간 기록(type 'session')에 남아 앱을 다시 켜도 그 자리에 보여요.
// 방 핵심(core)이라 플랫폼 표(electron/agentPlatforms.mjs)를 부르지 않고, 플랫폼 이름은 부르는 쪽이 넘겨요(platformName).
import { withJosa } from './botName.mjs';

export const SWITCH_TEXT = Object.freeze({
  pickLabel: '작업 공간 플랫폼',
  pickHelp: '작업 공간에서 일할 에이전트예요. 봇 플랫폼과 따로예요. 바꾸면 그사이 한 일을 새 플랫폼에 넘겨요.',
  busy: '작업이 끝난 뒤에 바꿀 수 있어요.',
  failed: '플랫폼을 바꾸지 못했어요. 작업 공간은 그대로예요.',
  notReady: (why) => `${String(why || '').trim()} 바꿀 수 없어요.`, // why: 준비 안 된 까닭(notReadyReason, "…해서"로 끝남)
  oldMac: 'Mac을 최신 버전으로 업데이트하면 폰에서도 바꿀 수 있어요.',
  elsewhere: '작업 공간이 다른 Mac에 열려 있어요. 그 Mac에서 바꾸거나, 이 Mac에서 작업 공간을 넘겨받은 뒤 바꿔 주세요.',
  changed: (name) => `${withJosa(name, '으로로')} 바꿨어요`,
  // 내 대화 차례에 넘길 그사이 한 일에 다른 사람의 글이 든 차례가 있을 때 뜨는 확인 카드(흐름 작업과 같은 카드)의 이름 줄
  cardTitle: '그사이 한 일(다른 사람의 글이 든 차례 포함)',
  cardCancelled: '확인 카드에서 실행하지 않기로 했어요. 다시 보내면 다시 물어요.',
});

/**
 * 구분 줄(순수): "Claude로 바꿨어요 · 그사이 한 일 3개를 넘겨요". 넘길 것이 없으면 앞부분만.
 * name: 새 플랫폼 이름(platformName(id)), count: 다음 차례에 넘길 그사이 한 일의 수
 */
export function switchLine({ name, count = 0 } = {}) {
  const head = SWITCH_TEXT.changed(String(name || ''));
  return Number.isSafeInteger(count) && count > 0 ? `${head} · 그사이 한 일 ${count}개를 넘겨요` : head;
}
