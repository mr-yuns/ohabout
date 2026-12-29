import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, EmptyState, FailRow, Icon, IconButton, LoadFail, Menu, MenuItem, SlideGroup, WorkSpin } from '../ui.jsx';
import { CountBadge } from '../ui/glass.jsx';
import ListHead from './ListHead.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useBusyHold } from '../lib/busyBar.js';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, SvcRoomChip } from './ServiceBotParts.jsx';
import ServiceBotHome from './ServiceBotHome.jsx';
import ServiceBotChat from './ServiceBotChat.jsx';
import { PickAiMenu, PickRoomMenu } from './ServiceBotStart.jsx';
import ServiceBotSettingsHub from './ServiceBotSettingsHub.jsx';
import { ServiceBotCreate } from './ServiceBotDialogs.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { num, aiLabelOf } from '../lib/format.js';
import { nextRadioIndex } from '../lib/menuNav.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { TABS, svcBotWord, TEMPLATES, botStatus, canRetryRun, groupBots, lastFailed, serviceBotActions, svcNeedsAi, svcRunBlock, tabTarget } from '../lib/serviceBots.js';
import './serviceBots.css';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { hostMac } from '../lib/svcText.js';
import { approveRetry } from '../lib/botConsent.js';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 화면(서비스 봇 설계안 7.1~7.4): 막대의 [서비스 봇] → 둘째 칸에 봇 목록, 오른쪽에 봇 자세히(탭 셋: 홈·대화·설정).
// 설정 탭 한 화면에 봇 설정·연결·트리거·기억 묶음이 있어요(2026-12-13 개편, ServiceBotSettingsHub). 예전 탭 이름으로 부르면 그 묶음으로 가요(lib/serviceBots.js tabTarget).
// 자료는 App 이 쥔 useServiceBots(svc)에서 받고(막대 배지·알림 "내 확인 필요"와 같은 것), 고친 값은 서버 API·메인 프로세스 통로로 보내요.
// view: { botId, tab, focus } — 알림의 확인 필요 줄을 누르면 App 이 그 봇의 홈 탭으로 바꿔요.

/** 둘째 칸: 봇 목록(설계안 7.2) */
function BotList({ svc, sel, onSel, onCreate, roomTitle, hidden, float = false, resize, now, toast }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [moving, setMoving] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const bots = svc.bots || [];
  const groups = groupBots(bots); // 이름으로 찾기는 ⌘K 의 '서비스 봇' 묶음(목록 위 찾기 칸 없음, 2026-12-21 소유자)
  const statusOf = (b) => statusFor(svc, b, now);
  // 목록 새로고침(U-041): 맨 위에서 더 당기기·⌘R·F5. 봇 목록·실행·확인 요청을 다시 읽어요. 당기기가 실패하면 알림 줄, 읽지 못한 목록은 아래 한 줄이나 칸 가운데서 다시 해요.
  const listRef = useRef(null);
  const pull = usePullRefresh(({ silent } = {}) => Promise.all([svc.reload({ pull: !silent }), svc.loadExtAsks?.()]), { scrollRef: listRef, disabled: svc.bots === null });
  useBusyHold(svc.bots === null && !svc.error); // 처음 불러오는 동안: 목록 칸의 '불러오는 중'과 함께 통합 검색창 아래 막대(lib/busyBar.js)
  return (
    <aside className="sidebar svc-side" data-list={hidden ? 'closed' : 'open'} data-float={float || undefined} hidden={hidden || undefined} aria-label={t('nav.lists.svcbot')}>
      <ListHead title={t('nav.lists.svcbot')} label={t('nav.lists.svcbot')}>
        <IconButton label={t('bots.list.new')} onClick={onCreate}><Icon.Plus size={15} /></IconButton>
      </ListHead>
      <div className="room-list svc-list" ref={listRef}>
        <PullRefresh pull={pull} />
        {svc.bots === null && !svc.error && <div className="svc-side-skel" role="status" aria-label={t('bots.loading')}>{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} style={{ '--sk-i': i }}><i className="sk" /><b className="sk" /></span>)}</div>}
        {svc.bots && !bots.length && !svc.error && (
          <div className="side-empty side-first">{t('bots.list.emptyTitle')}</div>
        )}
        {groups.map((g) => (
          <React.Fragment key={g.key}>
            {g.label && <div className="side-label">{g.label}<span className="side-label-n">{num(g.bots.length)}</span></div>}
            {g.bots.map((b) => {
              const st = statusOf(b);
              const asks = svc.askCount(b.id);
              const places = b.places?.length || 0;
              return (
                <button key={b.id} type="button" className={`svc-row${sel === b.id ? ' on' : ''}${b.state === 'paused' ? ' dim' : ''}`} aria-current={sel === b.id ? 'true' : undefined}
                  onClick={() => onSel(b.id)} onContextMenu={(e) => { e.preventDefault(); setMenu({ anchor: e.currentTarget, bot: b }); }}
                  onKeyDown={(e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setMenu({ anchor: e.currentTarget, bot: b }); } }}>
                  <SvcAvatar bot={b} size={32} bolt={false} />
                  <span className="svc-row-text">
                    <b>{b.name}</b>
                    <span className="svc-row-sub"><small className={st.tone}>{b.thisMac === false && st.key === 'idle' ? hostMac(b) : st.text}</small>
                    {places > 0 && <span className="svc-row-rooms">{(b.places || []).slice(0, 3).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} mini />)}{places > 3 && <span className="svc-more">+{places - 3}</span>}</span>}</span>
                  </span>
                  <span className="svc-row-end">
                    {st.key === 'running' && <WorkSpin size="md" />}
                    {st.key === 'failed' && <i className="svc-dot bad" aria-hidden="true" />}
                    {/* 확인할 수는 빨간 숫자 하나로(MX-015: 주황 점·회색 숫자·글로 같은 수가 세 번) */}
                    <CountBadge n={asks} />
                  </span>
                </button>
              );
            })}
          </React.Fragment>
        ))}
        {svc.error && (bots.length ? <FailRow later error={svc.error} onRetry={() => svc.reload()} /> : <LoadFail error={svc.error} onRetry={() => svc.reload()} />)}
      </div>
      {resize}
      {menu && (
        <BotMenu bot={menu.bot} anchor={menu.anchor} label={t('bots.list.menu', { name: menu.bot.name })} onClose={() => setMenu(null)}
          onAct={(id) => botAct(id, menu.bot, { svc, toast, onDelete: () => setDeleting(menu.bot), onMove: () => setMoving(menu.bot), openSettings: settingsOpener((tab, extra) => onSel(menu.bot.id, tab, extra)) })} />
      )}
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} />}
      {moving && <MoveHere bot={moving} svc={svc} toast={toast} onClose={() => setMoving(null)} />}
    </aside>
  );
}

// 상태 한 줄에 필요한 것을 모아요
function statusFor(svc, b, now) {
  const runs = svc.runs[b.id] || [];
  const trig = plainTriggers(svc.triggers[b.id]); // 둘러보기·기억 정리는 "다음 실행"에 넣지 않아요
  const next = trig.filter((x) => x.state === 'on' && x.nextAt).map((x) => x.nextAt).sort()[0] || null;
  const last = runs.find((r) => ['done', 'failed', 'cancelled'].includes(r.state));
  return botStatus(b, {
    asks: svc.askCount(b.id), unread: !!svc.failed?.[b.id]?.runs && svc.runs[b.id] === undefined, runs, active: svc.active.filter((a) => a.botId === b.id), next,
    lastFailed: lastFailed(b, last, now),
  }, now);
}

/** 봇 설정을 여는 길 하나(목록 줄 메뉴·머리·홈·자동 실행이 함께 써요): 플랫폼은 대화 탭의 칩 창으로, 그 밖은 설정 화면의 봇 정보로 */
const settingsOpener = (go) => (extra) => (extra?.field === 'platform' ? go('chat', { field: 'platform', jump: Date.now() }) : go('settings', { section: 'general', jump: Date.now(), ...extra }));
// 일할 AI 가 없으면 그 자리에서 고르게 하고(pickAi), 고르면 누른 일을 이어서 해요. 시작한 일은 화면의 '일하는 중'이 말해요.
async function runNow(bot, svc, toast, pickAi = null) {
  if (svcRunBlock(bot)) { toast(svcRunBlock(bot), null, 'warning'); return; }
  if (pickAi && svcNeedsAi(bot)) { pickAi((b) => runNow(b, svc, toast)); return; }
  try {
    if (!await svc.approveService(bot.id)) return;
    await window.room.svcBotRunNow(bot.id, {});
    await svc.loadBot(bot.id);
  } catch (e) { toast(e.message, null, 'error'); }
}
/** 실패·멈춘 그 일을 그대로 다시(MA6a-01). 처음 할 때처럼 전송 동의를 먼저 봐요. */
async function retryRun(bot, r, svc, toast, pickAi = null) {
  if (!canRetryRun(r)) return;
  if (svcRunBlock(bot)) { toast(svcRunBlock(bot), null, 'warning'); return; }
  if (pickAi && svcNeedsAi(bot)) { pickAi((b) => retryRun(b, r, svc, toast)); return; }
  try {
    if (!await approveRetry(svc, bot, r)) return;
    await window.room.svcBotRetryRun(bot.id, r.id);
  } catch (e) { toast(e.message, null, 'error'); }
  await svc.loadBot(bot.id);
}
/** 봇 동작 하나를 해요(목록 줄·머리 ⋯ 가 같은 목록 lib/serviceBots.js serviceBotActions 를 씀, U-052). */
function botAct(id, bot, { svc, toast, onDelete, onMove, openSettings }) {
  if (id === 'pause' || id === 'resume') return setState(bot, id === 'pause' ? 'paused' : 'on', svc, toast);
  if (id === 'runHere') return onMove();
  if (id === 'rename') return openSettings({ field: 'name' });
  if (id === 'delete') return onDelete();
  return undefined;
}

/** 봇 메뉴(목록 줄 오른쪽 클릭·Shift+F10, 머리 ⋯) */
function BotMenu({ bot, anchor, align, label, onClose, onAct }) {
  return (
    <Menu anchor={anchor} align={align} onClose={onClose} width={210} label={label}>
      {serviceBotActions(bot).map((a, i) => {
        if (a.sep) return <hr key={`sep${i}`} />;
        const Glyph = Icon[a.icon];
        return <MenuItem key={a.id} icon={<Glyph size={14} />} danger={a.danger}
          onClick={() => { onClose(); onAct(a.id); }}>{a.label}</MenuItem>;
      })}
    </Menu>
  );
}

async function setState(bot, state, svc, toast) {
  try {
    const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { state });
    svc.setBot({ ...bot, ...next });
  } catch (e) { toast(e.message, null, 'error'); }
}

/** 이 Mac 이 내 것으로 확인하지 못한 설정을 보고 나서 그대로 쓰기: 같은 내용을 내 것으로 다시 저장해요 */
async function keepSettings(bot, svc, toast) {
  try {
    await window.room.svcBotSaveSettings(bot.id, bot.settings, bot.rev, {});
    await svc.reloadBot(bot.id);
  } catch (e) { toast(e.message, null, 'error'); void svc.reloadBot(bot.id); }
}

/** 삭제 확인. 이 Mac 의 봇 폴더(앱이 만든 것만)도 휴지통으로 옮기고, 끝내지 않은 작업이 있으면 먼저 알려요 */
export function DeleteBot({ bot, svc, onClose, onDone, toast }) {
  const { t } = useT();
  const [at, setAt] = useState(null); // { folder, works }. 읽기 전에 삭제하면 폴더는 두어요
  useEffect(() => { let on = true; window.room.svcBotLeaving(bot.id).then((x) => { if (on) setAt(x); }, () => {}); return () => { on = false; }; }, [bot.id]);
  return (
    <Confirm title={t('bots.delete.ask', { name: bot.name, running: svc.active.some((a) => a.botId === bot.id) || (svc.runs[bot.id] || []).some((r) => ['running', 'needs_owner'].includes(r.state)) })} danger onClose={onClose}
      onConfirm={async () => {
        try {
          const { trashed } = await window.room.svcBotDelete(bot.id, at ? at.works : null);
          if (at?.folder && !trashed) toast(t('bots.delete.kept'), null, 'warning');
          svc.dropBot(bot.id);
          onClose();
          onDone?.();
        } catch (e) { toast(e.message, null, 'error'); throw e; }
      }}>
      {at?.folder && <p className="confirm-sub">{at.works.length ? t('bots.delete.works', { n: at.works.length }) : t('bots.delete.folder')}
        {at.works.length > 0 && <> <BusyButton className="link" onClick={() => window.room.svcBotRevealFile(bot.id, 'SOUL.md').catch((e) => toast(e.message, null, 'error'))}>{t('bots.mem.reveal')}</BusyButton></>}</p>}
    </Confirm>
  );
}

/**
 * 오른쪽 머리 줄: 사진·이름·상태 / @핸들 · 일할 AI · 있는 채널 / [지금 하기] ⋯
 * 아직 안 정한 것은 파란 글자 단추라 그 자리에서 골라요. 실행 Mac 은 다른 Mac 일 때만(아래 안내 줄, DM-200).
 */
function DetailHead({ bot, svc, status, rooms, roomTitle, onTab, onDelete, onMove, onOpenApp, need, onNeed, toast }) {
  const runWhy = svcRunBlock(bot);
  const openSettings = settingsOpener(onTab);
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [pick, setPick] = useState(null); // { what: 'platform' | 'place', el }
  const places = bot.places || [];
  const plat = bot.settings?.platform || '';
  const paused = bot.state === 'paused';
  const [starting, setStarting] = useState(false);
  const start = async () => { setStarting(true); try { await runNow(bot, svc, toast, onNeed); } finally { setStarting(false); } };
  const runBtn = useRef(null);
  const place = async (roomId) => {
    try {
      await window.room.api('PUT', `/api/rooms/${roomId}/svc-bots/mine`, { botId: bot.id });
      await svc.reloadBot(bot.id);
    } catch (e) { toast(e.message, null, 'error'); }
  };
  return (
    <div className="svc-hd">
      <SvcAvatar bot={bot} size={44} bolt={false} />
      <div className="svc-hd-text">
        <div className="svc-hd-name">
          <b>{bot.name}</b>
          {/* 머리 칩은 상태 하나만(소유자 결정 MX-P03). 확인할 수는 목록 줄·홈 탭 배지에만 보여요(r3 D6) */}
          {status.key === 'running' && <span className="svc-st acc"><WorkSpin size="md" />{t('bots.head.working')}</span>}
          {paused && <span className="svc-st"><Icon.Pause size={11} />{t('bots.paused')}</span>}
        </div>
        <small className="svc-hd-sub">
          <span className="svc-handle">@{bot.handle}</span><i>·</i>
          {plat
            ? <span className="svc-hd-plat"><AgentIcon icon={agentIconOf(plat)} label={aiLabelOf(plat)} size={13} />{aiLabelOf(plat) || plat}</span>
            : <button type="button" className="link-btn" aria-haspopup="menu" aria-expanded={pick?.what === 'platform'} onClick={(e) => setPick({ what: 'platform', el: e.currentTarget })}>{t('bots.head.noAgent')}</button>}
          <i>·</i>
          {places.length
            ? <span className="svc-hd-place" title={places.map((p) => roomTitle(p.roomId)).join('\n')}>{places.length === 1 ? roomTitle(places[0].roomId) : t('bots.head.placeMany', { room: roomTitle(places[0].roomId), n: places.length - 1 })}</span>
            : <button type="button" className="link-btn" aria-haspopup="menu" aria-expanded={pick?.what === 'place'} onClick={(e) => setPick({ what: 'place', el: e.currentTarget })}>{t('bots.head.noPlace')}</button>}
        </small>
      </div>
      <div className="svc-hd-actions" ref={runBtn}>
        {/* 머리 단추는 ▶(지금 하기) 하나(확정 시안 18. 멈춤·다시 켜기는 ⋯ 메뉴에, U-052). 실행할 수 없으면 흐리고 까닭은 말풍선(U-053). */}
        <IconButton label={t('bots.action.runNow')} className="svc-hd-run" busy={starting} aria-disabled={runWhy ? true : undefined} title={runWhy || undefined} onClick={start}><Icon.Play size={16} /></IconButton>
        <IconButton label={t('bots.head.menu')} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
      </div>
      {pick?.what === 'platform' && <PickAiMenu anchor={pick.el} bot={bot} svc={svc} onToast={toast} onOpenApp={onOpenApp} onClose={() => setPick(null)} />}
      {need && runBtn.current && <PickAiMenu anchor={runBtn.current.querySelector('.svc-hd-run') || runBtn.current} align="right" bot={bot} svc={svc} onToast={toast} onOpenApp={onOpenApp} onPicked={need} onClose={() => onNeed(null)} />}
      {pick?.what === 'place' && <PickRoomMenu anchor={pick.el} bot={bot} svc={svc} rooms={rooms} roomTitle={roomTitle} label={t('bots.head.noPlace')} onPick={(id) => void place(id)} onClose={() => setPick(null)} />}
      {menu && <BotMenu bot={bot} anchor={menu} align="right" label={t('bots.head.menu')} onClose={() => setMenu(null)} onAct={(id) => botAct(id, bot, { svc, toast, onDelete, onMove, openSettings })} />}
    </div>
  );
}

/** [이 Mac에서 실행하기]: 실행 Mac 을 이 Mac 으로. 봇 폴더·기억은 옮기지 않아서(설계안 결정 10) 누르기 전에 물어요. */
export function MoveHere({ bot, svc, toast, onClose }) {
  const { t } = useT();
  return (
    <Confirm title={t('bots.head.moveAsk', { name: bot.name })} confirmLabel={t('bots.head.moveBtn')} danger={false} onClose={onClose} onConfirm={async () => {
      try {
        const { device, name } = await window.room.svcBotsDevice();
        const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { hostDevice: device, ...(name ? { hostName: name } : {}) });
        await svc.reloadBot(next.id);
      } catch (e) { toast(e.message, null, 'error'); }
      onClose();
    }}>{t('bots.head.moveBody')}</Confirm>
  );
}

/** 탭 줄(홈 확인 필요 수·트리거 수·기억 확인 점) */
function Tabs({ tab, onTab, bot, svc, id }) {
  const { t } = useT();
  const asks = svc.askCount(bot.id);
  const onKey = (e) => {
    if (e.altKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...e.currentTarget.querySelectorAll('[role="tab"]')];
    const next = nextRadioIndex(tabs.map(() => false), tabs.indexOf(e.target), e.key);
    if (next < 0) return;
    e.preventDefault();
    tabs[next].focus();
    onTab(TABS[next].id);
  };
  return (
    <SlideGroup className="svc-tabs" variant="line" line={2} role="tablist" aria-label={t('bots.tabs.label')} onKeyDown={onKey}>
      {TABS.map((tb) => (
        <button key={tb.id} id={`${id}-tab-${tb.id}`} type="button" role="tab" aria-controls={`${id}-pane-${tb.id}`} tabIndex={tab === tb.id ? 0 : -1} aria-selected={tab === tb.id} className={`svc-tab${tab === tb.id ? ' on' : ''}`} onClick={() => onTab(tb.id)}>
          {tb.label}
          {tb.id === 'home' && <CountBadge n={asks} />}
          {tb.id === 'settings' && bot.memoryReview && <i className="svc-dot warn" role="img" aria-label={t('nav.rail.needsReview')} />}
        </button>
      ))}
    </SlideGroup>
  );
}

/** 봇이 없을 때 오른쪽: 제목 + [만들기] + 템플릿만(r3 D6) */
function EmptyDesk({ onCreate, onTemplate }) {
  const { t } = useT();
  return (
    <div className="svc-empty">
      <div className="svc-empty-hero">
        <span className="svc-empty-icon"><SvcGlyph size={26} /></span>
        <div className="svc-empty-t"><h2>{t('bots.desk.title')}</h2><p>{t('bots.desk.sub')}</p></div>
        <button type="button" className="btn primary" onClick={onCreate}><Icon.Plus size={14} />{t('bots.desk.fromScratch')}</button>
      </div>
      <div className="svc-empty-label">{t('bots.desk.templates')}</div>
      <div className="svc-tmpl-grid">
        {TEMPLATES.map((tpl) => (
          <button key={tpl.id} type="button" className="svc-tmpl" onClick={() => onTemplate(tpl.id)}>
            <span className="svc-tmpl-icon" aria-hidden="true"><SvcGlyph kind={tpl.icon} size={16} /></span>
            <b>{tpl.name}</b>
            <small>{tpl.purpose}</small>
            <span className="svc-tmpl-when">{tpl.chip}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** 고른 봇 하나의 머리 줄·탭 줄·본문(봇은 한 번에 하나만 보여요) */
function BotPane({ bot, tab, onTab, svc, now, common }) {
  const { t, locale } = useT();
  const tabId = useId();
  const [deleting, setDeleting] = useState(null);
  const status = useMemo(() => statusFor(svc, bot, now), [svc, bot, now, locale]);
  const { roomTitle, onToast: toast } = common;
  const openSettings = settingsOpener(onTab);
  const [moving, setMoving] = useState(false);
  const [need, setNeed] = useState(null); // 일할 AI 를 고르면 이어서 할 일(머리의 [지금 하기] 아래에서 골라요)
  const pickAi = (then) => setNeed(then ? () => then : null);
  const onRetry = (r) => retryRun(bot, r, svc, toast, pickAi);
  // 봇 화면 새로고침(U-041): 홈·설정은 맨 위에서 더 당기기, 대화는 ⌘R 로만(대화 칸은 모두 굴려서 새로 읽지 않아요, lib/usePullRefresh.js). 봇·트리거·실행·확인 요청을 다시 읽어요.
  const pull = usePullRefresh(({ silent } = {}) => Promise.all([svc.reloadBot(bot.id, { pull: !silent }), svc.loadExtAsks?.()]), { edge: tab === 'chat' ? 'bottom' : 'top' });
  return (
    <div className="svc-botview">
      <DetailHead bot={bot} svc={svc} status={status} rooms={common.rooms} roomTitle={roomTitle} onTab={onTab} onDelete={() => setDeleting(bot)} onMove={() => setMoving(true)} onOpenApp={common.onOpenApp} need={need} onNeed={pickAi} toast={toast} />
      <Tabs tab={tab} onTab={onTab} bot={bot} svc={svc} id={tabId} />
      {bot.thisMac === false && (
        <div className="svc-other-mac" role="note">
          <Icon.Laptop size={15} />
          <span><b>{t('bots.remote.lead', { mac: hostMac(bot) })}</b></span>
          <button type="button" className="btn sm" onClick={() => setMoving(true)}>{t('bots.head.runHere')}</button>
        </div>
      )}
      {bot.settingsUnsigned && bot.settings && bot.thisMac !== false && (
        <div className="svc-other-mac" role="note">
          <Icon.Shield size={15} />
          <span><b>{t('bots.confirmSet.lead')}</b></span>
          {tab === 'settings'
            ? <BusyButton className="btn sm" onClick={() => keepSettings(bot, svc, toast)}>{t('bots.confirmSet.keep')}</BusyButton>
            : <button type="button" className="btn sm" onClick={() => openSettings()}>{t('bots.confirmSet.see')}</button>}
        </div>
      )}
      {TABS.filter((t) => t.id !== tab).map((t) => <div hidden role="tabpanel" id={`${tabId}-pane-${t.id}`} aria-labelledby={`${tabId}-tab-${t.id}`} key={t.id} />)}
      <div className={`svc-body svc-body-${tab}`} role="tabpanel" id={`${tabId}-pane-${tab}`} aria-labelledby={`${tabId}-tab-${tab}`} key={`${bot.id}:${tab}`}>
        {tab === 'home' && <ServiceBotHome {...common} bot={bot} onTab={onTab} now={now} pull={pull} onRunNow={() => runNow(bot, svc, toast, pickAi)} onRetryRun={onRetry} />}
        {tab === 'chat' && <ServiceBotChat {...common} bot={bot} onTab={onTab} pull={pull} onRetryRun={onRetry} />}
        {tab === 'settings' && <ServiceBotSettingsHub bot={bot} svc={svc} view={common.view} onTab={onTab} now={now} common={common} pull={pull} onRetryRun={onRetry} />}
      </div>
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} />}
      {moving && <MoveHere bot={bot} svc={svc} toast={toast} onClose={() => setMoving(false)} />}
    </div>
  );
}

/**
 * @param {object} p
 * @param {ReturnType<import('../lib/useServiceBots.js').default>} p.svc
 * @param {{ botId:number|null, tab:string }} p.view 지금 보는 봇과 탭 @param {(v:object) => void} p.onView
 * @param {(id:number) => string} p.roomTitle @param {Array} p.rooms 내 방 목록(결과 올릴 곳 고르기)
 */
export default function ServiceBots({ svc, user, view, onView, rooms = [], roomTitle, listHidden = false, listFloat = false, onListFloat = null, listResize = null, onOpenRoom, onToast, strips = null, onOpenApp = null, onMessageAdmin = null }) {
  const { t } = useT();
  const toast = onToast || (() => {});
  const [create, setCreate] = useState(null); // { template? }
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);
  const bots = svc.bots || [];
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  // 봇은 한 번에 하나(탭 줄·나란히 보기 없음). 처음 열었는데 고른 봇이 없으면 목록의 첫 봇을 보여요.
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || !svc.bots?.length) return;
    picked.current = true;
    if (view.botId != null && byId.has(view.botId)) return;
    const first = groupBots(svc.bots)[0]?.bots[0];
    if (first) onView({ botId: first.id, tab: 'home' });
  }, [svc.bots]); // eslint-disable-line react-hooks/exhaustive-deps
  const bot = view.botId != null ? byId.get(view.botId) || null : null;
  // 예전 탭 이름(연결·트리거·기억)도 설정 탭으로(tabTarget)
  const tab = tabTarget(view.tab || 'home').tab;
  const setTab = (t, extra = {}) => {
    const to = tabTarget(t, extra.section);
    onView({ botId: bot.id, tab: to.tab, ...extra, ...(to.section ? { section: to.section, jump: Date.now() } : {}) });
  };
  const common = { svc, rooms, roomTitle, onToast: toast, onOpenRoom, user, view, onOpenApp, onMessageAdmin };
  return (
    <>
      <BotList svc={svc} sel={bot?.id ?? null} onSel={(id, t = 'home', extra = {}) => { onListFloat?.(false); onView({ botId: id, tab: t, ...extra }); }} onCreate={() => setCreate({})}
        roomTitle={roomTitle} hidden={listHidden} float={listFloat} resize={listResize} now={now} toast={toast} />
      <main className="svc-main" inert={listFloat || undefined} aria-label={bot ? `${bot.name} · ${svcBotWord()}` : t('nav.lists.svcbot')}>
        <div className="svc-main-top drag" />
        {strips && <div className="shell-strips">{strips}</div>}
        {svc.bots && !bots.length && <EmptyDesk onCreate={() => setCreate({})} onTemplate={(id) => setCreate({ template: id, mode: 'template' })} />}
        {svc.bots && bots.length > 0 && (bot
          ? <BotPane key={bot.id} bot={bot} tab={tab} onTab={setTab} svc={svc} now={now} common={common} />
          : <EmptyState icon={<SvcGlyph size={22} />} title={t('bots.pick.title')} />)}
      </main>
      {create && <ServiceBotCreate svc={svc} start={create} onClose={() => setCreate(null)} onToast={toast} onOpenApp={onOpenApp} onCreated={(b, tab = 'chat') => { setCreate(null); onView({ botId: b.id, tab, fresh: tab === 'chat' }); }} />}
    </>
  );
}

export { runNow, setState, BotList };
