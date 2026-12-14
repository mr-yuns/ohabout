// 홈 대시보드의 "서비스 봇" 카드: 맨 위에 내 확인 필요(승인·PC 작업 확인, 목록 밖 외부 요청, 실행하지 못한 요청 [다시 보내기], 둘러보기 제안 [넘기기]·[시키기]),
// 그 아래 진행 중·기다리는 중(까닭까지) · 다가오는 예정(예약·둘러보기·기억 정리의 다음 회차, 손봐야 할 멈춘 것) · 최근 결과(끝난 실행 몇 개와 한 줄 요약).
// 줄마다 봇 이름과 어디서 왔는지를 보여요. 묶음 규칙은 폰 홈과 같은 함수(lib/serviceBots.js homeSvcItems·homeSvcGroups)예요.
// 기능을 끈 계정·봇이 없는 계정·보일 것이 하나도 없을 때는 카드 자체가 없어요. 자료는 봇 화면과 같은 것(App 의 useServiceBots)을 그대로 써요.
// 내 확인 필요의 종류 거르기(전체·승인·외부 요청·제안·실패)는 그 종류가 있을 때만 보이고, 고른 것은 이 Mac 의 개인 설정(homeSvcKind)에 남아요.
// 결정 단추([무시]·[이번만 승인]·[넘기기]·[시키기]·[다시 보내기])는 서비스 봇 화면의 '내 확인 필요'(full) 한 곳에만 있어요(U-015, 결정 D-2).
// 막대의 홈에서는 한 줄 요약만 보이고, 누르면 그 자리(서비스 봇 화면의 그 종류 목록, 승인·PC 작업 확인은 그 봇의 홈)로 가요.
// 서비스 봇 화면(full)의 줄 단추는 모든 종류가 같은 칸에 놓여요: [⋯ 자리] [둘째 단추] [첫째 단추], 줄의 제목 높이에 맞춰(단추 오른쪽 끝·위치가 줄마다 같음).
// [시키기]·[넘기기]는 봇 홈 탭과 같은 함수(ServiceBotAuto.jsx actSuggestion)로 보내요. 진행·예정·결과 줄을 누르면 그 봇의 홈으로 가요.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CountBadge, Icon, Menu, MenuItem } from '../ui.jsx';
import { MiniSeg } from './MiniSeg.jsx';
import { BoardSection } from './HomeBoard.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { suggestAsked, actSuggestion } from './ServiceBotAuto.jsx';
import { HOME_SVC_KINDS, agoText, homeSvcGroups, homeSvcItems, homeSvcLine, providerIcon } from '../lib/serviceBots.js';
import { BOARD_SHOWN } from '../lib/homeBoard.js';
import { extAskTitle } from '../lib/svcText.js';
import { extLabelText } from '../../core/serviceBotText.mjs';
import { useT } from '../lib/i18n.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';

/** 봇마다 실행하지 못한 요청(inbox). 봇의 실행 상태가 바뀐 봇만 다시 읽어요(다른 봇은 그대로), 빠진 봇은 지워요. */
function useInbox(svc) {
  const [inbox, setInbox] = useState({});
  const seen = useRef(new Map()); // 봇 → 마지막으로 읽은 실행 상태 열쇠
  const reads = useRef(new Map()); // 봇 → 읽기 차례(늦게 온 옛 응답은 버림)
  const bots = svc.bots || [];
  const keyOf = (b) => (svc.runs[b.id] || []).map((r) => `${r.id}:${r.state}`).join(',');
  const key = bots.map((b) => `${b.id}:${keyOf(b)}`).join(';');
  const load = (botId) => {
    const n = (reads.current.get(botId) || 0) + 1;
    reads.current.set(botId, n);
    return window.room.svcBotInbox(botId).then((items) => { if (reads.current.get(botId) === n) setInbox((m) => ({ ...m, [botId]: items || [] })); return items; }, () => null);
  };
  useEffect(() => {
    if (!svc.enabled) { seen.current.clear(); reads.current.clear(); setInbox({}); return; }
    const ids = new Set(bots.map((b) => b.id));
    for (const b of bots) {
      const k = keyOf(b);
      if (seen.current.get(b.id) === k) continue;
      seen.current.set(b.id, k);
      void load(b.id);
    }
    for (const id of [...seen.current.keys()]) if (!ids.has(id)) { seen.current.delete(id); reads.current.delete(id); }
    setInbox((m) => (Object.keys(m).every((id) => ids.has(Number(id))) ? m : Object.fromEntries(Object.entries(m).filter(([id]) => ids.has(Number(id))))));
  }, [svc.enabled, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [inbox, (botId) => load(botId)];
}

/** 외부 요청 줄의 글(봇 홈 탭 ExtAskRow 와 같은 말) */
function extLine(a, now) {
  const loop = a.reason === 'loop';
  return {
    title: extAskTitle(a),
    sub: [[a.providerLabel, extLabelText(a.ref, tNow)].filter(Boolean).join(' '), loop ? tNow('home.svc.loopReason') : tNow('home.svc.outsideList'), agoText(a.createdAt, now)].filter(Boolean).join(' · '),
  };
}

/** 줄 하나: 아이콘 · 글(굵은 줄 / 작은 줄 / 남의 글) · 단추 칸([⋯] [둘째] [첫째]) */
function Row({ kind, icon, gray = false, title, sub, quote = '', onTitle = null, more = null, second = null, first = null }) {
  const { t } = useT();
  return (
    <div className="hsvc-row" data-home-svc={kind}>
      <span className={`svc-ask-icon${gray ? ' gray' : ''}`}>{icon}</span>
      <div className="hsvc-text">
        {onTitle ? <button type="button" className="hsvc-title as-btn" onClick={onTitle}>{title}</button> : <b className="hsvc-title">{title}</b>}
        <small>{sub}</small>
        {quote && <q className="svc-ext-quote" title={t('home.svc.quoteTitle')}><span>“{quote}”</span></q>}
      </div>
      <div className="hsvc-acts">
        <span className="hsvc-more">{more}</span>
        <span className="hsvc-second">{second}</span>
        <span className="hsvc-first">{first}</span>
      </div>
    </div>
  );
}

const LINE_ICON = {
  live: (l) => (l.run.state === 'running' ? <i className="spin sm accent" /> : l.run.state === 'needs_owner' ? <Icon.Shield size={14} /> : <Icon.Clock size={14} />),
  soon: (l) => (l.tone === 'wait' ? <Icon.Pause size={14} /> : <Icon.Calendar size={14} />),
  recent: (l) => (l.run.state === 'failed' ? <Icon.Close size={14} /> : l.run.state === 'cancelled' ? <Icon.Pause size={14} /> : <Icon.Check size={14} />),
};
const GROUPS = [{ id: 'live' }, { id: 'soon' }, { id: 'recent' }];

/** 진행·예정·결과 묶음 하나: 머리(이름 · 수) + 줄(누르면 그 봇 홈) */
function LineGroup({ g, lines, count, onOpen }) {
  const { t } = useT();
  return (
    <div className="hsvc-group" data-home-svc-group={g.id}>
      <div className="hsvc-group-h"><h3>{t(`home.svc.group.${g.id}`)}</h3>{count > 0 && <span className="board-n">{count > 99 ? '99+' : count}</span>}</div>
      {lines.length ? (
        <div className="board-card board-list hsvc-lines">
          {lines.map((l) => (
            <button key={l.key} type="button" className="board-row hsvc-line" data-tone={l.tone || undefined} onClick={() => onOpen(l)} title={l.title} aria-label={`${l.title}, ${l.sub}`}>
              <span className={`hsvc-line-icon${l.tone ? ` ${l.tone}` : ''}`} aria-hidden="true">{LINE_ICON[g.id](l)}</span>
              <span className="board-row-text" aria-hidden="true">
                <span className="board-row-top"><b>{l.title}</b></span>
                <span className="board-row-sub"><small>{l.sub}</small></span>
              </span>
            </button>
          ))}
        </div>
      ) : <div className="board-empty hsvc-empty">{t(`home.svc.empty.${g.id}`)}</div>}
    </div>
  );
}

export default function HomeSvc({ svc, roomTitle = () => '', roomOk = () => true, kind = 'all', onKind = () => {}, onOpenSvc, onExtAct = null, onToast, full = false }) {
  const { t } = useT();
  const [inbox, reloadInbox] = useInbox(svc);
  const [busy, run] = useBusy();
  const [menu, setMenu] = useState(null); // 외부 요청의 ⋯ 메뉴: { a, anchor }
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 60e3); return () => clearInterval(t); }, []); // "3분 전" 글만 고침(자료를 다시 읽지 않음)
  const now = Date.now();
  const res = useMemo(() => homeSvcItems({ enabled: svc.enabled, bots: svc.bots, asks: svc.asks, extAsks: svc.extAsks, inbox, runs: svc.runs, roomOk, now, max: full ? Infinity : BOARD_SHOWN, kind, keepKind: full }),
    [svc.enabled, svc.bots, svc.asks, svc.extAsks, inbox, svc.runs, roomOk, now, kind, full]);
  const groups = useMemo(() => (full ? null : homeSvcGroups({ enabled: svc.enabled, bots: svc.bots, runs: svc.runs, triggers: svc.triggers, roomOk, roomTitle, now })),
    [full, svc.enabled, svc.bots, svc.runs, svc.triggers, roomOk, roomTitle, now]);
  const others = groups ? groups.counts.live + groups.counts.soon + groups.counts.recent : 0;
  if (!full && !res.total && !others) return <BoardSection id="svcbot" title={t('home.svc.title')} link={t('home.board.viewAll')} onLink={() => onOpenSvc({})}><div className="board-empty">{t('home.svc.noneYet')}</div></BoardSection>;
  const { items, counts } = res;
  const kinds = HOME_SVC_KINDS.filter((k) => k.id === 'all' || k.id === res.kind || counts[k.id] > 0);
  const suggest = (it, action) => run(it.key, async () => {
    try {
      if (action === 'asked' && !await svc.approveService(it.botId)) return;
      await actSuggestion(it.botId, it.sug, action, svc);
      if (action === 'asked') onToast(suggestAsked());
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (it) => run(it.key, async () => {
    try {
      if (['mention', 'chat', 'manual'].includes(it.item.kind) && !await svc.approveService(it.botId, it.item.roomId)) return;
      await window.room.svcBotRetry(it.item.id); await Promise.all([reloadInbox(it.botId), svc.loadBot(it.botId)]); onToast(t('home.svc.resent')); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const ext = (it, action) => run(it.key, () => onExtAct(it.ext, action));
  const open = (it) => onOpenSvc({ botId: it.botId, tab: 'home', ...(it.kind === 'ask' ? { ask: it.ask.id } : {}) });
  // 홈(요약)의 줄을 누르면: 승인·PC 작업 확인은 그 봇의 홈, 나머지는 서비스 봇 화면의 그 종류 목록(결정 단추가 있는 자리)
  const goDecide = (it) => (it.kind === 'ask' ? open(it) : onOpenSvc({ queueKind: it.kind }));
  // 줄 단추의 이름에 그 줄의 제목을 붙여요(화면 읽기에서 [확인하기]가 여러 개라도 무엇의 단추인지 알게)
  const btn = (label, onClick, primary = false, title = '') => <button type="button" className={`btn sm${primary ? ' primary' : ''}`} disabled={!!busy} onClick={onClick} aria-label={title ? `${label}: ${title}` : undefined}>{label}</button>;
  const kindSeg = kinds.length > (full ? 1 : 2) && <MiniSeg className="hsvc-kinds" label={t('home.svc.kindsLabel')} value={res.kind} onChange={onKind}
    options={kinds.map((k) => ({ value: k.id, label: k.id === 'all' ? k.label : `${k.label} ${counts[k.id]}` }))} />;
  const openBot = (l) => onOpenSvc({ botId: l.botId, tab: 'home' });
  const need = (
    <>
      {items.length ? <div className="board-card board-svc">
        {items.map((it) => {
          if (!full) {
            const line = it.kind === 'ext' ? extLine(it.ext, now) : homeSvcLine(it, roomTitle, now);
            const G = it.kind === 'ext' ? (Icon[providerIcon(it.ext.provider)] || Icon.Plug) : null;
            const icon = it.kind === 'ext' ? <G size={15} /> : it.kind === 'ask' ? <Icon.Shield size={15} /> : it.kind === 'missed' ? <Icon.Clock size={15} /> : <Icon.Sparkle size={15} />;
            return <Row key={it.key} kind={it.kind} gray={it.kind === 'missed' || it.kind === 'suggest'} icon={icon} title={line.title} sub={line.sub} onTitle={() => goDecide(it)} first={<span className="hsvc-go" aria-hidden="true"><Icon.Right size={14} /></span>} />;
          }
          if (it.kind === 'ext') {
            const a = it.ext;
            const loop = a.reason === 'loop';
            const G = Icon[providerIcon(a.provider)] || Icon.Plug;
            const line = extLine(a, now);
            return (
              <Row key={it.key} kind="ext" icon={<G size={15} />} title={line.title} sub={line.sub} quote={a.preview || ''}
                more={!loop && <button type="button" className="icon-btn sm" aria-label={t('home.svc.more', { title: line.title })} aria-haspopup="menu" aria-expanded={menu?.a === a} onClick={(e) => setMenu(menu?.a === a ? null : { a, it, anchor: e.currentTarget })}><Icon.More size={14} /></button>}
                second={btn(t('home.svc.ignore'), () => ext(it, 'ignore'), false, line.title)} first={btn(loop ? t('home.svc.runLoop') : t('home.svc.runOnce'), () => ext(it, 'once'), true, line.title)} />
            );
          }
          const line = homeSvcLine(it, roomTitle, now);
          if (it.kind === 'ask') return <Row key={it.key} kind="ask" icon={<Icon.Shield size={15} />} title={line.title} sub={line.sub} onTitle={() => open(it)} first={btn(t('home.svc.confirm'), () => open(it), true, line.title)} />;
          if (it.kind === 'missed') return <Row key={it.key} kind="missed" gray icon={<Icon.Clock size={15} />} title={line.title} sub={line.sub} first={btn(t('home.svc.resend'), () => retry(it), true, line.title)} />;
          return <Row key={it.key} kind="suggest" gray icon={<Icon.Sparkle size={15} />} title={line.title} sub={line.sub} second={btn(t('home.svc.skip'), () => suggest(it, 'dismissed'), false, line.title)} first={btn(t('home.svc.assign'), () => suggest(it, 'asked'), true, line.title)} />;
        })}
      </div> : <p className="svc-mut" role="status">{t('home.svc.nothing')}</p>}
    </>
  );
  return (
    <BoardSection id="svcbot" title={full ? t('home.svc.needMe') : t('home.svc.title')} count={full ? items.length : res.total} calls={full} tone={full && res.total ? 'warn' : ''} link={full ? '' : t('home.board.viewAll')} onLink={() => onOpenSvc({ queueKind: res.kind })}
      tools={full ? kindSeg : null}>
      {full ? need : (
        <div className="hsvc-groups">
          <div className="hsvc-group need" data-home-svc-group="need">
            <div className="hsvc-group-h"><h3>{t('home.svc.needMe')}</h3><CountBadge n={res.total} />{kindSeg}</div>
            {need}
          </div>
          <div className="hsvc-trio">
            {GROUPS.map((g) => <LineGroup key={g.id} g={g} lines={groups[g.id]} count={groups.counts[g.id]} onOpen={openBot} />)}
          </div>
        </div>
      )}
      {menu && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)} width={220} label={t('home.svc.extMenu')}>
          <MenuItem icon={<Icon.Shield size={14} />} hint={t('home.svc.allowHint')} onClick={() => { const m = menu; setMenu(null); ext(m.it, 'always'); }}>{t('home.svc.allowAlways')}</MenuItem>
        </Menu>
      )}
    </BoardSection>
  );
}
