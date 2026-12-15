import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Confirm, EmptyState, Icon, IconButton, LoadingText, Menu, MenuItem } from '../ui.jsx';
import { CountBadge } from '../ui/glass.jsx';
import ListHead from './ListHead.jsx';
import ListFind from './ListFind.jsx';
import PullRefresh from './PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { useScreenFail } from '../lib/appNotice.js';
import HomeSvc from './HomeSvc.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, SvcRoomChip } from './ServiceBotParts.jsx';
import ServiceBotHome from './ServiceBotHome.jsx';
import SvcDesk from './SvcDesk.jsx';
import { useSvcDesk } from '../lib/useSvcDesk.js';
import { svcActiveBot, svcBots as svcBotsOpen } from '../lib/svcDesk.js';
import ServiceBotChat from './ServiceBotChat.jsx';
import ServiceBotSettingsHub from './ServiceBotSettingsHub.jsx';
import { ServiceBotCreate } from './ServiceBotDialogs.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { nextRadioIndex } from '../lib/menuNav.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { failureText } from '../lib/failure.js';
import { TABS, svcBotWord, TEMPLATES, botStatus, groupBots, serviceBotActions, svcRunBlock, tabTarget, weekUsage } from '../lib/serviceBots.js';
import './serviceBots.css';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 화면(서비스 봇 설계안 7.1~7.4): 막대의 [서비스 봇] → 둘째 칸에 봇 목록, 오른쪽에 봇 자세히(탭 셋: 홈·대화·설정).
// 설정 탭 한 화면에 봇 설정·연결·트리거·기억 묶음이 있어요(2026-12-13 개편, ServiceBotSettingsHub). 예전 탭 이름으로 부르면 그 묶음으로 가요(lib/serviceBots.js tabTarget).
// 자료는 App 이 쥔 useServiceBots(svc)에서 받고(막대 배지·알림 "내 확인 필요"와 같은 것), 고친 값은 서버 API·메인 프로세스 통로로 보내요.
// view: { botId, tab, focus } — 알림의 확인 필요 줄을 누르면 App 이 그 봇의 홈 탭으로 바꿔요.

/** 둘째 칸: 봇 목록(설계안 7.2) */
function BotList({ svc, sel, onSel, onOpen = null, onPin = null, onCreate, roomTitle, hidden, resize, now, toast }) {
  const { t } = useT();
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const bots = svc.bots || [];
  const groups = groupBots(bots, svc.askCount, query);
  const statusOf = (b) => statusFor(svc, b, now);
  // 목록 새로고침(U-041): 맨 위에서 더 당기기·⌘R·F5. 봇 목록·실행·확인 요청을 다시 읽어요. 실패하면 앱 맨 위 안내 띠(↻ = 다시 읽기).
  useScreenFail(svc.error ? failureText(t, svc.error) : '', () => svc.reload());
  const listRef = useRef(null);
  const pull = usePullRefresh(({ silent } = {}) => Promise.all([svc.reload({ pull: !silent }), svc.loadExtAsks?.()]), { scrollRef: listRef, disabled: svc.bots === null });
  return (
    <aside className="sidebar svc-side" data-list={hidden ? 'closed' : 'open'} hidden={hidden || undefined} aria-label={svcBotWord()}>
      <ListHead title={svcBotWord()} label={svcBotWord()}>
        <IconButton label={t('bots.list.new')} onClick={onCreate}><Icon.Plus size={15} /></IconButton>
      </ListHead>
      <ListFind placeholder={t('bots.list.find')} value={query} onChange={setQuery} />
      <div className="room-list svc-list" ref={listRef}>
        <PullRefresh pull={pull} />
        {svc.bots === null && (svc.error ? <div className="side-empty side-first">{t('misc.notice.notLoaded')}</div> : <div className="side-empty side-first" role="status"><LoadingText text={t('common.loading')} /></div>)}
        {svc.bots && !bots.length && (
          <div className="svc-side-empty">
            <SvcGlyph size={20} />
            <b>{t('bots.list.emptyTitle')}</b>
            <small>{t('bots.list.emptyHint')}</small>
          </div>
        )}
        {svc.bots && bots.length > 0 && !groups.length && <div className="side-empty">{t('bots.list.noMatch')}</div>}
        {groups.map((g) => (
          <React.Fragment key={g.key}>
            <div className={`side-label${g.tone ? ` ${g.tone}` : ''}`}>{g.label}<span className="side-label-n">{g.bots.length}</span></div>
            {g.bots.map((b) => {
              const st = statusOf(b);
              const asks = svc.askCount(b.id);
              const places = b.places?.length || 0;
              return (
                <button key={b.id} type="button" className={`svc-row${sel === b.id ? ' on' : ''}${b.state === 'paused' ? ' dim' : ''}`} aria-current={sel === b.id ? 'true' : undefined}
                  data-drag-source="list" data-drag-id={b.id} data-drag-kind="svcbot" data-drag-label={b.name}
                  // 그냥 누르면 미리보기 탭, ⌘클릭·가운데 클릭은 고정 탭, 두 번 누르면 미리보기 탭을 고정(U-060)
                  onClick={(e) => (onOpen ? onOpen(b.id, { pin: e.metaKey || e.ctrlKey }) : onSel(b.id))} onDoubleClick={() => onPin?.(b.id)}
                  onAuxClick={(e) => { if (e.button === 1 && onOpen) { e.preventDefault(); onOpen(b.id, { pin: true }); } }} onContextMenu={(e) => { e.preventDefault(); setMenu({ anchor: e.currentTarget, bot: b }); }}
                  onKeyDown={(e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setMenu({ anchor: e.currentTarget, bot: b }); } }}>
                  <SvcAvatar bot={b} size={32} />
                  <span className="svc-row-text">
                    <b>{b.name}</b>
                    <small className={st.tone}>{b.thisMac === false && st.key === 'idle' ? t('bots.list.otherMac') : st.text}</small>
                    {places > 0 && <span className="svc-row-rooms">{(b.places || []).slice(0, 3).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} mini />)}{places > 3 && <span className="svc-more">+{places - 3}</span>}</span>}
                  </span>
                  <span className="svc-row-end">
                    {st.key === 'running' && <i className="spin" aria-hidden="true" />}
                    {st.key === 'failed' && <i className="svc-dot bad" aria-hidden="true" />}
                    {/* 확인할 수는 빨간 숫자 하나로(MX-015: 주황 점·회색 숫자·글로 같은 수가 세 번) */}
                    <CountBadge n={asks} />
                  </span>
                </button>
              );
            })}
          </React.Fragment>
        ))}
      </div>
      {resize}
      {menu && (
        <BotMenu bot={menu.bot} anchor={menu.anchor} label={t('bots.list.menu', { name: menu.bot.name })} onClose={() => setMenu(null)}
          onAct={(id) => botAct(id, menu.bot, { svc, toast, onDelete: () => setDeleting(menu.bot), openSettings: (extra) => onSel(menu.bot.id, 'settings', { section: 'general', jump: Date.now(), ...extra }) })} />
      )}
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} />}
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
    asks: svc.askCount(b.id), runs, active: svc.active.filter((a) => a.botId === b.id), next,
    lastFailed: last?.state === 'failed' && now - Date.parse(last.endedAt || last.createdAt || 0) < 864e5,
  }, now);
}

// openSettings: 플랫폼을 정하지 않아 실행하지 못한 알림의 [플랫폼 정하기]가 봇 설정의 플랫폼 칸으로 가요(U-053). 없으면 단추 없이 알림만.
async function runNow(bot, svc, toast, openSettings = null) {
  if (svcRunBlock(bot)) { runBlocked(bot, toast, openSettings); return; }
  try {
    if (!await svc.approveService(bot.id)) return;
    await window.room.svcBotRunNow(bot.id, {});
    toast(bot.thisMac === false ? tNow('bots.toast.runDelegated', { name: bot.name }) : tNow('bots.toast.running', { name: bot.name }));
    await svc.loadBot(bot.id);
  } catch (e) { toast(e.message, null, 'error'); }
}
/** 실행할 수 없는 봇의 [지금 실행]: 까닭 한 줄. 플랫폼이 없으면 [플랫폼 정하기]로 바로 이어요. */
function runBlocked(bot, toast, openSettings) {
  const noPlatform = svcRunBlock({ ...bot, thisMac: true }) !== '';
  if (noPlatform) toast(tNow('bots.toast.pickPlatform'), null, 'info', openSettings ? { label: tNow('bots.toast.pickPlatformAct'), run: () => openSettings({ field: 'platform' }) } : null);
  else toast(svcRunBlock(bot));
}

/** 봇 동작 하나를 해요(목록 줄·머리 ⋯ 가 같은 목록 lib/serviceBots.js serviceBotActions 를 씀, U-052). */
function botAct(id, bot, { svc, toast, onDelete, openSettings }) {
  if (id === 'run') return runNow(bot, svc, toast, openSettings);
  if (id === 'pause' || id === 'resume') return setState(bot, id === 'pause' ? 'paused' : 'on', svc, toast);
  if (id === 'runHere') return moveHere(bot, svc, toast);
  if (id === 'settings') return openSettings({});
  if (id === 'rename') return openSettings({ field: 'name' });
  if (id === 'delete') return onDelete();
  return undefined;
}

/** 봇 메뉴(목록 줄 오른쪽 클릭·Shift+F10, 머리 ⋯): 실행할 수 없으면 [지금 실행]을 흐리게 두고 까닭을 말풍선·누르면 알림으로 */
function BotMenu({ bot, anchor, align, label, onClose, onAct }) {
  return (
    <Menu anchor={anchor} align={align} onClose={onClose} width={210} label={label}>
      {serviceBotActions(bot).map((a, i) => {
        if (a.sep) return <hr key={`sep${i}`} />;
        const Glyph = Icon[a.icon];
        return <MenuItem key={a.id} icon={<Glyph size={14} />} danger={a.danger} muted={!!a.why} aria-disabled={a.why ? true : undefined} title={a.why || undefined}
          onClick={() => { onClose(); onAct(a.id); }}>{a.label}</MenuItem>;
      })}
    </Menu>
  );
}

async function setState(bot, state, svc, toast) {
  try {
    const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { state });
    svc.setBot({ ...bot, ...next });
    toast(tNow(state === 'paused' ? 'bots.toast.paused' : 'bots.toast.resumed', { name: bot.name }));
  } catch (e) { toast(e.message, null, 'error'); }
}

/** 지우기 확인(봇 폴더는 이 Mac 에 남음) */
function DeleteBot({ bot, svc, onClose, onDone, toast }) {
  const { t } = useT();
  return (
    <Confirm title={t('bots.delete.ask', { name: bot.name })} confirmLabel={t('bots.action.delete')} danger onClose={onClose}
      onConfirm={async () => {
        try {
          await window.room.api('DELETE', `/api/svc-bots/${bot.id}`);
          svc.dropBot(bot.id);
          toast(t('bots.toast.deleted', { name: bot.name }));
          onClose();
          onDone?.();
        } catch (e) { toast(e.message, null, 'error'); throw e; }
      }} />
  );
}

/** 오른쪽 머리 줄(설계안 7.3): 사진·이름·꼬리표·상태·핸들 / 플랫폼·둔 곳·실행 Mac·이번 주 사용량 / [지금 실행] [멈춤] ⋯ */
function DetailHead({ bot, svc, status, roomTitle, onTab, onDelete, toast }) {
  const runWhy = svcRunBlock(bot);
  const openSettings = (extra) => onTab('settings', { section: 'general', ...extra });
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const places = bot.places || [];
  const plat = bot.settings?.platform || '';
  const paused = bot.state === 'paused';
  return (
    <div className="svc-hd">
      <SvcAvatar bot={bot} size={44} />
      <div className="svc-hd-text">
        <div className="svc-hd-name">
          <b>{bot.name}</b>
          {/* 머리 칩은 상태 하나만(소유자 결정 MX-P03): '서비스 봇' 칩은 이 화면 안이라 빼고, 핸들은 아래 부제 줄 맨 앞으로 */}
          {status.key === 'asks' && <span className="svc-st warn"><Icon.Shield size={11} />{t('nav.rail.needsReview')}</span>}
          {status.key === 'running' && <span className="svc-st acc"><i className="spin" aria-hidden="true" />{t('bots.head.working')}</span>}
          {paused && <span className="svc-st"><Icon.Pause size={11} />{t('bots.paused')}</span>}
        </div>
        <small className="svc-hd-sub">
          <span className="svc-handle">@{bot.handle}</span><i>·</i>
          {plat ? <span className="svc-hd-plat"><AgentIcon icon={agentIconOf(plat)} label={aiLabelOf(plat)} size={13} />{aiLabelOf(plat) || plat}</span> : <span>{t('bots.head.noAgent')}</span>}
          <i>·</i><span>{places.length ? (places.length === 1 ? t('bots.head.placeOne', { room: roomTitle(places[0].roomId) }) : t('bots.head.placeMany', { room: roomTitle(places[0].roomId), n: places.length - 1 })) : t('bots.head.noPlace')}</span>
          <i>·</i><span>{bot.thisMac === false ? t('bots.list.otherMac') : t('bots.head.thisMac')}</span>
        </small>
      </div>
      <div className="svc-hd-actions">
        {/* 머리 단추는 [지금 실행] 하나(멈춤·다시 켜기는 ⋯ 메뉴에, U-052). 메뉴와 같은 조건으로 흐리고 까닭은 말풍선(U-053). */}
        <button type="button" className="btn sm" aria-disabled={runWhy ? true : undefined} title={runWhy || undefined} onClick={() => runNow(bot, svc, toast, openSettings)}><Icon.Play size={12} />{t('bots.action.runNow')}</button>
        <IconButton label={t('bots.head.menu')} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
      </div>
      {menu && <BotMenu bot={bot} anchor={menu} align="right" label={t('bots.head.menu')} onClose={() => setMenu(null)} onAct={(id) => botAct(id, bot, { svc, toast, onDelete, openSettings })} />}
    </div>
  );
}

/** [이 Mac에서 실행하기]: 실행 Mac 을 이 Mac 으로(봇 폴더·기억은 옮기지 않아요, 설계안 결정 10) */
async function moveHere(bot, svc, toast) {
  try {
    const { device } = await window.room.svcBotsDevice();
    const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { hostDevice: device });
    await svc.reloadBot(next.id);
    toast(tNow('bots.toast.movedHere', { name: bot.name }));
  } catch (e) { toast(e.message, null, 'error'); }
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
    <div className="svc-tabs" role="tablist" aria-label={t('bots.tabs.label')} onKeyDown={onKey}>
      {TABS.map((tb) => (
        <button key={tb.id} id={`${id}-tab-${tb.id}`} type="button" role="tab" aria-controls={`${id}-pane-${tb.id}`} tabIndex={tab === tb.id ? 0 : -1} aria-selected={tab === tb.id} className={`svc-tab${tab === tb.id ? ' on' : ''}`} onClick={() => onTab(tb.id)}>
          {tb.label}
          {tb.id === 'home' && asks > 0 && <span className="svc-tab-badge">{asks}</span>}
          {tb.id === 'settings' && bot.memoryReview && <i className="svc-dot warn" role="img" aria-label={t('nav.rail.needsReview')} />}
        </button>
      ))}
    </div>
  );
}

/** 봇이 없을 때 오른쪽(설계안 7.4 시안 15): 만들기 안내 + 템플릿 */
function EmptyDesk({ onCreate, onTemplate }) {
  const { t } = useT();
  return (
    <div className="svc-empty">
      <div className="svc-empty-hero">
        <span className="svc-empty-icon"><SvcGlyph size={26} /></span>
        <div>
          <h2>{t('bots.desk.title')}</h2>
          <p>{t('bots.desk.lead')}</p>
        </div>
        <button type="button" className="btn primary" onClick={onCreate}><Icon.Plus size={14} />{t('bots.desk.fromScratch')}</button>
      </div>
      <div className="svc-empty-label">{t('bots.desk.templates')}</div>
      <div className="svc-tmpl-grid">
        {TEMPLATES.map((tpl) => (
          <button key={tpl.id} type="button" className="svc-tmpl" onClick={() => onTemplate(tpl.id)}>
            <span className="svc-tmpl-icon" aria-hidden="true"><SvcGlyph kind={tpl.icon} size={16} /></span>
            <b>{tpl.name}</b>
            <small>{tpl.purpose}</small>
            <span className="svc-chip"><Icon.Pause size={10} />{tpl.chip}</span>
          </button>
        ))}
      </div>
      <div className="svc-empty-notes">
        <div><Icon.Laptop size={16} /><span><b>{t('bots.desk.note1.title')}</b><small>{t('bots.desk.note1.body')}</small></span></div>
        <div><Icon.Clock size={16} /><span><b>{t('bots.desk.note2.title')}</b><small>{t('bots.desk.note2.body')}</small></span></div>
      </div>
    </div>
  );
}

/** 책상의 칸 하나: 그 칸에 보이는 봇의 머리 줄·탭 줄·본문(칸마다 자기 탭을 가져요) */
function BotPane({ bot, tab, onTab, svc, now, common }) {
  const { t, locale } = useT();
  const tabId = useId();
  const [deleting, setDeleting] = useState(null);
  const status = useMemo(() => statusFor(svc, bot, now), [svc, bot, now, locale]);
  const { roomTitle, onToast: toast } = common;
  // 봇 화면 새로고침(U-041): 홈·설정은 맨 위에서 더 당기기, 대화는 최신 끝(아래)에서 더 내리기, ⌘R 도 같아요. 봇·트리거·실행·확인 요청을 다시 읽어요.
  const pull = usePullRefresh(({ silent } = {}) => Promise.all([svc.reloadBot(bot.id, { pull: !silent }), svc.loadExtAsks?.()]), { edge: tab === 'chat' ? 'bottom' : 'top' });
  return (
    <div className="svc-botview">
      <DetailHead bot={bot} svc={svc} status={status} roomTitle={roomTitle} onTab={onTab} onDelete={() => setDeleting(bot)} toast={toast} />
      <Tabs tab={tab} onTab={onTab} bot={bot} svc={svc} id={tabId} />
      {bot.thisMac === false && (
        <div className="svc-other-mac" role="note">
          <Icon.Laptop size={15} />
          <span><b>{t('bots.remote.lead')}</b> {t('bots.remote.rest')}</span>
          <button type="button" className="btn sm" onClick={() => moveHere(bot, svc, toast)}>{t('bots.head.runHere')}</button>
        </div>
      )}
      {TABS.filter((t) => t.id !== tab).map((t) => <div hidden role="tabpanel" id={`${tabId}-pane-${t.id}`} aria-labelledby={`${tabId}-tab-${t.id}`} key={t.id} />)}
      <div className={`svc-body svc-body-${tab}`} role="tabpanel" id={`${tabId}-pane-${tab}`} aria-labelledby={`${tabId}-tab-${tab}`} key={`${bot.id}:${tab}`}>
        {tab === 'home' && <ServiceBotHome {...common} bot={bot} onTab={onTab} now={now} pull={pull} onRetryRun={() => runNow(bot, svc, toast, (extra) => onTab('settings', { section: 'general', ...extra }))} />}
        {tab === 'chat' && <ServiceBotChat {...common} bot={bot} onTab={onTab} pull={pull} onSent={() => common.onPin?.(bot.id)} />}
        {tab === 'settings' && <ServiceBotSettingsHub bot={bot} svc={svc} view={common.view} onTab={onTab} now={now} common={common} pull={pull} />}
      </div>
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} />}
    </div>
  );
}

/**
 * @param {object} p
 * @param {ReturnType<import('../lib/useServiceBots.js').default>} p.svc
 * @param {{ botId:number|null, tab:string }} p.view @param {(v:object) => void} p.onView
 * @param {(id:number) => string} p.roomTitle @param {Array} p.rooms 내 방 목록(둘 곳·결과 올릴 곳 고르기)
 * @param {string} p.deskKey 탭 책상 배치를 저장하는 키(이 Mac·이 계정) @param {{current:HTMLElement|null}} p.appRef 끌어 놓기를 받는 뿌리
 */
export default function ServiceBots({ svc, user, view, onView, rooms = [], roomTitle, roomOk, onExtAct, listHidden = false, listResize = null, onOpenRoom, onToast, onOpenSettings = () => {}, deskKey = '', appRef = null, strips = null }) {
  const { t } = useT();
  const toast = onToast || (() => {});
  const [create, setCreate] = useState(null); // { template? }
  const [now, setNow] = useState(Date.now());
  const [desk, act] = useSvcDesk(deskKey);
  const [tabs, setTabs] = useState({}); // 봇마다 보던 탭(칸에서 포커스가 옮겨 가도 남김)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);
  const bots = svc.bots || [];
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const activeId = svcActiveBot(desk);
  const queue = view.queueKind != null;
  const prevActive = useRef(activeId);
  const picked = useRef(false);
  const openHow = useRef(null); // 목록에서 누른 방법(U-060): { id, pin }. 다음 열기 한 번에만 써요.
  // 알림·막대에서 봇을 열면(view) 책상의 탭으로 열고, 책상에서 탭·칸을 바꾸면 view 가 따라와요(안에서 쓰는 곳: 알림의 확인 필요 줄 등).
  useEffect(() => {
    if (view.botId != null && byId.has(view.botId) && !queue && activeId !== view.botId) {
      const how = openHow.current?.id === view.botId ? openHow.current : null;
      act({ type: 'open', room: view.botId, ...(how ? { preview: !how.pin, pin: !!how.pin } : {}) });
    }
    openHow.current = null;
  }, [view, byId.size]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const was = prevActive.current;
    prevActive.current = activeId;
    if (activeId == null) { if (was != null && view.botId != null) onView({ botId: null, tab: 'home' }); return; }
    if (activeId !== view.botId && !queue) onView({ botId: activeId, tab: tabs[activeId] || 'home' });
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (view.botId == null || !view.tab) return;
    const tab = tabTarget(view.tab).tab;
    setTabs((t) => (t[view.botId] === tab ? t : { ...t, [view.botId]: tab }));
  }, [view.botId, view.tab]);
  // 닫은 봇의 마지막 탭(홈·연결…) 기억은 비워요. 다시 열면 홈부터 보여요(지금 보는 봇은 그대로).
  const openIds = svcBotsOpen(desk).join(',');
  useEffect(() => {
    const open = new Set(openIds ? openIds.split(',').map(Number) : []);
    setTabs((cur) => { const keep = Object.keys(cur).filter((id) => open.has(Number(id)) || Number(id) === view.botId); return keep.length === Object.keys(cur).length ? cur : Object.fromEntries(keep.map((id) => [id, cur[id]])); });
  }, [openIds]); // eslint-disable-line react-hooks/exhaustive-deps
  // 지워졌거나 볼 수 없는 봇의 탭은 닫아요(목록을 받은 뒤)
  useEffect(() => { if (svc.bots) act({ type: 'prune', keep: (id) => byId.has(id) }); }, [svc.bots]); // eslint-disable-line react-hooks/exhaustive-deps
  // 처음 열었는데 탭이 하나도 없으면 첫 봇(확인 필요가 있는 것 먼저). 탭을 모두 닫은 뒤에는 다시 열지 않아요.
  useEffect(() => {
    if (picked.current || !svc.bots?.length || queue) return;
    picked.current = true;
    if (svcBotsOpen(desk).length || (view.botId != null && byId.has(view.botId))) return;
    const first = groupBots(svc.bots, svc.askCount)[0]?.bots[0];
    if (first) onView({ botId: first.id, tab: 'home' });
  }, [svc.bots, queue]); // eslint-disable-line react-hooks/exhaustive-deps
  // 예전 탭 이름(연결·트리거·기억)도 설정 탭으로(tabTarget)
  const tabOf = (id) => (view.botId === id && view.tab ? tabTarget(view.tab).tab : TABS.some((t) => t.id === tabs[id]) ? tabs[id] : 'home');
  const setTab = (id, t, extra = {}) => {
    const to = tabTarget(t, extra.section);
    setTabs((cur) => ({ ...cur, [id]: to.tab }));
    if (id === view.botId || id === activeId) onView({ botId: id, tab: to.tab, ...extra, ...(to.section ? { section: to.section, jump: Date.now() } : {}) });
  };
  const common = { svc, rooms, roomTitle, onToast: toast, onOpenRoom, user, onOpenSettings, onPin: (id) => act({ type: 'pin', room: id }) };
  const renderBot = (id) => {
    const bot = byId.get(id);
    if (!bot) return null;
    const paneView = view.botId === id ? view : { botId: id, tab: tabOf(id) };
    return <BotPane bot={bot} tab={tabOf(id)} onTab={(t, extra) => setTab(id, t, extra)} svc={svc} now={now} common={{ ...common, view: paneView }} />;
  };
  const emptyBody = svc.bots && bots.length > 0 ? <EmptyState icon={<SvcGlyph size={22} />} title={t('bots.pick.title')}>{t('bots.pick.body')}</EmptyState> : null;
  const bot = byId.get(activeId) || null;
  return (
    <>
      <BotList svc={svc} sel={queue ? null : bot?.id ?? null} onSel={(id, t = 'home', extra = {}) => onView({ botId: id, tab: t, ...extra })}
        onOpen={(id, how) => { if (how.pin) act({ type: 'pin', room: id }); openHow.current = { id, pin: !!how.pin }; onView({ botId: id, tab: 'home' }); }} onPin={(id) => act({ type: 'pin', room: id })} onCreate={() => setCreate({})}
        roomTitle={roomTitle} hidden={listHidden} resize={listResize} now={now} toast={toast} />
      <main className={`svc-main${svc.bots && !queue && bots.length ? ' is-desk' : ''}`} aria-label={bot ? `${bot.name} · ${svcBotWord()}` : svcBotWord()}>
        <div className="svc-main-top drag" />
        {strips && <div className="shell-strips">{strips}</div>}
        {svc.bots === null && <div className="svc-loading" role="status"><LoadingText text={t('bots.loading')} /></div>}
        {queue && svc.bots && <div className="svc-scroll svc-queue">
          <HomeSvc full svc={svc} kind={view.queueKind} onKind={(queueKind) => onView({ queueKind })} roomTitle={roomTitle} roomOk={roomOk}
            onOpenSvc={onView} onExtAct={onExtAct} onToast={toast} />
        </div>}
        {svc.bots && !queue && !bots.length && <EmptyDesk onCreate={() => setCreate({})} onTemplate={(id) => setCreate({ template: id, mode: 'template' })} />}
        {svc.bots && !queue && bots.length > 0 && <SvcDesk desk={desk} act={act} appRef={appRef} botOf={(id) => byId.get(id)} renderBot={renderBot} emptyBody={emptyBody} />}
      </main>
      {create && <ServiceBotCreate svc={svc} start={create} onClose={() => setCreate(null)} onToast={toast} onCreated={(b, tab = 'chat') => { setCreate(null); onView({ botId: b.id, tab, fresh: tab === 'chat' }); }} />}
    </>
  );
}

export { runNow, setState, moveHere, BotList };
