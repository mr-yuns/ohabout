import React, { useEffect, useRef, useState } from 'react';
import { ConsentDialog } from './BotConsent.jsx';
import { requireGrants } from '../lib/botConsent.js';
import { PressGuard } from '../lib/pressGuard.js';
import { useT } from '../lib/i18n.jsx';

const LOOK_MS = 500;
const TYPED_MS = 2000; // 글을 쓰는 동안은 띄우지 않아요
const keyOf = (g) => `${g.provider}/${g.roomId}`;
const samePlace = (list, g) => list.some((x) => keyOf(x) === keyOf(g));
const closed = new Set(); // 답하지 않고 닫은 것 `<로그인>|<물음>`. 다른 창이 떴다 닫히거나 연결이 끊겼다 이어져도 다시 뜨지 않게, 앱이 켜져 있는 동안 남겨요

/**
 * 켜져 있지만 보내기를 정한 적 없는 자동 실행(이 기능 전에 켠 것, 플랫폼이나 채널을 바꾼 것, 직접 시키는 일만 허용한 것): 봇에게 직접 시킬 때와 같은 창으로 물어요.
 * 무엇을 물을지와 거절하면 끄는 것은 electron/serviceBots/autoConsent.mjs. 다른 기기에서 답하면 창이 저절로 닫혀요.
 * 답하지 않고 닫으면 그대로 기다리고, 그 봇을 열거나 앱을 다시 열 때 다시 물어요. botId: 지금 보는 봇
 * open: 기다리는 줄의 [보기]로 다시 연 물음(정함 170)
 */
export default function AutoConsentAsk({ svc, rooms, botId = null, open = null, onOpened, onToast }) {
  const { t } = useT();
  const [cur, setCur] = useState(null);
  const done = useRef(new Set()); // 답한 것(목록에서 빠질 때까지)
  const live = useRef(true);
  const typed = useRef(0);
  const asks = svc.autoAsks;
  const shut = (g) => `${svc.scope}|${keyOf(g)}`;
  useEffect(() => {
    live.current = true;
    const key = () => { typed.current = Date.now(); }; // 물음이 오기 전부터 들어요
    window.addEventListener('keydown', key, true);
    return () => { live.current = false; window.removeEventListener('keydown', key, true); };
  }, []);
  useEffect(() => { for (const k of done.current) if (!asks.some((g) => keyOf(g) === k)) done.current.delete(k); }, [asks]);
  useEffect(() => { if (open) { closed.delete(shut(open)); setCur(open); onOpened(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { for (const g of asks) if (botId && g.botIds.includes(botId)) closed.delete(shut(g)); }, [botId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cur && !samePlace(asks, cur)) setCur(null); }, [asks, cur]);
  useEffect(() => {
    if (cur || !asks.length) return undefined;
    const timer = setInterval(() => {
      if (Date.now() - typed.current < TYPED_MS || document.querySelector('.overlay:not(.ghost), .menu:not(.ghost)')) return;
      const next = asks.find((g) => !done.current.has(keyOf(g)) && !closed.has(shut(g)));
      if (next) setCur(next);
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [asks, cur, botId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur) return null;
  const finish = async (choice) => {
    const { botIds, again, ...grant } = cur;
    if (choice === null) { closed.add(shut(cur)); setCur(null); return; }
    done.current.add(keyOf(cur));
    try {
      if (choice) await requireGrants(window.room.api, [grant], async () => choice, () => live.current);
      await window.room.svcBotsAutoAnswer(grant, !!choice);
      for (const id of botIds) void svc.loadBot(id);
    } catch {
      done.current.delete(keyOf(cur));
      onToast(t('composer.consent.failed'), null, 'error');
    }
    if (live.current) setCur(null);
  };
  return <PressGuard keys ids={keyOf(cur)}><ConsentDialog key={keyOf(cur)} grant={cur} again={cur.again} finish={finish} fallback={rooms} /></PressGuard>;
}
