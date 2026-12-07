import React from 'react';
import { Chip, EmptyState, Icon, LoadingText, Modal } from '../ui.jsx';
import { DECISION_KIND, shortWhen } from '../lib/format.js';
import { approvalSubject } from '../lib/aiParts.js';
import { turnKey, turnLists, waitingText } from '../lib/myTurn.js';
import { turnStageRow } from '../lib/flow.js';
import { DueChip } from '../components/Message.jsx';
import { lockedText } from '../lib/locked.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { gameName } from '../../core/games/index.mjs';
import { senderSubject } from '../../core/botName.mjs';

const KIND = {
  decision: { label: '판정 요청', icon: <Icon.Check size={14} /> },
  question: { label: '나에게 온 질문', icon: <Icon.Question size={14} /> },
  waiting: { label: '내가 한 질문', icon: <Icon.Clock size={14} /> },
  stage: { label: '내 차례가 된 단계', icon: <Icon.Layers size={14} /> },
  advance: { label: '넘길 차례가 된 단계', icon: <Icon.Layers size={14} /> },
  flow: { label: '확인할 봇 제안·결과', icon: <Icon.Layers size={14} /> },
  ai: { label: '작업 공간이 기다려요', icon: <Icon.Shield size={14} /> },
  remind: { label: '다시 알림', icon: <Icon.Clock size={14} /> },
  game: { label: '게임', icon: <Icon.Game size={14} /> },
};
// 작업 공간 줄의 제목(이 Mac 에만 있는 대기: 승인·선택·입력은 기한 없이 답할 때까지 남음). 주어는 요청한 쪽(에이전트 대화면 "Claude Code가", 대화방이면 "작업 공간이").
const AI_WAIT = { approval: '승인을 기다려요', choice: '묻고 있어요', form: '입력을 기다려요' };
const aiWaitTitle = (item) => (item.why === 'review' ? '공유하기 전에 확인할 봇의 답이 있어요' : `${approvalSubject(item.request || { roomId: item.roomId })} ${AI_WAIT[item.why] || AI_WAIT.approval}`);

// 알림 목록(components/AlertsList.jsx)의 한 줄에 쓰는 같은 자료: 아이콘 이름·색, 제목, 종류 이름, 어디·언제. 아래 TurnRow 와 같은 글을 골라요.
const KIND_ICON = { decision: 'Check', question: 'Question', waiting: 'Clock', stage: 'Layers', advance: 'Layers', flow: 'Layers', ai: 'Shield', remind: 'Clock', game: 'Game' };
const KIND_TONE = { decision: 'warn', question: 'accent', ai: 'warn', stage: 'warn', advance: 'warn' };
export function turnRowParts(item) {
  const kind = KIND[item.type]?.label || '';
  const at = item.createdAt || item.updatedAt;
  const where = [item.roomTitle, item.spaceName, at ? shortWhen(at) : ''].filter(Boolean).join(' · ');
  let title;
  if (item.type === 'ai') title = aiWaitTitle(item);
  else if (item.type === 'remind') title = plainPreview(item.title) || '(내용 없음)';
  else if (item.type === 'game') title = `${gameName(item.gameType)} · 내 차례예요`;
  else if (['stage', 'advance', 'flow'].includes(item.type)) title = turnStageRow(item, item.checks).title;
  else title = lockedText(item) || plainPreview(item.title) || '(내용 없음)';
  return { icon: KIND_ICON[item.type] || 'Bell', tone: KIND_TONE[item.type] || '', title, kind: item.outdatedQuestion ? '수정된 질문 재확인' : kind, where };
}

function TurnRow({ item, onOpen }) {
  const kind = KIND[item.type];
  if (item.type === 'ai' || item.type === 'remind') {
    const title = item.type === 'ai' ? aiWaitTitle(item) : plainPreview(item.title) || '(내용 없음)';
    const sub = item.type === 'ai' ? (item.n > 1 ? `${item.n}건` : '') : item.svcName ? `${item.svcName}의 메시지` : item.authorName ? `${item.authorName} 님의 메시지` : ''; // 서비스 봇 글은 봇 이름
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
            <span className="turn-title">{gameName(item.gameType)} · 내 차례예요</span>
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
          <span className="turn-title">{lockedText(item) || plainPreview(item.title) || '(내용 없음)'}</span>
          <span className="turn-sub">
            <span>{item.outdatedQuestion ? '수정된 질문 재확인' : kind.label}{item.type === 'decision' ? ` · ${DECISION_KIND[item.decisionKind] || DECISION_KIND.tech}` : item.needsDecision ? ' · 판정 필요' : ''}</span>
            {item.type !== 'waiting' && item.from && <span>{senderSubject(item.from, item.fromBot, item.fromSvc)} 물었어요.</span>}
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
export default function MyTurnDialog({ turn, flowChecks, rooms, local = null, loading, error = '', onRetry, onClose, onOpen }) {
  const { mine, waiting, waitingLabel } = turnLists(turn, flowChecks, rooms, null, local);
  // 한 번만 말해요: 처음 불러오는 동안은 표시 하나, 둘 다 비면 묶음 제목·0 배지 없이 빈 상태 하나만(원칙 1절).
  const first = loading && !turn;
  const failed = !!error && !turn;
  const empty = !mine.length && !waitingLabel && !turn?.waitingHasMore;
  return (
    <Modal title="내 차례" size="lg" onClose={onClose}>
      <div className="turn-list">
        {error && <p className="hint warn" role="alert">{error} <button type="button" className="link-btn" onClick={onRetry}>다시 시도</button></p>}
        {loading && turn && <p className="hint" role="status"><LoadingText text="최신 내용을 불러오는 중" /></p>}
        {empty ? (
          first ? <p className="section-empty" role="status"><LoadingText /></p>
            : !failed && <EmptyState icon={<Icon.CheckAll size={22} />} title="모두 처리했어요" />
        ) : (
          <>
            <h3 className="turn-head">내가 할 일 <Chip tone={mine.length ? 'accent' : undefined}>{mine.length}</Chip></h3>
            {mine.length === 0 && <p className="section-empty">{failed ? '불러오지 못했어요.' : '지금 판정하거나 답할 것이 없어요.'}</p>}
            <ul>{mine.map((x) => <TurnRow key={turnKey(x)} item={x} onOpen={onOpen} />)}</ul>
            <h3 className="turn-head">기다리는 중 {!first && <Chip title={waitingLabel || undefined}>{turn?.waitingHasMore ? `${waiting.length}+` : waiting.length}</Chip>}</h3>
            {turn?.waitingHasMore && <p className="section-empty">{turn.waiting.length}건까지 보여요.</p>}
            {!waitingLabel && <p className="section-empty">{first ? <LoadingText /> : failed ? '불러오지 못했어요.' : '답이나 판정을 기다리는 내 질문이 없어요.'}</p>}
            <ul>{waiting.map((x) => <TurnRow key={`w${x.messageId}`} item={x} onOpen={onOpen} />)}</ul>
          </>
        )}
      </div>
    </Modal>
  );
}
