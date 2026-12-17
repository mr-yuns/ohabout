// 게임 종류 아이콘(고르기 창·카드 머리·방 정보·제안 카드). 게임 화면(Game.jsx)은 필요할 때 따로 받아서, 아이콘만 쓰는 곳은 이 작은 파일을 가져와요.
import React from 'react';
import { Icon } from '../ui.jsx';
import { GAME_CATALOG } from '../../core/games/index.mjs';

// core/games/index.mjs 의 icon 이름 → 선 아이콘
const GAME_ICON = {
  wheel: Icon.Wheel, dice: Icon.Dice, ticket: Icon.Ticket, hand: Icon.Hand, ladder: Icon.Ladder, chain: Icon.Chain, choseong: Icon.Choseong,
  quiz: Icon.Quiz, twenty: Icon.Twenty, pinball: Icon.Pinball, omok: Icon.Omok, liar: Icon.Liar, mafia: Icon.Mafia,
};
export const GameIcon = ({ type, size = 14 }) => {
  const entry = GAME_CATALOG.find((e) => e.type === type);
  const Glyph = GAME_ICON[entry?.icon] || Icon.Game;
  return <Glyph size={size} />;
};
