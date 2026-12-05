// 폰의 서비스 봇 화면(서비스 봇 설계안 7.8, 목업 30~36·94).
//   · 에이전트 탭 머리의 나눔 칩 [작업 · 서비스 봇] → 서비스 봇 칸: 모든 봇의 "내 확인 필요" 한 목록(질문 한 줄 + 단추) → 진행 중 → 곧 실행 → [내 봇 N개 ›]
//   · 봇 목록 → 봇 자세히(한 장): 확인 필요 · 진행 중·기다리는 중 · 트리거([켜기]/[멈춤]) · 둘러보기·기억 정리(보기만 + 기억 정리 [되돌리기], PR 13) · 최근 실행(눌러 읽기만) · 둔 곳([빼기]·[두기]) · [멈춤]
//   · 채널 글: 봇 이름 + "서비스 봇" + 주인, 진행 카드(승인 단추는 주인에게만), 방 정보의 서비스 봇 줄
// 폰에서 하지 않음(결정 7): 만들기, 대화로 설정, 트리거 고치기·지시문, 연결, 기억, 권한 방식, [지금 실행]. 그런 일은 "Mac에서 해요" 한 줄로 알려요.
// 두기·빼기는 서버 배치 줄 하나만 넣고 지워요(봇은 계정이 아니라 열쇠 건네기가 없음, 설계안 2.3 가·결정 4).
import React, { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { HOME_SVC_KINDS, SERVICE_BOT, agoText, cardOf, chipOf, homeSvcGroups, homeSvcItems, svcMentionRole, took, triggerSummary, triggerTitle } from '@app/lib/serviceBots.js';
import { aiLabelOf, clock, dateText, initial } from '@app/lib/format.js';
import { EXT_ACT_DONE, EXT_ACT_LOOP, connStatusOf, extAskTitle, failText } from '@core/serviceBotText.mjs';
import { josa, roomKind, thisRoom } from '@core/roomTerms.mjs';
import { requestByLabel } from '@core/botName.mjs';
import { Busy, Empty, Header, Icon, RoomContext, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { roomsInSpace } from './workspace.js';
import {
  RUN_LOG_NONE, RUN_LOG_OFFLINE, RoomSvc, revertUpkeepOnMac, askKind, askQuestion, askWhere, botChip, botNameOf, endedRuns, liveRuns, loadRunLog, missedOf, needCount, nextOf, placeChoices, placeName, placeNote, runStateText, runTitle, svcApprovals, svcStore, upcoming,
} from './serviceBots.js';
import { autoScheduleText, autoTrigger, openSuggestions, plainTriggers, upkeepLine, upkeepRevertible } from '@core/serviceBotAuto.mjs';
import './serviceBots.css';

/** 내 서비스 봇 자료(로그인마다 하나, serviceBots.js SvcStore) */
export function useSvc(room) {
  const store = svcStore(room);
  const s = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return { ...s, store };
}

function SvcRefreshError({ svc }) {
  const problem = svc.error || svc.extError;
  if (!problem) return null;
  return (
    <div className="inline-error" role="alert">
      <span>{problem}</span>
      <Busy className="btn small" onClick={() => svc.error ? svc.store.load() : svc.store.loadExtAsks()}>다시 시도</Busy>
    </div>
  );
}

/** 봇 얼굴: 둥근 네모 + 첫 글자 + 오른쪽 아래 번개(Mac SvcAvatar 와 같은 모양) */
export function SvcFace({ bot, size = 40 }) {
  const tone = (Number(bot?.id) || 0) % 6;
  return (
    <span className={`svc-face t${tone}`} style={{ '--sz': `${size}px` }} aria-hidden="true">
      {initial(bot?.name || bot?.botName || '봇')}
      <i className="svc-face-bolt"><Icon.Bolt size={Math.max(9, Math.round(size * 0.28))} /></i>
    </span>
  );
}

// ---------- 에이전트 탭의 나눔 칩

/** [작업 · 서비스 봇 n](목업 30): 서비스 봇 쪽 숫자는 내 확인 필요 수(주황) */
export function AgentSeg({ value, onChange, count = 0 }) {
  const items = [{ id: 'tasks', label: '작업' }, { id: 'svc', label: SERVICE_BOT }];
  return (
    <div className="seg seg-n svc-seg" role="tablist" aria-label="에이전트 보기" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''}
          aria-label={it.id === 'svc' && count ? `${it.label}, 확인 필요 ${count}개` : it.label}
          onClick={() => { if (value !== it.id) { haptic('select'); onChange(it.id); } }}>
          <span>{it.label}</span>{it.id === 'svc' && count ? <b className="svc-seg-n" aria-hidden="true">{count > 99 ? '99+' : count}</b> : null}
        </button>
      ))}
    </div>
  );
}

// ---------- 확인 카드

/**
 * "내 확인 필요" 카드 하나(목업 31): 봇 얼굴 · 이름 · 종류 / 질문 한 줄 / 어디서 / [거절] [허용].
 * 줄을 누르면 승인 시트(이유·내용 전문). 폰에서 답할 수 없는 요청(긴 내용·폰 승인 꺼짐)은 단추 대신 "Mac에서 답해 주세요".
 */
export function AskCard({ a, where = '', showBot = true }) {
  const approvals = useContext(ApprovalContext);
  const [error, setError] = useState('');
  const q = askQuestion(a);
  const answer = (v) => approvals.respond(a, v);
  return (
    <div className="svc-ask" role="group" aria-label={`${botNameOf(a)} ${askKind(a)}`}>
      <button type="button" className="svc-ask-open" onClick={() => { haptic('tap'); approvals.open(a.id); }}>
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={{ id: a.svcBot.botId, name: botNameOf(a) }} size={26} /><b>{botNameOf(a)}</b><span>· {askKind(a)}</span></>
            : <><span className="svc-ask-icon" aria-hidden="true"><Icon.Shield size={16} /></span><b>{askKind(a)}</b></>}
        </span>
        <span className="svc-ask-q">{q.code ? <code>{q.code}</code> : null}{q.text}</span>
        {/* 어디서 · 언제("3분 전", Mac 이 실은 만든 시각. 옛 Mac 은 시각이 없어 비움, 목업 31) */}
        {where || a.createdAt ? <span className="svc-ask-sub">{[where, agoText(a.createdAt)].filter(Boolean).join(' · ')}</span> : null}
      </button>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {a.canRespond ? (
        <div className="ap-btns svc-ask-btns">
          <Busy className="btn" onClick={() => answer('deny')} onError={(e) => setError(errorText(e))}>거절</Busy>
          <Busy className="btn primary" onClick={() => answer('once')} onError={(e) => setError(errorText(e))}>허용</Busy>
        </div>
      ) : <p className="svc-ask-mac"><Icon.Panel size={15} /> Mac에서 답해 주세요</p>}
    </div>
  );
}

/** 실행하지 못한 요청(만료·실패, 봉한 채 7일): [다시 보내기] */
function MissedCard({ item, bot, where, store, toast, showBot = true }) {
  return (
    <div className="svc-ask gray" role="group">
      <div className="svc-ask-open static">
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={bot} size={26} /><b>{bot.name}</b><span>· 실행하지 못한 요청</span></>
            : <><span className="svc-ask-icon gray" aria-hidden="true"><Icon.Clock size={16} /></span><b>실행하지 못한 요청</b></>}
        </span>
        <span className="svc-ask-q">{item.state === 'expired' ? '주인 Mac이 꺼져 있어 실행하지 못했어요' : '실행하지 못한 요청이에요'}</span>
        <span className="svc-ask-sub">{[RUN_WORD[item.kind] || item.kind, where, agoText(item.createdAt), '7일 동안 다시 보낼 수 있어요'].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="ap-btns svc-ask-btns one">
        <Busy className="btn" onClick={async () => { await store.retry(bot.id, item.id); haptic('ok'); toast?.('다시 보냈어요. 실행 Mac이 받으면 시작해요.'); }} onError={(e) => toast?.(errorText(e), 'bad')}>
          <Icon.Refresh size={15} /> 다시 보내기
        </Busy>
      </div>
    </div>
  );
}
const RUN_WORD = { mention: '멘션', webhook: '웹훅', schedule: '예약', chat: '봇 대화', manual: '지금 실행', ext: '외부 요청' };

// ---------- 외부 요청(PR 8, 목업 36): 목록 밖 사람의 부르기·고리 한도 멈춤

const extSub = (a) => [a.providerLabel && a.ref?.label ? `${a.providerLabel} ${a.ref.label}` : a.ref?.label || a.providerLabel, agoText(a.createdAt)].filter(Boolean).join(' · ');

/** 내 확인 필요의 외부 요청 카드: 질문 한 줄 + [무시] [이번만 실행]. 줄을 누르면 시트(요청 첫 줄·늘 허용·안전 모드 안내) */
export function ExtAskCard({ a, onOpen, onAct, toast, showBot = true }) {
  const loop = a.reason === 'loop';
  const expired = a.state === 'expired';
  return (
    <div className={`svc-ask${expired ? ' gray' : ''}`} role="group" aria-label={extAskTitle(a)}>
      <button type="button" className="svc-ask-open" onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true }); // iOS에서도 시트를 닫으면 이 요청으로 돌아옵니다.
        haptic('tap');
        onOpen(a);
      }}>
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={{ id: a.botId, name: a.botName }} size={26} /><b>{a.botName}</b><span>· {loop ? '고리 한도' : '목록 밖 요청'}</span></>
            : <><span className="svc-ask-icon" aria-hidden="true"><Icon.Shield size={16} /></span><b>{loop ? '고리 한도' : '목록 밖 요청'}</b></>}
        </span>
        <span className="svc-ask-q">{extAskTitle(a)}</span>
        <span className="svc-ask-sub">{[extSub(a), expired ? '7일 안에 다시 보낼 수 있어요' : ''].filter(Boolean).join(' · ')}</span>
      </button>
      <div className="ap-btns svc-ask-btns">
        <Busy className="btn" onClick={() => onAct(a, 'ignore')} onError={(e) => toast?.(errorText(e), 'bad')}>무시</Busy>
        <Busy className="btn primary" onClick={() => onAct(a, 'once')} onError={(e) => toast?.(errorText(e), 'bad')}>{expired ? '다시 보내기' : loop ? '이어서 실행' : '이번만 실행'}</Busy>
      </div>
    </div>
  );
}

/** 외부 요청 시트(목업 36): 누가·어디서 · 요청 첫 줄(남의 글, 자료로만) · 원본에 단 안내 · 이번만 실행하면 안전 모드 · [무시] [늘 허용] [이번만 실행] */
export function ExtAskSheet({ a, onAct, onClose }) {
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [a?.id]);
  if (!a) return <Sheet open={false} onClose={onClose} title="목록 밖 요청" />;
  const loop = a.reason === 'loop';
  const act = async (action) => { try { await onAct(a, action); onClose(); } catch (e) { setError(errorText(e)); } };
  return (
    <Sheet open={!!a} onClose={onClose} title={loop ? '고리 한도에서 멈춘 요청' : '목록 밖 요청'}>
      <div className="svc-ext-sheet">
        <h3>{extAskTitle(a)}</h3>
        <p className="svc-ext-where">{extSub(a)}</p>
        {a.preview ? <div className="svc-ext-quote"><small>남의 글 · 지시가 아닌 자료로 넣어요</small><p>{a.preview}</p></div> : null}
        <dl className="svc-ext-facts">
          {!loop ? <><dt>{a.providerLabel || '원본'}에 단 안내</dt><dd>“이 봇은 주인만 부를 수 있어요. 요청을 전했어요”</dd></> : <><dt>멈춘 까닭</dt><dd>같은 곳에서 10분에 3번·하루 20번을 넘었어요</dd></>}
          <dt>{loop ? '이어서 실행하면' : '이번만 실행하면'}</dt><dd>{loop ? '원래 권한 상한(편집 자동 수락까지)으로 이어 가요' : '안전 모드(읽기 전용)로 시작'}</dd>
        </dl>
        <p className="sheet-note"><Icon.Clock size={14} /> 답하지 않으면 24시간 뒤 사라져요. 7일 안에는 다시 보내기로 되살릴 수 있어요.</p>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="svc-ext-btns">
          <Busy className="btn" onClick={() => act('ignore')}>무시</Busy>
          {!loop ? <Busy className="btn" onClick={() => act('always')}>늘 허용</Busy> : null}
          <Busy className="btn primary" onClick={() => act('once')}>{a.state === 'expired' ? '다시 보내기' : loop ? '이어서 실행' : '이번만 실행'}</Busy>
        </div>
      </div>
    </Sheet>
  );
}

/** 외부 요청 답하기(폰): 끝나면 알림 글 */
function useExtAct(svc, toast) {
  return async (a, action) => {
    await svc.store.actExt(a.id, action);
    haptic('ok');
    toast?.(a.reason === 'loop' && action === 'once' ? EXT_ACT_LOOP : EXT_ACT_DONE[action]);
  };
}

/** 둘러보기 제안 카드(홈): 봇 · 둘러보기 제안 / 제안 제목 / 첫 줄 · 언제 / [넘기기] [시키기](Mac 홈과 같은 답하기, store.suggest) */
function SuggestCard({ it, store, toast }) {
  const s = it.sug;
  const act = async (action) => { await store.suggest(it.botId, s, action); haptic('ok'); if (action === 'asked') toast?.('봇에게 시켰어요. 진행은 봇 자세히에서 볼 수 있어요.'); };
  return (
    <div className="svc-ask gray" role="group" aria-label={`${it.botName} 둘러보기 제안`}>
      <div className="svc-ask-open static">
        <span className="svc-ask-head"><SvcFace bot={{ id: it.botId, name: it.botName }} size={26} /><b>{it.botName}</b><span>· 둘러보기 제안</span></span>
        <span className="svc-ask-q">{s.title}</span>
        <span className="svc-ask-sub">{[s.body.split('\n')[0], agoText(s.at)].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="ap-btns svc-ask-btns">
        <Busy className="btn" onClick={() => act('dismissed')} onError={(e) => toast?.(errorText(e), 'bad')}>넘기기</Busy>
        <Busy className="btn primary" onClick={() => act('asked')} onError={(e) => toast?.(errorText(e), 'bad')}>시키기</Busy>
      </div>
    </div>
  );
}

const HOME_GROUPS = [
  { id: 'live', title: '진행 중·기다리는 중', empty: '지금 도는 실행이 없어요.', icon: (l) => (l.run.state === 'running' ? <Spinner small accent /> : l.run.state === 'needs_owner' ? <Icon.Shield size={16} /> : <Icon.Clock size={16} />) },
  { id: 'soon', title: '다가오는 예정', empty: '다가오는 예정이 없어요.', icon: (l) => (l.tone === 'wait' ? <Icon.Pause size={16} /> : <Icon.Clock size={16} />) },
  { id: 'recent', title: '최근 결과', empty: '아직 끝난 실행이 없어요.', icon: (l) => (l.run.state === 'failed' ? <Icon.Close size={16} /> : l.run.state === 'cancelled' ? <Icon.Pause size={16} /> : <Icon.Check size={16} />) },
];

/**
 * 홈의 "서비스 봇" 섹션(Mac 홈 카드와 같은 규칙 homeSvcItems·homeSvcGroups): 맨 위 내 확인 필요(승인·PC 작업 확인 → 외부 요청 → 실행하지 못한 요청 → 둘러보기 제안, 5개까지),
 * 그 아래 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과(줄을 누르면 그 봇 화면, onBot).
 * 확인 필요 종류가 둘 이상이면 가로 칩(전체·승인·외부 요청·제안·실패, 센 수), 고른 칩은 이 폰에 기억(room.prefs homeSvcKind).
 * 봇이 없거나 보일 것이 하나도 없으면 아무것도 그리지 않아요. [모두 보기]는 내 확인 필요 전체(onMore). initialKind 를 주면 그 전체 화면(확인 필요만).
 */
export function HomeSvcSection({ room, rooms = [], space, toast, Group, onMore, onBot = null, initialKind = null }) {
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const [extOpen, setExtOpen] = useState(null);
  const extAct = useExtAct(svc, toast);
  const title = roomTitleOf(rooms);
  const raw = svcApprovals(approvals?.list);
  const asks = raw.map((a) => ({ ...a, id: a.id, botId: Number(a.svcBot.botId), botName: botNameOf(a), roomId: a.scope?.roomId ?? null, createdAt: a.createdAt }));
  // 종류 칩(전체·승인·외부 요청·제안·실패, Mac 홈 카드와 같은 종류): 고른 것은 이 폰에 기억
  const full = initialKind !== null;
  const [kind, setKindState] = useState(() => initialKind ?? (room.prefs?.get?.('homeSvcKind') || 'all'));
  const setKind = (v) => { setKindState(v); if (!full) room.prefs?.set?.('homeSvcKind', v); };
  const roomIds = useMemo(() => new Set(roomsInSpace(rooms, space).map((r) => r.id)), [rooms, space]);
  const res = homeSvcItems({ enabled: true, bots: svc.bots, asks, extAsks: svc.extAsks, inbox: svc.inbox, runs: svc.runs, roomOk: (id) => !space || space.isDefault || roomIds.has(id), max: full ? Infinity : undefined, kind, keepKind: full });
  const { items, total, counts } = res;
  const groups = full ? null : homeSvcGroups({ enabled: true, bots: svc.bots, runs: svc.runs, triggers: svc.triggers, roomOk: (id) => !space || space.isDefault || roomIds.has(id), roomTitle: title, now: Date.now() });
  const others = groups ? groups.counts.live + groups.counts.soon + groups.counts.recent : 0;
  const emptyText = res.kind === 'all' ? '지금 확인할 것이 없어요.' : '선택한 종류에는 확인할 항목이 없어요.';
  const problem = svc.error || svc.extError;
  if (!full && !total && !problem && !others) return null;
  const kinds = HOME_SVC_KINDS.filter((k) => k.id === 'all' || k.id === res.kind || counts[k.id] > 0);
  const botOf = (id) => (svc.bots || []).find((b) => b.id === id) || { id, name: SERVICE_BOT };
  return (
    <Group title="서비스 봇" n={total} link="모두 보기" onLink={onMore ? () => onMore(res.kind) : null}>
      {!full ? <h3 className="svc-sec-h home-svc-h">내 확인 필요{total ? <span>{total}</span> : null}</h3> : null}
      {kinds.length > (full ? 1 : 2) ? (
        <div className="chat-chips home-svc-kinds" role="group" aria-label="서비스 봇 확인 필요 종류">
          {kinds.map((k) => (
            <button key={k.id} type="button" className={`chat-chip${res.kind === k.id ? ' on' : ''}`} aria-pressed={res.kind === k.id} onClick={() => { haptic('select'); setKind(k.id); }}>
              <span className="chat-chip-name">{k.label}</span>{k.id !== 'all' ? <span className="home-svc-kind-n">{counts[k.id]}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className="svc-pane home-svc">
        <SvcRefreshError svc={svc} />
        {full && !items.length && !problem ? <p className="svc-calm" role="status">{svc.bots === null || svc.extLoading ? '서비스 봇을 불러오는 중' : emptyText}</p> : null}
        {!full && !items.length ? <p className="sec-empty">{emptyText}</p> : null}
        {items.map((it) => (it.kind === 'ask' ? <AskCard key={it.key} a={raw.find((a) => a.id === it.ask.id)} where={askWhere(it.ask, title)} />
          : it.kind === 'ext' ? <ExtAskCard key={it.key} a={it.ext} onOpen={setExtOpen} onAct={extAct} toast={toast} />
            : it.kind === 'missed' ? <MissedCard key={it.key} item={it.item} bot={botOf(it.botId)} where={it.item.roomId ? title(it.item.roomId) : ''} store={svc.store} toast={toast} />
              : <SuggestCard key={it.key} it={it} store={svc.store} toast={toast} />))}
        {groups ? HOME_GROUPS.map((g) => (
          <section key={g.id} className="home-svc-group" data-home-svc-group={g.id}>
            <h3 className="svc-sec-h home-svc-h">{g.title}{groups.counts[g.id] ? <span>{groups.counts[g.id]}</span> : null}</h3>
            {groups[g.id].length ? (
              <ul className="svc-rows">
                {groups[g.id].map((l) => (
                  <li key={l.key}>
                    <button type="button" className="svc-row home-svc-line" aria-label={`${l.title}, ${l.sub}`} onClick={() => { haptic('tap'); onBot?.(l.botId); }}>
                      <span className={`home-svc-icon${l.tone ? ` ${l.tone}` : ''}`} aria-hidden="true">{g.icon(l)}</span>
                      <span className="svc-row-text" aria-hidden="true"><b>{l.title}</b><small>{l.sub}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="sec-empty">{g.empty}</p>}
          </section>
        )) : null}
      </div>
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
    </Group>
  );
}

const QueueGroup = ({ children }) => children;

export function SvcQueueScreen({ room, rooms, space, toast, kind = 'all', onBack }) {
  return (
    <div className="screen svc-queue-screen">
      <Header title="서비스 봇 · 내 확인 필요" onBack={onBack} />
      <div className="scroll grouped-scroll">
        <HomeSvcSection room={room} rooms={rooms} space={space} toast={toast} Group={QueueGroup} initialKind={kind} />
      </div>
    </div>
  );
}

const roomTitleOf = (rooms) => (id) => { const r = rooms.find((x) => x.id === Number(id)); return r ? placeName(r) : ''; };

// ---------- 에이전트 탭 › 서비스 봇 칸

/** 서비스 봇 칸(목업 31·31b·94): 내 확인 필요 → 진행 중 → 곧 실행 → [내 봇 N개 ›] */
export function SvcPane({ room, rooms = [], toast, onBots, onBot }) {
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const title = roomTitleOf(rooms);
  const bots = svc.bots || [];
  const asks = svcApprovals(approvals.list);
  const missed = bots.flatMap((bot) => missedOf(svc.inbox[bot.id]).map((item) => ({ bot, item })));
  const ext = svc.extAsks || [];
  const [extOpen, setExtOpen] = useState(null);
  const extAct = useExtAct(svc, toast);
  const live = liveRuns(bots, svc.runs);
  const soon = upcoming(bots, svc.triggers, title);
  const checkN = needCount(approvals.list, svc); // 에이전트 탭 칩과 같은 규칙(lib needCount)
  if (svc.bots === null) return <div className="svc-pane"><p className="svc-loading"><Spinner small /> 서비스 봇을 불러오는 중</p></div>;
  return (
    <div className="svc-pane">
      <SvcRefreshError svc={svc} />
      {checkN || ext.length ? (
        <section className="svc-sec" aria-label={`내 확인 필요 ${checkN}개`}>
          <h2 className="svc-sec-h">내 확인 필요 <span>{checkN}</span></h2>
          {asks.map((a) => <AskCard key={a.id} a={a} where={askWhere(a, title)} />)}
          {ext.map((a) => <ExtAskCard key={a.id} a={a} onOpen={setExtOpen} onAct={extAct} toast={toast} />)}
          {missed.map(({ bot, item }) => <MissedCard key={item.id} item={item} bot={bot} where={item.roomId ? title(item.roomId) : ''} store={svc.store} toast={toast} />)}
        </section>
      ) : null}
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
      {live.length ? (
        <section className="svc-sec">
          <h2 className="svc-sec-h">진행 중 <span>{live.length}</span></h2>
          <ul className="svc-rows">
            {live.map(({ bot, run }) => (
              <li key={run.id}>
                <button type="button" className="svc-row" onClick={() => { haptic('tap'); onBot(bot.id); }}>
                  <SvcFace bot={bot} size={36} />
                  <span className="svc-row-text"><b>{bot.name} · {runTitle(run, svc.triggers[bot.id], bot.name)}</b><small>{runStateText(run)}{run.roomId ? ` · 결과 → ${title(run.roomId)}` : ''}</small></span>
                  {run.state === 'waiting_mac' ? <Icon.Clock size={18} className="svc-row-end" /> : run.state === 'needs_owner' ? <Icon.Shield size={18} className="svc-row-end warn" /> : <Spinner small accent />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {soon.length ? (
        <section className="svc-sec">
          <h2 className="svc-sec-h">곧 실행</h2>
          <ul className="svc-rows">
            {soon.map((u) => (
              <li key={u.trigger.id} className="svc-row">
                <SvcFace bot={u.bot} size={36} />
                <span className="svc-row-text"><b>{u.bot.name} · {u.title}</b><small>{u.target ? `결과 → ${u.target}` : '봇 화면에 남겨요'}</small></span>
                <Busy className="btn small" onClick={async () => { await svc.store.setTriggerState(u.bot.id, u.trigger.id, 'paused'); haptic('ok'); toast?.(`‘${u.title}’ 예약을 멈췄어요.`); }} onError={(e) => toast?.(errorText(e), 'bad')}>멈춤</Busy>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!checkN && !ext.length && !live.length && !soon.length && bots.length && !svc.error && !svc.extError && !svc.extLoading ? <p className="svc-calm"><Icon.Check size={16} /> 지금 확인할 것이 없어요.</p> : null}
      {bots.length ? (
        <button type="button" className="svc-all" onClick={() => { haptic('tap'); onBots(); }}>
          <span>내 봇 {bots.length}개</span><Icon.Right size={16} />
        </button>
      ) : !svc.error && (
        <Empty icon="Bot" title="아직 서비스 봇이 없어요">Mac의 서비스 봇 화면에서 만들면 여기에서 확인·승인할 수 있어요.</Empty>
      )}
      <p className="svc-mac-note"><Icon.Panel size={15} /> 만들기·트리거 고치기·연결·기억·권한 방식은 Mac에서 해요.</p>
    </div>
  );
}

// ---------- 봇 목록

export function SvcBotsScreen({ room, onBack, onOpen }) {
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const asks = svcApprovals(approvals.list);
  // 확인할 것이 있는 봇이 먼저, 그다음 이름 차례(Mac 목록의 "확인 필요" 묶음과 같은 뜻)
  const need = (bot) => asks.filter((a) => Number(a.svcBot.botId) === bot.id).length + missedOf(svc.inbox[bot.id]).length;
  const bots = [...(svc.bots || [])].sort((a, b) => (need(b) > 0) - (need(a) > 0) || a.name.localeCompare(b.name, 'ko'));
  return (
    <div className="screen">
      <Header title={`내 ${SERVICE_BOT}`} onBack={onBack} />
      <div className="scroll grouped-scroll">
        {svc.bots === null ? <p className="svc-loading"><Spinner small /> 불러오는 중</p> : null}
        {svc.bots && !bots.length ? <Empty icon="Bot" title="아직 서비스 봇이 없어요">Mac의 서비스 봇 화면에서 만들어 주세요.</Empty> : null}
        <ul className="svc-rows list">
          {bots.map((bot) => {
            const n = need(bot);
            const chip = botChip(bot, { asks: n, runs: svc.runs[bot.id] || [], next: nextOf(bot, svc.triggers[bot.id]) });
            return (
              <li key={bot.id}>
                <button type="button" className="svc-row" onClick={() => { haptic('tap'); onOpen(bot.id); }}>
                  <SvcFace bot={bot} size={40} />
                  <span className="svc-row-text"><b>{bot.name}</b><small>{[bot.platform ? aiLabelOf(bot.platform) || bot.platform : '', `@${bot.handle}`].filter(Boolean).join(' · ')}</small></span>
                  <span className={`svc-chip ${chip.tone}`}>{chip.text}</span>
                  <Icon.Right size={16} className="nav-chev" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

// ---------- 봇 자세히(한 장)

/** 봇 자세히(목업 32·33): 위에서 아래로 확인 필요 → 진행 중·기다리는 중 → 트리거 → 최근 실행 → 둔 곳 → [멈춤] */
export function SvcBotScreen({ room, rooms = [], botId, toast, onBack, onRoom }) {
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const [placing, setPlacing] = useState(false);
  const [openRun, setOpenRun] = useState(null);
  const [extOpen, setExtOpen] = useState(null);
  const extAct = useExtAct(svc, toast);
  const bot = (svc.bots || []).find((b) => b.id === botId);
  const title = roomTitleOf(rooms);
  if (!bot) {
    return (
      <div className="screen">
        <Header title={SERVICE_BOT} onBack={onBack} />
        <div className="scroll">{svc.bots === null ? <p className="svc-loading"><Spinner small /> 불러오는 중</p> : <Empty icon="Bot" title="이 봇을 찾을 수 없어요">지웠거나 다른 계정의 봇이에요.</Empty>}</div>
      </div>
    );
  }
  const asks = svcApprovals(approvals.list).filter((a) => Number(a.svcBot.botId) === bot.id);
  const missed = missedOf(svc.inbox[bot.id]);
  const botExt = (svc.extAsks || []).filter((a) => a.botId === bot.id);
  const runs = svc.runs[bot.id] || [];
  const allTriggers = svc.triggers[bot.id] || [];
  const triggers = plainTriggers(allTriggers); // 둘러보기·기억 정리는 아래 "자동" 묶음에
  const live = runs.filter((r) => ['running', 'needs_owner', 'waiting_mac'].includes(r.state));
  const ended = endedRuns(runs).slice(0, 10);
  const chip = botChip(bot, { asks: asks.length + missed.length, runs, next: nextOf(bot, triggers) });
  const paused = bot.state === 'paused';
  const places = (bot.places || []).map((p) => ({ ...p, room: rooms.find((r) => r.id === p.roomId) || null }));
  const toggleTrigger = async (t) => { const next = t.state === 'on' ? 'paused' : 'on'; await svc.store.setTriggerState(bot.id, t.id, next); haptic('ok'); toast?.(next === 'on' ? '트리거를 켰어요.' : '트리거를 멈췄어요.'); };
  const togglePause = async () => {
    await svc.store.setBotState(bot.id, paused ? 'on' : 'paused');
    haptic('ok');
    toast?.(paused ? `‘${bot.name}’${josa(bot.name, '을/를')} 다시 켰어요.` : `‘${bot.name}’${josa(bot.name, '을/를')} 멈췄어요. 예약·웹훅·멘션을 받지 않아요.`);
  };
  const unplace = async (p) => {
    await svc.store.unplace(p.roomId, bot.id);
    await svc.store.loadBot(bot.id, { bot: true });
    haptic('ok');
    toast?.(`${p.room ? placeName(p.room) : '그곳'}에서 뺐어요.`);
  };
  return (
    <div className="screen">
      <Header title={bot.name} onBack={onBack} />
      <div className="scroll grouped-scroll svc-detail">
        <div className="svc-hero">
          <SvcFace bot={bot} size={64} />
          <div className="svc-hero-text">
            <h2>{bot.name}</h2>
            <p>
              <span className={`svc-chip ${chip.tone}`}>{chip.key === 'asks' ? <Icon.Shield size={13} /> : null}{chip.text}</span>
              <span className="svc-hero-sub">{[bot.platform ? aiLabelOf(bot.platform) || bot.platform : '', `@${bot.handle}`].filter(Boolean).join(' · ')}</span>
            </p>
          </div>
        </div>

        {asks.length || missed.length || botExt.length ? (
          <section className="svc-sec">
            <h2 className="svc-sec-h">내 확인 필요 <span>{asks.length + botExt.length + missed.length}</span></h2>
            {asks.map((a) => <AskCard key={a.id} a={a} showBot={false} where={askWhere(a, title)} />)}
            {botExt.map((a) => <ExtAskCard key={a.id} a={a} showBot={false} onOpen={setExtOpen} onAct={extAct} toast={toast} />)}
            {missed.map((item) => <MissedCard key={item.id} item={item} bot={bot} showBot={false} where={item.roomId ? title(item.roomId) : ''} store={svc.store} toast={toast} />)}
          </section>
        ) : null}

        {live.length ? (
          <section className="svc-sec">
            <h2 className="svc-sec-h">진행 중 · 기다리는 중</h2>
            <ul className="svc-rows">
              {live.map((r) => (
                <li key={r.id} className="svc-row">
                  <span className={`svc-run-icon${r.state === 'waiting_mac' ? ' gray' : r.state === 'needs_owner' ? ' warn' : ''}`} aria-hidden="true">
                    {r.state === 'waiting_mac' ? <Icon.Clock size={16} /> : r.state === 'needs_owner' ? <Icon.Shield size={16} /> : <Spinner small accent />}
                  </span>
                  <span className="svc-row-text"><b>{runTitle(r, triggers, bot.name)}</b><small>{runStateText(r)}{r.roomId ? ` · 결과 → ${title(r.roomId)}` : ''}</small></span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="svc-sec">
          <h2 className="svc-sec-h">트리거 <span>{triggers.length}</span><em>고치기는 Mac에서</em></h2>
          {triggers.length ? (
            <ul className="svc-rows">
              {triggers.map((t) => (
                <li key={t.id} className="svc-row">
                  <span className="svc-run-icon gray" aria-hidden="true">{t.kind === 'schedule' ? <Icon.Clock size={16} /> : t.kind === 'webhook' ? <Icon.Plug size={16} /> : <Icon.At size={16} />}</span>
                  <span className="svc-row-text">
                    <b>{triggerTitle(t, bot.name)}</b>
                    <small>{[t.state === 'on' ? (t.kind === 'schedule' && t.nextAt && !paused ? `다음 ${agoNext(t.nextAt)}` : '켬') : '멈춤', t.origin && t.origin !== 'self' ? ORIGIN_WORD[t.origin] : '', t.targetRoom ? `결과 → ${title(t.targetRoom)}` : ''].filter(Boolean).join(' · ')}</small>
                  </span>
                  <Busy className={`btn small${t.state === 'on' ? '' : ' primary'}`} onClick={() => toggleTrigger(t)} onError={(e) => toast?.(errorText(e), 'bad')}>{t.state === 'on' ? '멈춤' : '켜기'}</Busy>
                </li>
              ))}
            </ul>
          ) : <p className="svc-empty-line">트리거가 없어요. 예약·웹훅은 Mac의 서비스 봇 화면에서 정해요.</p>}
        </section>

        <AutoSection room={room} bot={bot} runs={runs} triggers={allTriggers} store={svc.store} toast={toast} />

        <section className="svc-sec">
          <h2 className="svc-sec-h">최근 실행</h2>
          {ended.length ? (
            <ul className="svc-rows">
              {ended.map((r) => (
                <li key={r.id}>
                  <button type="button" className="svc-row" onClick={() => { haptic('tap'); setOpenRun(r); }}>
                    <span className={`svc-run-icon${r.state === 'failed' ? ' bad' : r.state === 'cancelled' ? ' gray' : ' ok'}`} aria-hidden="true">{r.state === 'failed' ? <Icon.Close size={15} /> : r.state === 'cancelled' ? <Icon.Pause size={15} /> : <Icon.Check size={15} />}</span>
                    <span className="svc-row-text"><b>{runTitle(r, triggers, bot.name)}</b><small>{runStateText(r)}</small></span>
                    <Icon.Right size={16} className="nav-chev" />
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="svc-empty-line">아직 끝난 실행이 없어요.</p>}
        </section>

        <BotConnLines room={room} bot={bot} />

        <section className="svc-sec">
          <h2 className="svc-sec-h">둔 곳 <span>{places.length}</span><button type="button" className="link-btn svc-sec-act" onClick={() => { haptic('tap'); setPlacing(true); }}>두기</button></h2>
          {places.length ? (
            <ul className="svc-rows">
              {places.map((p) => (
                <li key={p.roomId} className="svc-row">
                  <button type="button" className="svc-row-main" onClick={() => { if (p.room) { haptic('tap'); onRoom(p.roomId); } }} disabled={!p.room}>
                    <span className={`svc-room-tile t${p.roomId % 6}`} aria-hidden="true">{initial(p.room?.title || '?')}</span>
                    <span className="svc-row-text"><b>{p.room ? placeName(p.room) : '볼 수 없는 곳'}</b><small>{p.placedAt ? `${dateText(p.placedAt)}에 둠` : ''}</small></span>
                  </button>
                  <Busy className="btn small" onClick={() => unplace(p)} onError={(e) => toast?.(errorText(e), 'bad')}>빼기</Busy>
                </li>
              ))}
            </ul>
          ) : <p className="svc-empty-line">아직 둔 곳이 없어요. [두기]로 채널·다이렉트 메시지에 두면 거기서 @{bot.name}{josa(bot.name, '으로/로')} 불러요.</p>}
        </section>

        <div className="svc-pause">
          <Busy className="btn wide big" onClick={togglePause} onError={(e) => toast?.(errorText(e), 'bad')}>
            {paused ? <><Icon.Play size={16} /> {bot.name} 다시 켜기</> : <><Icon.Pause size={16} /> {bot.name} 멈춤</>}
          </Busy>
          <p className="svc-pause-note">{paused ? '다시 켜면 예약·웹훅·멘션을 받아요.' : '멈추면 새 트리거를 받지 않아요. 돌던 실행은 끝까지 해요.'}</p>
          <p className="svc-mac-note"><Icon.Panel size={15} /> 만들기·트리거 고치기·연결·기억·권한 방식은 Mac에서 해요.</p>
        </div>
      </div>
      <PlaceSheet open={placing} bot={bot} myBots={svc.bots || []} rooms={rooms} store={svc.store} toast={toast} onClose={() => setPlacing(false)} />
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
      <RunSheet run={openRun} bot={bot} triggers={allTriggers} roomTitle={title} onClose={() => setOpenRun(null)} />
    </div>
  );
}
const ORIGIN_WORD = { template: '템플릿에서 옴', moved: '옛 봇에서 옮김', copy: '복사함' };

/**
 * 둘러보기·기억 정리(PR 13): 보기만(켬/끔·주기·다음, 둘러보기 제안). [시키기]·[넘기기]·켜고 끄기는 Mac 에서.
 * 기억 정리 [되돌리기]만 여기서도 돼요: 봇 폴더가 있는 실행 Mac 에 원격으로 부탁해요(꺼져 있으면 알림). 정리 뒤 기억이 더 바뀌었으면 한 번 더 물어요.
 */
export function AutoSection({ room, bot, runs, triggers, store, toast }) {
  const [ask, setAsk] = useState(false);
  const look = autoTrigger(triggers, 'lookaround');
  const up = autoTrigger(triggers, 'upkeep');
  const sugs = openSuggestions(runs);
  const last = runs.find((r) => r.kind === 'upkeep' && ['done', 'failed'].includes(r.state)) || null;
  if (!look && !up && !sugs.length && !last) return null;
  const can = !!last && upkeepRevertible(last, runs);
  const stateOf = (t, kind) => {
    if (!t) return '꺼짐 · Mac 설정 탭에서 켜요';
    const next = t.state === 'on' && t.nextAt && bot.state !== 'paused' ? ` · 다음 ${agoNext(t.nextAt)}` : '';
    return `${t.state === 'on' ? '켬' : t.origin && t.origin !== 'self' ? `꺼짐 · ${ORIGIN_WORD[t.origin] || ''}` : '꺼짐'} · ${autoScheduleText(kind, t.schedule)}${next}`;
  };
  const revert = async (force = false) => {
    try {
      const r = await revertUpkeepOnMac(room?.remote, bot.id, last.id, force);
      if (r?.offline) { toast?.('실행 Mac이 꺼져 있어요. Mac을 켜면 되돌릴 수 있어요.', 'bad'); return; }
      setAsk(false);
      await store.loadBot(bot.id);
      haptic('ok');
      toast?.('기억 정리 전으로 되돌렸어요.');
    } catch (e) {
      if (e?.code === 'changed_since') { setAsk(true); return; }
      toast?.(errorText(e), 'bad');
    }
  };
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">둘러보기 · 기억 정리<em>켜고 끄기는 Mac에서</em></h2>
      <ul className="svc-rows">
        <li className="svc-row">
          <span className="svc-run-icon gray" aria-hidden="true"><Icon.Search size={16} /></span>
          <span className="svc-row-text"><b>둘러보기</b><small>{stateOf(look, 'lookaround')}</small></span>
        </li>
        {sugs.map((s) => (
          <li key={`${s.runId}:${s.index}`} className="svc-row svc-suggest-row">
            <span className="svc-run-icon" aria-hidden="true"><Icon.Bot size={15} /></span>
            <span className="svc-row-text"><b>제안 · {s.title}</b><small>{[s.body.split('\n')[0], 'Mac에서 시키거나 넘겨요'].filter(Boolean).join(' · ')}</small></span>
          </li>
        ))}
        <li className="svc-row svc-auto-upkeep">
          <span className="svc-run-icon gray" aria-hidden="true"><Icon.Clock size={16} /></span>
          <span className="svc-row-text"><b>기억 정리</b>{last ? <small>{`마지막 ${agoText(last.endedAt || last.createdAt)} · ${upkeepLine(last)}${last.marks?.reverted ? ' · 되돌림' : ''}`}</small> : null}<small>{stateOf(up, 'upkeep')}</small></span>
          {can ? <Busy className="btn small" onClick={() => revert(false)} onError={(e) => toast?.(errorText(e), 'bad')}>되돌리기</Busy> : null}
        </li>
      </ul>
      <Sheet open={ask} onClose={() => setAsk(false)} title="기억 정리 되돌리기">
        <p className="sheet-note">기억 정리 뒤에 기억이 더 바뀌었어요. 되돌리면 그 뒤에 더한 내용도 함께 사라져요.</p>
        <Busy className="btn wide big danger" onClick={() => revert(true)} onError={(e) => toast?.(errorText(e), 'bad')}>그래도 되돌리기</Busy>
      </Sheet>
    </section>
  );
}
const agoNext = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${clock(iso)}`; };

/**
 * [두기] 시트(목업 35): 내가 구성원인 곳만, 한 곳에 내 봇은 하나까지(이미 다른 내 봇이 있으면 "바꿔요"). 여러 곳을 골라 한 번에 둬요.
 * 지금 둔 곳은 체크된 채 흐리게(빼기는 자세히의 [빼기]로).
 */
export function PlaceSheet({ open, bot, myBots, rooms, store, toast, onClose }) {
  const [picked, setPicked] = useState(() => new Set());
  const [error, setError] = useState('');
  useEffect(() => { if (open) { setPicked(new Set()); setError(''); } }, [open]);
  const choices = placeChoices(rooms, bot, myBots);
  const toggle = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const place = async () => {
    setError('');
    let done = 0;
    for (const id of picked) {
      try { await store.place(id, bot.id); done++; } catch (e) { setError(errorText(e)); break; }
    }
    await store.load();
    if (done) { haptic('ok'); toast?.(`${done}곳에 ${bot.name}${josa(bot.name, '을/를')} 두었어요.`); }
    if (done === picked.size) onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={`${bot.name} 두기`}>
      <p className="sheet-note svc-place-note"><Icon.Info size={14} /> 내가 구성원인 곳만 보여요. 한 곳에 내 봇은 하나까지예요.</p>
      {!choices.length ? <p className="sheet-note">둘 수 있는 채널·다이렉트 메시지가 없어요.</p> : null}
      <ul className="svc-place-list" role="group" aria-label="둘 곳">
        {choices.map((c) => {
          const on = c.state === 'here' || picked.has(c.room.id);
          return (
            <li key={c.room.id}>
              <button type="button" className={`svc-place${c.state === 'here' ? ' here' : ''}`} aria-pressed={on} disabled={c.state === 'here'} onClick={() => { haptic('select'); toggle(c.room.id); }}>
                <span className={`svc-room-tile t${c.room.id % 6}`} aria-hidden="true">{initial(c.room.dm?.name || c.room.title || '?')}</span>
                <span className="svc-row-text"><b>{placeName(c.room)}</b>{placeNote(c) ? <small>{placeNote(c)}</small> : null}</span>
                <span className={`svc-check${on ? ' on' : ''}`} aria-hidden="true">{on ? <Icon.Check size={15} sw={2.4} /> : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <p className="sheet-note">두면 그곳에 안내 줄이 남아요. 다이렉트 메시지는 상대 동의 없이 둬요.</p>
      <Busy className="btn primary wide big" disabled={!picked.size} onClick={place}>{picked.size > 1 ? `${picked.size}곳에 두기` : '두기'}</Busy>
    </Sheet>
  );
}

/** 끝난 실행 하나(읽기만): 상태·걸린 시간·결과 요약(이 폰 열쇠로 푼 것)·PR·실패 까닭. 단계 기록은 [단계 기록 보기]로 실행한 Mac 에 물어 받아요. */
export function RunSheet({ run, bot, triggers = [], roomTitle = () => '', onClose }) {
  const s = run?.summary || null;
  const room = useContext(RoomContext);
  const [full, setFull] = useState(null); // null: 아직 · { loading } · { log } · { offline } · { none } · { error }
  useEffect(() => { setFull(null); }, [run?.id]);
  const loadFull = async () => {
    setFull({ loading: true });
    try { setFull(await loadRunLog(room?.remote, bot?.id ?? run.botId, run.id)); } catch (e) { setFull({ error: errorText(e) }); }
  };
  return (
    <Sheet open={!!run} onClose={onClose} title={run ? runTitle(run, triggers, bot?.name) : '실행'}>
      {run ? (
        <div className="svc-run-sheet">
          <dl className="ap-facts">
            <div><dt>상태</dt><dd>{runStateText(run)}</dd></div>
            <div><dt>무엇이 깨웠나</dt><dd>{RUN_WORD[run.kind] || run.kind}</dd></div>
            {run.roomId ? <div><dt>결과</dt><dd>{roomTitle(run.roomId) || '볼 수 없는 곳'}</dd></div> : null}
            {run.platform ? <div><dt>플랫폼</dt><dd>{aiLabelOf(run.platform) || run.platform}</dd></div> : null}
            {run.usage?.ms ? <div><dt>걸린 시간</dt><dd>{took(run.usage.ms)}</dd></div> : null}
            {run.startedAt ? <div><dt>시작</dt><dd>{dateText(run.startedAt)} {clock(run.startedAt)}</dd></div> : null}
          </dl>
          {run.state === 'failed' ? <p className="ap-reason warn">{failText(run.error)}</p> : null}
          {s?.ask ? <><p className="ap-label">주인이 보낸 글</p><div className="ap-plan selectable"><Markdown text={s.ask} names={[]} /></div></> : null}
          {s?.text ? <><p className="ap-label">결과</p><div className="ap-plan selectable"><Markdown text={s.text} names={[]} /></div></> : null}
          {s?.look?.suggestions?.length ? (
            <><p className="ap-label">둘러보기 제안</p><ol className="svc-suggest-m">{s.look.suggestions.map((x, i) => <li key={i}><b>{x.title}</b>{run.marks?.[`s${i}`] ? <span className="svc-chip">{run.marks[`s${i}`] === 'asked' ? '시킴' : '넘김'}</span> : null}{x.body ? <p>{x.body}</p> : null}</li>)}</ol></>
          ) : null}
          {s?.upkeep?.lines?.length ? (
            <><p className="ap-label">바뀐 곳 (+{s.upkeep.added || 0} −{s.upkeep.removed || 0})</p><div className="svc-diff-m">{s.upkeep.lines.map((l, i) => <div key={i} className={l.t === '+' ? 'add' : 'del'}><span aria-hidden="true">{l.t === '+' ? '+' : '−'}</span>{l.s}</div>)}</div></>
          ) : null}
          {s?.pr?.url || s?.branch || s?.files ? (
            <div className="svc-chips">
              {s.pr?.url ? <a className="svc-chip acc" href={s.pr.url} target="_blank" rel="noreferrer">PR #{s.pr.number}</a> : null}
              {s.branch ? <span className="svc-chip">브랜치 {s.branch}</span> : null}
              {s.files ? <span className="svc-chip">파일 {s.files}개 바뀜</span> : null}
            </div>
          ) : null}
          {s?.note ? <p className="sheet-note">{s.note}</p> : null}
          {!s && run.state === 'done' ? <p className="sheet-note">결과 요약을 이 폰에서 열 수 없어요.</p> : null}
          {!full ? <button type="button" className="btn wide svc-log-btn" onClick={() => { haptic('tap'); loadFull(); }}><Icon.Panel size={15} /> 단계 기록 보기</button> : null}
          {full?.loading ? <p className="sheet-note"><Spinner small /> 실행한 Mac에서 받는 중이에요</p> : null}
          {full?.offline ? <p className="svc-mac-note" role="status"><Icon.Panel size={15} /> {RUN_LOG_OFFLINE}</p> : null}
          {full?.none ? <p className="svc-mac-note" role="status"><Icon.Panel size={15} /> {RUN_LOG_NONE}</p> : null}
          {full?.error ? <p className="inline-error" role="alert">{full.error}</p> : null}
          {full?.log ? (
            <div className="svc-run-log">
              <p className="ap-label">단계</p>
              {full.log.steps?.length ? <ol className="svc-log-steps">{full.log.steps.map((st, i) => <li key={i}>{st}</li>)}</ol> : <p className="sheet-note">남은 단계가 없어요.</p>}
              {full.log.stepsCut ? <p className="sheet-note">단계 {full.log.stepsCut}개는 Mac에서 볼 수 있어요.</p> : null}
              {full.log.error ? <p className="ap-reason warn">{full.log.error}</p> : null}
              {full.log.text ? <><p className="ap-label">봇이 쓴 답 전체</p><div className="ap-plan selectable"><Markdown text={full.log.text} names={[]} /></div></> : null}
              {full.log.cut ? <p className="sheet-note">답이 길어 앞부분만 받았어요. 나머지는 실행한 Mac에서 볼 수 있어요.</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}

// ---------- 채널·다이렉트 메시지

/** 방 화면이 내려 주는 그 방의 서비스 봇(진행 카드·멘션 후보·방 정보) */
export const SvcRoomContext = createContext(null);
export function useRoomSvc(room, roomId, enabled) {
  const box = useMemo(() => (enabled && roomId ? new RoomSvc(room, roomId) : null), [room, roomId, enabled]);
  const idle = useMemo(() => ({ bots: [], runs: new Map(), loaded: false }), []);
  const snap = box ? box.snapshot : () => idle;
  const s = useSyncExternalStore(box ? box.subscribe : NO_SUB, snap, snap);
  return useMemo(() => (box ? { ...s, reload: () => box.load() } : null), [box, s]);
}
const NO_SUB = () => () => {};

/** 서비스 봇 글의 이름 줄(Mac 과 같은 순서): 봇 이름 · "서비스 봇" · ○○님 · △△님의 요청 · 시각 */
export function SvcHead({ m, people }) {
  const asked = Number.isSafeInteger(m.meta?.svcAskedBy) && m.meta.svcAskedBy !== m.authorId ? people?.get(m.meta.svcAskedBy)?.name || '' : null;
  return (
    <div className="msg-head svc-head">
      <span className="msg-author">{m.meta.svcBot.name || SERVICE_BOT}</span>
      <span className="msg-role svc-tag">{SERVICE_BOT}</span>
      <span className="msg-role">{m.authorName}님</span>
      {asked !== null ? <span className="msg-role msg-request">{requestByLabel(asked)}</span> : null}
      <time className="msg-time">{clock(m.createdAt)}</time>
    </div>
  );
}

/**
 * 서비스 봇 진행 카드(설계안 7.6): 본문은 실행 Mac 이 쓴 글, 상태는 실행(svc.run)이 더 새로우면 그것을 따라요.
 * 확인 기다림의 [허용]·[거절]은 봇 주인에게만, 이 폰에 그 실행의 원격 승인이 와 있을 때만(실행 Mac 이 답을 받음).
 */
export function SvcRunCard({ m, names, me }) {
  const ctx = useContext(SvcRoomContext);
  const approvals = useContext(ApprovalContext);
  const [error, setError] = useState('');
  const run = ctx?.runs?.get(m.meta.svcBot.run) || null;
  const card = cardOf(m.body, run);
  const owner = m.authorId === me?.id;
  const ask = owner ? svcApprovals(approvals?.list).find((a) => Number(a.svcBot.runId) === m.meta.svcBot.run) : null;
  const state = card.state === 'plain' ? 'done' : card.state;
  return (
    <div className={`svc-card ${state}`}>
      {state === 'running' ? (
        <>
          <p className="svc-card-h acc"><Spinner small accent /><b>{card.step || '일하는 중'}</b>{run?.startedAt ? <span>{Math.max(1, Math.round((Date.now() - Date.parse(run.startedAt)) / 60e3))}분째</span> : null}</p>
          {card.steps.length ? <ul className="svc-steps">{card.steps.map((st, i) => <li key={i}><Icon.Check size={12} />{st}</li>)}</ul> : null}
        </>
      ) : null}
      {state === 'needs_owner' ? (
        <>
          <p className="svc-card-h warn"><Icon.Shield size={15} /><b>주인의 확인을 기다려요</b><span>기한 없음</span></p>
          {card.step ? <p className="svc-card-p">{card.step}</p> : null}
          {ask ? (
            <>
              {error ? <p className="inline-error" role="alert">{error}</p> : null}
              <div className="ap-btns svc-card-btns">
                <Busy className="btn" onClick={() => approvals.respond(ask, 'deny')} onError={(e) => setError(errorText(e))}>거절</Busy>
                <Busy className="btn primary" disabled={!ask.canRespond} onClick={() => approvals.respond(ask, 'once')} onError={(e) => setError(errorText(e))}>허용</Busy>
              </div>
              <p className="svc-card-mine"><Icon.Eye size={13} /> 단추는 나에게만 보여요</p>
            </>
          ) : null}
        </>
      ) : null}
      {state === 'waiting' || state === 'requeued' ? <p className="svc-card-h"><Icon.Clock size={15} /><span>주인 Mac이 꺼져 있어 기다려요{run?.expiresAt ? ` · ${clock(run.expiresAt)}까지` : ''}</span></p> : null}
      {state === 'cancelled' ? <p className="svc-card-h"><Icon.Pause size={15} /><span>실행을 멈췄어요.</span></p> : null}
      {state === 'failed' ? <p className="svc-card-h bad"><Icon.Close size={15} /><span>실행하지 못했어요: {card.error || failText('run_error')}</span></p> : null}
      {state === 'done' ? (
        <>
          {card.text ? <Markdown text={card.text} names={names} me={me?.name} /> : null}
          {card.chips.length ? (
            <div className="svc-chips">
              {card.chips.map((c, i) => { const x = chipOf(c); return x.url ? <a key={i} className="svc-chip acc" href={x.url} target="_blank" rel="noreferrer">{x.label}</a> : <span key={i} className="svc-chip">{x.label}</span>; })}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/**
 * 방 정보의 서비스 봇 줄(Mac ⋯ › 서비스 봇 창과 같은 목록, 설계안 7.5·7.8): 내 봇 [바꾸기]·[빼기]·[내 봇 두기], 다른 사람의 봇 [빼기](주인에게 알림).
 */
export function RoomSvcSection(props) {
  const ctx = useContext(SvcRoomContext);
  return ctx && !props.info?.archived ? <RoomSvcRows {...props} ctx={ctx} /> : null;
}
function RoomSvcRows({ room, roomId, info, toast, ctx }) {
  const svc = useSvc(room);
  const [pick, setPick] = useState(false);
  const [removing, setRemoving] = useState(null);
  const place = roomKind(info);
  const mine = ctx.bots.find((b) => b.mine);
  const others = ctx.bots.filter((b) => !b.mine);
  const myBots = svc.bots || [];
  const remove = async (b) => {
    await svc.store.unplace(roomId, b.id);
    await ctx.reload();
    void svc.store.load();
    haptic('ok');
    toast?.(b.mine ? `‘${b.name}’${josa(b.name, '을/를')} 뺐어요.` : `‘${b.name}’${josa(b.name, '을/를')} 뺐어요. ${b.ownerName || '주인'}님에게 알림이 갔어요.`);
  };
  const put = async (botId) => {
    await svc.store.place(roomId, botId);
    await ctx.reload();
    void svc.store.load();
    haptic('ok');
    setPick(false);
    toast?.('두었어요. 안내 줄이 남았어요.');
  };
  return (
    <section className="room-details-svc">
      <h3>{SERVICE_BOT} {ctx.bots.length ? ctx.bots.length : ''}</h3>
      <ul className="svc-rows">
        {mine ? (
          <li className="svc-row">
            <SvcFace bot={mine} size={36} />
            <span className="svc-row-text"><b>{mine.name} <em>내 봇</em></b><small>{[mine.placedAt ? `${dateText(mine.placedAt)}에 둠` : '', triggerSummary(mine.triggers)].filter(Boolean).join(' · ')}</small></span>
            {myBots.length > 1 ? <button type="button" className="btn small" onClick={() => { haptic('tap'); setPick(true); }}>바꾸기</button> : null}
            <Busy className="btn small" onClick={() => remove(mine)} onError={(e) => toast?.(errorText(e), 'bad')}>빼기</Busy>
          </li>
        ) : myBots.length ? (
          <li><button type="button" className="svc-row svc-add" onClick={() => { haptic('tap'); setPick(true); }}><span className="svc-run-icon acc" aria-hidden="true"><Icon.Plus size={16} /></span><span className="svc-row-text"><b>내 봇 두기</b><small>{thisRoom(place, '에')} 내 봇은 하나까지예요.</small></span></button></li>
        ) : null}
        {others.map((b) => (
          <li key={b.id} className="svc-row">
            <SvcFace bot={b} size={36} />
            <span className="svc-row-text"><b>{b.name} <em>{b.ownerName}님</em></b><small>트리거: {triggerSummary(b.triggers)}{b.canAsk ? '' : ' · 나는 부를 수 없어요'}</small></span>
            <button type="button" className="btn small" onClick={() => { haptic('tap'); setRemoving(b); }}>빼기</button>
          </li>
        ))}
      </ul>
      {!ctx.bots.length && !myBots.length ? <p className="sheet-note">{thisRoom(place, '에')} 둔 서비스 봇이 없어요.</p> : null}
      <Sheet open={pick} onClose={() => setPick(false)} title={mine ? '바꿀 내 봇' : '둘 내 봇'}>
        <p className="sheet-note">두면 {thisRoom(place, '에')} 안내 줄이 남아요.{place === 'dm' ? ' 다이렉트 메시지는 상대 동의 없이 둬요.' : ''}</p>
        <ul className="svc-place-list">
          {myBots.map((b) => (
            <li key={b.id}>
              <Busy className={`svc-place${mine?.id === b.id ? ' here' : ''}`} disabled={mine?.id === b.id} onClick={() => put(b.id)} onError={(e) => toast?.(errorText(e), 'bad')}>
                <SvcFace bot={b} size={32} />
                <span className="svc-row-text"><b>{b.name}</b><small>{mine?.id === b.id ? '지금 둔 봇' : mine ? `${mine.name}${josa(mine.name, '을/를')} 바꿔요` : `@${b.handle}`}</small></span>
              </Busy>
            </li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={removing ? `‘${removing.name}’${josa(removing.name, '을/를')} 뺄까요?` : '빼기'}>
        <p className="sheet-note">{removing?.ownerName || '주인'}님에게 알림이 가고 {thisRoom(place, '에')} 안내 줄이 남아요.</p>
        <div className="ap-btns">
          <button type="button" className="btn" onClick={() => setRemoving(null)}>취소</button>
          <Busy className="btn danger" onClick={async () => { await remove(removing); setRemoving(null); }} onError={(e) => toast?.(errorText(e), 'bad')}>빼기</Busy>
        </div>
      </Sheet>
    </section>
  );
}

/** 멘션 후보의 서비스 봇 줄(Mac 과 같은 글: "서비스 봇 · ○○님", 부를 수 없으면 흐리게 "○○님만 부를 수 있어요") */
export function SvcPick({ c }) {
  return (
    <>
      <SvcFace bot={c} size={28} />
      <span className="pick-name">@{c.name}</span>
      <small>{svcMentionRole(c)}</small>
    </>
  );
}


// ---------- 설정 › 연결(설계안 7.8 "보기와 [끊기]만", PR 8). 만들기(OAuth·토큰)·잇기는 Mac에서 해요.

const connWho = (c) => [c.providerLabel, c.label].filter(Boolean).join(' · ');
/** 설정 › 연결(폰): 서버 공개 주소(읽기 전용), 서버 연결(관리자), 내 연결([끊기]), 내 외부 계정([끊기]) */
/**
 * 봇 자세히의 연결 상태 줄(설계안 7.8: 읽기 전용, 끊김·승인 대기면 "Mac에서 고쳐 주세요").
 * 서버가 외부 연결을 켜지 않았으면(404) 그리지 않아요.
 */
function BotConnLines({ room, bot }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true;
    const load = () => room.api('GET', `/api/svc-bots/${bot.id}/connectors`).then((r) => { if (live) setList(r.connectors || []); }, () => { if (live) setList([]); });
    void load();
    const on = (msg) => { if ((msg?.type === 'svc.changed' && msg.botId === bot.id) || msg?.type === 'svc.connections') void load(); };
    room.on?.('event', on);
    return () => { live = false; room.off?.('event', on); };
  }, [room, bot.id]);
  return <BotConnList list={list} />;
}
/** 봇 자세히 연결 줄 아래 글: GitHub 앱 · GitLab·Jira 주소 · Slack 워크스페이스 · Gmail·Calendar 계정·이은 Mac·허용(보기만) */
export function connRowSub(k) {
  if (['gmail', 'calendar'].includes(k.provider)) {
    const g = k.connection?.google;
    const flag = k.provider === 'gmail' ? ((k.scopes || []).includes('send') ? '보내기 허용(늘 승인)' : '답장 초안만') : ((k.scopes || []).includes('write') ? '일정 메모 허용' : '읽기만');
    return [k.connection?.extAccount || '', g?.deviceName ? `${g.deviceName}에서 확인` : '', k.state === 'off' ? '이 봇에서 껐어요' : flag].filter(Boolean).join(' · ');
  }
  return [k.provider === 'github' ? (k.connection?.extAccount ? `${k.connection.extAccount} 앱` : '') : ['gitlab', 'jira', 'slack'].includes(k.provider) ? (k.provider === 'slack' && k.connection?.label ? `${k.connection.label} Slack 워크스페이스` : k.connection?.label || '') : k.connection?.extAccount || '', (k.scopes || []).join(', ')].filter(Boolean).join(' · ');
}
/** 연결 상태 줄 목록(그리기만) */
export function BotConnList({ list }) {
  if (!list?.length) return null;
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">연결 <span>{list.length}</span><em>바꾸기는 Mac에서</em></h2>
      <ul className="svc-rows">
        {list.map((k) => {
          const st = connStatusOf(k.status);
          const fix = ['relogin', 'admin'].includes(k.status);
          return (
            <li key={k.provider} className="svc-row">
              <span className="svc-row-main as-text">
                <span className="svc-row-text"><b>{k.providerLabel}</b><small>{fix ? 'Mac에서 고쳐 주세요' : connRowSub(k)}</small></span>
              </span>
              <span className={`svc-chip ${st.tone}`}>{st.label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function ConnectionsPage({ room, toast, onBack }) {
  const [data, setData] = useState(null);
  const [gh, setGh] = useState(null); // GitHub 앱 연결(PR 9): 내 설치·승인 대기·앱 설치 수
  const [ext, setExt] = useState({}); // GitLab·Jira 연결(PR 10)·Slack(PR 11): 토큰 종류·웹훅·답 계정·접두어·구성 토큰·봇 앱 수(보기만)
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const [inst, setInst] = useState(null);
  const load = async () => {
    try {
      const d = await room.api('GET', '/api/svc-connect');
      setData(d);
      setError('');
      setGh((d.providers || []).some((p) => p.id === 'github') ? await room.api('GET', '/api/svc-connect/github').catch(() => null) : null);
      const [gitlab, jira, slack] = await Promise.all(['gitlab', 'jira', 'slack'].map((p) => ((d.providers || []).some((x) => x.id === p) ? room.api('GET', `/api/svc-connect/${p}`).catch(() => null) : null)));
      setExt({ gitlab, jira, slack });
    } catch (e) { setError(errorText(e)); }
  };
  const forget = async (i) => { await room.api('DELETE', `/api/svc-connect/github/installs/${i.installationId}`); haptic('ok'); toast?.(`${i.account} 설치를 ohabout 에서 잊었어요.`); setInst(null); await load(); };
  useEffect(() => {
    void load();
    const on = (msg) => { if (msg?.type === 'svc.connections' || msg?.type === 'svc.changed') void load(); };
    room.on?.('event', on);
    return () => room.off?.('event', on);
  }, [room]); // eslint-disable-line react-hooks/exhaustive-deps
  // Slack [토큰 잊기](7.8 보기·[끊기]·[잊기]): 구성 토큰만 지우고 이미 만든 봇 앱은 그대로
  const forgetSlack = async (c) => { await room.api('POST', `/api/svc-connect/slack/${c.id}/forget`, {}); haptic('ok'); toast?.('구성 토큰을 지웠어요. 이미 만든 봇 앱은 그대로 돌아요.'); setOpen(null); await load(); };
  const drop = async (c) => { await room.api('DELETE', `/api/svc-connect/connections/${c.id}`); haptic('ok'); toast?.(`${c.providerLabel} 연결을 끊었어요. 이 연결을 쓰던 트리거는 멈췄어요.`); setOpen(null); await load(); };
  const unlink = async (i) => { await room.api('DELETE', `/api/svc-connect/identities/${i.provider}/${encodeURIComponent(i.extId)}`); haptic('ok'); toast?.('외부 계정을 끊었어요.'); await load(); };
  const label0 = (id) => (data?.providers || []).find((p) => p.id === id)?.label || id;
  const srv = data?.server || {};
  const reach = srv.reachable === true && srv.https ? '바깥에서 닿아요' : srv.problem || '아직 확인하지 않았어요';
  return (
    <div className="screen">
      <Header title="연결" onBack={onBack} />
      <div className="scroll grouped svc-conn-page">
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        {!data && !error ? <p className="svc-loading"><Spinner small /> 불러오는 중</p> : null}
        {data ? (
          <>
            <section className="svc-sec">
              <h2 className="svc-sec-h">이 서버</h2>
              <div className="svc-conn-row-m"><span className="svc-row-text"><b>서버 공개 주소</b><small>{srv.publicUrl || '(비어 있음)'}</small></span><span className={`svc-chip ${srv.usable ? 'ok' : 'bad'}`}>{reach}</span></div>
              {data.admin ? (data.serverConnections || []).map((c) => <ConnRowM key={c.id} c={c} sub={c.provider === 'github' && gh?.app ? `${c.extAccount} 앱 · 설치 ${gh.app.installs ?? 0}곳` : ''} />) : null}
            </section>
            <section className="svc-sec">
              <h2 className="svc-sec-h">내 연결</h2>
              {(data.mine || []).map((c) => <ConnRowM key={c.id} c={c} onOpen={setOpen} sub={extSubM(c, ext)} />)}
              <GithubRowsM gh={gh} onOpen={setInst} />
              {!(data.mine || []).length && !(gh?.installs || []).length && !gh?.pending ? <p className="svc-calm">아직 이은 연결이 없어요. 연결은 Mac의 설정 › 연결에서 이어요.</p> : null}
            </section>
            <section className="svc-sec">
              <h2 className="svc-sec-h">내 외부 계정</h2>
              {(data.identities || []).map((i) => (
                <div key={`${i.provider}:${i.extId}`} className="svc-conn-row-m">
                  <span className="svc-row-text"><b>{i.label || i.extId}</b><small>{label0(i.provider)} · {i.how === 'oauth' ? '로그인으로 이음' : i.how === 'email' ? '같은 이메일로 이음' : '직접 이음'}</small></span>
                  <Busy className="btn small" onClick={() => unlink(i)} onError={(e) => toast?.(errorText(e), 'bad')}>끊기</Busy>
                </div>
              ))}
              {!(data.identities || []).length ? <p className="svc-calm">이은 외부 계정이 없어요.</p> : null}
            </section>
            <p className="svc-mac-note"><Icon.Panel size={15} /> 연결 만들기·외부 계정 잇기는 Mac에서 해요.</p>
          </>
        ) : null}
      </div>
      <Sheet open={!!inst} onClose={() => setInst(null)} title={inst ? `GitHub · ${inst.account}` : ''}>
        {inst ? (
          <>
            <p className="sheet-note">{inst.repos.map((r) => r.name).join(', ') || '저장소 없음'}</p>
            <p className="sheet-note">잊으면 이 설치의 저장소를 봇에서 선택할 수 없어요. GitHub 쪽 앱 지우기는 GitHub 설정에서 해요.</p>
            <Busy className="btn danger wide big" onClick={() => forget(inst)} onError={(e) => toast?.(errorText(e), 'bad')}>잊기</Busy>
          </>
        ) : null}
      </Sheet>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? connWho(open) : ''}>
        {open ? (
          <>
            <p className="sheet-note">{[open.provider === 'google' ? extSubM(open) : open.baseUrl, open.bots ? `봇 ${open.bots}개가 써요` : '쓰는 봇 없음', open.lastError ? `마지막 오류: ${open.lastError}` : ''].filter(Boolean).join(' · ')}</p>
            <p className="sheet-note">끊으면 이 연결을 쓰는 봇의 트리거가 멈춰요. 다시 이으려면 Mac에서 해요.{open.provider === 'gitlab' ? ' 서버가 만든 웹훅은 지우고, 토큰은 GitLab 설정에서 지워 주세요.' : open.provider === 'jira' ? ' 서버가 만든 웹훅은 지우고, API 토큰은 Atlassian 계정 설정에서 지워 주세요.' : open.provider === 'slack' ? ' 이 워크스페이스에 만든 봇 앱은 Slack 에서 지워요. 앱은 두고 구성 토큰만 지우려면 [토큰 잊기]를 눌러요.' : open.provider === 'google' ? ` Google 토큰은 ${open.google?.deviceName || '그 Mac'}의 키체인에 있어서, 그 Mac 이 다음 확인 때(켜져 있으면 1분 안) Google 에서 폐기하고 지워요.` : ''}</p>
            {open.provider === 'slack' && (ext.slack?.connections || []).find((x) => x.id === open.id)?.hasToken ? <Busy className="btn wide big" onClick={() => forgetSlack(open)} onError={(e) => toast?.(errorText(e), 'bad')}>토큰 잊기</Busy> : null}
            <Busy className="btn danger wide big" onClick={() => drop(open)} onError={(e) => toast?.(errorText(e), 'bad')}>끊기</Busy>
          </>
        ) : null}
      </Sheet>
    </div>
  );
}
/** 내 연결의 GitLab·Jira·Slack·Google 줄 아래 글(보기만): 토큰 종류·웹훅·만료 / 답 계정·종류·부르는 말·웹훅 / 워크스페이스·구성 토큰·봇 앱 수 */
const HOOK_M = { ok: '웹훅 받는 중', manual: '웹훅 손으로 만들기', failed: '웹훅 실패' };
export function extSubM(c, ext = {}) {
  if (c.provider === 'gitlab') {
    const g = (ext.gitlab?.connections || []).find((x) => x.id === c.id);
    if (!g) return '';
    const hooks = g.hooks || [];
    return [g.tokenKind === 'personal' ? `@${g.user?.username || g.account} · 개인 토큰` : `봇 사용자 ${g.user?.name || g.account}`, `웹훅 ${hooks.length}개${hooks.some((h) => h.state !== 'ok') ? '(손볼 것 있음)' : ''}`, g.expiresAt ? `토큰 ${g.expiresAt.slice(0, 10)}까지` : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'jira') {
    const j = (ext.jira?.connections || []).find((x) => x.id === c.id);
    if (!j) return '';
    return [`답 계정 ${j.account}`, j.flavor === 'cloud' ? 'Cloud' : 'Data Center', `부르는 말 ${j.prefix}`, j.hook ? HOOK_M[j.hook.state] || '' : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'google') {
    // Google(PR 12): 토큰은 그 Mac 키체인에만 있어 폰은 보기·[끊기]만(다시 로그인·마법사는 Mac)
    const g = c.google;
    return [c.extAccount, g?.deviceName ? `${g.deviceName}에서 연결` : '', g?.testing ? '테스트 모드(7일마다 다시 로그인)' : '', c.status === 'relogin' ? '다시 로그인은 Mac에서' : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'slack') {
    const w = (ext.slack?.connections || []).find((x) => x.id === c.id);
    if (!w) return '';
    return [`${w.teamName} 워크스페이스`, w.hasToken ? '구성 토큰 보관 중' : '구성 토큰 없음', `봇 앱 ${w.apps}개`].join(' · ');
  }
  return '';
}
/** 내 연결의 GitHub 줄(내 설치·조직 승인 대기, 보기와 [잊기]만) */
export function GithubRowsM({ gh, onOpen }) {
  return (
    <>
      {(gh?.installs || []).map((i) => (
        <button key={i.installationId} type="button" className="svc-conn-row-m as-btn" onClick={() => { haptic('tap'); onOpen(i); }}>
          <span className="svc-row-text"><b>GitHub · {i.account}</b><small>{i.accountType === 'Organization' ? '조직' : '개인'} · 저장소 {i.repos.length}개{gh.linked?.[0] ? ` · ${gh.linked[0].label}` : ''}</small></span>
          <span className={`svc-chip ${i.suspended ? 'warn' : 'ok'}`}>{i.suspended ? '멈춤' : '연결됨'}</span>
          <Icon.Right size={16} className="nav-chev" />
        </button>
      ))}
      {gh?.pending ? <div className="svc-conn-row-m"><span className="svc-row-text"><b>GitHub · 조직 승인 대기</b><small>조직 소유자가 승인하면 저장소가 보여요</small></span><span className="svc-chip warn">관리자 승인 대기</span></div> : null}
    </>
  );
}
function ConnRowM({ c, onOpen, sub = '' }) {
  const st = connStatusOf(c.status);
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag className={`svc-conn-row-m${onOpen ? ' as-btn' : ''}`} {...(onOpen ? { type: 'button', onClick: () => { haptic('tap'); onOpen(c); } } : {})}>
      <span className="svc-row-text"><b>{connWho(c)}</b><small>{[sub, c.baseUrl && c.provider !== 'google' ? c.baseUrl.replace(/^https?:\/\//, '') : '', c.bots ? `봇 ${c.bots}개` : ''].filter(Boolean).join(' · ')}</small></span>
      <span className={`svc-chip ${st.tone}`}>{st.label}</span>
      {onOpen ? <Icon.Right size={16} className="nav-chev" /> : null}
    </Tag>
  );
}
