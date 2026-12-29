// 새 글에 밀려 화면 밖으로 나간 게임이 내 차례일 때 입력칸 바로 위에 뜨는 한 줄. 카드가 보이면 줄은 사라져요. 두 앱의 대화 화면이 같이 써요.
// 게임 화면(Game.jsx)은 필요할 때 따로 받으므로, 대화 화면이 늘 쓰는 이 줄은 작은 파일로 떼어 뒀어요.
import React, { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { gameName, turnCards as cards, useMyTurnGames } from '../lib/games.js';
import { useT } from '../lib/i18n.jsx';
import { GameIcon } from './GameIcon.jsx';
import './gameTurnBar.css';

// cards: 게임 번호 → { title, roomId, spots: Map(카드 → 화면에 보이는지) }. 제목은 잠긴 글에서만 알 수 있어 카드가 사라진 뒤에도 남겨요.
const subs = new Set();
let version = 0;
const tell = () => { version++; for (const fn of subs) fn(); };
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const SETTLE_MS = 400;
const SEEN_RATIO = 0.35;
const SEEN_PX = 160; // 화면보다 긴 카드(마피아)는 몫이 작아도 이만큼 보이면 보이는 것으로 쳐요

/** 카드가 화면에 보이는지를 알려 둬요. 처음에는 보이는 것으로 쳐요(방을 열자마자 줄이 번쩍이지 않게). */
export function useTurnCard(ref, { id, roomId, title, on }) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!on || !el || typeof IntersectionObserver === 'undefined') return undefined;
    const row = cards.get(id) || { title: '', spots: new Map() };
    row.title = title;
    row.roomId = roomId;
    row.spots.set(el, true);
    cards.set(id, row);
    tell();
    const io = new IntersectionObserver((list) => {
      const e = list.at(-1);
      const seen = e.isIntersecting && (e.intersectionRatio >= SEEN_RATIO || e.intersectionRect.height >= SEEN_PX);
      if (row.spots.get(el) !== seen) { row.spots.set(el, seen); tell(); }
    }, { threshold: [0, 0.1, 0.2, SEEN_RATIO, 0.5, 0.75] });
    io.observe(el);
    return () => { io.disconnect(); row.spots.delete(el); tell(); };
  }, [id, roomId, title, on]); // eslint-disable-line react-hooks/exhaustive-deps
}

const isSeen = (id) => [...(cards.get(id)?.spots.values() || [])].some(Boolean);

/**
 * 입력칸 위 한 줄: 이 대화에서 내 차례인데 카드가 안 보이는 게임 가운데 가장 급한 하나 + 나머지 개수. 누르면 그 카드로 가요.
 * listed·listedAt·messages: lib/games.js myTurnGames. onGo(글 번호): 그 글로 옮기기(불러오지 않은 글이면 불러와서).
 */
export function GameTurnBar({ roomId, meId, listed, listedAt, messages, onGo }) {
  const { t } = useT();
  useSyncExternalStore(subscribe, () => version, () => version);
  // 방을 막 열었을 때는 카드가 자리를 잡을 때까지 잠깐 기다려요(카드가 보이는데 줄이 번쩍이지 않게)
  const [settled, setSettled] = useState(null);
  useEffect(() => { const timer = setTimeout(() => setSettled(roomId), SETTLE_MS); return () => clearTimeout(timer); }, [roomId]);
  const rows = useMyTurnGames(roomId, meId, { listed, listedAt, messages }).filter((g) => !isSeen(g.id));
  const first = settled === roomId ? rows[0] : null;
  return (
    <div role="status">
      {first && <button type="button" className="game-turn-bar" onClick={() => onGo(first.id)}>
        <GameIcon type={first.type} size={16} /><b>{t('games.gameUi.turnBar', { name: cards.get(first.id)?.title || gameName(first.type), more: rows.length - 1 })}</b><span>{t('games.gameUi.turnGo')}</span>
      </button>}
    </div>
  );
}
