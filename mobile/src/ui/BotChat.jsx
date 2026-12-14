// 폰의 서비스 봇 대화(2026-12-13 개편, Mac ServiceBotChat.jsx 와 같은 경험).
//   · 내 글·봇 답은 고를 수 있고(.selectable), 길게 누르면 [복사]·[글 고르기] 시트
//   · 입력칸 위 칩(플랫폼 · 모델과 추론 강도 · 권한 방식 · 결과 올릴 곳)은 아래 시트로 열려 그 자리에서 저장해요(설정 화면으로 넘어가지 않음)
//   · 봇이 낸 설정 제안은 카드로([적용] 한 번). 설치·로그인이 필요한 연결은 Mac 에서 이어 가요.
//   · 빈 대화에는 한 번 눌러 보내는 시작 제안
// 봇 설정은 이 폰 열쇠로 다시 잠가 저장해요(bridge/session.js svcSaveSettings). 플랫폼·모델 목록은 켜진 Mac 이 알려 줘요(remote.info).
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { copyText } from '@app/lib/copy.js';
import { aiLabelOf, clock, dayLabel, sameDay } from '@app/lib/format.js';
import { PERMISSIONS, permissionLabel, setupCard, setupCardsOf, settingsPatch, starterAsks } from '@app/lib/serviceBots.js';
import { failText } from '@app/lib/svcText.js';
import { ruleEvents, setupDone } from '@core/serviceBotSetup.mjs';
import { EFFORT_LABEL } from '../../../app/electron/aiOptions.mjs';
import { Busy, Choice, Icon, Sheet, SheetAction, Spinner, composerMax, errorText, haptic, useAutoGrow, useLongPress, usePull } from './parts.jsx';
import { readMacOnce } from './macRead.js';
import { useMacs } from './AiParts.jsx';
import { placeName, pullSvc } from './serviceBots.js';

const PERM_RANK = { ask: 0, acceptEdits: 1, auto: 2, bypass: 3 };
const TEXT_MAX = 4000;
const DONE_KEY = (botId, runId, i) => `svcSetup:${botId}:${runId}:${i}`;
const readDone = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeDone = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 이 폰에만 못 남김 */ } };
const effortName = (v, t) => (v ? EFFORT_LABEL[v] || v : t('bots.setup.settings.default'));

/** 켜진 Mac 이 알려 준 대화형 플랫폼·모델 목록(remote.info). Mac 이 꺼져 있으면 null 이 아니라 'off' */
export function useMacAis(room) {
  const remote = room.remote;
  const { mac, off, gen } = useMacs(remote);
  const sid = mac?.sid || '';
  const [ais, setAis] = useState(null);
  useEffect(() => {
    if (!sid || off) { setAis('off'); return undefined; }
    let live = true;
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setAis(Array.isArray(v?.ais) ? v.ais : []); }, () => { if (live) setAis('off'); });
    return () => { live = false; };
  }, [remote, sid, off, gen]);
  return ais;
}

/** 설정 저장 + 알림(실패하면 서버 글) */
export function useBotSave(store, bot, toast) {
  const { t } = useT();
  return async (patch, note) => {
    try {
      await store.saveSettings(bot.id, patch);
      haptic('ok');
      if (note) toast?.(note);
      return true;
    } catch (e) {
      haptic('bad');
      toast?.(e?.status === 409 ? t('bots.st.stale') : errorText(e), 'bad');
      return false;
    }
  };
}

/** 플랫폼 고르기 시트 */
export function PlatformSheet({ open, bot, ais, save, onClose }) {
  const { t } = useT();
  const cur = bot.settings?.platform || bot.platform || '';
  const list = Array.isArray(ais) ? ais : [];
  const ids = [...new Set([...list.map((a) => a.id), ...(cur ? [cur] : [])])];
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.chips.platform')}>
      <div className="svc-sheet-list">
        {ids.map((id) => (
          <Choice key={id} name="svc-plat" checked={cur === id} label={aiLabelOf(id) || id} hint={Array.isArray(ais) && !list.some((a) => a.id === id) ? t('bots.st.notConnected') : ''}
            onChange={async () => { onClose(); if (id !== cur) await save({ platform: id, model: '', effort: '' }, t('bots.chips.platformSaved', { name: aiLabelOf(id) || id })); }} />
        ))}
      </div>
      {ais === null ? <p className="svc-sheet-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="svc-sheet-note">{t('mobile.svc.chipsMacOff')}</p> : null}
      {Array.isArray(ais) && !ais.length ? <p className="svc-sheet-note">{t('bots.chips.noPlatforms')}</p> : null}
    </Sheet>
  );
}

/** 모델 + 추론 강도 시트(그 모델이 단계를 알 때만 추론 강도 묶음) */
export function ModelSheet({ open, bot, ais, save, onClose }) {
  const { t } = useT();
  const s = bot.settings || {};
  const plat = s.platform || bot.platform || '';
  const ai = Array.isArray(ais) ? ais.find((a) => a.id === plat) : null;
  const models = ai?.choices || [];
  const cur = s.model || '';
  const shown = cur ? models.find((m) => m.id === cur) : models[0];
  const efforts = Array.isArray(shown?.efforts) ? shown.efforts : [];
  const pickModel = async (id) => {
    if (id === cur) return;
    const next = id ? models.find((m) => m.id === id) : models[0];
    const keep = (next?.efforts || []).includes(s.effort || '');
    await save({ model: id, ...(keep ? {} : { effort: '' }) }, t('bots.chips.modelSaved', { name: id ? next?.name || id : t('ai.chat.defaultModel') }));
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('ai.chat.model')}>
      <div className="svc-sheet-list">
        <Choice name="svc-model" checked={!cur} label={t('ai.chat.defaultModel')} onChange={() => pickModel('')} />
        {models.map((m) => <Choice key={m.id} name="svc-model" checked={cur === m.id} label={m.name || m.id} onChange={() => pickModel(m.id)} />)}
        {cur && !models.some((m) => m.id === cur) ? <Choice name="svc-model" checked label={cur} onChange={() => {}} /> : null}
      </div>
      {efforts.length ? (
        <>
          <h3 className="svc-sheet-h">{t('bots.setup.row.effort')}</h3>
          <div className="svc-sheet-list">
            <Choice name="svc-effort" checked={!s.effort} label={t('ai.chat.default')} hint={shown?.defaultEffort ? effortName(shown.defaultEffort, t) : ''} onChange={() => save({ effort: '' }, t('bots.chips.effortSaved', { name: t('ai.chat.default') }))} />
            {efforts.map((e) => <Choice key={e} name="svc-effort" checked={s.effort === e} label={effortName(e, t)} onChange={() => save({ effort: e }, t('bots.chips.effortSaved', { name: effortName(e, t) }))} />)}
          </div>
        </>
      ) : ai && models.length ? <p className="svc-sheet-note">{t('bots.chips.noEffort', { name: aiLabelOf(plat) || plat })}</p> : null}
      {ais === null ? <p className="svc-sheet-note"><Spinner small /> {t('common.loading')}</p> : null}
      {ais === 'off' ? <p className="svc-sheet-note">{t('mobile.svc.chipsMacOff')}</p> : null}
    </Sheet>
  );
}

/** 권한 방식 시트: 넓히는 고르기는 한 번 더 확인 */
export function PermissionSheet({ open, bot, save, onClose }) {
  const { t } = useT();
  const now = bot.settings?.permission || 'ask';
  const [widen, setWiden] = useState(null);
  useEffect(() => { if (!open) setWiden(null); }, [open]);
  const apply = async (id) => { onClose(); await save({ permission: id }, t('bots.chips.permSaved', { name: permissionLabel(id) })); };
  const pick = (id) => {
    if (id === now) return;
    if (PERM_RANK[id] > PERM_RANK[now] && (id === 'auto' || id === 'bypass')) setWiden(id);
    else void apply(id);
  };
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.st.permMode')}>
      {widen ? (
        <div className="svc-sheet-confirm" role="alertdialog" aria-label={t(`bots.st.widen.${widen}`)}>
          <p>{t(`bots.st.widen.${widen}`)}</p>
          <div className="svc-sheet-btns">
            <button type="button" className="btn text lg" onClick={() => setWiden(null)}>{t('common.cancel')}</button>
            <button type="button" className={`btn lg ${widen === 'bypass' ? 'danger-solid' : 'primary'}`} onClick={() => apply(widen)}>{t('bots.setup.action.change')}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="svc-sheet-list">
            {PERMISSIONS.map((p) => <Choice key={p.id} name="svc-perm" checked={now === p.id} label={p.label} hint={p.sub} onChange={() => pick(p.id)} />)}
          </div>
          <p className="svc-sheet-note">{t('bots.chips.permNote')}</p>
        </>
      )}
    </Sheet>
  );
}

/** 결과 올릴 곳 시트(이번 대화만) */
function TargetSheet({ open, places, value, onPick, onClose }) {
  const { t } = useT();
  return (
    <Sheet open={open} onClose={onClose} title={t('bots.svcChat.targetLabel')}>
      <div className="svc-sheet-list">
        <Choice name="svc-target" checked={value == null} label={t('bots.chips.targetNone')} onChange={() => { onPick(null); onClose(); }} />
        {places.map((p) => <Choice key={p.value} name="svc-target" checked={value === p.value} label={p.label} onChange={() => { onPick(p.value); onClose(); }} />)}
      </div>
      <p className="svc-sheet-note">{places.length ? t('bots.chips.targetNote') : t('bots.chips.targetEmpty')}</p>
    </Sheet>
  );
}

/** 글 하나: 길게 누르면 [복사]·[글 고르기] */
function MsgMenu({ text, title, toast, children, className }) {
  const { t } = useT();
  const [menu, setMenu] = useState(false);
  const [pick, setPick] = useState(false);
  const press = useLongPress(() => { if (text) setMenu(true); });
  const copy = async () => { setMenu(false); const ok = await copyText(text); toast?.(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); };
  return (
    <>
      <div className={className} {...(text ? press : {})}>{children}</div>
      {text ? (
        <>
          <Sheet open={menu} onClose={() => setMenu(false)} title={title}>
            <SheetAction icon="Copy" onClick={copy}>{t('ai.task.copy')}</SheetAction>
            <SheetAction icon="Select" onClick={() => { setMenu(false); setPick(true); }}>{t('mobile.svc.pickText')}</SheetAction>
          </Sheet>
          <Sheet open={pick} onClose={() => setPick(false)} title={t('mobile.svc.pickText')}>
            <p className="svc-pick-text selectable viewer-text">{text}</p>
            <p className="svc-sheet-note">{t('mobile.svc.pickHint')}</p>
            <div className="svc-sheet-btns"><button type="button" className="btn lg primary" onClick={async () => { const ok = await copyText(text); toast?.(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }}><Icon.Copy size={16} /> {t('mobile.svc.copyAll')}</button></div>
          </Sheet>
        </>
      ) : null}
    </>
  );
}

/** 대화 안 설정 카드(폰): Mac 과 같은 글. 설치·로그인이 필요한 연결은 Mac 에서. */
function PhoneSetupCard({ s, index, run, bot, store, triggers, roomTitle, toast }) {
  const { t } = useT();
  const key = DONE_KEY(bot.id, run.id, index);
  const [done, setDone] = useState(() => readDone(key));
  const [hook, setHook] = useState(null);
  const [error, setError] = useState('');
  const same = !done && setupDone(s, { bot, settings: bot.settings, triggers, connectors: [] });
  const card = setupCard(s, { roomTitle, botName: bot.name, settings: bot.settings, handle: bot.handle });
  const room = store.room;
  const mark = (v) => { const d = { at: Date.now(), ...v }; writeDone(key, d); setDone(d); };
  const macOnly = s.type === 'connect';
  const apply = async () => {
    setError('');
    try {
      if (s.type === 'schedule' || s.type === 'webhook' || s.type === 'rule') {
        const body = s.type === 'schedule' ? { kind: 'schedule', schedule: s.schedule, targetRoom: s.room ?? null }
          : s.type === 'webhook' ? { kind: 'webhook', preset: s.preset, action: s.action, targetRoom: s.room ?? null }
            : { kind: s.provider, action: s.action, targetRoom: s.room ?? null, replySource: s.replySource, events: ruleEvents(s) };
        const r = await room.api('POST', `/api/svc-bots/${bot.id}/triggers`, body);
        if (s.instructions) await room.svcSaveTriggerText(bot.id, r.trigger.id, s.instructions, r.trigger.rev);
        if (r.hook) setHook(r.hook);
      } else if (s.type === 'mention') {
        const m = triggers.find((x) => x.kind === 'mention');
        if (m) await room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${m.id}`, { state: 'on' });
        else await room.api('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'mention' });
      } else if (s.type === 'place') {
        await store.place(s.room, bot.id);
      } else if (s.type === 'who') {
        await room.api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk: s.whoCanAsk, ...(s.whoCanAsk === 'list' ? { askList: s.people } : {}) });
      } else if (s.type === 'permission') {
        await room.svcSaveSettings(bot.id, { permission: s.permission });
      } else if (s.type === 'settings') {
        await room.svcSaveSettings(bot.id, settingsPatch(s, bot.settings || {}));
      }
      mark({});
      haptic('ok');
      await store.loadBot(bot.id, { bot: true });
    } catch (e) {
      haptic('bad');
      setError(e?.code === 'svc_bot_not_placed' ? t('bots.svcChat.notPlaced') : errorText(e));
    }
  };
  const ended = done || same;
  return (
    <div className={`svc-setup-m${ended ? ' ended' : ''}`}>
      <div className="svc-setup-m-h"><span className="svc-setup-m-kind">{card.kind}</span><b>{card.title}</b></div>
      {card.rows.length ? (
        <dl className="svc-setup-m-rows">
          {card.rows.map(([k, v], i) => <React.Fragment key={`${k}:${i}`}><dt>{k}</dt><dd>{v == null || typeof v === 'object' ? (v ? `#${v.title}` : t('bots.svcChat.screenOnly')) : v}</dd></React.Fragment>)}
        </dl>
      ) : null}
      {s.instructions ? <p className="svc-setup-m-text selectable">{s.instructions}</p> : null}
      {hook ? (
        <div className="svc-setup-m-hook">
          <p><b>{t('bots.svcChat.hookUrl')}</b> <code className="selectable">{hook.url}</code></p>
          {hook.secret ? <p><b>{t('bots.svcChat.hookSecret')}</b> <code className="selectable">{hook.secret}</code></p> : null}
          <button type="button" className="link-btn" onClick={async () => { const ok = await copyText(hook.secret ? `${hook.url}\n${hook.secret}` : hook.url); toast?.(ok ? t('bots.svcChat.urlCopied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }}><Icon.Copy size={14} /> {t('bots.svcChat.copy')}</button>
          <small>{t('bots.svcChat.secretNote')}</small>
        </div>
      ) : null}
      {error ? <p className="inline-error" role="alert">{error}</p> : null}
      <div className="svc-setup-m-f">
        {done && !done.later ? <span className="svc-setup-m-done"><Icon.Check size={14} /> {card.doneText}</span> : null}
        {done?.later ? <span className="svc-mute">{t('bots.svcChat.later')}</span> : null}
        {same ? <span className="svc-mute"><Icon.Check size={14} /> {t('bots.svcChat.already')}</span> : null}
        {!ended && macOnly ? <span className="svc-mute">{t('mobile.svc.setupOnMac')}</span> : null}
        {!ended && !macOnly ? <button type="button" className="btn sm" onClick={() => mark({ later: true })}>{s.type === 'who' ? t('bots.svcChat.keep') : t('bots.svcChat.laterBtn')}</button> : null}
        {!ended && !macOnly ? <Busy className="btn sm primary" onClick={apply}>{card.action}</Busy> : null}
      </div>
    </div>
  );
}

/** 입력칸 위 칩 한 줄(폰): 누르면 아래 시트 */
function Chips({ bot, ais, save, places, target, setTarget }) {
  const { t } = useT();
  const [open, setOpen] = useState('');
  const s = bot.settings || {};
  const plat = s.platform || bot.platform || '';
  const models = Array.isArray(ais) ? ais.find((a) => a.id === plat)?.choices || [] : [];
  const model = s.model ? models.find((m) => m.id === s.model)?.name || s.model : t('ai.chat.defaultModel');
  const tgt = places.find((p) => p.value === target);
  const chip = (id, body, label) => <button type="button" className={`svc-mchip${open === id ? ' on' : ''}`} aria-haspopup="dialog" aria-label={label} onClick={() => { haptic('tap'); setOpen(id); }}>{body}<Icon.Down size={12} /></button>;
  return (
    <>
      <div className="svc-mchips" data-hscroll>
        {chip('plat', plat ? <span>{aiLabelOf(plat) || plat}</span> : <span className="warn">{t('bots.svcChat.pickPlat')}</span>, t('bots.chips.platform'))}
        {plat ? chip('model', <span>{model}{s.effort ? ` · ${effortName(s.effort, t)}` : ''}</span>, t('ai.chat.model')) : null}
        {chip('perm', <><Icon.Shield size={13} /><span>{permissionLabel(s.permission)}</span></>, t('bots.st.permMode'))}
        {chip('target', <><Icon.Out size={13} /><span>{tgt ? tgt.label : t('bots.chips.targetNone')}</span></>, t('bots.svcChat.targetLabel'))}
      </div>
      <PlatformSheet open={open === 'plat'} bot={bot} ais={ais} save={save} onClose={() => setOpen('')} />
      <ModelSheet open={open === 'model'} bot={bot} ais={ais} save={save} onClose={() => setOpen('')} />
      <PermissionSheet open={open === 'perm'} bot={bot} save={save} onClose={() => setOpen('')} />
      <TargetSheet open={open === 'target'} places={places} value={target} onPick={setTarget} onClose={() => setOpen('')} />
    </>
  );
}

/** 폰 봇 대화 칸(봇 자세히의 [대화]) */
export function BotChatPane({ room, bot, svc, rooms = [], toast }) {
  const { t } = useT();
  const store = svc.store;
  const ais = useMacAis(room);
  const save = useBotSave(store, bot, toast);
  const [text, setText] = useState('');
  const [target, setTarget] = useState(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState({});
  const input = useRef(null);
  const log = useRef(null);
  useAutoGrow(input, text, composerMax);
  const runs = svc.runs[bot.id] || [];
  const triggers = svc.triggers[bot.id] || [];
  const chat = useMemo(() => runs.filter((r) => r.kind === 'chat' || r.kind === 'manual').slice().reverse(), [runs]);
  const title = (id) => { const r = rooms.find((x) => x.id === Number(id)); return r ? placeName(r) : ''; };
  const places = (bot.places || []).map((p) => ({ value: p.roomId, label: title(p.roomId) || t('mobile.svc.hiddenPlace') }));
  const known = { rooms: rooms.map((r) => r.id), people: [], extOn: true };
  const plat = bot.settings?.platform || bot.platform || '';
  useLayoutEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.length, chat[chat.length - 1]?.state]);
  // 대화 칸은 맨 아래(최신 끝)에서 위로 밀어 올리면 새로고침(U-119, 방·작업 대화와 같은 edge 'bottom')
  const pull = usePull(() => pullSvc(room), { edge: 'bottom' });
  const ask = async (body) => {
    const b = String(body || '').trim();
    if (!b || sending) return;
    haptic('tap');
    setSending(true);
    try {
      const r = await store.ask(bot.id, b, target);
      if (r?.run?.id) setSent((m) => ({ ...m, [r.run.id]: b }));
      setText((cur) => (cur.trim() === b ? '' : cur));
    } catch (e) { haptic('bad'); toast?.(errorText(e), 'bad'); } finally { setSending(false); }
  };
  const starters = starterAsks({ extOn: false, places: places.length, hasPlatform: !!plat });
  const canSend = !!text.trim() && !sending && text.length <= TEXT_MAX;
  let lastDay = null;
  return (
    <div className="svc-mchat">
      <div className="scroll svc-mchat-log" ref={log} aria-live="polite" {...pull.bind}>
        <div className="ai-row ai">
          <div className="ai-card">
            <div className="ai-head"><b>{bot.name}</b></div>
            <p className="selectable svc-mchat-intro">{t('bots.svcChat.intro')}</p>
          </div>
          {!chat.length ? (
            <div className="svc-mstarters" role="group" aria-label={t('bots.starter.label')}>
              {starters.map((s) => <button key={s.id} type="button" className="svc-mstarter" disabled={sending} onClick={() => ask(s.text)}>{s.text}</button>)}
            </div>
          ) : null}
        </div>
        {chat.map((r) => {
          const s = r.summary || null;
          const at = r.createdAt;
          const day = at && (!lastDay || !sameDay(lastDay, at)) ? dayLabel(at) : null;
          if (at) lastDay = at;
          const asked = s?.ask || sent[r.id] || '';
          const live = ['running', 'needs_owner', 'waiting_mac'].includes(r.state);
          const setups = setupCardsOf(s?.setups, known);
          return (
            <React.Fragment key={r.id}>
              {day ? <div className="msg-system"><span>{day}</span></div> : null}
              {r.kind === 'manual' ? <div className="msg-system"><span><Icon.Play size={12} /> {t('bots.svcChat.runNow', { time: clock(at) })}</span></div> : (
                <div className="ai-row me">
                  <MsgMenu className="ai-bubble selectable" text={asked} title={t('mobile.svc.myMessage')} toast={toast}><span className="ai-bubble-text">{asked || t('bots.svcChat.sentElsewhere')}</span></MsgMenu>
                  <span className="ai-meta">{clock(at)}</span>
                </div>
              )}
              {live ? (
                <div className="ai-row ai"><p className="svc-mwait">{r.state === 'needs_owner' ? <><Icon.Shield size={14} /> {t('bots.svcChat.needOwner')}</> : r.state === 'waiting_mac' ? <><Icon.Clock size={14} /> {t('bots.svcChat.soon')}</> : <><Spinner small accent /> {t('bots.head.working')}</>}</p></div>
              ) : null}
              {['done', 'failed', 'cancelled'].includes(r.state) ? (
                <div className="ai-row ai">
                  <MsgMenu className="ai-card" text={s?.text || ''} title={bot.name} toast={toast}>
                    <div className="ai-head"><b>{bot.name}</b>{r.endedAt ? <time>{clock(r.endedAt)}</time> : null}</div>
                    {r.state === 'failed' ? <p className="svc-mwait bad selectable"><Icon.Close size={14} /> {failText(s?.error || r.error)}</p> : null}
                    {r.state === 'cancelled' ? <p className="svc-mwait"><Icon.Pause size={14} /> {t('bots.svcChat.cancelled')}</p> : null}
                    {s?.text ? <Markdown html text={s.text} names={[]} /> : null}
                    {r.roomId && r.state === 'done' ? <p className="svc-mute"><Icon.Out size={12} /> {t('bots.svcChat.alsoPosted', { room: title(r.roomId) })}</p> : null}
                  </MsgMenu>
                  {setups.map(({ index, setup }) => <PhoneSetupCard key={index} s={setup} index={index} run={r} bot={bot} store={store} triggers={triggers} roomTitle={title} toast={toast} />)}
                </div>
              ) : null}
            </React.Fragment>
          );
        })}
        {pull.indicator}
      </div>
      <div className="composer svc-mcomposer">
        {!plat ? <p className="svc-mchat-warn" role="note"><Icon.Info size={13} /> {t('bots.svcChat.noPlat')}</p> : null}
        <Chips bot={bot} ais={ais} save={save} places={places} target={target} setTarget={setTarget} />
        <div className="composer-row">
          <div className="composer-field">
            <textarea ref={input} rows={1} value={text} placeholder={t('bots.svcChat.placeholder', { name: bot.name })} aria-label={t('bots.svcChat.aria', { name: bot.name })} enterKeyHint="enter" maxLength={TEXT_MAX + 1} onChange={(e) => setText(e.target.value)} />
            <button type="button" className={`composer-send${canSend ? ' ready' : ''}`} disabled={!canSend} onMouseDown={(e) => e.preventDefault()} onClick={() => ask(text)} aria-label={t('bots.svcChat.send')}>
              {sending ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 설정 칸의 AI 줄(플랫폼·모델과 추론 강도·권한 방식): 누르면 같은 시트 */
export function BotAiRows({ room, bot, svc, toast }) {
  const { t } = useT();
  const ais = useMacAis(room);
  const save = useBotSave(svc.store, bot, toast);
  const [open, setOpen] = useState('');
  const s = bot.settings || {};
  const plat = s.platform || bot.platform || '';
  const models = Array.isArray(ais) ? ais.find((a) => a.id === plat)?.choices || [] : [];
  const model = s.model ? models.find((m) => m.id === s.model)?.name || s.model : t('ai.chat.defaultModel');
  const row = (id, label, value) => (
    <li key={id}>
      <button type="button" className="svc-row" onClick={() => { haptic('tap'); setOpen(id); }}>
        <span className="svc-row-text"><b>{label}</b><small>{value}</small></span>
        <Icon.Right size={16} className="nav-chev" />
      </button>
    </li>
  );
  return (
    <section className="svc-sec">
      <h2 className="svc-sec-h">{t('mobile.svc.aiHead')}</h2>
      <ul className="svc-rows">
        {row('plat', t('bots.chips.platform'), plat ? aiLabelOf(plat) || plat : t('bots.svcChat.pickPlat'))}
        {plat ? row('model', t('ai.chat.model'), `${model}${s.effort ? ` · ${effortName(s.effort, t)}` : ''}`) : null}
        {row('perm', t('bots.st.permMode'), permissionLabel(s.permission))}
      </ul>
      <PlatformSheet open={open === 'plat'} bot={bot} ais={ais} save={save} onClose={() => setOpen('')} />
      <ModelSheet open={open === 'model'} bot={bot} ais={ais} save={save} onClose={() => setOpen('')} />
      <PermissionSheet open={open === 'perm'} bot={bot} save={save} onClose={() => setOpen('')} />
    </section>
  );
}
