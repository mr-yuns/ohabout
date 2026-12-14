import React from 'react';
import { Chip, EmptyState, Icon, LoadingText, Modal } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { DECISION_KIND, shortWhen } from '../lib/format.js';
import { approvalSubject } from '../lib/aiParts.js';
import { turnKey, turnLists, waitingText } from '../lib/myTurn.js';
import { turnStageRow } from '../lib/flow.js';
import { DueChip } from '../components/Message.jsx';
import { lockedText } from '../lib/locked.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { messageText } from '../../core/l10n.mjs';
import { gameName } from '../lib/gameNames.js';
import { senderSubject } from '../../core/botName.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

// 차례 줄의 글 제목: 앱이 올린 메모(번역 칸이 있음)는 보는 사람 언어로 첫 줄을, 그 밖은 잠긴 글의 첫 줄(item.title) 그대로.
const itemTitle = (item) => plainPreview(item.l10n ? messageText({ body: item.title, l10n: item.l10n }, tNow).split('\n')[0].slice(0, 80) : item.title);

const KIND = {
  decision: { icon: <Icon.Check size={14} /> },
  question: { icon: <Icon.Question size={14} /> },
  waiting: { icon: <Icon.Clock size={14} /> },
  stage: { icon: <Icon.Layers size={14} /> },
  advance: { icon: <Icon.Layers size={14} /> },
  flow: { icon: <Icon.Layers size={14} /> },
  ai: { icon: <Icon.Shield size={14} /> },
  remind: { icon: <Icon.Clock size={14} /> },
  game: { icon: <Icon.Game size={14} /> },
};
// 작업 공간 줄의 제목(이 Mac 에만 있는 대기: 승인·선택·입력은 기한 없이 답할 때까지 남음). 주어는 요청한 쪽(에이전트 대화면 "Claude Code가", 대화방이면 "작업 공간이").
const AI_WAIT = ['approval', 'choice', 'form'];
const kindLabel = (type) => (KIND[type] ? tNow(`chat.turn.kind.${type}`) : '');
const aiWaitTitle = (item) => (item.why === 'review' ? tNow('chat.turn.aiReview') : tNow(`chat.turn.aiWait${AI_WAIT.includes(item.why) ? { approval: 'Approval', choice: 'Choice', form: 'Form' }[item.why] : 'Approval'}`, { subject: approvalSubject(item.request || { roomId: item.roomId }) }));

// 알림 목록(components/AlertsList.jsx)의 한 줄에 쓰는 같은 자료: 아이콘 이름·색, 제목, 종류 이름, 어디·언제. 아래 TurnRow 와 같은 글을 골라요.
const KIND_ICON = { decision: 'Check', question: 'Question', waiting: 'Clock', stage: 'Layers', advance: 'Layers', flow: 'Layers', ai: 'Shield', remind: 'Clock', game: 'Game' };
const KIND_TONE = { decision: 'warn', question: 'accent', ai: 'warn', stage: 'warn', advance: 'warn' };
export function turnRowParts(item) {
  const kind = kindLabel(item.type);
  const at = item.createdAt || item.updatedAt;
  const where = [item.roomTitle, item.spaceName, at ? shortWhen(at) : ''].filter(Boolean).join(' · ');
  let title;
  if (item.type === 'ai') title = aiWaitTitle(item);
  else if (item.type === 'remind') title = itemTitle(item) || tNow('chat.turn.noContent');
  else if (item.type === 'game') title = tNow('chat.turn.gameTurn', { game: gameName(item.gameType) });
  else if (['stage', 'advance', 'flow'].includes(item.type)) title = turnStageRow(item, item.checks).title;
  else title = lockedText(item) || itemTitle(item) || tNow('chat.turn.noContent');
  return { icon: KIND_ICON[item.type] || 'Bell', tone: KIND_TONE[item.type] || '', title, kind: item.outdatedQuestion ? tNow('chat.turn.outdated') : kind, where };
}

function TurnRow({ item, onOpen }) {
  const { t } = useT();
  const kind = { ...KIND[item.type], label: kindLabel(item.type) };
  if (item.type === 'ai' || item.type === 'remind') {
    const title = item.type === 'ai' ? aiWaitTitle(item) : itemTitle(item) || tNow('chat.turn.noContent');
    const sub = item.type === 'ai' ? (item.n > 1 ? t('chat.turn.count', { n: item.n }) : '') : item.svcName ? t('chat.turn.svcMsg', { name: item.svcName }) : item.authorName ? t('chat.turn.userMsg', { name: item.authorName }) : ''; // 서비스 봇 글은 봇 이름
    return (
      <li>
        <button className="turn-row" onClick={() => onOpen(item)}>
          <span className={`turn-icon ${item.type}`} aria-hidden="true">{kind.icon}</span>
          <span className="turn-text">
            <span className="turn-title">{title}</span>
            <span className="turn-sub"><span>{kind.label}</span>{sub && <span>{sub}</span>}</span>
            <span className="turn-where">{item.roomTitle}{item.createdAt ? ` · ${shortWhen(item.createdAt)}` : ''}</span>
          </span>
        </button>
      </li>
    );
  }
  // 대화방 게임: 제목은 게임 이름(카드 제목은 잠긴 글이라 열면 보여요), 남은 시간은 카드에서 봐요.
  if (item.type === 'game') {
    return (
      <li>
        <button className="turn-row" onClick={() => onOpen(item)}>
          <span className="turn-icon game" aria-hidden="true">{kind.icon}</span>
          <span className="turn-text">
            <span className="turn-title">{t('chat.turn.gameTurn', { game: gameName(item.gameType) })}</span>
            <span className="turn-sub"><span>{kind.label}</span></span>
            <span className="turn-where">{item.roomTitle}{item.updatedAt ? ` · ${shortWhen(item.updatedAt)}` : ''}</span>
          </span>
        </button>
      </li>
    );
  }
  if (['stage', 'advance', 'flow'].includes(item.type)) {
    const row = turnStageRow(item, item.checks);
    return (
      <li>
        <button className="turn-row" onClick={() => onOpen(item)}>
          <span className={`turn-icon ${item.type}`} aria-hidden="true">{kind.icon}</span>
          <span className="turn-text">
            <span className="turn-title" title={row.title}>{row.title}</span>
            <span className="turn-sub"><span>{kind.label}</span>{row.sub && <span>{row.sub}</span>}</span>
            <span className="turn-where">{item.roomTitle}{item.spaceName ? ` · ${item.spaceName}` : ''}{item.updatedAt ? ` · ${shortWhen(item.updatedAt)}` : ''}</span>
          </span>
        </button>
      </li>
    );
  }
  return (
    <li>
      <button className="turn-row" onClick={() => onOpen(item)}>
        <span className={`turn-icon ${item.type}`} aria-hidden="true">{kind.icon}</span>
        <span className="turn-text">
          <span className="turn-title">{lockedText(item) || itemTitle(item) || tNow('chat.turn.noContent')}</span>
          <span className="turn-sub">
            <span>{item.outdatedQuestion ? t('chat.turn.outdated') : kind.label}{item.type === 'decision' ? ` · ${DECISION_KIND[item.decisionKind] || DECISION_KIND.tech}` : item.needsDecision ? ` · ${t('chat.turn.needsDecision')}` : ''}</span>
            {item.type !== 'waiting' && item.from && <span>{t('chat.turn.asked', { who: senderSubject(item.from, item.fromBot, item.fromSvc) })}</span>}
            {item.type === 'waiting' && <span>{waitingText(item)}</span>}
          </span>
          <span className="turn-where">{item.roomTitle}{item.spaceName ? ` · ${item.spaceName}` : ''} · {shortWhen(item.createdAt)}</span>
        </span>
        {item.dueAt && <DueChip dueAt={item.dueAt} />}
      </button>
    </li>
  );
}

// "내 차례": 내가 속한 모든 공간·방에서 내가 할 일(내 판정, 나에게 온 답 없는 질문)과 내가 기다리는 일(내가 한 질문)을 모아 봅니다.
// 기한이 있으면 임박한 것부터 보이고, 누르면 그 공간·방·글로 갑니다.
// local: 이 Mac 에만 있는 할 일(내 AI 가 기다리는 것, 시각이 된 다시 알림). lib/myTurn.js 의 localTurn 참고.
// only: 홈 숫자 카드에서 열면 카드와 같은 묶음만 먼저 보이고 창 제목 = 카드 이름이에요(MX-003, U-015). 아래 [내 차례 모두 보기]로 전부.
//   'asks'  '나에게 온 질문' = 판정·질문 · 'agent' '답을 기다리는 작업' = 승인·질문이 걸린 에이전트 작업(이 Mac 의 작업 줄)
const ASK_TYPES = ['decision', 'question'];
const ONLY = {
  asks: { pick: (x) => ASK_TYPES.includes(x.type), title: 'home.board.cardAsk', head: 'chat.turn.asksOnly' },
  agent: { pick: (x) => x.type === 'ai' && x.why !== 'review' && typeof x.roomId === 'string', title: 'home.board.cardWait', head: 'home.board.cardWait' },
};
export default function MyTurnDialog({ turn, flowChecks, rooms, local = null, loading, error = '', only = '', onRetry, onRefresh = null, onClose, onOpen }) {
  const { t } = useT();
  // 목록 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 다시 읽어요(U-013). 실패 줄은 당기기 표시가 그려요.
  const pull = usePullRefresh(onRefresh, { disabled: !onRefresh });
  const lists = turnLists(turn, flowChecks, rooms, null, local);
  const [all, setAll] = React.useState(!ONLY[only]);
  const filter = all ? null : ONLY[only];
  const asksOnly = !!filter; // 걸러 보는 중(기다리는 일 묶음은 숨김)
  const mine = filter ? lists.mine.filter(filter.pick) : lists.mine;
  const { waiting, waitingLabel } = lists;
  // 한 번만 말해요: 처음 불러오는 동안은 표시 하나, 둘 다 비면 묶음 제목·0 배지 없이 빈 상태 하나만(원칙 1절).
  const first = loading && !turn;
  const failed = !!error && !turn;
  const empty = !mine.length && !waitingLabel && !turn?.waitingHasMore;
  return (
    <Modal title={t(ONLY[only]?.title || 'chat.turn.title')} size="lg" onClose={onClose}>
      <div className="turn-list">
        {onRefresh && <PullRefresh pull={pull} />}
        {error && <p className="hint warn" role="alert">{error} <button type="button" className="link-btn" onClick={onRetry}>{t('common.retry')}</button></p>}
        {loading && turn && <p className="hint" role="status"><LoadingText text={t('chat.turn.refreshing')} /></p>}
        {empty ? (
          first ? <p className="section-empty" role="status"><LoadingText /></p>
            : !failed && <EmptyState icon={<Icon.CheckAll size={22} />} title={t('chat.turn.allDone')} />
        ) : (
          <>
            <h3 className="turn-head">{filter ? t(filter.head) : t('chat.turn.mine')} <Chip tone={mine.length ? 'accent' : undefined}>{mine.length}</Chip></h3>
            {mine.length === 0 && <p className="section-empty">{failed ? t('chat.turn.loadFail') : t('chat.turn.nothingMine')}</p>}
            <ul>{mine.map((x) => <TurnRow key={turnKey(x)} item={x} onOpen={onOpen} />)}</ul>
            {asksOnly && lists.mine.length > mine.length && <button type="button" className="btn sm text turn-all" onClick={() => setAll(true)}>{t('chat.turn.showAll', { n: lists.mine.length })}</button>}
            {!asksOnly && <><h3 className="turn-head">{t('chat.turn.waiting')} {!first && <Chip title={waitingLabel || undefined}>{turn?.waitingHasMore ? `${waiting.length}+` : waiting.length}</Chip>}</h3>
            {turn?.waitingHasMore && <p className="section-empty">{t('chat.turn.upTo', { n: turn.waiting.length })}</p>}
            {!waitingLabel && <p className="section-empty">{first ? <LoadingText /> : failed ? t('chat.turn.loadFail') : t('chat.turn.nothingWaiting')}</p>}
            <ul>{waiting.map((x) => <TurnRow key={`w${x.messageId}`} item={x} onOpen={onOpen} />)}</ul>
            </>}
          </>
        )}
      </div>
    </Modal>
  );
}
