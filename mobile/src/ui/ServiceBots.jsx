// 폰의 서비스 봇 화면(서비스 봇 설계안 7.8, 목업 30~36·94).
//   · 에이전트 탭 머리의 나눔 칩 [작업 · 서비스 봇] → 서비스 봇 칸: 모든 봇의 "내 확인 필요" 한 목록(질문 한 줄 + 단추) → 진행 중 → 곧 실행 → [내 봇 N개 ›]
//   · 봇 목록 → 봇 자세히: 위 나눔 [홈 · 대화 · 설정](2026-12-13, Mac 의 탭 셋과 같음)
//       홈: 확인 필요 · 진행 중·기다리는 중 · 최근 실행(눌러 읽기만)
//       대화: 봇에게 시키기·설정 카드·칩(BotChat.jsx)
//       설정: 에이전트(플랫폼·모델·추론 강도·권한 방식) · 트리거([켜기]/[멈춤]) · 둘러보기·기억 정리(보기만 + 기억 정리 [되돌리기], PR 13) · 연결 · 둔 곳([빼기]·[두기]) · [멈춤]
//   · 채널 글: 봇 이름 + "서비스 봇" + 주인, 진행 카드(승인 단추는 주인에게만), 방 정보의 서비스 봇 줄
// 폰에서 하지 않음(결정 7): 만들기, 트리거 폼 고치기, 연결 설치·로그인, 기억, [지금 실행]. 그런 일은 "Mac에서 해요" 한 줄로 알려요.
// 2026-12-13 부터 폰도 봇 대화·설정 카드 적용·에이전트와 권한 방식 바꾸기를 해요(설정은 이 폰 열쇠로 다시 잠가 저장, bridge/session.js svcSaveSettings).
// 두기·빼기는 서버 배치 줄 하나만 넣고 지워요(봇은 계정이 아니라 열쇠 건네기가 없음, 설계안 2.3 가·결정 4).
import React, { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { HOME_SVC_KINDS, agoText, cardOf, chipOf, homeSvcGroups, homeSvcItems, svcMentionRole, took, triggerSummary, triggerTitle } from '@app/lib/serviceBots.js';
import { aiCheckLabel, aiLabelOf, clock, dateText, initial } from '@app/lib/format.js';
import { EXT_ACT_DONE, extActLoop, connStatusOf, extAskTitle, extWho, failText, autoScheduleText, upkeepLine } from '@app/lib/svcText.js';
import { josa, roomKind, thisRoom } from '@core/roomTerms.mjs';
import { requestByLabel } from '@core/botName.mjs';
import { extLabelText, runLogSteps } from '@core/serviceBotText.mjs';
import { Busy, Empty, Header, Icon, RoomContext, Section, Sheet, Spinner, errorText, haptic } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { MacWaitNotice } from './MacWaitNotice.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import { aiName, isAgentId } from './aiState.js';
import { AGENT_PLATFORMS } from '../../../app/electron/agentPlatforms.mjs';
import { roomsInSpace } from './workspace.js';
import {
  RoomSvc, revertUpkeepOnMac, askKind, askQuestion, askWhere, botChip, botNameOf, endedRuns, liveRuns, loadRunLog, missedOf, needCount, nextOf, placeChoices, placeName, placeNote, runStateText, runTitle, svcApprovals, svcStore, upcoming,
} from './serviceBots.js';
import { autoTrigger, openSuggestions, plainTriggers, upkeepRevertible } from '@core/serviceBotAuto.mjs';
import { BotAiRows, BotChatPane } from './BotChat.jsx';
import './serviceBots.css';

const OBJ = '을/를'; // hangul-ok: josa patterns for the ko helper (never shown)
const TO = '으로/로'; // hangul-ok: josa pattern for the ko helper (never shown)
const AT = '에'; // hangul-ok: josa pattern for the ko helper (never shown)

/** 내 서비스 봇 자료(로그인마다 하나, serviceBots.js SvcStore) */
export function useSvc(room) {
  const store = svcStore(room);
  const s = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return { ...s, store };
}

function SvcRefreshError({ svc }) {
  const { t } = useT();
  const problem = svc.error || svc.extError;
  if (!problem) return null;
  return (
    <div className="inline-error" role="alert">
      <span>{problem}</span>
      <Busy className="btn small" onClick={() => svc.error ? svc.store.load() : svc.store.loadExtAsks()}>{t('common.retry')}</Busy>
    </div>
  );
}

/** 봇 얼굴: 둥근 네모 + 첫 글자 + 오른쪽 아래 번개(Mac SvcAvatar 와 같은 모양) */
export function SvcFace({ bot, size = 40 }) {
  const { t } = useT();
  const tone = (Number(bot?.id) || 0) % 6;
  return (
    <span className={`svc-face t${tone}`} style={{ '--sz': `${size}px` }} aria-hidden="true">
      {initial(bot?.name || bot?.botName || t('mobile.svc.botFallback'))}
      <i className="svc-face-bolt"><Icon.Bolt size={Math.max(9, Math.round(size * 0.28))} /></i>
    </span>
  );
}

// ---------- 에이전트 탭의 나눔 칩

/** [작업 · 서비스 봇 n](목업 30): 서비스 봇 쪽 숫자는 내 확인 필요 수(주황) */
export function AgentSeg({ value, onChange, count = 0 }) {
  const { t } = useT();
  const items = [{ id: 'tasks', label: t('mobile.svc.tabTasks') }, { id: 'svc', label: t('chat.msg.svcBot') }];
  return (
    <div className="seg seg-n svc-seg" role="tablist" aria-label={t('mobile.svc.segLabel')} style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
      {items.map((it) => (
        <button key={it.id} type="button" role="tab" aria-selected={value === it.id} className={value === it.id ? 'on' : ''}
          aria-label={it.id === 'svc' && count ? t('mobile.svc.segNeed', { label: it.label, n: count }) : it.label}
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
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const [error, setError] = useState('');
  const q = askQuestion(a);
  const answer = (v) => approvals.respond(a, v);
  return (
    <div className="svc-ask" role="group" aria-label={`${botNameOf(a, t)} ${askKind(a)}`}>
      <button type="button" className="svc-ask-open" onClick={() => { haptic('tap'); approvals.open(a.id); }}>
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={{ id: a.svcBot.botId, name: botNameOf(a, t) }} size={26} /><b>{botNameOf(a, t)}</b><span>· {askKind(a)}</span></>
            : <><span className="svc-ask-icon" aria-hidden="true"><Icon.Shield size={16} /></span><b>{askKind(a)}</b></>}
        </span>
        <span className="svc-ask-q">{q.before}{q.code ? <code>{q.code}</code> : null}{q.text}</span>
        {/* 어디서 · 언제("3분 전", Mac 이 실은 만든 시각. 옛 Mac 은 시각이 없어 비움, 목업 31) */}
        {where || a.createdAt ? <span className="svc-ask-sub">{[where, agoText(a.createdAt)].filter(Boolean).join(' · ')}</span> : null}
      </button>
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      {a.canRespond ? (
        <div className="ap-btns svc-ask-btns">
          <Busy className="btn" onClick={() => answer('deny')} onError={(e) => setError(errorText(e))}>{t('ui.reject')}</Busy>
          <Busy className="btn primary" onClick={() => answer('once')} onError={(e) => setError(errorText(e))}>{t('chat.approval.allow')}</Busy>
        </div>
      ) : <p className="svc-ask-mac"><Icon.Panel size={15} /> {t('mobile.svc.macAnswer')}</p>}
    </div>
  );
}

/** 실행하지 못한 요청(만료·실패, 봉한 채 7일): [다시 보내기] */
function MissedCard({ item, bot, where, store, toast, showBot = true }) {
  const { t } = useT();
  return (
    <div className="svc-ask gray" role="group">
      <div className="svc-ask-open static">
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={bot} size={26} /><b>{bot.name}</b><span>· {t('mobile.svc.missedTitle')}</span></>
            : <><span className="svc-ask-icon gray" aria-hidden="true"><Icon.Clock size={16} /></span><b>{t('mobile.svc.missedTitle')}</b></>}
        </span>
        <span className="svc-ask-q">{item.state === 'expired' ? t('bots.homeLine.expired') : t('bots.homeLine.failed')}</span>
        <span className="svc-ask-sub">{[runWord(item.kind), where, agoText(item.createdAt), t('bots.homeTab.resendWindow')].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="ap-btns svc-ask-btns one">
        <Busy className="btn" onClick={async () => { await store.retry(bot.id, item.id); haptic('ok'); toast?.(t('home.svc.resent')); }} onError={(e) => toast?.(errorText(e), 'bad')}>
          <Icon.Refresh size={15} /> {t('home.svc.resend')}
        </Busy>
      </div>
    </div>
  );
}
// 실행을 깨운 것의 이름(모르는 종류는 받은 글자 그대로). 읽는 때 번역해요.
const RUN_KINDS = ['mention', 'webhook', 'schedule', 'chat', 'manual', 'ext'];
const runWord = (kind) => (RUN_KINDS.includes(kind) ? tNow(`bots.runKind.${kind}`) : kind);

// ---------- 외부 요청(PR 8, 목업 36): 목록 밖 사람의 부르기·고리 한도 멈춤

const extSub = (a) => [[a.providerLabel || a.provider, extLabelText(a.ref, tNow)].filter(Boolean).join(' '), agoText(a.createdAt)].filter(Boolean).join(' · ');

/** 내 확인 필요의 외부 요청 카드: 질문 한 줄 + [무시] [이번만 실행]. 줄을 누르면 시트(요청 첫 줄·늘 허용·안전 모드 안내) */
export function ExtAskCard({ a, onOpen, onAct, toast, showBot = true }) {
  const { t } = useT();
  const loop = a.reason === 'loop';
  const expired = a.state === 'expired';
  return (
    <div className={`svc-ask svc-external-request${expired ? ' gray' : ''}`} role="group" aria-label={loop ? t('mobile.svc.extLoop') : t('mobile.svc.extOut')}>
      <button type="button" className="svc-ask-open" onClick={(e) => {
        e.currentTarget.focus({ preventScroll: true }); // iOS에서도 시트를 닫으면 이 요청으로 돌아옵니다.
        haptic('tap');
        onOpen(a);
      }}>
        <span className="svc-ask-head">
          {showBot ? <><SvcFace bot={{ id: a.botId, name: a.botName }} size={26} /><b>{a.botName}</b><span>· {loop ? t('mobile.svc.extLoop') : t('mobile.svc.extOut')}</span></>
            : <><span className="svc-ask-icon" aria-hidden="true"><Icon.Shield size={16} /></span><b>{loop ? t('mobile.svc.extLoop') : t('mobile.svc.extOut')}</b></>}
        </span>
        <span className="svc-ask-q">{loop ? t('mobile.svc.loopSummary') : t('bots.ext.askTitle.call', { who: extWho(a.extUser), bot: a.botName || t('bots.serviceBot'), where: '' })}</span>
        <span className="svc-ask-sub">{[extSub(a), expired ? t('mobile.svc.extExpiredSub') : ''].filter(Boolean).join(' · ')}</span>
      </button>
      <div className="ap-btns svc-ask-btns">
        <Busy className="btn" onClick={() => onAct(a, 'ignore')} onError={(e) => toast?.(errorText(e), 'bad')}>{t('home.svc.ignore')}</Busy>
        <Busy className="btn primary" onClick={() => onAct(a, 'once')} onError={(e) => toast?.(errorText(e), 'bad')}>{expired ? t('home.svc.resend') : loop ? t('home.svc.runLoop') : t('home.svc.runOnce')}</Busy>
      </div>
    </div>
  );
}

/** 외부 요청 시트(목업 36): 누가·어디서 · 요청 첫 줄(남의 글, 자료로만) · 원본에 단 안내 · 이번만 실행하면 안전 모드 · [무시] [늘 허용] [이번만 실행] */
export function ExtAskSheet({ a, onAct, onClose }) {
  const { t } = useT();
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [a?.id]);
  if (!a) return <Sheet open={false} onClose={onClose} title={t('mobile.svc.extOut')} />;
  const loop = a.reason === 'loop';
  const act = async (action) => { try { if (await onAct(a, action) !== false) onClose(); } catch (e) { setError(errorText(e)); } };
  return (
    <Sheet open={!!a} onClose={onClose} title={loop ? t('mobile.svc.extSheetLoop') : t('mobile.svc.extOut')}>
      <div className="svc-ext-sheet">
        <h3>{extAskTitle(a)}</h3>
        <p className="svc-ext-where">{extSub(a)}</p>
        {a.preview ? <div className="svc-ext-quote"><small>{t('home.svc.quoteTitle')}</small><p>{a.preview}</p></div> : null}
        <dl className="svc-ext-facts">
          {!loop ? <><dt>{t('mobile.svc.extNoteOn', { where: a.providerLabel || t('bots.ext.original') })}</dt><dd>{t('mobile.svc.extReply')}</dd></> : <><dt>{t('mobile.svc.extWhy')}</dt><dd>{t('mobile.svc.extWhyBody')}</dd></>}
          <dt>{loop ? t('mobile.svc.extIfLoop') : t('mobile.svc.extIfOnce')}</dt><dd>{loop ? t('mobile.svc.extLoopBody') : t('mobile.svc.extOnceBody')}</dd>
        </dl>
        <p className="sheet-note"><Icon.Clock size={14} /> {t('mobile.svc.extFade')}</p>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="svc-ext-btns">
          <Busy className="btn" onClick={() => act('ignore')}>{t('home.svc.ignore')}</Busy>
          {!loop ? <Busy className="btn" onClick={() => act('always')}>{t('home.svc.allowAlways')}</Busy> : null}
          <Busy className="btn primary" onClick={() => act('once')}>{a.state === 'expired' ? t('home.svc.resend') : loop ? t('home.svc.runLoop') : t('home.svc.runOnce')}</Busy>
        </div>
      </div>
    </Sheet>
  );
}

/** 외부 요청 답하기(폰): 끝나면 알림 글 */
function useExtAct(svc, toast) {
  return async (a, action) => {
    if (!await svc.store.actExt(a.id, action)) return false;
    haptic('ok');
    toast?.(a.reason === 'loop' && action === 'once' ? extActLoop() : EXT_ACT_DONE[action]);
  };
}

/** 둘러보기 제안 카드(홈): 봇 · 둘러보기 제안 / 제안 제목 / 첫 줄 · 언제 / [넘기기] [시키기](Mac 홈과 같은 답하기, store.suggest) */
function SuggestCard({ it, store, toast }) {
  const { t } = useT();
  const s = it.sug;
  const act = async (action) => { await store.suggest(it.botId, s, action); haptic('ok'); if (action === 'asked') toast?.(t('mobile.svc.suggestToast')); };
  return (
    <div className="svc-ask gray" role="group" aria-label={t('mobile.svc.suggestAria', { name: it.botName })}>
      <div className="svc-ask-open static">
        <span className="svc-ask-head"><SvcFace bot={{ id: it.botId, name: it.botName }} size={26} /><b>{it.botName}</b><span>· {t('bots.homeLine.suggest')}</span></span>
        <span className="svc-ask-q">{s.title}</span>
        <span className="svc-ask-sub">{[s.body.split('\n')[0], agoText(s.at)].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="ap-btns svc-ask-btns">
        <Busy className="btn" onClick={() => act('dismissed')} onError={(e) => toast?.(errorText(e), 'bad')}>{t('home.svc.skip')}</Busy>
        <Busy className="btn primary" onClick={() => act('asked')} onError={(e) => toast?.(errorText(e), 'bad')}>{t('home.svc.assign')}</Busy>
      </div>
    </div>
  );
}

const HOME_GROUPS = [
  { id: 'live', title: 'home.svc.group.live', empty: 'home.svc.empty.live', icon: (l) => (l.run.state === 'running' ? <Spinner small accent /> : l.run.state === 'needs_owner' ? <Icon.Shield size={16} /> : <Icon.Clock size={16} />) },
  { id: 'soon', title: 'home.svc.group.soon', empty: 'home.svc.empty.soon', icon: (l) => (l.tone === 'wait' ? <Icon.Pause size={16} /> : <Icon.Clock size={16} />) },
  { id: 'recent', title: 'home.svc.group.recent', empty: 'home.svc.empty.recent', icon: (l) => (l.run.state === 'failed' ? <Icon.Close size={16} /> : l.run.state === 'cancelled' ? <Icon.Pause size={16} /> : <Icon.Check size={16} />) },
];

/**
 * 홈의 "서비스 봇" 섹션(Mac 홈 카드와 같은 규칙 homeSvcItems·homeSvcGroups): 맨 위 내 확인 필요(승인·PC 작업 확인 → 외부 요청 → 실행하지 못한 요청 → 둘러보기 제안, 5개까지),
 * 그 아래 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과(줄을 누르면 그 봇 화면, onBot).
 * 확인 필요 종류가 둘 이상이면 가로 칩(전체·승인·외부 요청·제안·실패, 센 수), 고른 칩은 이 폰에 기억(room.prefs homeSvcKind).
 * 봇이 없거나 보일 것이 하나도 없으면 아무것도 그리지 않아요. [모두 보기]는 내 확인 필요 전체(onMore). initialKind 를 주면 그 전체 화면(확인 필요만).
 */
export function HomeSvcSection({ room, rooms = [], space, toast, Group, onMore, onBot = null, initialKind = null }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const [extOpen, setExtOpen] = useState(null);
  const extAct = useExtAct(svc, toast);
  const title = roomTitleOf(rooms);
  const raw = svcApprovals(approvals?.list);
  const asks = raw.map((a) => ({ ...a, id: a.id, botId: Number(a.svcBot.botId), botName: botNameOf(a, t), roomId: a.scope?.roomId ?? null, createdAt: a.createdAt }));
  // 종류 칩(전체·승인·외부 요청·제안·실패, Mac 홈 카드와 같은 종류): 고른 것은 이 폰에 기억
  const full = initialKind !== null;
  const [kind, setKindState] = useState(() => initialKind ?? (room.prefs?.get?.('homeSvcKind') || 'all'));
  const setKind = (v) => { setKindState(v); if (!full) room.prefs?.set?.('homeSvcKind', v); };
  const roomIds = useMemo(() => new Set(roomsInSpace(rooms, space).map((r) => r.id)), [rooms, space]);
  const res = homeSvcItems({ enabled: true, bots: svc.bots, asks, extAsks: svc.extAsks, inbox: svc.inbox, runs: svc.runs, roomOk: (id) => !space || space.isDefault || roomIds.has(id), max: full ? Infinity : undefined, kind, keepKind: full });
  const { items, total, counts } = res;
  const groups = full ? null : homeSvcGroups({ enabled: true, bots: svc.bots, runs: svc.runs, triggers: svc.triggers, roomOk: (id) => !space || space.isDefault || roomIds.has(id), roomTitle: title, now: Date.now() });
  const others = groups ? groups.counts.live + groups.counts.soon + groups.counts.recent : 0;
  const emptyText = res.kind === 'all' ? t('home.svc.nothing') : t('mobile.svc.emptyKind');
  const problem = svc.error || svc.extError;
  if (!full && !total && !problem && !others) return null;
  const kinds = HOME_SVC_KINDS.filter((k) => k.id === 'all' || k.id === res.kind || counts[k.id] > 0);
  const botOf = (id) => (svc.bots || []).find((b) => b.id === id) || { id, name: t('chat.msg.svcBot') };
  return (
    <Group title={t('home.svc.title')} n={total} link={t('home.board.viewAll')} onLink={onMore ? () => onMore(res.kind) : null}>
      {!full ? <h3 className="svc-sec-h home-svc-h">{t('home.svc.needMe')}{total ? <span>{total}</span> : null}</h3> : null}
      {kinds.length > (full ? 1 : 2) ? (
        <div className="chat-chips home-svc-kinds" role="group" aria-label={t('home.svc.kindsLabel')}>
          {kinds.map((k) => (
            <button key={k.id} type="button" className={`chat-chip${res.kind === k.id ? ' on' : ''}`} aria-pressed={res.kind === k.id} onClick={() => { haptic('select'); setKind(k.id); }}>
              <span className="chat-chip-name">{k.label}</span>{k.id !== 'all' ? <span className="home-svc-kind-n">{counts[k.id]}</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div className="svc-pane home-svc">
        <SvcRefreshError svc={svc} />
        {full && !items.length && !problem ? <p className="svc-calm" role="status">{svc.bots === null || svc.extLoading ? t('bots.loading') : emptyText}</p> : null}
        {!full && !items.length ? <p className="sec-empty">{emptyText}</p> : null}
        {items.map((it) => (it.kind === 'ask' ? <AskCard key={it.key} a={raw.find((a) => a.id === it.ask.id)} where={askWhere(it.ask, title)} />
          : it.kind === 'ext' ? <ExtAskCard key={it.key} a={it.ext} onOpen={setExtOpen} onAct={extAct} toast={toast} />
            : it.kind === 'missed' ? <MissedCard key={it.key} item={it.item} bot={botOf(it.botId)} where={it.item.roomId ? title(it.item.roomId) : ''} store={svc.store} toast={toast} />
              : <SuggestCard key={it.key} it={it} store={svc.store} toast={toast} />))}
        {groups ? HOME_GROUPS.map((g) => (
          <section key={g.id} className="home-svc-group" data-home-svc-group={g.id}>
            <h3 className="svc-sec-h home-svc-h">{t(g.title)}{groups.counts[g.id] ? <span>{groups.counts[g.id]}</span> : null}</h3>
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
            ) : <p className="sec-empty">{t(g.empty)}</p>}
          </section>
        )) : null}
      </div>
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
    </Group>
  );
}

const QueueGroup = ({ children }) => children;

export function SvcQueueScreen({ room, rooms, space, toast, kind = 'all', onBack }) {
  const { t } = useT();
  return (
    <div className="screen svc-queue-screen">
      <Header title={t('mobile.svc.queueTitle')} onBack={onBack} />
      <div className="scroll grouped">
        <HomeSvcSection room={room} rooms={rooms} space={space} toast={toast} Group={QueueGroup} initialKind={kind} />
      </div>
    </div>
  );
}

const roomTitleOf = (rooms) => (id) => { const r = rooms.find((x) => x.id === Number(id)); return r ? placeName(r) : ''; };

// ---------- 에이전트 탭 › 서비스 봇 칸

/** 서비스 봇 칸(목업 31·31b·94): 내 확인 필요 → 진행 중 → 곧 실행 → [내 봇 N개 ›] */
export function SvcPane({ room, rooms = [], toast, onBots, onBot }) {
  const { t } = useT();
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
  if (svc.bots === null) return <div className="svc-pane"><p className="svc-loading"><Spinner small /> {t('bots.loading')}</p></div>;
  return (
    <div className="svc-pane">
      <SvcRefreshError svc={svc} />
      {checkN || ext.length ? (
        <section className="svc-sec" aria-label={t('mobile.svc.needAria', { n: checkN })}>
          <h2 className="svc-sec-h">{t('home.svc.needMe')} <span>{checkN}</span></h2>
          {asks.map((a) => <AskCard key={a.id} a={a} where={askWhere(a, title)} />)}
          {ext.map((a) => <ExtAskCard key={a.id} a={a} onOpen={setExtOpen} onAct={extAct} toast={toast} />)}
          {missed.map(({ bot, item }) => <MissedCard key={item.id} item={item} bot={bot} where={item.roomId ? title(item.roomId) : ''} store={svc.store} toast={toast} />)}
        </section>
      ) : null}
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
      {live.length ? (
        <section className="svc-sec">
          <h2 className="svc-sec-h">{t('ai.chat.goalState.active')} <span>{live.length}</span></h2>
          <ul className="svc-rows">
            {live.map(({ bot, run }) => (
              <li key={run.id}>
                <button type="button" className="svc-row" onClick={() => { haptic('tap'); onBot(bot.id); }}>
                  <SvcFace bot={bot} size={36} />
                  <span className="svc-row-text"><b>{bot.name} · {runTitle(run, svc.triggers[bot.id], bot.name)}</b><small>{runStateText(run)}{run.roomId ? ` · ${t('mobile.svc.resultTo', { where: title(run.roomId) })}` : ''}</small></span>
                  {run.state === 'waiting_mac' ? <Icon.Clock size={18} className="svc-row-end" /> : run.state === 'needs_owner' ? <Icon.Shield size={18} className="svc-row-end warn" /> : <Spinner small accent />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {soon.length ? (
        <section className="svc-sec">
          <h2 className="svc-sec-h">{t('mobile.svc.soon')}</h2>
          <ul className="svc-rows">
            {soon.map((u) => (
              <li key={u.trigger.id} className="svc-row">
                <SvcFace bot={u.bot} size={36} />
                <span className="svc-row-text"><b>{u.bot.name} · {u.title}</b><small>{u.target ? t('mobile.svc.resultTo', { where: u.target }) : t('bots.line.botScreen')}</small></span>
                <Busy className="btn small" onClick={async () => { await svc.store.setTriggerState(u.bot.id, u.trigger.id, 'paused'); haptic('ok'); toast?.(t('mobile.svc.pausedSched', { title: u.title })); }} onError={(e) => toast?.(errorText(e), 'bad')}>{t('ai.status.stopped')}</Busy>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {!checkN && !ext.length && !live.length && !soon.length && bots.length && !svc.error && !svc.extError && !svc.extLoading ? <p className="svc-calm"><Icon.Check size={16} /> {t('home.svc.nothing')}</p> : null}
      {bots.length ? (
        <button type="button" className="svc-all" onClick={() => { haptic('tap'); onBots(); }}>
          <span>{t('mobile.svc.myBotsN', { n: bots.length })}</span><Icon.Right size={16} />
        </button>
      ) : !svc.error && (
        <Empty icon="Bot" title={t('bots.list.emptyTitle')}>{t('mobile.svc.noBotsHelp')}</Empty>
      )}
      <p className="svc-mac-note"><Icon.Panel size={15} /> {t('mobile.svc.macOnlyMake')}</p>
    </div>
  );
}

// ---------- 봇 목록

export function SvcBotsScreen({ room, onBack, onOpen }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const asks = svcApprovals(approvals.list);
  // 확인할 것이 있는 봇이 먼저, 그다음 이름 차례(Mac 목록의 "확인 필요" 묶음과 같은 뜻)
  const need = (bot) => asks.filter((a) => Number(a.svcBot.botId) === bot.id).length + missedOf(svc.inbox[bot.id]).length;
  const bots = [...(svc.bots || [])].sort((a, b) => (need(b) > 0) - (need(a) > 0) || a.name.localeCompare(b.name, 'ko'));
  return (
    <div className="screen">
      <Header title={t('mobile.svc.myBots')} onBack={onBack} />
      <div className="scroll grouped">
        {svc.bots === null ? <p className="svc-loading"><Spinner small /> {t('common.loading')}</p> : null}
        {svc.bots && !bots.length ? <Empty icon="Bot" title={t('bots.list.emptyTitle')}>{t('mobile.svc.noBotsShort')}</Empty> : null}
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
  const { t } = useT();
  const approvals = useContext(ApprovalContext);
  const svc = useSvc(room);
  const [placing, setPlacing] = useState(false);
  const [openRun, setOpenRun] = useState(null);
  const [extOpen, setExtOpen] = useState(null);
  const extAct = useExtAct(svc, toast);
  const [seg, setSeg] = useState(null); // 'home' | 'chat' | 'settings'(처음은 확인할 것이 있으면 홈, 없으면 대화)
  const bot = (svc.bots || []).find((b) => b.id === botId);
  const title = roomTitleOf(rooms);
  if (!bot) {
    return (
      <div className="screen">
        <Header title={t('nav.lists.svcbot')} onBack={onBack} />
        <div className="scroll">{svc.bots === null ? <p className="svc-loading"><Spinner small /> {t('common.loading')}</p> : <Empty icon="Bot" title={t('mobile.svc.notFound')}>{t('mobile.svc.notFoundHelp')}</Empty>}</div>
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
  const toggleTrigger = async (tg) => { const next = tg.state === 'on' ? 'paused' : 'on'; await svc.store.setTriggerState(bot.id, tg.id, next); haptic('ok'); toast?.(next === 'on' ? t('mobile.svc.trigOn') : t('mobile.svc.trigPaused')); };
  const togglePause = async () => {
    await svc.store.setBotState(bot.id, paused ? 'on' : 'paused');
    haptic('ok');
    toast?.(t(paused ? 'mobile.svc.botResumed' : 'mobile.svc.botPaused', { name: bot.name, object: josa(bot.name, OBJ) }));
  };
  const unplace = async (p) => {
    await svc.store.unplace(p.roomId, bot.id);
    await svc.store.loadBot(bot.id, { bot: true });
    haptic('ok');
    toast?.(t('mobile.svc.unplaced', { where: p.room ? placeName(p.room) : t('mobile.svc.elsewhere') }));
  };
  const view = seg || (asks.length || missed.length || botExt.length ? 'home' : 'chat');
  const segLabel = {
    home: t('bots.tab.home'),
    chat: t('bots.tab.chat'),
    settings: t('bots.tab.settings'),
  };
  const segs = [['home', segLabel.home, asks.length + missed.length + botExt.length], ['chat', segLabel.chat, 0], ['settings', segLabel.settings, 0]];
  const segBar = (
    <div className="seg seg-n svc-seg svc-bot-seg" role="tablist" aria-label={t('mobile.svc.segLabelBot')} style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
      {segs.map(([id, label, n]) => (
        <button key={id} type="button" role="tab" aria-selected={view === id} data-seg={id} className={view === id ? 'on' : ''} onClick={() => { if (view !== id) { haptic('select'); setSeg(id); } }}>
          <span>{label}</span>{n ? <b className="svc-seg-n" aria-hidden="true">{n > 99 ? '99+' : n}</b> : null}
        </button>
      ))}
    </div>
  );
  const hero = (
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
  );
  return (
    <div className="screen">
      <Header title={bot.name} onBack={onBack} />
      <div className="svc-bot-segwrap">{segBar}</div>
      {view === 'chat' ? <BotChatPane room={room} bot={bot} svc={svc} rooms={rooms} toast={toast} /> : null}
      {view === 'home' ? (
      <div className="scroll grouped svc-detail">
        {hero}

        {asks.length || missed.length || botExt.length ? (
          <section className="svc-sec">
            <h2 className="svc-sec-h">{t('home.svc.needMe')} <span>{asks.length + botExt.length + missed.length}</span></h2>
            {asks.map((a) => <AskCard key={a.id} a={a} showBot={false} where={askWhere(a, title)} />)}
            {botExt.map((a) => <ExtAskCard key={a.id} a={a} showBot={false} onOpen={setExtOpen} onAct={extAct} toast={toast} />)}
            {missed.map((item) => <MissedCard key={item.id} item={item} bot={bot} showBot={false} where={item.roomId ? title(item.roomId) : ''} store={svc.store} toast={toast} />)}
          </section>
        ) : null}

        {live.length ? (
          <section className="svc-sec">
            <h2 className="svc-sec-h">{t('mobile.svc.liveGroup')}</h2>
            <ul className="svc-rows">
              {live.map((r) => (
                <li key={r.id} className="svc-row">
                  <span className={`svc-run-icon${r.state === 'waiting_mac' ? ' gray' : r.state === 'needs_owner' ? ' warn' : ''}`} aria-hidden="true">
                    {r.state === 'waiting_mac' ? <Icon.Clock size={16} /> : r.state === 'needs_owner' ? <Icon.Shield size={16} /> : <Spinner small accent />}
                  </span>
                  <span className="svc-row-text"><b>{runTitle(r, triggers, bot.name)}</b><small>{runStateText(r)}{r.roomId ? ` · ${t('mobile.svc.resultTo', { where: title(r.roomId) })}` : ''}</small></span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="svc-sec">
          <h2 className="svc-sec-h">{t('bots.tf.sortRecent')}</h2>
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
          ) : <p className="svc-empty-line">{t('home.svc.empty.recent')}</p>}
        </section>
      </div>
      ) : null}
      {view === 'settings' ? (
      <div className="scroll grouped svc-detail">
        {hero}

        <BotAiRows room={room} bot={bot} svc={svc} toast={toast} />

        <section className="svc-sec">
          <h2 className="svc-sec-h">{t('bots.tab.triggers')} <span>{triggers.length}</span><em>{t('mobile.svc.trigEditMac')}</em></h2>
          {triggers.length ? (
            <ul className="svc-rows">
              {triggers.map((tg) => (
                <li key={tg.id} className="svc-row">
                  <span className="svc-run-icon gray" aria-hidden="true">{tg.kind === 'schedule' ? <Icon.Clock size={16} /> : tg.kind === 'webhook' ? <Icon.Plug size={16} /> : <Icon.At size={16} />}</span>
                  <span className="svc-row-text">
                    <b>{triggerTitle(tg, bot.name)}</b>
                    <small>{[tg.state === 'on' ? (tg.kind === 'schedule' && tg.nextAt && !paused ? t('mobile.svc.trigNext', { when: agoNext(tg.nextAt) }) : t('bots.homeTab.on')) : t('ai.status.stopped'), tg.origin && tg.origin !== 'self' ? originWord(tg.origin) : '', tg.targetRoom ? t('mobile.svc.resultTo', { where: title(tg.targetRoom) }) : ''].filter(Boolean).join(' · ')}</small>
                  </span>
                  <Busy className={`btn small${tg.state === 'on' ? '' : ' primary'}`} onClick={() => toggleTrigger(tg)} onError={(e) => toast?.(errorText(e), 'bad')}>{tg.state === 'on' ? t('ai.status.stopped') : t('room.info.turnOn')}</Busy>
                </li>
              ))}
            </ul>
          ) : <p className="svc-empty-line">{t('mobile.svc.trigNone')}</p>}
        </section>

        <AutoSection room={room} bot={bot} runs={runs} triggers={allTriggers} store={svc.store} toast={toast} />

        <BotConnLines room={room} bot={bot} />

        <section className="svc-sec">
          <h2 className="svc-sec-h">{t('bots.st.placeRow')} <span>{places.length}</span><button type="button" className="link-btn svc-sec-act" onClick={() => { haptic('tap'); setPlacing(true); }}>{t('bots.setup.action.place')}</button></h2>
          {places.length ? (
            <ul className="svc-rows">
              {places.map((p) => (
                <li key={p.roomId} className="svc-row">
                  <button type="button" className="svc-row-main" onClick={() => { if (p.room) { haptic('tap'); onRoom(p.roomId); } }} disabled={!p.room}>
                    <span className={`svc-room-tile t${p.roomId % 6}`} aria-hidden="true">{initial(p.room?.title || '?')}</span>
                    <span className="svc-row-text"><b>{p.room ? placeName(p.room) : t('mobile.svc.hiddenPlace')}</b><small>{p.placedAt ? t('mobile.svc.placedOn', { when: dateText(p.placedAt) }) : ''}</small></span>
                  </button>
                  <Busy className="btn small" onClick={() => unplace(p)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('chat.poll.remove')}</Busy>
                </li>
              ))}
            </ul>
          ) : <p className="svc-empty-line">{t('mobile.svc.noPlaces', { name: bot.name, to: josa(bot.name, TO) })}</p>}
        </section>

        <div className="svc-pause">
          <Busy className="btn wide big" onClick={togglePause} onError={(e) => toast?.(errorText(e), 'bad')}>
            {paused ? <><Icon.Play size={16} /> {t('mobile.svc.resumeBot', { name: bot.name })}</> : <><Icon.Pause size={16} /> {t('mobile.svc.pauseBot', { name: bot.name })}</>}
          </Busy>
          <p className="svc-pause-note">{paused ? t('mobile.svc.resumeNote') : t('mobile.svc.pauseNote')}</p>
          <p className="svc-mac-note"><Icon.Panel size={15} /> {t('mobile.svc.macOnlyMake')}</p>
        </div>
      </div>
      ) : null}
      <PlaceSheet open={placing} bot={bot} myBots={svc.bots || []} rooms={rooms} store={svc.store} toast={toast} onClose={() => setPlacing(false)} />
      <ExtAskSheet a={extOpen} onAct={extAct} onClose={() => setExtOpen(null)} />
      <RunSheet run={openRun} bot={bot} triggers={allTriggers} roomTitle={title} onClose={() => setOpenRun(null)} />
    </div>
  );
}
const originWord = (origin) => (['template', 'moved', 'copy'].includes(origin) ? tNow(`bots.origin.${origin}`) : '');

/**
 * 둘러보기·기억 정리(PR 13): 보기만(켬/끔·주기·다음, 둘러보기 제안). [시키기]·[넘기기]·켜고 끄기는 Mac 에서.
 * 기억 정리 [되돌리기]만 여기서도 돼요: 봇 폴더가 있는 실행 Mac 에 원격으로 부탁해요(꺼져 있으면 알림). 정리 뒤 기억이 더 바뀌었으면 한 번 더 물어요.
 */
export function AutoSection({ room, bot, runs, triggers, store, toast }) {
  const { t } = useT();
  const [ask, setAsk] = useState(false);
  const look = autoTrigger(triggers, 'lookaround');
  const up = autoTrigger(triggers, 'upkeep');
  const sugs = openSuggestions(runs);
  const last = runs.find((r) => r.kind === 'upkeep' && ['done', 'failed'].includes(r.state)) || null;
  if (!look && !up && !sugs.length && !last) return null;
  const can = !!last && upkeepRevertible(last, runs);
  const stateOf = (tg, kind) => {
    if (!tg) return t('mobile.svc.autoOffMac');
    const next = tg.state === 'on' && tg.nextAt && bot.state !== 'paused' ? t('mobile.svc.trigNext', { when: agoNext(tg.nextAt) }) : '';
    const head = tg.state === 'on' ? t('bots.homeTab.on') : tg.origin && tg.origin !== 'self' ? t('mobile.svc.autoOffOrigin', { origin: originWord(tg.origin) }) : t('room.info.off');
    return [head, autoScheduleText(kind, tg.schedule), next].filter(Boolean).join(' · ');
  };
  const revert = async (force = false) => {
    try {
      const r = await revertUpkeepOnMac(room?.remote, bot.id, last.id, force);
      if (r?.offline) { toast?.(t('mobile.svc.revertOffline'), 'bad'); return; }
      setAsk(false);
      await store.loadBot(bot.id);
      haptic('ok');
      toast?.(t('bots.svcAuto.reverted'));
    } catch (e) {
      if (e?.code === 'changed_since') { setAsk(true); return; }
      toast?.(errorText(e), 'bad');
    }
  };
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{t('mobile.svc.autoHead')}<em>{t('mobile.svc.autoHeadMac')}</em></h2>
      <ul className="svc-rows">
        <li className="svc-row">
          <span className="svc-run-icon gray" aria-hidden="true"><Icon.Search size={16} /></span>
          <span className="svc-row-text"><b>{t('bots.kind.lookaround')}</b><small>{stateOf(look, 'lookaround')}</small></span>
        </li>
        {sugs.map((s) => (
          <li key={`${s.runId}:${s.index}`} className="svc-row svc-suggest-row">
            <span className="svc-run-icon" aria-hidden="true"><Icon.Bot size={15} /></span>
            <span className="svc-row-text"><b>{t('mobile.svc.suggestTitle', { title: s.title })}</b><small>{[s.body.split('\n')[0], t('mobile.svc.suggestMac')].filter(Boolean).join(' · ')}</small></span>
          </li>
        ))}
        <li className="svc-row svc-auto-upkeep">
          <span className="svc-run-icon gray" aria-hidden="true"><Icon.Clock size={16} /></span>
          <span className="svc-row-text"><b>{t('bots.kind.upkeep')}</b>{last ? <small>{t('mobile.svc.upkeepLast', { ago: agoText(last.endedAt || last.createdAt), line: upkeepLine(last) })}{last.marks?.reverted ? ` · ${t('mobile.svc.wasMarked')}` : ''}</small> : null}<small>{stateOf(up, 'upkeep')}</small></span>
          {can ? <Busy className="btn small" onClick={() => revert(false)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('settings.users.undo')}</Busy> : null}
        </li>
      </ul>
      <Sheet open={ask} onClose={() => setAsk(false)} title={t('bots.svcAuto.upRevertBtn')}>
        <p className="sheet-note">{t('mobile.svc.revertNote')}</p>
        <Busy className="btn wide big danger" onClick={() => revert(true)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('mobile.svc.revertAnyway')}</Busy>
      </Sheet>
    </section>
  );
}
const agoNext = (iso) => tNow('mobile.svc.nextDate', { at: iso, clock: clock(iso) });

/**
 * [두기] 시트(목업 35): 내가 구성원인 곳만, 한 곳에 내 봇은 하나까지(이미 다른 내 봇이 있으면 "바꿔요"). 여러 곳을 골라 한 번에 둬요.
 * 지금 둔 곳은 체크된 채 흐리게(빼기는 자세히의 [빼기]로).
 */
export function PlaceSheet({ open, bot, myBots, rooms, store, toast, onClose }) {
  const { t } = useT();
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
    if (done) { haptic('ok'); toast?.(t('mobile.svc.placedDone', { n: done, name: bot.name, object: josa(bot.name, OBJ) })); }
    if (done === picked.size) onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.svc.placeTitle', { name: bot.name })}>
      <p className="sheet-note svc-place-note"><Icon.Info size={14} /> {t('mobile.svc.placeNoteMember')}</p>
      {!choices.length ? <p className="sheet-note">{t('mobile.svc.placeNoChoices')}</p> : null}
      <ul className="svc-place-list" role="group" aria-label={t('bots.ct.placeAria')}>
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
      <p className="sheet-note">{t('mobile.svc.placeFooter')}</p>
      <Busy className="btn primary wide big" disabled={!picked.size} onClick={place}>{picked.size > 1 ? t('mobile.svc.placeN', { n: picked.size }) : t('bots.setup.action.place')}</Busy>
    </Sheet>
  );
}

/** 끝난 실행 하나(읽기만): 상태·걸린 시간·결과 요약(이 폰 열쇠로 푼 것)·PR·실패 까닭. 단계 기록은 [단계 기록 보기]로 실행한 Mac 에 물어 받아요. */
export function RunSheet({ run, bot, triggers = [], roomTitle = () => '', onClose }) {
  const { t } = useT();
  const s = run?.summary || null;
  const room = useContext(RoomContext);
  const [full, setFull] = useState(null); // null: 아직 · { loading } · { log } · { offline } · { none } · { error }
  useEffect(() => { setFull(null); }, [run?.id]);
  const loadFull = async () => {
    setFull({ loading: true });
    try { setFull(await loadRunLog(room?.remote, bot?.id ?? run.botId, run.id)); } catch (e) { setFull({ error: errorText(e) }); }
  };
  return (
    <Sheet open={!!run} onClose={onClose} title={run ? runTitle(run, triggers, bot?.name) : t('nav.search.run')}>
      {run ? (
        <div className="svc-run-sheet">
          <dl className="ap-facts">
            <div><dt>{t('room.dlg.artStatus')}</dt><dd>{runStateText(run)}</dd></div>
            <div><dt>{t('mobile.svc.runWake')}</dt><dd>{runWord(run.kind)}</dd></div>
            {run.roomId ? <div><dt>{t('ai.parts.result')}</dt><dd>{roomTitle(run.roomId) || t('mobile.svc.hiddenPlace')}</dd></div> : null}
            {run.platform ? <div><dt>{t('settings.bot.platform')}</dt><dd>{aiLabelOf(run.platform) || run.platform}</dd></div> : null}
            {run.usage?.ms ? <div><dt>{t('mobile.svc.runTook')}</dt><dd>{took(run.usage.ms)}</dd></div> : null}
            {run.startedAt ? <div><dt>{t('flow.line.start')}</dt><dd>{dateText(run.startedAt)} {clock(run.startedAt)}</dd></div> : null}
          </dl>
          {run.state === 'failed' ? <p className="ap-reason warn">{failText(run.error)}</p> : null}
          {s?.ask ? <><p className="ap-label">{t('mobile.svc.runOwnerText')}</p><div className="ap-plan selectable"><Markdown text={s.ask} names={[]} /></div></> : null}
          {s?.text ? <><p className="ap-label">{t('ai.parts.result')}</p><div className="ap-plan selectable"><Markdown text={s.text} names={[]} /></div></> : null}
          {s?.look?.suggestions?.length ? (
            <><p className="ap-label">{t('bots.homeLine.suggest')}</p><ol className="svc-suggest-m">{s.look.suggestions.map((x, i) => <li key={i}><b>{x.title}</b>{run.marks?.[`s${i}`] ? <span className="svc-chip">{run.marks[`s${i}`] === 'asked' ? t('bots.svcAuto.markAsked') : t('bots.svcAuto.markSkipped')}</span> : null}{x.body ? <p>{x.body}</p> : null}</li>)}</ol></>
          ) : null}
          {s?.upkeep?.lines?.length ? (
            <><p className="ap-label">{t('mobile.svc.changedPlace', { added: s.upkeep.added || 0, removed: s.upkeep.removed || 0 })}</p><div className="svc-diff-m">{s.upkeep.lines.map((l, i) => <div key={i} className={l.t === '+' ? 'add' : 'del'}><span aria-hidden="true">{l.t === '+' ? '+' : '−'}</span>{l.s}</div>)}</div></>
          ) : null}
          {s?.pr?.url || s?.branch || s?.files ? (
            <div className="svc-chips">
              {s.pr?.url ? <a className="svc-chip acc" href={s.pr.url} target="_blank" rel="noreferrer">PR #{s.pr.number}</a> : null}
              {s.branch ? <span className="svc-chip">{t('mobile.svc.branch', { name: s.branch })}</span> : null}
              {s.files ? <span className="svc-chip">{t('mobile.svc.filesChanged', { n: s.files })}</span> : null}
            </div>
          ) : null}
          {s?.note ? <p className="sheet-note">{s.note}</p> : null}
          {!s && run.state === 'done' ? <p className="sheet-note">{t('mobile.svc.runNoSummary')}</p> : null}
          {!full ? <button type="button" className="btn wide svc-log-btn" onClick={() => { haptic('tap'); loadFull(); }}><Icon.Panel size={15} /> {t('mobile.svc.runLogBtn')}</button> : null}
          {full?.loading ? <p className="sheet-note"><Spinner small /> {t('mobile.svc.runLogLoading')}</p> : null}
          {full?.offline ? <p className="svc-mac-note" role="status"><Icon.Panel size={15} /> {t('mobile.svc.logOffline')}</p> : null}
          {full?.none ? <p className="svc-mac-note" role="status"><Icon.Panel size={15} /> {t('mobile.svc.logNone')}</p> : null}
          {full?.error ? <p className="inline-error" role="alert">{full.error}</p> : null}
          {full?.log ? (
            <div className="svc-run-log">
              <p className="ap-label">{t('mobile.svc.runSteps')}</p>
              {full.log.steps?.length ? <ol className="svc-log-steps">{runLogSteps(full.log.stepCodes || full.log.steps, t).map((st, i) => <li key={i}>{st}</li>)}</ol> : <p className="sheet-note">{t('mobile.svc.runNoSteps')}</p>}
              {full.log.stepsCut ? <p className="sheet-note">{t('mobile.svc.runStepsCut', { n: full.log.stepsCut })}</p> : null}
              {full.log.error ? <p className="ap-reason warn">{full.log.error}</p> : null}
              {full.log.text ? <><p className="ap-label">{t('mobile.svc.runFullText')}</p><div className="ap-plan selectable"><Markdown text={full.log.text} names={[]} /></div></> : null}
              {full.log.cut ? <p className="sheet-note">{t('mobile.svc.runTextCut')}</p> : null}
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
  const { t } = useT();
  const asked = Number.isSafeInteger(m.meta?.svcAskedBy) && m.meta.svcAskedBy !== m.authorId ? people?.get(m.meta.svcAskedBy)?.name || '' : null;
  return (
    <div className="msg-head svc-head">
      <span className="msg-author">{m.meta.svcBot.name || t('chat.msg.svcBot')}</span>
      <span className="msg-role svc-tag">{t('chat.msg.svcBot')}</span>
      <span className="msg-role">{t('mobile.svc.ownerSuffix', { name: m.authorName })}</span>
      {asked !== null ? <span className="msg-role msg-request">{t('mobile.svc.requestBy', { name: asked.trim() || t('mobile.svc.otherMember') })}</span> : null}
      <time className="msg-time">{clock(m.createdAt)}</time>
    </div>
  );
}

/**
 * 서비스 봇 진행 카드(설계안 7.6): 본문은 실행 Mac 이 쓴 글, 상태는 실행(svc.run)이 더 새로우면 그것을 따라요.
 * 확인 기다림의 [허용]·[거절]은 봇 주인에게만, 이 폰에 그 실행의 원격 승인이 와 있을 때만(실행 Mac 이 답을 받음).
 */
export function SvcRunCard({ m, names, me }) {
  const { t } = useT();
  const ctx = useContext(SvcRoomContext);
  const approvals = useContext(ApprovalContext);
  const [error, setError] = useState('');
  const run = ctx?.runs?.get(m.meta.svcBot.run) || null;
  const card = cardOf(m.body, run, m.l10n);
  const owner = m.authorId === me?.id;
  const ask = owner ? svcApprovals(approvals?.list).find((a) => Number(a.svcBot.runId) === m.meta.svcBot.run) : null;
  const state = card.state === 'plain' ? 'done' : card.state;
  return (
    <div className={`svc-card ${state}`}>
      {state === 'running' ? (
        <>
          <p className="svc-card-h acc"><Spinner small accent /><b>{card.step || t('home.board.working')}</b>{run?.startedAt ? <span>{t('mobile.svc.cardMinutes', { n: Math.max(1, Math.round((Date.now() - Date.parse(run.startedAt)) / 60e3)) })}</span> : null}</p>
          {card.steps.length ? <ul className="svc-steps">{card.steps.map((st, i) => <li key={i}><Icon.Check size={12} />{st}</li>)}</ul> : null}
        </>
      ) : null}
      {state === 'needs_owner' ? (
        <>
          <p className="svc-card-h warn"><Icon.Shield size={15} /><b>{t('chat.msg.waitingOwnerOk')}</b><span>{t('chat.msg.noDeadline')}</span></p>
          {card.step ? <p className="svc-card-p">{card.step}</p> : null}
          {ask ? (
            <>
              {error ? <p className="inline-error" role="alert">{error}</p> : null}
              <div className="ap-btns svc-card-btns">
                <Busy className="btn" onClick={() => approvals.respond(ask, 'deny')} onError={(e) => setError(errorText(e))}>{t('ui.reject')}</Busy>
                <Busy className="btn primary" disabled={!ask.canRespond} onClick={() => approvals.respond(ask, 'once')} onError={(e) => setError(errorText(e))}>{t('chat.approval.allow')}</Busy>
              </div>
              <p className="svc-card-mine"><Icon.Eye size={13} /> {t('chat.msg.onlyYou')}</p>
            </>
          ) : null}
        </>
      ) : null}
      {state === 'waiting' || state === 'requeued' ? <p className="svc-card-h"><Icon.Clock size={15} /><span>{t('mobile.svc.cardWaitMac')}{run?.expiresAt ? ` · ${t('mobile.svc.cardUntil', { when: clock(run.expiresAt) })}` : ''}</span></p> : null}
      {state === 'cancelled' ? <p className="svc-card-h"><Icon.Pause size={15} /><span>{t('chat.msg.runStopped')}</span></p> : null}
      {state === 'failed' ? <p className="svc-card-h bad"><Icon.Close size={15} /><span>{t('mobile.svc.cardFailed', { why: card.error || failText('run_error') })}</span></p> : null}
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
  const { t } = useT();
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
    toast?.(t(b.mine ? 'mobile.svc.removedMine' : 'mobile.svc.removedOther', { name: b.name, object: josa(b.name, OBJ), owner: b.ownerName || t('mobile.svc.ownerFallback') }));
  };
  const put = async (botId) => {
    await svc.store.place(roomId, botId);
    await ctx.reload();
    void svc.store.load();
    haptic('ok');
    setPick(false);
    toast?.(t('mobile.svc.placedToast'));
  };
  return (
    <section className="room-details-svc">
      <h3>{t('chat.msg.svcBot')} {ctx.bots.length ? ctx.bots.length : ''}</h3>
      <ul className="svc-rows">
        {mine ? (
          <li className="svc-row">
            <SvcFace bot={mine} size={36} />
            <span className="svc-row-text"><b>{mine.name} <em>{t('mobile.svc.hereBadge')}</em></b><small>{[mine.placedAt ? t('mobile.svc.placedOn', { when: dateText(mine.placedAt) }) : '', triggerSummary(mine.triggers)].filter(Boolean).join(' · ')}</small></span>
            {myBots.length > 1 ? <button type="button" className="btn small" onClick={() => { haptic('tap'); setPick(true); }}>{t('account.login.apply')}</button> : null}
            <Busy className="btn small" onClick={() => remove(mine)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('chat.poll.remove')}</Busy>
          </li>
        ) : myBots.length ? (
          <li><button type="button" className="svc-row svc-add" onClick={() => { haptic('tap'); setPick(true); }}><span className="svc-run-icon acc" aria-hidden="true"><Icon.Plus size={16} /></span><span className="svc-row-text"><b>{t('mobile.svc.putMine')}</b><small>{t('mobile.svc.putMineSub', { where: thisRoom(place, AT, t), dm: place === 'dm' })}</small></span></button></li>
        ) : null}
        {others.map((b) => (
          <li key={b.id} className="svc-row">
            <SvcFace bot={b} size={36} />
            <span className="svc-row-text"><b>{b.name} <em>{t('mobile.svc.ownerSuffix', { name: b.ownerName })}</em></b><small>{t('mobile.svc.trigLine', { text: triggerSummary(b.triggers), cant: !b.canAsk })}</small></span>
            <button type="button" className="btn small" onClick={() => { haptic('tap'); setRemoving(b); }}>{t('chat.poll.remove')}</button>
          </li>
        ))}
      </ul>
      {!ctx.bots.length && !myBots.length ? <p className="sheet-note">{t('mobile.svc.noBotsHere', { where: thisRoom(place, AT, t), dm: place === 'dm' })}</p> : null}
      <Sheet open={pick} onClose={() => setPick(false)} title={mine ? t('mobile.svc.replaceTitle') : t('mobile.svc.putTitle')}>
        <p className="sheet-note">{t('mobile.svc.pickNote', { where: thisRoom(place, AT, t), dm: place === 'dm' })}</p>
        <ul className="svc-place-list">
          {myBots.map((b) => (
            <li key={b.id}>
              <Busy className={`svc-place${mine?.id === b.id ? ' here' : ''}`} disabled={mine?.id === b.id} onClick={() => put(b.id)} onError={(e) => toast?.(errorText(e), 'bad')}>
                <SvcFace bot={b} size={32} />
                <span className="svc-row-text"><b>{b.name}</b><small>{mine?.id === b.id ? t('mobile.svc.pickHere') : mine ? t('mobile.svc.pickReplace', { name: mine.name, object: josa(mine.name, OBJ) }) : `@${b.handle}`}</small></span>
              </Busy>
            </li>
          ))}
        </ul>
      </Sheet>
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={removing ? t('mobile.svc.askRemove', { name: removing.name, object: josa(removing.name, OBJ) }) : t('chat.poll.remove')}>
        <p className="sheet-note">{t('mobile.svc.removeNote', { owner: removing?.ownerName || t('mobile.svc.ownerFallback'), where: thisRoom(place, AT, t), dm: place === 'dm' })}</p>
        <div className="ap-btns">
          <button type="button" className="btn" onClick={() => setRemoving(null)}>{t('common.cancel')}</button>
          <Busy className="btn danger" onClick={async () => { await remove(removing); setRemoving(null); }} onError={(e) => toast?.(errorText(e), 'bad')}>{t('chat.poll.remove')}</Busy>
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
/** 설정 › 연결(폰): 내 Mac의 에이전트 연결(보기만), 내 연결([끊기]), 내 외부 계정([끊기]). 서버 공개 주소는 폰에 보이지 않아요. */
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
    const flag = k.provider === 'gmail' ? ((k.scopes || []).includes('send') ? tNow('mobile.svc.gmailSend') : tNow('mobile.svc.gmailDraft')) : ((k.scopes || []).includes('write') ? tNow('mobile.svc.calWrite') : tNow('mobile.svc.readOnly'));
    return [k.connection?.extAccount || '', g?.deviceName ? tNow('mobile.svc.checkedOn', { device: g.deviceName }) : '', k.state === 'off' ? tNow('mobile.svc.offHere') : flag].filter(Boolean).join(' · ');
  }
  return [k.provider === 'github' ? (k.connection?.extAccount ? tNow('mobile.svc.appOf', { name: k.connection.extAccount }) : '') : ['gitlab', 'jira', 'slack'].includes(k.provider) ? (k.provider === 'slack' && k.connection?.label ? tNow('mobile.svc.slackWs', { name: k.connection.label }) : k.connection?.label || '') : k.connection?.extAccount || '', (k.scopes || []).join(', ')].filter(Boolean).join(' · ');
}
/** 연결 상태 줄 목록(그리기만) */
export function BotConnList({ list }) {
  const { t } = useT();
  if (!list?.length) return null;
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{t('settings.nav.connections')} <span>{list.length}</span><em>{t('mobile.svc.connEditMac')}</em></h2>
      <ul className="svc-rows">
        {list.map((k) => {
          const st = connStatusOf(k.status);
          const fix = ['relogin', 'admin'].includes(k.status);
          return (
            <li key={k.provider} className="svc-row">
              <span className="svc-row-main as-text">
                <span className="svc-row-text"><b>{k.providerLabel}</b><small>{fix ? t('mobile.svc.macFix') : connRowSub(k)}</small></span>
              </span>
              <span className={`svc-chip ${st.tone}`}>{st.label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 설정 › 연결(폰) 맨 위: 내 Mac에서 연결한 에이전트(설정 › 에이전트 연결과 같은 이름·만든 곳·상태 알약, 보기만). 연결하기·끊기는 Mac에서 해요. */
export function agentConnRows(ais) {
  return (Array.isArray(ais) ? ais : []).filter((a) => isAgentId(a?.id) && a.connected !== false).map((a) => {
    const p = AGENT_PLATFORMS.find((x) => x.id === a.id);
    const st = aiCheckLabel({ connected: true, available: a.available, login: a.login }, aiName(a.id));
    return { id: a.id, name: aiName(a.id), sub: p ? [p.cmd, p.maker].filter(Boolean).join(' · ') : '', tone: st.tone, label: st.text };
  });
}
export function AgentConnections({ room }) {
  const { t } = useT();
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [rows, setRows] = useState(null);
  const [failed, setFailed] = useState(false);
  const [again, setAgain] = useState(0); // 다시 시도·앱이 앞으로 돌아올 때 올라가 목록을 다시 받아요
  useEffect(() => { setRows(null); setFailed(false); }, [sid, off, gen]);
  useEffect(() => {
    setFailed(false);
    if (!sid || off) return undefined;
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) { setRows(agentConnRows(v?.ais)); setFailed(false); } }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [remote, sid, off, gen, again]);
  useEffect(() => {
    const front = () => setAgain((n) => n + 1);
    room.on?.('foreground', front);
    return () => room.off?.('foreground', front);
  }, [room]);
  // 설정 공통 묶음(머리글 + 카드 한 장, 좌우 --gut). 빈 상태·불러오는 중·실패도 카드 안 한 줄로 같은 모양이에요(점검 PX-005·PX-013).
  return (
    <>
      <Section className="svc-conn-sec" title={<>{t('settings.nav.ai')}{rows ? <> <span className="section-count">{rows.length}</span></> : null}</>}>
        {rows?.map((r) => (
          <div key={r.id} className="svc-conn-row-m" data-agent={r.id}>
            <span className="svc-row-text"><b>{r.name}</b>{r.sub ? <small>{r.sub}</small> : null}</span>
            <span className={`svc-chip ${r.tone === 'ok' ? 'ok' : 'warn'}`}>{r.label}</span>
          </div>
        ))}
        {sid && !off && !rows && !failed ? <p className="svc-loading"><Spinner small /> {t('common.loading')}</p> : null}
        {rows && !rows.length ? <p className="section-empty">{t('mobile.svc.agentsNone')}</p> : null}
        {!sid || off ? <p className="section-empty">{t('mobile.svc.agentsNoMac')}</p> : null}
        {failed ? <p className="section-empty">{t('mobile.svc.agentsFailed')} <button type="button" className="link-btn" onClick={() => setAgain((n) => n + 1)}>{t('common.retry')}</button></p> : null}
      </Section>
      {sid && !off && !rows && !failed ? <MacWaitNotice mac={mac} /> : null}
    </>
  );
}

/** svcOn: 서버가 서비스 봇 외부 연결을 켰는지(features.svcBotConnectors). 꺼져 있으면 서비스 연결 묶음은 없고 에이전트 연결만 보여요. */
export function ConnectionsPage({ room, toast, onBack, svcOn = true }) {
  const { t } = useT();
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
  const forget = async (i) => { await room.api('DELETE', `/api/svc-connect/github/installs/${i.installationId}`); haptic('ok'); toast?.(t('mobile.svc.forgotInstall', { account: i.account })); setInst(null); await load(); };
  useEffect(() => {
    if (!svcOn) return undefined;
    void load();
    const on = (msg) => { if (msg?.type === 'svc.connections' || msg?.type === 'svc.changed') void load(); };
    room.on?.('event', on);
    return () => room.off?.('event', on);
  }, [room, svcOn]); // eslint-disable-line react-hooks/exhaustive-deps
  // Slack [토큰 잊기](7.8 보기·[끊기]·[잊기]): 구성 토큰만 지우고 이미 만든 봇 앱은 그대로
  const forgetSlack = async (c) => { await room.api('POST', `/api/svc-connect/slack/${c.id}/forget`, {}); haptic('ok'); toast?.(t('bots.svcSl.forgot')); setOpen(null); await load(); };
  const drop = async (c) => { await room.api('DELETE', `/api/svc-connect/connections/${c.id}`); haptic('ok'); toast?.(t('mobile.svc.dropped', { label: c.providerLabel })); setOpen(null); await load(); };
  const unlink = async (i) => { await room.api('DELETE', `/api/svc-connect/identities/${i.provider}/${encodeURIComponent(i.extId)}`); haptic('ok'); toast?.(t('settings.connections.unlinked')); await load(); };
  const label0 = (id) => (data?.providers || []).find((p) => p.id === id)?.label || id;
  return (
    <div className="screen">
      <Header title={t('settings.nav.connections')} onBack={onBack} />
      <div className="scroll grouped svc-conn-page">
        {room.remote ? <AgentConnections room={room} /> : null}
        {svcOn && error ? <p className="inline-error" role="alert">{error}</p> : null}
        {svcOn && !data && !error ? <p className="svc-loading"><Spinner small /> {t('common.loading')}</p> : null}
        {svcOn && data && !(data.mine || []).length && !(gh?.installs || []).length && !gh?.pending && !(data.identities || []).length ? (
          // 아무 연결도 없으면 빈 묶음 둘 대신 한 덩어리(소유자 결정 MX-P10, Mac 설정 › 연결과 같게)
          <Section className="svc-conn-sec" title={t('settings.nav.connections')}>
            <p className="section-empty"><b>{t('settings.connections.noneYet')}</b><br />{t('mobile.svc.noneHint')}</p>
          </Section>
        ) : null}
        {svcOn && data && ((data.mine || []).length || (gh?.installs || []).length || gh?.pending || (data.identities || []).length) ? (
          <>
            <Section className="svc-conn-sec" title={t('settings.connections.mine')}>
              {(data.mine || []).map((c) => <ConnRowM key={c.id} c={c} onOpen={setOpen} sub={extSubM(c, ext)} />)}
              <GithubRowsM gh={gh} onOpen={setInst} />
              {!(data.mine || []).length && !(gh?.installs || []).length && !gh?.pending ? <p className="section-empty">{t('mobile.svc.noMine')}</p> : null}
            </Section>
            <Section className="svc-conn-sec" title={t('settings.connections.ids')}>
              {(data.identities || []).map((i) => (
                <div key={`${i.provider}:${i.extId}`} className="svc-conn-row-m">
                  <span className="svc-row-text"><b>{i.label || i.extId}</b><small>{label0(i.provider)} · {i.how === 'oauth' ? t('settings.connections.howOauth') : i.how === 'email' ? t('settings.connections.howEmail') : t('settings.connections.howManual')}</small></span>
                  <Busy className="btn small" onClick={() => unlink(i)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('settings.connections.drop')}</Busy>
                </div>
              ))}
              {!(data.identities || []).length ? <p className="section-empty">{t('mobile.svc.noIdentities')}</p> : null}
            </Section>
            <p className="svc-mac-note"><Icon.Panel size={15} /> {t('mobile.svc.connMacNote')}</p>
          </>
        ) : null}
      </div>
      <Sheet open={!!inst} onClose={() => setInst(null)} title={inst ? `GitHub · ${inst.account}` : ''}>
        {inst ? (
          <>
            <p className="sheet-note">{inst.repos.map((r) => r.name).join(', ') || t('mobile.svc.noRepos')}</p>
            <p className="sheet-note">{t('mobile.svc.forgetNote')}</p>
            <Busy className="btn danger wide big" onClick={() => forget(inst)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('bots.svcGh.forget')}</Busy>
          </>
        ) : null}
      </Sheet>
      <Sheet open={!!open} onClose={() => setOpen(null)} title={open ? connWho(open) : ''}>
        {open ? (
          <>
            <p className="sheet-note">{[open.provider === 'google' ? extSubM(open) : open.baseUrl, open.bots ? t('mobile.svc.usedBy', { n: open.bots }) : t('bots.conn.unused'), open.lastError ? t('mobile.svc.lastError', { error: open.lastError }) : ''].filter(Boolean).join(' · ')}</p>
            <p className="sheet-note">{t('mobile.svc.dropNote')}{open.provider === 'gitlab' ? t('mobile.svc.dropGitlab') : open.provider === 'jira' ? t('mobile.svc.dropJira') : open.provider === 'slack' ? t('mobile.svc.dropSlack') : open.provider === 'google' ? t('mobile.svc.dropGoogle', { device: open.google?.deviceName || t('mobile.svc.thatMac') }) : ''}</p>
            {open.provider === 'slack' && (ext.slack?.connections || []).find((x) => x.id === open.id)?.hasToken ? <Busy className="btn wide big" onClick={() => forgetSlack(open)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('bots.svcSl.forgetToken')}</Busy> : null}
            <Busy className="btn danger wide big" onClick={() => drop(open)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('settings.connections.drop')}</Busy>
          </>
        ) : null}
      </Sheet>
    </div>
  );
}
/** 내 연결의 GitLab·Jira·Slack·Google 줄 아래 글(보기만): 토큰 종류·웹훅·만료 / 답 계정·종류·부르는 말·웹훅 / 워크스페이스·구성 토큰·봇 앱 수 */
const hookM = (state) => (['ok', 'manual', 'failed'].includes(state) ? tNow(`mobile.svc.hook.${state}`) : '');
export function extSubM(c, ext = {}) {
  if (c.provider === 'gitlab') {
    const g = (ext.gitlab?.connections || []).find((x) => x.id === c.id);
    if (!g) return '';
    const hooks = g.hooks || [];
    return [g.tokenKind === 'personal' ? tNow('mobile.svc.glPersonal', { name: g.user?.username || g.account }) : tNow('mobile.svc.glBotUser', { name: g.user?.name || g.account }), tNow('mobile.svc.glHooks', { n: hooks.length, fix: hooks.some((h) => h.state !== 'ok') }), g.expiresAt ? tNow('mobile.svc.glExpires', { date: g.expiresAt.slice(0, 10) }) : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'jira') {
    const j = (ext.jira?.connections || []).find((x) => x.id === c.id);
    if (!j) return '';
    return [tNow('mobile.svc.jiraAccount', { name: j.account }), j.flavor === 'cloud' ? 'Cloud' : 'Data Center', tNow('mobile.svc.jiraPrefix', { prefix: j.prefix }), j.hook ? hookM(j.hook.state) : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'google') {
    // Google(PR 12): 토큰은 그 Mac 키체인에만 있어 폰은 보기·[끊기]만(다시 로그인·마법사는 Mac)
    const g = c.google;
    return [c.extAccount, g?.deviceName ? tNow('mobile.svc.gConnectedOn', { device: g.deviceName }) : '', g?.testing ? tNow('mobile.svc.gTesting') : '', c.status === 'relogin' ? tNow('mobile.svc.gRelogin') : ''].filter(Boolean).join(' · ');
  }
  if (c.provider === 'slack') {
    const w = (ext.slack?.connections || []).find((x) => x.id === c.id);
    if (!w) return '';
    return [tNow('mobile.svc.slackTeam', { name: w.teamName }), w.hasToken ? tNow('bots.svcSl.tokHeld') : tNow('mobile.svc.slackNoToken'), tNow('mobile.svc.slackApps', { n: w.apps })].join(' · ');
  }
  return '';
}
/** 내 연결의 GitHub 줄(내 설치·조직 승인 대기, 보기와 [잊기]만) */
export function GithubRowsM({ gh, onOpen }) {
  const { t } = useT();
  return (
    <>
      {(gh?.installs || []).map((i) => (
        <button key={i.installationId} type="button" className="svc-conn-row-m as-btn" onClick={() => { haptic('tap'); onOpen(i); }}>
          <span className="svc-row-text"><b>GitHub · {i.account}</b><small>{i.accountType === 'Organization' ? t('bots.svcGh.acctOrg') : t('bots.svcGh.acctMe')} · {t('mobile.svc.ghRepos', { n: i.repos.length })}{gh.linked?.[0] ? ` · ${gh.linked[0].label}` : ''}</small></span>
          <span className={`svc-chip ${i.suspended ? 'warn' : 'ok'}`}>{i.suspended ? t('ai.status.stopped') : t('bots.svcGh.connected')}</span>
          <Icon.Right size={16} className="nav-chev" />
        </button>
      ))}
      {gh?.pending ? <div className="svc-conn-row-m"><span className="svc-row-text"><b>{t('bots.svcGh.orgWait')}</b><small>{t('mobile.svc.ghOrgWaitSub')}</small></span><span className="svc-chip warn">{t('bots.svcGh.adminWait')}</span></div> : null}
    </>
  );
}
function ConnRowM({ c, onOpen, sub = '' }) {
  const st = connStatusOf(c.status);
  const Tag = onOpen ? 'button' : 'div';
  return (
    <Tag className={`svc-conn-row-m${onOpen ? ' as-btn' : ''}`} {...(onOpen ? { type: 'button', onClick: () => { haptic('tap'); onOpen(c); } } : {})}>
      <span className="svc-row-text"><b>{connWho(c)}</b><small>{[sub, c.baseUrl && c.provider !== 'google' ? c.baseUrl.replace(/^https?:\/\//, '') : '', c.bots ? tNow('mobile.svc.botsN', { n: c.bots }) : ''].filter(Boolean).join(' · ')}</small></span>
      <span className={`svc-chip ${st.tone}`}>{st.label}</span>
      {onOpen ? <Icon.Right size={16} className="nav-chev" /> : null}
    </Tag>
  );
}
