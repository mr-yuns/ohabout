// 준비되기를 기다리는 보내기(Mac·폰 입력칸이 같이 씀, 규칙은 sendBlock.js heldSend).
// 아직 보낼 수 없을 때(파일을 올리는 중·메시지를 여는 중·끊김) 누른 보내기는 준비되면 한 번만 이어서 보냅니다.
// 그사이 글을 고치거나 답장 대상을 바꾸거나 보낼 수 없게 됐으면 그만둡니다(글은 입력칸에 그대로). 다른 대화로 옮기면 lib/heldAway.js(Mac)·roomDraft.js carry(폰)가 이어 갑니다.
// 끊긴 채 봇을 부른 글(받는 사람의 에이전트가 조사를 시작하는 질문도)과 아직 열리지 않은 대화에서 누른 보내기는 5분까지만, 봇을 부른 글은 연결돼 있어도 누른 때부터 30분까지만 기다립니다. 잠든 동안은 시계(setTimeout)가 멈추므로, 깨어나 다시 연결된 그 순간에도 실제 시각으로 다시 셉니다.
import { useEffect, useState } from 'react';
import { BOT_HELD_MAX_MS, BOT_OFFLINE_WAIT_MS, countSince, heldSend } from './sendBlock.js';

/** 질문 설정(받는 사람·판정·기한·종류·선택지·인용)의 열쇠: 기다리는 동안 하나라도 바뀌면 다른 보내기로 봐요. */
export const heldAskKey = ({ asking, targets = [], needsDecision = false, due = '', decisionKind = '', options = null, quotes = [] }) => (
  asking ? JSON.stringify([targets, needsDecision, due, decisionKind, options, quotes.map((q) => q.id)]) : '');

/**
 * @param {{ key: string, text: string, stopped: boolean, ready: boolean, connected: boolean, opening?: boolean, callsBot: () => boolean, send: () => void }} o
 *   key: 지금 입력칸(대화·답장 대상·질문), ready: 연결 말고 다른 준비가 됐는지, opening: 메시지가 아직 열리지 않았는지,
 *   callsBot: 이 글을 보내면 AI 가 일을 시작하는지(봇 부르기·질문)
 * @returns {[object|null, (bot?: boolean, since?: number, at?: number) => void]} [기다리는 보내기(없으면 null), 기다리게 하기(bot: 봇을 부르는 글인 것을 이미 알 때, since·at: 떠났다 돌아왔으면 시간을 세기 시작한 시각·처음 누른 시각)]
 */
export function useHeldSend({ key, text, stopped, ready, connected, opening = false, callsBot, send }) {
  const [held, setHeld] = useState(null); // { key, text, bot, at: 누른 시각, offAt: 시간을 세기 시작한 시각(세지 않는 때면 0) }
  const [, check] = useState(0);
  const counting = (bot) => opening || (!connected && bot);
  useEffect(() => {
    if (!held) return undefined;
    const now = Date.now();
    const bot = held.bot || callsBot();
    const next = heldSend(held, { key, text, stopped, ready: ready && connected, bot, now });
    if (next !== 'wait') {
      setHeld(null);
      if (next === 'send') send();
      return undefined;
    }
    const offAt = countSince(held.offAt, counting(bot), now);
    if (offAt !== held.offAt) { setHeld({ ...held, offAt }); return undefined; }
    const until = Math.min(offAt ? offAt + BOT_OFFLINE_WAIT_MS : Infinity, bot ? held.at + BOT_HELD_MAX_MS : Infinity);
    if (until === Infinity) return undefined;
    const timer = setTimeout(() => check((n) => n + 1), Math.max(0, until - now));
    return () => clearTimeout(timer);
  }); // 기다리는 동안만 일하므로 그릴 때마다 지금 값으로 다시 봅니다
  return [held, (bot = false, since = 0, at = Date.now()) => setHeld({ key, text, bot, at, offAt: countSince(since, counting(bot || callsBot())) })];
}
