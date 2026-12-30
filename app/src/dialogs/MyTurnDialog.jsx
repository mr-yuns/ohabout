import React from 'react';
import { Chip, EmptyState, FailRow, Icon, LoadFail, LoadingText, Modal } from '../ui.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { num, DECISION_KIND, shortWhen } from '../lib/format.js';
import { approvalRoomName, approvalSubject } from '../lib/aiParts.js';
import { turnKey, turnLists, waitingText } from '../lib/myTurn.js';
import { turnStageRow } from '../lib/flow.js';
import { sessionName } from '../lib/soloList.js';
import { DueChip } from '../components/Message.jsx';
import { lockedText } from '../lib/locked.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { messageText } from '../../core/l10n.mjs';
import { gameName } from '../lib/gameNames.js';
import { authorLabelOf, senderFrom, senderSubject } from '../../core/botName.mjs';
import { useBotAliases } from '../lib/useBotAliases.js';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

// 차례 줄의 글 제목: 앱이 올린 메모(번역 칸이 있음)는 보는 사람 언어로 첫 줄을, 그 밖은 잠긴 글의 첫 줄(item.title) 그대로.
const itemTitle = (item) => plainPreview(item.l10n ? messageText({ body: item.title, l10n: item.l10n }, tNow).split('\n')[0].slice(0, 80) : item.title);

// 작업 공간 줄의 제목(이 Mac 에만 있는 대기: 승인·선택·입력은 기한 없이 답할 때까지 남음). 주어는 요청한 쪽(에이전트 대화면 "Claude Code가", 대화방이면 "작업 공간이").
const AI_WAIT = ['approval', 'choice', 'form'];
const kindLabel = (type) => (KIND_ICON[type] ? tNow(`chat.turn.kind.${type}`) : '');
const aiWaitTitle = (item) => (item.why === 'review' ? tNow('chat.turn.aiReview') : tNow(`chat.turn.aiWait${AI_WAIT.includes(item.why) ? { approval: 'Approval', choice: 'Choice', form: 'Form' }[item.why] : 'Approval'}`, { subject: approvalSubject(item.request || { roomId: item.roomId }) }));

// 차례 줄 한 줄의 자료: 알림 판(components/AlertsList.jsx)과 내 차례 창(아래 TurnRow)이 같은 아이콘·색·글을 써요(DM-49·50).
// 내 에이전트가 기다리는 줄은 첫 줄이 작업·채널 이름이에요(여러 줄이 모두 "Claude Code가 승인을 기다려요"로 보이지 않게). kind: 무엇, more: 누가(창에서만), where: 어디·언제.
const KIND_ICON = { decision: 'Check', question: 'Question', waiting: 'Clock', stage: 'Layers', advance: 'Layers', flow: 'Layers', ai: 'Shield', remind: 'Clock', game: 'Game', term: 'Terminal', failed: 'Info', mention: 'At', view: 'PersonAdd' };
const KIND_TONE = { term: 'accent', failed: 'warn', mention: 'accent', view: 'accent', decision: 'warn', question: 'accent', ai: 'warn', stage: 'warn', advance: 'warn' };
export function turnRowParts(item) {
  const at = item.createdAt || item.updatedAt;
  if (item.type === 'ai') {
    const asks = ['choice', 'form'].includes(item.why); // 묻는 것은 파랑 물음표, 승인은 주황 방패
    return { icon: asks ? 'Question' : 'Shield', tone: asks ? 'accent' : 'warn', title: approvalRoomName(item.request) || approvalRoomName(item) || tNow('solo.agentTask'), kind: aiWaitTitle(item), more: [], where: [item.n > 1 ? tNow('chat.turn.count', { n: item.n }) : '', at ? shortWhen(at) : ''].filter(Boolean).join(' · ') };
  }
  const plain = { // 글이 아니라 자리를 가리키는 줄: [제목, 무엇]
    term: () => [item.title, tNow('solo.wait.form')],
    failed: () => [sessionName(item.row), tNow('home.board.needFailed')],
    mention: () => [item.roomTitle, tNow('home.board.mentions', { n: item.n })],
    view: () => [tNow('nav.viewRequests'), tNow('chat.turn.count', { n: item.n })],
  }[item.type]?.();
  if (plain) return { icon: KIND_ICON[item.type], tone: KIND_TONE[item.type], title: plain[0], kind: plain[1], more: [], where: at ? shortWhen(at) : '' };
  const where = [item.roomTitle, item.spaceName, at ? shortWhen(at) : ''].filter(Boolean).join(' · ');
  let title = lockedText(item) || itemTitle(item) || tNow('chat.turn.noContent'), kind = kindLabel(item.type), more = [];
  if (item.type === 'remind') {
    title = itemTitle(item) || tNow('chat.turn.noContent');
    more = [item.authorName ? tNow(item.authorIsAi ? 'chat.turn.svcMsg' : 'chat.turn.userMsg', { name: authorLabelOf(item, null, tNow) }) : '']; // 봇 글은 대화와 같은 봇 이름
  } else if (item.type === 'game') title = tNow('chat.turn.gameTurn', { game: gameName(item.gameType) }); // 게임 이름(카드 제목은 잠긴 글이라 열면 보여요), 남은 시간은 카드에서 봐요
  else if (['stage', 'advance', 'flow'].includes(item.type)) {
    const row = turnStageRow(item, item.checks);
    title = row.title;
    more = [row.sub];
  } else {
    if (item.outdatedQuestion) kind = tNow('chat.turn.outdated');
    more = [item.type === 'decision' ? DECISION_KIND[item.decisionKind] || DECISION_KIND.tech : item.needsDecision ? tNow('chat.turn.needsDecision') : '',
      item.type === 'waiting' ? waitingText(item) : item.from ? tNow('chat.turn.asked', { who: senderSubject(item.from, item.fromBot, item.fromSvc), name: senderFrom(item, tNow), bot: !!item.fromBot, svc: !!item.fromSvc }) : ''];
  }
  return { icon: KIND_ICON[item.type] || 'Bell', tone: KIND_TONE[item.type] || '', title, kind, more: more.filter(Boolean), where };
}

function TurnRow({ item, onOpen }) {
  const p = turnRowParts(item);
  const Glyph = Icon[p.icon] || Icon.Bell;
  return (
    <li>
      <button className="turn-row" onClick={() => onOpen(item)}>
        <span className={`turn-icon${p.tone ? ` ${p.tone}` : ''}`} aria-hidden="true"><Glyph size={14} /></span>
        <span className="turn-text">
          <span className="turn-title" title={p.title}>{p.title}</span>
          <span className="turn-sub dots-wrap">{[p.kind, ...p.more, p.where].filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}</span>
        </span>
        {item.dueAt && <DueChip dueAt={item.dueAt} brief />}
      </button>
    </li>
  );
}

// "내 차례": 내가 속한 모든 공간·방에서 내가 할 일(내 판정, 나에게 온 답 없는 질문)과 내가 기다리는 일(내가 한 질문)을 모아 봅니다.
// 기한이 있으면 임박한 것부터 보이고, 누르면 그 공간·방·글로 갑니다.
// local: 이 Mac 에만 있는 할 일(내 AI 가 기다리는 것, 시각이 된 다시 알림). lib/myTurn.js 의 localTurn 참고.
export default function MyTurnDialog({ turn, flowChecks, rooms, local = null, loading, error = '', onRetry, onRefresh = null, onClose, onOpen }) {
  const { t } = useT();
  // 목록 맨 위에서 더 당기면(트랙패드·휠·F5·⌘R) 다시 읽어요(U-013). 실패는 짧은 알림 줄이 알려요.
  const pull = usePullRefresh(onRefresh, { disabled: !onRefresh });
  const lists = turnLists(turn, flowChecks, rooms, null, local);
  const { mine, waiting, waitingLabel } = lists;
  const aliasOf = useBotAliases(mine.filter((x) => x.type === 'remind'), (id, owners) => window.room.botAliases(id, owners)); // 다시 알림의 글은 이 Mac 의 색인에서 와 별칭이 없어요
  // 한 번만 말해요: 처음 불러오는 동안은 표시 하나, 둘 다 비면 묶음 제목·0 배지 없이 빈 상태 하나만(원칙 1절).
  const failed = !!error && !turn;
  const first = loading && !turn && !failed;
  const empty = !mine.length && !waitingLabel && !turn?.waitingHasMore;
  return (
    <Modal title={t('chat.turn.title')} size="lg" onClose={onClose}>
      <div className="turn-list">
        {onRefresh && <PullRefresh pull={pull} />}
        {loading && turn && !error && <p className="hint" role="status"><LoadingText text={t('chat.turn.refreshing')} /></p>}
        {empty ? (
          first ? <p className="section-empty" role="status"><LoadingText /></p>
            : failed ? <LoadFail onRetry={onRetry} /> : <EmptyState icon={<Icon.CheckAll size={22} />} title={t('chat.turn.allDone')} />
        ) : (
          <>
            <h3 className="turn-head">{t('chat.turn.mine')} <Chip tone={mine.length ? 'accent' : undefined}>{num(mine.length)}</Chip></h3>
            {mine.length === 0 && !failed && <p className="section-empty">{t('chat.turn.nothingMine')}</p>}
            <ul>{mine.map((x) => <TurnRow key={turnKey(x)} item={x.type === 'remind' ? { ...x, authorBotAlias: aliasOf(x) } : x} onOpen={onOpen} />)}</ul>
            <h3 className="turn-head">{t('chat.turn.waiting')} {!first && <Chip title={waitingLabel || undefined}>{turn?.waitingHasMore ? `${num(waiting.length)}+` : num(waiting.length)}</Chip>}</h3>
            {turn?.waitingHasMore && <p className="section-empty">{t('chat.turn.upTo', { n: turn.waiting.length })}</p>}
            {!waitingLabel && !failed && <p className="section-empty">{first ? <LoadingText /> : t('chat.turn.nothingWaiting')}</p>}
            <ul>{waiting.map((x) => <TurnRow key={`w${x.messageId}`} item={x} onOpen={onOpen} />)}</ul>
          </>
        )}
        {/* 보일 것이 하나도 없으면 가운데 한 번만, 받아 둔 목록이 있으면 그 아래에 한 줄 */}
        {error && !(failed && empty) && <FailRow later={!!turn} onRetry={onRetry} />}
      </div>
    </Modal>
  );
}
