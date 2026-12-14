// 봇 자세히의 [설정](2026-12-14, Mac ServiceBotSettingsHub.jsx 와 같은 한 화면): 위 묶음 줄 [봇 설정 · 연결 · 트리거 · 기억] 을 누르면 그 묶음으로 스크롤하고,
// 스크롤하면 보고 있는 묶음이 묶음 줄에 켜져요. 묶음 안 줄의 차례도 Mac 과 같아요.
//   봇 설정: 에이전트(플랫폼·모델과 추론 강도·권한 방식) · 권한(원본 답 확인 보기만 · 누가 부를 수 있나) · 기록(최근 50개, 보기만) · [멈춤]
//   연결: 둔 곳([두기]·[빼기]) · 외부 연결 상태(보기만)
//   트리거: 목록 + [켜기]/[멈춤](고치기는 Mac)
//   기억: 둘러보기·기억 정리(AutoSection) · 성격·기억 파일은 봇을 돌리는 Mac 에서
// 폰에서 하지 않는 것(결정 7): 이름·사진·핸들·목적·폴더·저장소 바꾸기, 원본 답 확인 끄기(보호를 낮추는 일), 동시 실행 수, 성격·기억 파일 고치기.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { t as tNow } from '@core/i18n/index.mjs';
import { tTable } from '@app/lib/tTable.js';
import { KIND_LABEL, SETTINGS_SECTIONS, WHO, agoText, triggerTitle } from '@app/lib/serviceBots.js';
import { clock, dateText, initial } from '@app/lib/format.js';
import { josa } from '@core/roomTerms.mjs';
import { plainTriggers } from '@core/serviceBotAuto.mjs';
import { Busy, Choice, ConfirmSheet, Icon, Spinner, errorText, haptic, usePull } from './parts.jsx';
import { AutoSection, BotConnLines } from './ServiceBots.jsx';
import { BotAiRows } from './BotChat.jsx';
import { placeName, pullSvc } from './serviceBots.js';

const OBJ = '을/를'; // hangul-ok: josa pattern for the ko helper (never shown)
const TO = '으로/로'; // hangul-ok: josa pattern for the ko helper (never shown)
// 기록 줄 이름표(Mac ServiceBotSettings.jsx 와 같은 표)
const AUDIT = tTable('bots.st.audit', ['create', 'edit', 'delete', 'place', 'unplace', 'mention', 'skip', 'chat', 'run_now', 'run_start', 'run_end', 'approve', 'deny', 'hook_call', 'hook_reject', 'rotate', 'retry', 'trigger_add', 'trigger_edit', 'trigger_delete', 'schedule', 'expired', 'look_around', 'memory_upkeep', 'memory_revert', 'suggest_asked', 'suggest_dismissed']);
const SKIP = tTable('bots.st.skip', ['paused', 'missed', 'no_new', 'busy']);
const DETAIL = tTable('bots.st.detail', ['on_time', 'caught_up']);
const originWord = (origin) => (['template', 'moved', 'copy'].includes(origin) ? tNow(`bots.origin.${origin}`) : '');
const agoNext = (iso) => tNow('mobile.svc.nextDate', { at: iso, clock: clock(iso) });

/** 봇을 둔 곳의 사람(주인·봇 빼고): 누가 부를 수 있나의 닿는 범위·사람 고르기 */
function usePlacedPeople(room, bot) {
  const rooms = (bot.places || []).slice(0, 10).map((p) => p.roomId).join(',');
  const [people, setPeople] = useState(null);
  useEffect(() => {
    let live = true;
    Promise.all((rooms ? rooms.split(',').map(Number) : []).map((roomId) => room.api('GET', `/api/rooms/${roomId}?limit=1`)
      .then((r) => ({ roomId, members: (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot) }), () => ({ roomId, members: [] }))))
      .then((list) => { if (live) setPeople(list); });
    return () => { live = false; };
  }, [room, bot.ownerId, rooms]);
  return people;
}

/** 권한 묶음: 원본 답 확인(보기만) · 누가 부를 수 있나(나만 · 둔 곳의 구성원 · 선택한 사람) */
function PermSection({ room, bot, svc, title, toast }) {
  const { t } = useT();
  const people = usePlacedPeople(room, bot);
  const [widen, setWiden] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const everyone = new Map((people || []).flatMap((p) => p.members.map((m) => [m.userId, m.name])));
  const list = bot.whoCanAsk === 'list' ? (bot.askList || []) : [];
  const selected = choosing ? 'list' : bot.whoCanAsk || 'me';
  const roomReach = (people || []).reduce((n, p) => n + p.members.length, 0);
  const reach = bot.whoCanAsk === 'room' ? roomReach : list.length;
  const setWho = async (whoCanAsk, askList) => {
    setBusy(true);
    try {
      await room.api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk, ...(askList ? { askList } : {}) });
      await svc.store.loadBot(bot.id, { bot: true });
      haptic('ok');
      setChoosing(false);
    } catch (e) { haptic('bad'); toast?.(errorText(e), 'bad'); } finally { setBusy(false); }
  };
  const pick = (id) => {
    if (id === 'list') { setChoosing(true); return; }
    if (id === bot.whoCanAsk) { setChoosing(false); return; }
    if (id === 'room') setWiden(true); // 넓히는 고르기는 한 번 더 묻기(Mac 과 같은 글)
    else void setWho(id);
  };
  const replyOn = bot.settings?.replyConfirm !== false;
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{title}</h2>
      <ul className="svc-rows">
        <li className="svc-row">
          <span className="svc-row-text"><b>{t('bots.st.replyCheck')}</b><small>{t('bots.st.replyCheckLabel')}</small></span>
          <span className={`svc-chip ${replyOn ? 'ok' : 'gray'}`}>{replyOn ? t('bots.homeTab.on') : t('ai.status.stopped')}</span>
        </li>
      </ul>
      <p className="svc-sec-note">{t('bots.st.replyCheckNote')} {t('mobile.svc.replyCheckMac')}</p>
      <h3 className="svc-sub-h">{t('bots.st.who')}</h3>
      <div className="svc-choice-list" role="radiogroup" aria-label={t('bots.st.who')}>
        {WHO.map((w) => (
          <Choice key={w.id} name={`svc-who-${bot.id}`} checked={selected === w.id} disabled={busy || (w.id === 'list' && !everyone.size)} label={w.label}
            hint={w.id === 'room' ? (bot.places || []).map((p) => placeTitle(p.roomId)).filter(Boolean).join(' · ') || t('bots.st.noPlaces') : w.id === 'me' ? t('bots.st.default') : ''}
            onChange={() => pick(w.id)} />
        ))}
      </div>
      {selected === 'list' ? (
        <div className="svc-people" role="group" aria-label={t('bots.who.list.label')}>
          {[...everyone].map(([id, name]) => {
            const on = list.includes(id);
            return (
              <button key={id} type="button" className="sheet-item svc-person" role="menuitemcheckbox" aria-checked={on} disabled={busy || (on && list.length === 1)}
                onClick={() => { haptic('select'); const next = on ? list.filter((x) => x !== id) : [...list, id]; if (next.length) void setWho('list', next); }}>
                {on ? <Icon.Check size={20} /> : <span className="sheet-item-gap" aria-hidden="true" />}<span>{name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {bot.whoCanAsk && bot.whoCanAsk !== 'me' ? (
        <div className="svc-reach-m">
          <b><Icon.Info size={14} />{t(bot.whoCanAsk === 'room' ? 'bots.st.reachRoom' : 'bots.st.reachList', { n: reach })}</b>
          <p>{t('bots.svcChat.reachBody')}</p>
          {bot.whoCanAsk === 'list' ? <p className="svc-reach-names">{list.map((id) => everyone.get(id)).filter(Boolean).join(', ') || t('bots.st.noneSelected')}</p> : null}
          <button type="button" className="btn sm" disabled={busy} onClick={() => setWho('me')}>{t('bots.setup.action.keepMe')}</button>
        </div>
      ) : null}
      <p className="svc-sec-note">{t('bots.st.reachNote')}</p>
      <ConfirmSheet open={widen} onClose={() => setWiden(false)} title={t('bots.st.widen.room', { n: roomReach })} danger={false}
        confirm={t('bots.setup.action.change')} onConfirm={async () => { setWiden(false); await setWho('room'); }} />
    </section>
  );
  function placeTitle(id) { return svc.roomTitle?.(id) || ''; }
}

/** 기록(Mac 설정의 기록과 같은 서버 기록, 보기만) */
function AuditSection({ room, bot, roomTitle }) {
  const { t } = useT();
  const [audit, setAudit] = useState(null);
  useEffect(() => {
    let live = true;
    room.api('GET', `/api/svc-bots/${bot.id}/audit?limit=50`).then((r) => { if (live) setAudit(r.entries || []); }, () => { if (live) setAudit([]); });
    return () => { live = false; };
  }, [room, bot.id, bot.updatedAt]);
  const [all, setAll] = useState(false);
  const rows = all ? audit || [] : (audit || []).slice(0, 8);
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{t('bots.st.logHead')}<em>{t('bots.st.logHint')}</em></h2>
      {audit === null ? <p className="svc-empty-line"><Spinner small /> {t('common.loading')}</p> : null}
      {audit?.length === 0 ? <p className="svc-empty-line">{t('bots.st.noLog')}</p> : null}
      {rows.length ? (
        <ul className="svc-rows svc-audit-m">
          {rows.map((a) => (
            <li key={a.id} className="svc-row">
              <span className="svc-row-text">
                <b>{a.action === 'skip' && SKIP[a.detail] ? `${a.source === 'lookaround' ? KIND_LABEL.lookaround : a.source === 'upkeep' ? KIND_LABEL.upkeep : KIND_LABEL.schedule} · ${SKIP[a.detail]}` : AUDIT[a.action] || a.action}</b>
                <small>{[agoText(a.at), a.roomId ? roomTitle(a.roomId) : '', a.source && a.source !== 'ohabout' ? a.source : '', a.detail && !['hook_call', 'hook_reject'].includes(a.action) && !(a.action === 'skip' && SKIP[a.detail]) ? DETAIL[a.detail] ?? a.detail : ''].filter(Boolean).join(' · ')}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {(audit || []).length > 8 ? <button type="button" className="link-btn svc-more" onClick={() => setAll(!all)}>{all ? t('home.board.collapse') : t('home.board.viewAll')}</button> : null}
    </section>
  );
}

/** 트리거 목록: [켜기]/[멈춤](봇 홈과 설정이 같이 씀). 고치기·만들기는 Mac. */
export function TriggerRows({ bot, svc, roomTitle, toast, note = true }) {
  const { t } = useT();
  const triggers = plainTriggers(svc.triggers[bot.id] || []);
  const paused = bot.state === 'paused';
  const toggle = async (tg) => {
    const next = tg.state === 'on' ? 'paused' : 'on';
    await svc.store.setTriggerState(bot.id, tg.id, next);
    haptic('ok');
    toast?.(next === 'on' ? t('mobile.svc.trigOn') : t('mobile.svc.trigPaused'));
  };
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{t('bots.tab.triggers')} <span>{triggers.length}</span>{note ? <em>{t('mobile.svc.trigEditMac')}</em> : null}</h2>
      {triggers.length ? (
        <ul className="svc-rows">
          {triggers.map((tg) => (
            <li key={tg.id} className="svc-row">
              <span className={`svc-run-icon${tg.state === 'on' ? '' : ' gray'}`} aria-hidden="true">{tg.kind === 'schedule' ? <Icon.Clock size={16} /> : tg.kind === 'webhook' ? <Icon.Plug size={16} /> : <Icon.At size={16} />}</span>
              <span className="svc-row-text">
                <b>{triggerTitle(tg, bot.name)}</b>
                <small>{[tg.state === 'on' ? (tg.kind === 'schedule' && tg.nextAt && !paused ? t('mobile.svc.trigNext', { when: agoNext(tg.nextAt) }) : t('bots.homeTab.on')) : t('ai.status.stopped'), tg.origin && tg.origin !== 'self' ? originWord(tg.origin) : '', tg.targetRoom ? t('mobile.svc.resultTo', { where: roomTitle(tg.targetRoom) }) : ''].filter(Boolean).join(' · ')}</small>
              </span>
              <Busy className={`btn sm${tg.state === 'on' ? '' : ' primary'}`} disabled={tg.state !== 'on' && paused} onClick={() => toggle(tg)} onError={(e) => toast?.(errorText(e), 'bad')}>{tg.state === 'on' ? t('bots.action.pause') : t('bots.homeTab.turnOn')}</Busy>
            </li>
          ))}
        </ul>
      ) : <p className="svc-empty-line">{t('mobile.svc.trigNone')}</p>}
      {paused && triggers.some((tg) => tg.state !== 'on') ? <p className="svc-sec-note">{t('bots.homeTab.needBotOn')}</p> : null}
    </section>
  );
}

/** 설정 화면 하나(묶음 줄 + 네 묶음) */
export function BotSettingsPane({ room, rooms = [], bot, svc, toast, hero, onRoom, onPlace }) {
  const { t } = useT();
  const [on, setOn] = useState(SETTINGS_SECTIONS[0].id);
  const scroller = useRef(null);
  const refs = useRef({});
  const jumping = useRef(0);
  const roomTitle = (id) => { const r = rooms.find((x) => x.id === Number(id)); return r ? placeName(r) : ''; };
  const svcT = { ...svc, roomTitle };
  const paused = bot.state === 'paused';
  const places = (bot.places || []).map((p) => ({ ...p, room: rooms.find((r) => r.id === p.roomId) || null }));
  const trig = plainTriggers(svc.triggers[bot.id]).length;
  useLayoutEffect(() => { setOn(SETTINGS_SECTIONS[0].id); scroller.current?.scrollTo?.({ top: 0 }); }, [bot.id]);
  // 좁은 화면(영어 등)에서 묶음 줄이 넘치면 켜진 묶음 단추가 보이게 옆으로 밀어요
  const navRef = useRef(null);
  useEffect(() => { navRef.current?.querySelector('.svc-secnav-b.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); }, [on]);
  const go = (id) => {
    const el = refs.current[id];
    const box = scroller.current;
    if (!el || !box) return;
    haptic('select');
    setOn(id);
    jumping.current = Date.now();
    box.scrollTo({ top: id === SETTINGS_SECTIONS[0].id ? 0 : el.offsetTop - 8, behavior: 'smooth' });
  };
  const onScroll = () => {
    if (Date.now() - jumping.current < 600) return;
    const box = scroller.current;
    if (!box) return;
    const top = box.scrollTop + 32;
    let cur = SETTINGS_SECTIONS[0].id;
    for (const s of SETTINGS_SECTIONS) { const el = refs.current[s.id]; if (el && el.offsetTop <= top) cur = s.id; }
    if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) cur = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
    setOn((x) => (x === cur ? x : cur));
  };
  const pull = usePull(() => pullSvc(room)); // 설정 칸을 아래로 당기면 봇 자료를 다시 받아요(U-119)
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
  const sec = (id, body) => (
    <div key={id} className={`svc-sethub-sec svc-sec-${id}`} ref={(el) => { refs.current[id] = el; }}>
      <h2 className="svc-sethub-h">{SETTINGS_SECTIONS.find((s) => s.id === id).label}</h2>
      {body}
    </div>
  );
  return (
    <>
      <nav className="svc-secnav" ref={navRef} aria-label={t('bots.section.nav')}>
        {SETTINGS_SECTIONS.map((s) => (
          <button key={s.id} type="button" className={`svc-secnav-b${on === s.id ? ' on' : ''}`} aria-current={on === s.id ? 'true' : undefined} data-section={s.id} onClick={() => go(s.id)}>
            {s.label}
            {s.id === 'triggers' && trig > 0 ? <span className="svc-secnav-n">{trig}</span> : null}
            {s.id === 'memory' && bot.memoryReview ? <i className="svc-secnav-dot" role="img" aria-label={t('nav.rail.needsReview')} /> : null}
          </button>
        ))}
      </nav>
      <div className="scroll grouped svc-detail svc-sethub" ref={scroller} onScroll={onScroll} {...pull.bind}>
        {pull.indicator}
        {sec('general', <>
          {hero}
          <BotAiRows room={room} bot={bot} svc={svc} toast={toast} />
          <PermSection room={room} bot={bot} svc={svcT} title={t('bots.st.permHead')} toast={toast} />
          <AuditSection room={room} bot={bot} roomTitle={roomTitle} />
          <div className="svc-pause">
            <Busy className="btn wide lg" onClick={togglePause} onError={(e) => toast?.(errorText(e), 'bad')}>
              {paused ? <><Icon.Power size={16} /> {t('mobile.svc.resumeBot', { name: bot.name })}</> : <><Icon.Pause size={16} /> {t('mobile.svc.pauseBot', { name: bot.name })}</>}
            </Busy>
            <p className="svc-pause-note">{paused ? t('mobile.svc.resumeNote') : t('mobile.svc.pauseNote')}</p>
          </div>
        </>)}
        {sec('connections', <>
          <section className="svc-sec">
            <h2 className="svc-sec-h">{t('bots.st.placeRow')} <span>{places.length}</span><button type="button" className="link-btn svc-sec-act" onClick={() => { haptic('tap'); onPlace(); }}>{t('bots.setup.action.place')}</button></h2>
            {places.length ? (
              <ul className="svc-rows">
                {places.map((p) => (
                  <li key={p.roomId} className="svc-row">
                    <button type="button" className="svc-row-main" onClick={() => { if (p.room) { haptic('tap'); onRoom(p.roomId); } }} disabled={!p.room}>
                      <span className={`svc-room-tile t${p.roomId % 6}`} aria-hidden="true">{initial(p.room?.title || '?')}</span>
                      <span className="svc-row-text"><b>{p.room ? placeName(p.room) : t('mobile.svc.hiddenPlace')}</b><small>{p.placedAt ? t('mobile.svc.placedOn', { when: dateText(p.placedAt) }) : ''}</small></span>
                    </button>
                    <Busy className="btn sm" onClick={() => unplace(p)} onError={(e) => toast?.(errorText(e), 'bad')}>{t('chat.poll.remove')}</Busy>
                  </li>
                ))}
              </ul>
            ) : <p className="svc-empty-line">{t('mobile.svc.noPlaces', { name: bot.name, to: josa(bot.name, TO) })}</p>}
            <p className="svc-sec-note">{t('bots.st.placeSub')}</p>
          </section>
          <BotConnLines room={room} bot={bot} />
        </>)}
        {sec('triggers', <TriggerRows bot={bot} svc={svc} roomTitle={roomTitle} toast={toast} />)}
        {sec('memory', <>
          <AutoSection room={room} bot={bot} runs={svc.runs[bot.id] || []} triggers={svc.triggers[bot.id] || []} store={svc.store} toast={toast} />
          <p className="svc-mac-note"><Icon.Panel size={15} /> {t('mobile.svc.memFilesMac')}</p>
        </>)}
        <p className="svc-mac-note svc-mac-last"><Icon.Panel size={15} /> {t('mobile.svc.macOnlyMake')}</p>
      </div>
    </>
  );
}
