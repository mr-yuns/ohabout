import React, { useEffect, useId, useMemo, useState } from 'react';
import { Confirm, EmptyState, Icon, IconButton, LoadingText, Menu, MenuItem } from '../ui.jsx';
import ListHead from './ListHead.jsx';
import ListFind from './ListFind.jsx';
import HomeSvc from './HomeSvc.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, SvcRoomChip } from './ServiceBotParts.jsx';
import ServiceBotHome from './ServiceBotHome.jsx';
import ServiceBotChat from './ServiceBotChat.jsx';
import { ServiceBotConnections, ServiceBotMemory } from './ServiceBotTabs.jsx';
import ServiceBotTriggers from './ServiceBotTriggers.jsx';
import ServiceBotSettings from './ServiceBotSettings.jsx';
import { ServiceBotCreate } from './ServiceBotDialogs.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { nextRadioIndex } from '../lib/menuNav.js';
import { josa } from '../../core/roomTerms.mjs';
import { SERVICE_BOT, TABS, TEMPLATES, botStatus, groupBots, weekUsage } from '../lib/serviceBots.js';
import './serviceBots.css';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';

// 서비스 봇 화면(서비스 봇 설계안 7.1~7.4): 막대의 [서비스 봇] → 둘째 칸에 봇 목록, 오른쪽에 봇 자세히(탭 여섯: 홈·대화·연결·트리거·기억·설정).
// 자료는 App 이 쥔 useServiceBots(svc)에서 받고(막대 배지·알림 "내 확인 필요"와 같은 것), 고친 값은 서버 API·메인 프로세스 통로로 보내요.
// view: { botId, tab, focus } — 알림의 확인 필요 줄을 누르면 App 이 그 봇의 홈 탭으로 바꿔요.

/** 둘째 칸: 봇 목록(설계안 7.2) */
function BotList({ svc, sel, onSel, onCreate, onTemplate, roomTitle, hidden, resize, now, toast }) {
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const bots = svc.bots || [];
  const groups = groupBots(bots, svc.askCount, query);
  const statusOf = (b) => statusFor(svc, b, now);
  return (
    <aside className="sidebar svc-side" data-list={hidden ? 'closed' : 'open'} hidden={hidden || undefined} aria-label={SERVICE_BOT}>
      <ListHead title={SERVICE_BOT} label={SERVICE_BOT}>
        <IconButton label="새 서비스 봇" onClick={onCreate}><Icon.Plus size={15} /></IconButton>
      </ListHead>
      <ListFind placeholder="서비스 봇 찾기" value={query} onChange={setQuery} />
      <div className="room-list svc-list">
        {svc.bots === null && <div className="side-empty side-first" role="status"><LoadingText /></div>}
        {svc.error && <div className="side-empty" role="alert">{svc.error} <button type="button" className="link-btn" onClick={svc.reload}>다시 시도</button></div>}
        {svc.bots && !bots.length && (
          <div className="svc-side-empty">
            <SvcGlyph size={20} />
            <b>아직 서비스 봇이 없어요</b>
            <small>오른쪽에서 처음부터 만들거나 템플릿을 선택해 보세요.</small>
          </div>
        )}
        {svc.bots && bots.length > 0 && !groups.length && <div className="side-empty">맞는 서비스 봇이 없어요.</div>}
        {groups.map((g) => (
          <React.Fragment key={g.key}>
            <div className={`side-label${g.tone ? ` ${g.tone}` : ''}`}>{g.label}<span className="side-label-n">{g.bots.length}</span></div>
            {g.bots.map((b) => {
              const st = statusOf(b);
              const asks = svc.askCount(b.id);
              const places = b.places?.length || 0;
              return (
                <button key={b.id} type="button" className={`svc-row${sel === b.id ? ' on' : ''}${b.state === 'paused' ? ' dim' : ''}`} aria-current={sel === b.id ? 'true' : undefined}
                  onClick={() => onSel(b.id)} onContextMenu={(e) => { e.preventDefault(); setMenu({ anchor: e.currentTarget, bot: b }); }}>
                  <SvcAvatar bot={b} size={32} />
                  <span className="svc-row-text">
                    <b>{b.name}</b>
                    <small className={st.tone}>{b.thisMac === false && st.key === 'idle' ? '다른 Mac에서 실행' : st.text}</small>
                    {places > 0 && <span className="svc-row-rooms">{(b.places || []).slice(0, 3).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} mini />)}{places > 3 && <span className="svc-more">+{places - 3}</span>}</span>}
                  </span>
                  <span className="svc-row-end">
                    {st.key === 'running' && <i className="spin" aria-hidden="true" />}
                    {asks > 0 && <i className="svc-dot warn" aria-hidden="true" />}
                    {st.key === 'failed' && <i className="svc-dot bad" aria-hidden="true" />}
                    {asks > 0 && <span className="side-count warn">{asks}</span>}
                  </span>
                </button>
              );
            })}
          </React.Fragment>
        ))}
      </div>
      <button type="button" className="side-foot svc-foot" onClick={onTemplate}>
        <span className="svc-foot-icon" aria-hidden="true"><Icon.Layers size={15} /></span>
        <span className="side-foot-text"><b>템플릿에서 만들기</b><small>{TEMPLATES.slice(0, 2).map((t) => t.name).join(', ')} 외 {TEMPLATES.length - 2}개</small></span>
      </button>
      {resize}
      {menu && (
        <Menu anchor={menu.anchor} onClose={() => setMenu(null)} width={200} label={`${menu.bot.name} 메뉴`}>
          <MenuItem icon={<Icon.Play size={14} />} disabled={menu.bot.thisMac === false && !menu.bot.hostDevice} onClick={() => { setMenu(null); runNow(menu.bot, svc, toast); }}>지금 실행</MenuItem>
          <MenuItem icon={<Icon.Pause size={14} />} onClick={() => { setMenu(null); setState(menu.bot, menu.bot.state === 'paused' ? 'on' : 'paused', svc, toast); }}>{menu.bot.state === 'paused' ? '다시 켜기' : '멈춤'}</MenuItem>
          <MenuItem icon={<Icon.Edit size={14} />} onClick={() => { setMenu(null); onSel(menu.bot.id, 'settings'); }}>이름 바꾸기</MenuItem>
          <hr />
          <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setDeleting(menu.bot); setMenu(null); }}>지우기</MenuItem>
        </Menu>
      )}
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} />}
    </aside>
  );
}

// 상태 한 줄에 필요한 것을 모아요
function statusFor(svc, b, now) {
  const runs = svc.runs[b.id] || [];
  const trig = plainTriggers(svc.triggers[b.id]); // 둘러보기·기억 정리는 "다음 실행"에 넣지 않아요
  const next = trig.filter((t) => t.state === 'on' && t.nextAt).map((t) => t.nextAt).sort()[0] || null;
  const last = runs.find((r) => ['done', 'failed', 'cancelled'].includes(r.state));
  return botStatus(b, {
    asks: svc.askCount(b.id), runs, active: svc.active.filter((a) => a.botId === b.id), next,
    lastFailed: last?.state === 'failed' && now - Date.parse(last.endedAt || last.createdAt || 0) < 864e5,
  }, now);
}

async function runNow(bot, svc, toast) {
  try {
    await window.room.svcBotRunNow(bot.id, {});
    toast(bot.thisMac === false ? `‘${bot.name}’ 실행을 맡겼어요. 실행 Mac이 받아서 해요.` : `‘${bot.name}’${josa(bot.name, '을/를')} 지금 실행해요.`);
    await svc.loadBot(bot.id);
  } catch (e) { toast(e.message, null, 'error'); }
}
async function setState(bot, state, svc, toast) {
  try {
    const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { state });
    svc.setBot({ ...bot, ...next });
    toast(state === 'paused' ? `‘${bot.name}’${josa(bot.name, '을/를')} 멈췄어요. 예약·웹훅·멘션을 받지 않아요.` : `‘${bot.name}’${josa(bot.name, '을/를')} 다시 켰어요.`);
  } catch (e) { toast(e.message, null, 'error'); }
}

/** 지우기 확인(봇 폴더는 이 Mac 에 남음) */
function DeleteBot({ bot, svc, onClose, onDone, toast }) {
  return (
    <Confirm title={`‘${bot.name}’${josa(bot.name, '을/를')} 지울까요? 둔 곳에서 빠지고 트리거도 지워져요.`} confirmLabel="지우기" danger onClose={onClose}
      onConfirm={async () => {
        try {
          await window.room.api('DELETE', `/api/svc-bots/${bot.id}`);
          svc.dropBot(bot.id);
          toast(`‘${bot.name}’${josa(bot.name, '을/를')} 지웠어요.`);
          onClose();
          onDone?.();
        } catch (e) { toast(e.message, null, 'error'); throw e; }
      }} />
  );
}

/** 오른쪽 머리 줄(설계안 7.3): 사진·이름·꼬리표·상태·핸들 / 플랫폼·둔 곳·실행 Mac·이번 주 사용량 / [지금 실행] [멈춤] ⋯ */
function DetailHead({ bot, svc, status, roomTitle, onTab, onDelete, toast }) {
  const [menu, setMenu] = useState(null);
  const places = bot.places || [];
  const usage = weekUsage(svc.runs[bot.id] || []);
  const plat = bot.settings?.platform || '';
  const paused = bot.state === 'paused';
  return (
    <div className="svc-hd">
      <SvcAvatar bot={bot} size={44} />
      <div className="svc-hd-text">
        <div className="svc-hd-name">
          <b>{bot.name}</b>
          <span className="svc-tag">{SERVICE_BOT}</span>
          {status.key === 'asks' && <span className="svc-st warn"><Icon.Shield size={11} />확인 필요</span>}
          {status.key === 'running' && <span className="svc-st acc"><i className="spin" aria-hidden="true" />일하는 중</span>}
          {paused && <span className="svc-st"><Icon.Pause size={11} />멈춤</span>}
          <code className="svc-handle">{bot.handle}</code>
        </div>
        <small className="svc-hd-sub">
          {plat ? <span className="svc-hd-plat"><AgentIcon icon={agentIconOf(plat)} label={aiLabelOf(plat)} size={13} />{aiLabelOf(plat) || plat}</span> : <span>에이전트 선택 안 함</span>}
          <i>·</i><span>{places.length ? (places.length === 1 ? `${roomTitle(places[0].roomId)}에 둠` : `${roomTitle(places[0].roomId)} 외 ${places.length - 1}곳에 둠`) : '아직 둔 곳 없음'}</span>
          <i>·</i><span>{bot.thisMac === false ? '다른 Mac에서 실행' : '이 Mac에서 실행'}</span>
          <i>·</i><span>{usage.text}</span>
        </small>
      </div>
      <div className="svc-hd-actions">
        <button type="button" className="btn sm" onClick={() => runNow(bot, svc, toast)}><Icon.Play size={12} />지금 실행</button>
        <button type="button" className="btn sm" onClick={() => setState(bot, paused ? 'on' : 'paused', svc, toast)}>{paused ? <><Icon.Play size={12} />다시 켜기</> : <><Icon.Pause size={12} />멈춤</>}</button>
        <IconButton label="봇 메뉴" aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
      </div>
      {menu && (
        <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={210} label="봇 메뉴">
          {bot.thisMac === false && <MenuItem icon={<Icon.Laptop size={14} />} onClick={() => { setMenu(null); moveHere(bot, svc, toast); }}>이 Mac에서 실행하기</MenuItem>}
          <MenuItem icon={<Icon.Gear size={14} />} onClick={() => { setMenu(null); onTab('settings'); }}>설정 열기</MenuItem>
          <hr />
          <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); onDelete(); }}>지우기</MenuItem>
        </Menu>
      )}
    </div>
  );
}

/** [이 Mac에서 실행하기]: 실행 Mac 을 이 Mac 으로(봇 폴더·기억은 옮기지 않아요, 설계안 결정 10) */
async function moveHere(bot, svc, toast) {
  try {
    const { device } = await window.room.svcBotsDevice();
    const { bot: next } = await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { hostDevice: device });
    await svc.reloadBot(next.id);
    toast(`이제 이 Mac에서 ‘${bot.name}’${josa(bot.name, '을/를')} 실행해요. 봇 폴더의 기억은 새로 시작해요.`);
  } catch (e) { toast(e.message, null, 'error'); }
}

/** 탭 줄(홈 확인 필요 수·트리거 수·기억 확인 점) */
function Tabs({ tab, onTab, bot, svc, id }) {
  const asks = svc.askCount(bot.id);
  const trig = plainTriggers(svc.triggers[bot.id]).length;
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
    <div className="svc-tabs" role="tablist" aria-label="봇 자세히" onKeyDown={onKey}>
      {TABS.map((t) => (
        <button key={t.id} id={`${id}-tab-${t.id}`} type="button" role="tab" aria-controls={`${id}-pane-${t.id}`} tabIndex={tab === t.id ? 0 : -1} aria-selected={tab === t.id} className={`svc-tab${tab === t.id ? ' on' : ''}`} onClick={() => onTab(t.id)}>
          {t.label}
          {t.id === 'home' && asks > 0 && <span className="svc-tab-badge">{asks}</span>}
          {t.id === 'triggers' && trig > 0 && <span className="svc-tab-n">{trig}</span>}
          {t.id === 'memory' && bot.memoryReview && <i className="svc-dot warn" role="img" aria-label="확인 필요" />}
        </button>
      ))}
    </div>
  );
}

/** 봇이 없을 때 오른쪽(설계안 7.4 시안 15): 만들기 안내 + 템플릿 */
function EmptyDesk({ onCreate, onTemplate }) {
  return (
    <div className="svc-empty">
      <div className="svc-empty-hero">
        <span className="svc-empty-icon"><SvcGlyph size={26} /></span>
        <div>
          <h2>서비스 봇을 만들어 보세요</h2>
          <p>이름과 한 문장 목적만 정하면 돼요. 예약·웹훅·둘 곳은 만든 뒤 봇과 대화하며 하나씩 정해요.</p>
        </div>
        <button type="button" className="btn primary" onClick={onCreate}><Icon.Plus size={14} />처음부터 만들기</button>
      </div>
      <div className="svc-empty-label">템플릿에서 시작하기 · 템플릿의 트리거는 멈춘 채 만들어져요</div>
      <div className="svc-tmpl-grid">
        {TEMPLATES.map((t) => (
          <button key={t.id} type="button" className="svc-tmpl" onClick={() => onTemplate(t.id)}>
            <span className="svc-tmpl-icon" aria-hidden="true"><SvcGlyph kind={t.icon} size={16} /></span>
            <b>{t.name}</b>
            <small>{t.purpose}</small>
            <span className="svc-chip"><Icon.Pause size={10} />{t.chip}</span>
          </button>
        ))}
      </div>
      <div className="svc-empty-notes">
        <div><Icon.Laptop size={16} /><span><b>주인 Mac에서 주인의 에이전트로 일해요</b><small>봇 글은 내 계정으로 잠가 올리고 ‘서비스 봇’으로 보여요.</small></span></div>
        <div><Icon.Clock size={16} /><span><b>Mac이 꺼져 있으면 기다려요</b><small>요청은 24시간 기다렸다가 Mac이 켜지면 실행돼요.</small></span></div>
      </div>
    </div>
  );
}

/**
 * @param {object} p
 * @param {ReturnType<import('../lib/useServiceBots.js').default>} p.svc
 * @param {{ botId:number|null, tab:string }} p.view @param {(v:object) => void} p.onView
 * @param {(id:number) => string} p.roomTitle @param {Array} p.rooms 내 방 목록(둘 곳·결과 올릴 곳 고르기)
 */
export default function ServiceBots({ svc, user, view, onView, rooms = [], roomTitle, roomOk, onExtAct, listHidden = false, listResize = null, onOpenRoom, onToast, onOpenSettings = () => {} }) {
  const toast = onToast || (() => {});
  const [create, setCreate] = useState(null); // { template? }
  const [deleting, setDeleting] = useState(null);
  const [now, setNow] = useState(Date.now());
  const tabId = useId();
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30e3); return () => clearInterval(t); }, []);
  const bots = svc.bots || [];
  const bot = bots.find((b) => b.id === view.botId) || null;
  const queue = view.queueKind != null;
  // 고른 봇이 없으면 첫 봇(확인 필요가 있는 것 먼저)
  useEffect(() => {
    if (!svc.bots?.length || bot || queue) return;
    const first = groupBots(svc.bots, svc.askCount)[0]?.bots[0];
    if (first) onView({ botId: first.id, tab: 'home' });
  }, [svc.bots, bot, queue]); // eslint-disable-line react-hooks/exhaustive-deps
  const tab = TABS.some((t) => t.id === view.tab) ? view.tab : 'home';
  const setTab = (t, extra = {}) => onView({ botId: bot?.id ?? null, tab: t, ...extra });
  const status = useMemo(() => (bot ? statusFor(svc, bot, now) : null), [svc, bot, now]);
  const common = { bot, svc, rooms, roomTitle, onToast: toast, onTab: setTab, onOpenRoom, view, user, onOpenSettings };
  return (
    <>
      <BotList svc={svc} sel={bot?.id ?? null} onSel={(id, t = 'home') => onView({ botId: id, tab: t })} onCreate={() => setCreate({})} onTemplate={() => setCreate({ template: TEMPLATES[0].id, mode: 'template' })}
        roomTitle={roomTitle} hidden={listHidden} resize={listResize} now={now} toast={toast} />
      <main className="svc-main" aria-label={bot ? `${bot.name} · ${SERVICE_BOT}` : SERVICE_BOT}>
        <div className="svc-main-top drag" />
        {svc.bots === null && <div className="svc-loading" role="status"><LoadingText text="서비스 봇을 불러오는 중" /></div>}
        {queue && svc.bots && <div className="svc-scroll svc-queue">
          <HomeSvc full svc={svc} kind={view.queueKind} onKind={(queueKind) => onView({ queueKind })} roomTitle={roomTitle} roomOk={roomOk}
            onOpenSvc={onView} onExtAct={onExtAct} onToast={toast} />
        </div>}
        {svc.bots && !queue && !bot && !bots.length && <EmptyDesk onCreate={() => setCreate({})} onTemplate={(id) => setCreate({ template: id, mode: 'template' })} />}
        {svc.bots && !queue && !bot && bots.length > 0 && <EmptyState icon={<SvcGlyph size={22} />} title="서비스 봇을 선택해 주세요">왼쪽 목록에서 봇을 선택하면 여기에 자세히 보여요.</EmptyState>}
        {bot && (
          <>
            <DetailHead bot={bot} svc={svc} status={status} roomTitle={roomTitle} onTab={setTab} onDelete={() => setDeleting(bot)} toast={toast} />
            <Tabs tab={tab} onTab={setTab} bot={bot} svc={svc} id={tabId} />
            {bot.thisMac === false && (
              <div className="svc-other-mac" role="note">
                <Icon.Laptop size={15} />
                <span><b>다른 Mac에서 실행하는 봇이에요.</b> 여기서는 보고 고칠 수 있고, 실행·승인·기억은 실행 Mac에서 해요.</span>
                <button type="button" className="btn sm" onClick={() => moveHere(bot, svc, toast)}>이 Mac에서 실행하기</button>
              </div>
            )}
            {TABS.filter((t) => t.id !== tab).map((t) => <div hidden role="tabpanel" id={`${tabId}-pane-${t.id}`} aria-labelledby={`${tabId}-tab-${t.id}`} key={t.id} />)}
            <div className={`svc-body svc-body-${tab}`} role="tabpanel" id={`${tabId}-pane-${tab}`} aria-labelledby={`${tabId}-tab-${tab}`} key={`${bot.id}:${tab}`}>
              {tab === 'home' && <ServiceBotHome {...common} now={now} />}
              {tab === 'chat' && <ServiceBotChat {...common} />}
              {tab === 'connections' && <ServiceBotConnections {...common} />}
              {tab === 'triggers' && <ServiceBotTriggers {...common} now={now} />}
              {tab === 'memory' && <ServiceBotMemory {...common} now={now} />}
              {tab === 'settings' && <ServiceBotSettings {...common} />}
            </div>
          </>
        )}
      </main>
      {create && <ServiceBotCreate svc={svc} start={create} onClose={() => setCreate(null)} onToast={toast} onCreated={(b, tab = 'chat') => { setCreate(null); onView({ botId: b.id, tab, fresh: tab === 'chat' }); }} />}
      {deleting && <DeleteBot bot={deleting} svc={svc} toast={toast} onClose={() => setDeleting(null)} onDone={() => onView({ botId: null, tab: 'home' })} />}
    </>
  );
}

export { runNow, setState, moveHere };
