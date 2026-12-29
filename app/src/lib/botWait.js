// 부른 봇의 주인 앱이 꺼져 있어 답을 기다리는 봇 번호(시험: test/finalMacFixes.test.mjs). 화면은 components/Message.jsx 의 BotWaitRow.
import { aiMentionStatus } from '../../electron/aiMentionText.mjs';

export function waitingBotIds(message, members) {
  if (!message || message.pending) return [];
  const states = message.meta?.aiMentionStates || {};
  return (message.meta?.aiMentions || []).filter((id) => {
    const state = states[id];
    const member = (members || []).find((x) => x.userId === id);
    return (state === 'pending' || state === 'working') && (!member || member.disabled || aiMentionStatus(member) === 'offline');
  });
}
