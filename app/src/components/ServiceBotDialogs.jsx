import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, Modal, Seg, Select, SlideGroup } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, dateText } from '../lib/format.js';
import { TEMPLATES, handleFrom, handleProblem, localZone, shortPath, triggerSummary } from '../lib/serviceBots.js';
import { roomWord } from '../../core/roomTerms.mjs';
import { tSlots } from '../lib/tSlots.jsx';
import { LOOK_DEFAULT, lookAroundSchedule, upkeepSchedule } from '../../core/serviceBotAuto.mjs';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 만들기 창(서비스 봇 설계안 7.4)과 채널·다이렉트 메시지 ⋯ › 서비스 봇 창(7.5).

/** 새 서비스 봇: 이름·핸들·한 문장 목적·실행만 묻고, 나머지는 만든 뒤 대화에서(결정 32). 템플릿의 트리거는 멈춘 채 만들어요. */
export function ServiceBotCreate({ svc, start = {}, onClose, onCreated, onToast }) {
  const { t } = useT();
  const [mode, setMode] = useState(start.mode === 'template' ? 'template' : 'blank');
  const [tmpl, setTmpl] = useState(start.template || '');
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleTouched, setHandleTouched] = useState(false);
  const [purpose, setPurpose] = useState('');
  const [platform, setPlatform] = useState('');
  const [folder, setFolder] = useState('');
  const [repo, setRepo] = useState('');
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const device = svc.device;
  const formRef = useRef(null);
  const [busy, run] = useBusy();
  const platforms = useChatPlatforms();
  useEffect(() => { if (platforms?.length === 1 && !platform) setPlatform(platforms[0]); }, [platforms]); // eslint-disable-line react-hooks/exhaustive-deps
  const template = mode === 'template' ? TEMPLATES.find((t) => t.id === tmpl) || null : null;
  useEffect(() => {
    if (!template) return;
    setName(template.name);
    setHandle(template.handle);
    setPurpose(template.purpose);
  }, [tmpl, mode]); // eslint-disable-line react-hooks/exhaustive-deps
  const h = handle.trim();
  const hErr = h ? handleProblem(h) : '';
  const rawTemplate = !!template?.triggers.length && template.triggers.every(t => t.action === 'raw');
  const needPlatform = !rawTemplate && (platforms?.length || 0) > 1 && !platform;
  const ready = device.session && name.trim() && h && !hErr && !needPlatform && (mode === 'blank' || template);
  const create = () => run('create', async () => {
    if (!svc.isCurrent()) return;
    setError('');
    try {
      const triggers = (template?.triggers || []).map(t => ({
        kind: t.kind, origin: 'template', action: t.action || 'ai', instructions: t.instructions,
        ...(t.kind === 'schedule' ? { schedule: { ...t.schedule, tz: localZone() } } : {}),
        ...(t.kind === 'webhook' ? { preset: t.preset, ...(t.filter ? { filter: t.filter } : {}) } : {}),
      }));
      triggers.push({ kind: 'lookaround', origin: 'self', schedule: lookAroundSchedule(LOOK_DEFAULT, localZone()) },
        { kind: 'upkeep', origin: template ? 'template' : 'self', schedule: upkeepSchedule({}, localZone()) });
      const { bot, setupError } = await window.room.svcBotCreate({ expectedSession: device.session, name: name.trim(), handle: h, settings: { purpose: purpose.trim(), platform, folder, repo }, triggers });
      if (!svc.isCurrent()) return;
      svc.addBot(bot);
      await svc.loadBot(bot.id);
      if (!svc.isCurrent()) return;
      if (setupError) onToast(t('bots.dlg.createErr'), null, 'error');
      else onToast(t(template ? 'bots.dlg.createdTemplate' : 'bots.dlg.created', { name: bot.name }));
      const nextTab = rawTemplate ? 'connections' : 'chat';
      if (formRef.current) onCreated(bot, setupError ? 'settings' : nextTab);
    } catch (e) {
      if (svc.isCurrent() && formRef.current) setError(e.message);
    }
  });
  const pick = async (set) => { try { const p = await window.room.pickFolder(); if (p) set(p); } catch (e) { onToast(e.message, null, 'error'); } };
  const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ready) { e.preventDefault(); create(); } };
  return (
    <Modal title={t('bots.list.new')} icon={<SvcGlyph size={18} />} size="lg" onClose={onClose} lockOutside={!!busy} lockEscape={!!busy}
      foot={<>
        <button type="button" className="btn text" onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy === 'create'} busyText={t('bots.dlg.creating')} disabled={!ready || !!busy} onClick={create}>{t('bots.setup.action.create')} <kbd>⌘↵</kbd></BusyButton>
      </>}>
      <div ref={formRef} className="svc-create" onKeyDown={onKey}>
        <Seg value={mode} onChange={setMode} scratch aria-label={t('bots.dlg.howLabel')} options={[{ value: 'blank', label: t('bots.dlg.blank') }, { value: 'template', label: t('bots.dlg.fromTemplate') }]} />
        {mode === 'template' && (
          <SlideGroup className="svc-tmpl-pick" variant="ring" role="radiogroup" aria-label={t('bots.dlg.template')}>
            {TEMPLATES.map((tpl) => (
              <button key={tpl.id} type="button" role="radio" aria-checked={tmpl === tpl.id} className={`svc-tmpl sm${tmpl === tpl.id ? ' on' : ''}`} onClick={() => setTmpl(tpl.id)}>
                <span className="svc-tmpl-icon" aria-hidden="true"><SvcGlyph kind={tpl.icon} size={14} /></span>
                <b>{tpl.name}</b>
                <span className="svc-chip"><Icon.Pause size={10} />{tpl.chip}</span>
              </button>
            ))}
          </SlideGroup>
        )}
        <div className="svc-create-id">
          <SvcAvatar bot={{ id: 0, name: name || t('bots.botWord') }} size={64} photo="" />
          <div className="svc-create-fields">
            <label className="svc-lab" htmlFor="svc-name">{t('bots.dlg.name')}</label>
            <input id="svc-name" className="input" value={name} maxLength={40} autoFocus placeholder={t('bots.dlg.namePh')} onChange={(e) => { setName(e.target.value); if (!handleTouched) setHandle(handleFrom(e.target.value)); }} />
            <label className="svc-lab" htmlFor="svc-handle">{t('bots.dlg.handle')} <small>{t('bots.dlg.handleHint')}</small></label>
            <div className="svc-handle-line">
              <span className="svc-at">@</span>
              <input id="svc-handle" className="input mono" value={handle} maxLength={30} placeholder="ci-guard" onChange={(e) => { setHandleTouched(true); setHandle(e.target.value.toLowerCase()); }} aria-invalid={!!hErr} />
              {h && <small className={hErr ? 'bad' : 'ok'}>{hErr || <><Icon.Check size={12} />{t('bots.dlg.handleOk')}</>}</small>}
            </div>
          </div>
        </div>
        <label className="svc-lab" htmlFor="svc-purpose">{t('bots.dlg.purpose')} <small>{t('bots.dlg.purposeHint')}</small></label>
        <input id="svc-purpose" className="input" value={purpose} maxLength={300} placeholder={t('bots.dlg.purposePh')} onChange={(e) => setPurpose(e.target.value)} />
        <div className="svc-lab">{t('bots.dlg.run')} <small>{t('bots.dlg.runHint')}</small></div>
        <div className="svc-run-box">
          {platforms === null && <LoadingText text={t('bots.dlg.checkingPlat')} />}
          {rawTemplate && <span className="svc-mut">{t('bots.dlg.rawNote')}</span>}
          {!rawTemplate && platforms && !platforms.length && <span className="bad"><Icon.Info size={12} />{t('bots.dlg.noPlat')}</span>}
          {platforms?.length > 0 && (
            <Select size="sm" value={platform} onChange={setPlatform} aria-label={t('bots.dlg.platform')} placeholder={t('bots.dlg.pickPlatform')}
              options={platforms.map((id) => ({ value: id, label: aiLabelOf(id) || id, icon: <AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={14} /> }))} />
          )}
          <span className="svc-room"><Icon.Laptop size={13} />{t('bots.dlg.thisMac', { name: device.name || '' })}</span>
          <span className="svc-room" title={folder || t('bots.dlg.botFolder')}><Icon.Folder size={13} />{folder ? shortPath(folder) : t('bots.dlg.botFolderAuto')}</span>
          {repo && <span className="svc-room" title={repo}><Icon.Branch size={13} />{shortPath(repo)}</span>}
          <span className="grow" />
          <button type="button" className="btn sm" onClick={() => setMore(!more)}>{more ? t('bots.dlg.fold') : t('bots.setup.action.change')}</button>
        </div>
        {more && (
          <div className="svc-run-more">
            <button type="button" className="btn sm" onClick={() => pick(setFolder)}><Icon.Folder size={12} />{folder ? t('bots.dlg.folderChange') : t('bots.dlg.folderPick')}</button>
            {folder && <button type="button" className="btn sm text" onClick={() => setFolder('')}>{t('bots.dlg.remove')}</button>}
            <button type="button" className="btn sm" onClick={() => pick(setRepo)}><Icon.Branch size={12} />{repo ? t('bots.dlg.repoChange') : t('bots.dlg.repoPick')}</button>
            {repo && <button type="button" className="btn sm text" onClick={() => setRepo('')}>{t('bots.dlg.remove')}</button>}
            <small className="svc-mut">{t('bots.dlg.repoNote')}</small>
          </div>
        )}
        {needPlatform && <p className="hint svc-small"><Icon.Info size={12} />{t('bots.dlg.needPlatform')}</p>}
        <p className="svc-create-note"><Icon.ServiceBot size={14} />{rawTemplate ? <span>{t('bots.dlg.rawAfter')}</span> : <span>{tSlots(t, 'bots.dlg.createNote', { me: <b>{t('bots.who.me.label')}</b>, ask: <b>{t('bots.permission.ask.label')}</b> })}</span>}</p>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 방 목록의 트리거 요약 한 줄: "예약 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션" */
export { triggerSummary }; // 폰 방 정보·봇 자세히도 같은 글을 써서 lib/serviceBots.js 로 옮김

/** 채널·다이렉트 메시지 ⋯ › 서비스 봇(설계안 7.5): 내 봇 두기·바꾸기·빼기, 다른 사람의 봇 빼기(주인에게 알림) */
export function ServiceBotsRoom({ room, user, svc, onClose, onOpenScreen, onToast }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [menu, setMenu] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, run] = useBusy();
  const word = roomWord(room, '', t);
  const load = () => window.room.api('GET', `/api/rooms/${room.id}/svc-bots`).then((r) => { setData(r); setError(''); }, (e) => setError(e.message));
  useEffect(() => {
    void load();
    const off = window.room.onEvent?.((m) => { if (m?.type === 'event' && m.roomId === room.id && m.event === 'svc.placed') void load(); });
    return () => off?.();
  }, [room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = data?.bots.find((b) => b.mine) || null;
  const others = (data?.bots || []).filter((b) => !b.mine);
  const myBots = useMemo(() => (svc.bots || []).filter((b) => b.id !== mine?.id), [svc.bots, mine]);
  const place = (botId) => run('place', async () => {
    try { await window.room.api('PUT', `/api/rooms/${room.id}/svc-bots/mine`, { botId }); setPick(''); await load(); void svc.reload(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const remove = (b) => run(`rm:${b.id}`, async () => {
    try { await window.room.api('DELETE', `/api/rooms/${room.id}/svc-bots/${b.id}`); await load(); void svc.reload(); if (!b.mine) onToast(t('bots.dlg.room.removed', { name: b.name, owner: b.ownerName || t('bots.dlg.room.ownerDefault') })); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <Modal title={t('bots.dlg.room.title', { where: word, dm: !!room.dm })} desc={t('bots.dlg.room.desc', { room: room.title, n: data ? data.bots.length : 0 })} icon={<SvcGlyph size={18} />} onClose={onClose}
      foot={<button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>}>{/* 정보 창이라 [닫기]는 보조(MX-017) */}
      <div className="svc-roomwin">
        {error && <p role="alert" className="hint warn">{error}</p>}
        {!data && !error && <LoadingText text={t('common.loading')} />}
        {data && (
          <>
            <div className="svc-rw-h"><b>{t('bots.dlg.room.mine')}</b><small>{t('bots.dlg.room.oneMax', { where: word, dm: !!room.dm })}</small></div>
            {mine ? (
              <div className="svc-rw-card">
                <SvcAvatar bot={mine} size={36} />
                <div className="svc-rw-t"><b>{mine.name}</b><small>{[mine.placedAt ? t('bots.dlg.room.placedAt', { date: dateText(mine.placedAt) }) : '', triggerSummary(mine.triggers)].filter(Boolean).join(' · ')}</small></div>
                {myBots.length > 0 && <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} disabled={!!busy} onClick={(e) => setMenu(e.currentTarget)}>{t('bots.setup.action.change')} <Icon.Down size={11} /></button>}
                <button type="button" className="btn sm" disabled={!!busy} onClick={() => remove(mine)}>{t('bots.dlg.remove')}</button>
                {menu && <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label={t('bots.dlg.room.switchLabel')}>{myBots.map((b) => <MenuItem key={b.id} icon={<SvcAvatar bot={b} size={18} />} onClick={() => { setMenu(null); place(b.id); }}>{b.name}</MenuItem>)}</Menu>}
              </div>
            ) : (svc.bots || []).length ? (
              <div className="svc-rw-card empty line">
                <Select size="sm" value={pick} onChange={setPick} placeholder={t('bots.dlg.room.pickMine')} aria-label={t('bots.dlg.room.pickAria')} options={(svc.bots || []).map((b) => ({ value: String(b.id), label: b.name }))} />
                <button type="button" className="btn sm primary" disabled={!pick || !!busy} title={!pick ? t('bots.dlg.room.pickFirst') : undefined} onClick={() => place(Number(pick))}>{t('bots.setup.action.place')}</button>
                <small className="svc-mut">{!pick ? t('bots.dlg.room.pickFirst') : t('bots.dlg.room.placeNote', { where: word, dm: !!room.dm })}</small>
              </div>
            ) : (
              <div className="svc-rw-card empty"><small className="svc-mut">{t('bots.dlg.room.none')}</small><button type="button" className="btn sm" onClick={onOpenScreen}>{t('bots.dlg.room.create')}</button></div>
            )}
            <div className="svc-rw-h"><b>{t('bots.dlg.room.others')}</b>{others.length > 0 && <span className="svc-n">{others.length}</span>}</div>
            {!others.length && <small className="svc-mut svc-pad">{t('bots.dlg.room.noOthers')}</small>}
            {others.map((b) => (
              <div key={b.id} className="svc-rw-row">
                <SvcAvatar bot={b} size={32} />
                <div className="svc-rw-t"><b>{b.name} <span className="svc-owner">{t('bots.dlg.room.owner', { name: b.ownerName })}</span></b><small>{b.triggers?.length ? t('bots.dlg.room.triggers', { summary: triggerSummary(b.triggers) }) : t('bots.dlg.room.noTriggers')}{b.canAsk ? '' : ` · ${t('bots.dlg.room.cantCall')}`}</small></div>
                <button type="button" className="btn sm" disabled={!!busy} onClick={() => setRemoving(b)}>{t('bots.dlg.remove')}</button>
              </div>
            ))}
            <p className="svc-mut svc-rw-note">{t('bots.dlg.room.removeNote', { where: word, dm: !!room.dm })}</p>
            <button type="button" className="link-btn" onClick={onOpenScreen}><Icon.ServiceBot size={14} />{t('bots.dlg.room.openScreen')} <Icon.Right size={11} /></button>
          </>
        )}
      </div>
      {removing && <Confirm title={t('bots.dlg.room.removeAsk', { name: removing.name, owner: removing.ownerName || t('bots.dlg.room.ownerDefault') })} confirmLabel={t('bots.dlg.remove')} danger onClose={() => setRemoving(null)} onConfirm={async () => { await remove(removing); setRemoving(null); }} />}
    </Modal>
  );
}
