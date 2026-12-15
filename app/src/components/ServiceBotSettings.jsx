import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, PickBox, Select, SlideGroup, Toggle, radioFocusKeys, radioTabs } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcRoomChip, putSvcPhoto, useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { cropPhoto, loadPhoto } from '../lib/profiles.js';
import { tTable } from '../lib/tTable.js';
import { KIND_LABEL, foreignNote, PERMISSIONS, WHO, agoText, handleProblem, shortPath } from '../lib/serviceBots.js';
import { AutoRows } from './ServiceBotAuto.jsx';
import { useT } from '../lib/i18n.jsx';

// 봇 자세히의 설정 탭(서비스 봇 설계안 7.3.4): 봇(이름·사진·핸들·목적·실행) · 권한(권한 방식·누가 부를 수 있나 + 닿는 범위) · 자동(둘러보기·기억 정리, PR 13) · 기록(감사) · 이 Mac(동시 실행 수).
// 이름·핸들·누가 부를 수 있나는 서버 평문, 목적·플랫폼·폴더·저장소·권한 방식은 주인 열쇠로 잠근 설정(svcBotSaveSettings, 판이 다르면 stale).
// 외부 사람(외부 허용 목록·목록 밖 요청)·Google 쓰기는 연결 탭의 공급자 카드에서 정해요(PR 8·12).

const AUDIT = tTable('bots.st.audit', ['create', 'edit', 'delete', 'place', 'unplace', 'mention', 'skip', 'chat', 'run_now', 'run_start', 'run_end', 'approve', 'deny', 'hook_call', 'hook_reject', 'rotate', 'retry', 'trigger_add', 'trigger_edit', 'trigger_delete', 'schedule', 'expired', 'look_around', 'memory_upkeep', 'memory_revert', 'suggest_asked', 'suggest_dismissed']);
// 건너뛴 까닭(감사 skip 의 detail)
const SKIP = tTable('bots.st.skip', ['paused', 'missed', 'no_new', 'busy']);
const DETAIL = tTable('bots.st.detail', ['on_time', 'caught_up']);
const PERM_RANK = { ask: 0, acceptEdits: 1, auto: 2, bypass: 3 };
const WIDEN_TEXT = tTable('bots.st.widen', ['auto', 'bypass']);

function Row({ title, sub, children, wide = false }) {
  return (
    <div className={`svc-set-row${wide ? ' wide' : ''}`}>
      <div className="svc-set-k"><b>{title}</b>{sub && <small>{sub}</small>}</div>
      <div className="svc-set-v">{children}</div>
    </div>
  );
}

function Choice({ on, label, sub, tag, onClick, disabled, tabIndex }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} tabIndex={tabIndex} className={`svc-choice${on ? ' on' : ''}`} onClick={onClick}>
      <span className="svc-radio" aria-hidden="true" />
      <span><b>{label}{tag && <span className="svc-tag">{tag}</span>}</b>{sub && <small>{sub}</small>}</span>
    </button>
  );
}

export default function ServiceBotSettings({ bot, svc, roomTitle, onToast, onOpenRoom = null, view = null }) {
  const { t } = useT();
  const s = bot.settings || {};
  const [name, setName] = useState(bot.name);
  const [handle, setHandle] = useState(bot.handle);
  const [draft, setDraft] = useState({});
  const { purpose = s.purpose || '', platform = s.platform || '', folder = s.folder || '', repo = s.repo || '' } = draft;
  const setField = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const [choosingPeople, setChoosingPeople] = useState(false);
  const [people, setPeople] = useState(null); // 봇을 둔 곳의 사람(선택한 사람 고르기·닿는 범위)
  const [audit, setAudit] = useState(null);
  const [maxRuns, setMaxRuns] = useState(null);
  const [whoMenu, setWhoMenu] = useState(null);
  const [widen, setWiden] = useState(null); // 권한을 넓히기 전 확인: { kind: 'perm' | 'who', value }
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const file = useRef(null);
  const platforms = useChatPlatforms();
  useEffect(() => { setName(bot.name); setHandle(bot.handle); }, [bot.name, bot.handle]);
  // 봇 메뉴의 [이름 바꾸기]·실패 알림의 [플랫폼 정하기]는 이 칸으로 와서 그 입력에 초점을 둬요(view.field, U-052·U-053).
  const nameInput = useRef(null);
  const runLine = useRef(null);
  useEffect(() => {
    const el = view?.field === 'name' ? nameInput.current : view?.field === 'platform' ? runLine.current?.querySelector('button') : null;
    if (!el) return undefined;
    const timer = setTimeout(() => { el.focus({ preventScroll: false }); if (view.field === 'name') el.select?.(); }, 60);
    return () => clearTimeout(timer);
  }, [view?.field, view?.jump]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    Promise.all((bot.places || []).slice(0, 10).map((p) => window.room.api('GET', `/api/rooms/${p.roomId}?limit=1`).then((r) => ({ roomId: p.roomId, members: (r?.members || []).filter((m) => m.userId !== bot.ownerId && !m.bot) }), () => ({ roomId: p.roomId, members: [] }))))
      .then((list) => { if (live) setPeople(list); });
    window.room.api('GET', `/api/svc-bots/${bot.id}/audit?limit=50`).then((r) => live && setAudit(r.entries || []), () => live && setAudit([]));
    window.room.svcBotsMaxRuns().then((n) => live && setMaxRuns(n), () => {});
    return () => { live = false; };
  }, [bot.id, bot.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirtyPlain = name.trim() !== bot.name || handle.trim() !== bot.handle;
  const dirtySealed = purpose.trim() !== (s.purpose || '') || platform !== (s.platform || '') || folder !== (s.folder || '') || repo !== (s.repo || '');
  const handleError = handle.trim() !== bot.handle ? handleProblem(handle.trim()) : '';
  const save = () => run('save', async () => {
    setError('');
    try {
      const fields = { ...(name.trim() !== bot.name ? { name: name.trim() } : {}), ...(handle.trim() !== bot.handle ? { handle: handle.trim() } : {}) };
      if (dirtySealed) await window.room.svcBotSaveSettings(bot.id, { ...s, purpose: purpose.trim(), platform, folder, repo }, bot.rev, fields);
      else if (dirtyPlain) await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, fields);
      await svc.reloadBot(bot.id);
      setDraft((current) => current === draft ? {} : current);
      onToast(t('bots.tf.saved'));
    } catch (e) { setError(e.code === 'stale' ? t('bots.st.stale') : e.message); if (e.code === 'stale') await svc.reloadBot(bot.id); }
  });
  // 남이 부른 외부 요청의 원본 답은 보내기 전에 내 확인(M3, 기본 켬). 연결 규칙은 규칙마다 따로 정해요.
  const setReplyConfirm = (replyConfirm) => run('confirm', async () => {
    try { await window.room.svcBotSaveSettings(bot.id, { ...s, replyConfirm }, bot.rev); await svc.reloadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const setPermission = (permission) => run('perm', async () => {
    try { await window.room.svcBotSaveSettings(bot.id, { ...s, permission }, bot.rev); await svc.reloadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const setWho = (whoCanAsk, askList) => run('who', async () => {
    try {
      await window.room.api('PATCH', `/api/svc-bots/${bot.id}`, { whoCanAsk, ...(askList ? { askList } : {}) });
      await svc.reloadBot(bot.id);
      setChoosingPeople(false);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  // 권한을 넓히는 고르기(나 대신 판단·모든 권한, 둔 곳의 구성원 모두)는 확인을 받고 바꿔요. 좁히는 것은 바로.
  const pickPermission = (id) => {
    if (id === (s.permission || 'ask')) return;
    if (PERM_RANK[id] > PERM_RANK[s.permission || 'ask'] && (id === 'auto' || id === 'bypass')) setWiden({ kind: 'perm', value: id });
    else setPermission(id);
  };
  const pickWho = (id) => {
    if (id === 'list') return setChoosingPeople(true);
    if (id === bot.whoCanAsk) return setChoosingPeople(false);
    if (id === 'room') setWiden({ kind: 'who', value: id });
    else setWho(id);
  };
  const pickPhoto = async (f) => {
    if (!f) return;
    try {
      const img = await loadPhoto(f);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const src = cropPhoto(img, { sx: (img.naturalWidth - side) / 2, sy: (img.naturalHeight - side) / 2, side });
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/photo`, { photo: src });
      putSvcPhoto(bot.id, r.photoV, src);
      await svc.reloadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  };
  const dropPhoto = () => run('photo', async () => { try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/photo`, { photo: '' }); await svc.reloadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); } });
  const pick = async (set) => { try { const p = await window.room.pickFolder(); if (p) set(p); } catch (e) { onToast(e.message, null, 'error'); } };
  const everyone = new Map((people || []).flatMap((p) => p.members.map((m) => [m.userId, m.name])));
  const list = bot.whoCanAsk === 'list' ? (bot.askList || []) : [];
  const whoSelected = choosingPeople ? 'list' : bot.whoCanAsk;
  const whoDisabled = (w) => !!busy || (w.id === 'list' && !everyone.size);
  const tabWho = radioTabs(WHO.map((w) => whoSelected === w.id), WHO.map(whoDisabled));
  const permSelected = s.permission || 'ask';
  const tabPerm = radioTabs(PERMISSIONS.map((p) => permSelected === p.id), PERMISSIONS.map(() => !!busy));
  const reach = bot.whoCanAsk === 'room' ? (people || []).reduce((n, p) => n + p.members.length, 0) : list.length;
  const roomReach = (people || []).reduce((n, p) => n + p.members.length, 0);
  return (
    <div className="svc-scroll">
      {widen && (
        <Confirm title={widen.kind === 'perm' ? WIDEN_TEXT[widen.value] : t('bots.st.widen.room', { n: roomReach })}
          confirmLabel={t('bots.setup.action.change')} danger={widen.value === 'bypass'} onClose={() => setWiden(null)}
          onConfirm={async () => { const w = widen; setWiden(null); if (w.kind === 'perm') await setPermission(w.value); else await setWho(w.value); }} />
      )}
      {/* 첫 카드는 제목 없이(묶음 줄 "봇 설정" 바로 아래라 "봇" 제목이 겹쳐요, r3 D6) */}
      <section className="svc-set">
        <Row title={t('bots.st.nameRow')} sub={t('bots.st.nameSub')}>
          <div className="svc-set-line">
            <SvcAvatar bot={bot} size={36} />
            <input ref={nameInput} className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label={t('bots.dlg.name')} />
            <button type="button" className="btn sm" onClick={() => file.current?.click()}>{t('bots.st.photo')}</button>
            {bot.photoV > 0 && <BusyButton className="btn sm text" busy={busy === 'photo'} busyText={t('bots.st.removing')} onClick={dropPhoto}>{t('bots.st.photoRemove')}</BusyButton>}
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </Row>
        <Row title={t('bots.dlg.handle')} sub={t('bots.st.handleSub')}>
          <div className="svc-set-line">
            <input className="input mono" value={handle} maxLength={30} onChange={(e) => setHandle(e.target.value.toLowerCase())} aria-label={t('bots.dlg.handle')} aria-invalid={!!handleError} />
            {handle.trim() !== bot.handle && <small className={handleError ? 'bad' : 'warn'}><Icon.Info size={12} />{handleError || t('bots.st.handleChange')}</small>}
          </div>
        </Row>
        <Row title={t('bots.st.purpose')} sub={t('bots.st.purposeSub')} wide>
          <AutoTextarea className="input svc-textarea" min={48} max={160} value={purpose} onChange={(e) => setField('purpose', e.target.value)} aria-label={t('bots.st.purpose')} />
        </Row>
        <Row title={t('bots.dlg.run')} sub={t('bots.st.runSub')} wide>
          <div className="svc-set-run" ref={runLine}>
            <Select size="sm" value={platform} onChange={(v) => setField('platform', v)} aria-label={t('bots.dlg.platform')} placeholder={t('bots.dlg.pickPlatform')}
              options={[...new Set([...(platforms || []), ...(platform ? [platform] : [])])].map((id) => ({ value: id, label: aiLabelOf(id) || id, icon: <AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={14} />, ...(platforms && !platforms.includes(id) ? { muted: true, hint: t('bots.st.notConnected') } : {}) }))} />
            <span className="svc-room"><Icon.Laptop size={13} />{bot.thisMac === false ? t('bots.st.otherMac') : t('bots.st.macHead')}</span>
            <button type="button" className="svc-room as-btn" onClick={() => pick((v) => setField('folder', v))} title={folder || t('bots.st.folderTitle')}><Icon.Folder size={13} />{folder ? shortPath(folder) : t('bots.st.folderPick')}</button>
            {folder && <button type="button" className="icon-btn sm" aria-label={t('bots.st.folderRemove')} onClick={() => setField('folder', '')}><Icon.Close size={11} /></button>}
            <button type="button" className="svc-room as-btn" onClick={() => pick((v) => setField('repo', v))} title={repo || t('bots.st.repoTitle')}><Icon.Branch size={13} />{repo ? shortPath(repo) : t('bots.dlg.repoPick')}</button>
            {repo && <button type="button" className="icon-btn sm" aria-label={t('bots.st.repoRemove')} onClick={() => setField('repo', '')}><Icon.Close size={11} /></button>}
          </div>
          <small className="svc-mut">{t('bots.st.repoNote')}</small>
        </Row>
        {(dirtyPlain || dirtySealed || error) && (
          <div className="svc-set-save">
            {error && <span className="bad" role="alert">{error}</span>}
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => { setName(bot.name); setHandle(bot.handle); setDraft({}); setError(''); }}>{t('bots.st.revert')}</button>
            <button type="button" className="btn sm primary" disabled={!!busy || !!handleError || !name.trim()} onClick={save}>{t('common.save')}</button>
          </div>
        )}
      </section>

      <section className="svc-set">
        <div className="svc-set-h">{t('bots.st.permHead')}</div>
        <Row title={t('bots.st.permMode')} wide>
          <SlideGroup className="svc-choices four" variant="ring" role="radiogroup" aria-label={t('bots.st.permMode')} onKeyDown={radioFocusKeys}>
            {PERMISSIONS.map((p, i) => <Choice key={p.id} on={permSelected === p.id} label={p.label} sub={p.sub} tag={p.id === 'ask' ? t('bots.tf.recommended') : ''} tabIndex={tabPerm(i)} disabled={!!busy} onClick={() => pickPermission(p.id)} />)}
          </SlideGroup>
          <div className="svc-note sm"><Icon.Info size={13} /><span>{foreignNote()} {t('bots.st.ownerOnly')}</span></div>
        </Row>
        <Row title={t('bots.st.replyCheck')}>
          <label className="svc-form-line"><Toggle checked={s.replyConfirm !== false} label={t('bots.st.replyCheckLabel')} disabled={!!busy} onChange={setReplyConfirm} />
            <span className="svc-mut">{t('bots.st.replyCheckNote')}</span></label>
        </Row>
        <Row title={t('bots.st.who')} wide>
          <div className="svc-who-line">
            <SlideGroup className="svc-choices three" variant="ring" role="radiogroup" aria-label={t('bots.st.who')} onKeyDown={radioFocusKeys}>
              {WHO.map((w, i) => <Choice key={w.id} on={whoSelected === w.id} label={w.label} sub={w.id === 'room' ? (bot.places || []).map((p) => roomTitle(p.roomId)).join('·') || t('bots.st.noPlaces') : w.sub} tag={w.id === 'me' ? t('bots.st.default') : ''}
                tabIndex={tabWho(i)} disabled={whoDisabled(w)} onClick={() => pickWho(w.id)} />)}
            </SlideGroup>
            <button type="button" className="icon-btn" aria-label={t('bots.st.whoMenu')} onClick={(e) => setWhoMenu(e.currentTarget)}><Icon.More size={15} /></button>
            {whoMenu && <Menu anchor={whoMenu} align="right" onClose={() => setWhoMenu(null)} width={170}><MenuItem onClick={() => { setWhoMenu(null); setWho('me'); }}>{t('bots.setup.action.keepMe')}</MenuItem></Menu>}
          </div>
          {whoSelected === 'list' && (
            <div className="svc-people">
              {[...everyone].map(([id, n]) => (
                <label key={id} className="svc-person"><PickBox state={list.includes(id)} />
                  <input type="checkbox" className="sr-only" checked={list.includes(id)} disabled={!!busy || (list.length === 1 && list.includes(id))} onChange={() => { const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id]; if (next.length) setWho('list', next); }} />{n}</label>
              ))}
            </div>
          )}
          {bot.whoCanAsk !== 'me' && (
            <div className="svc-reach">
              <b><Icon.Info size={13} />{t(bot.whoCanAsk === 'room' ? 'bots.st.reachRoom' : 'bots.st.reachList', { n: reach })}</b>
              <p>{t('bots.svcChat.reachBody')}</p>
              {(people || []).map((p) => (
                <p key={p.roomId} className="svc-reach-names"><SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} />
                  {bot.whoCanAsk === 'room' ? t('bots.st.roomMembers', { n: p.members.length }) : `${p.members.filter((m) => list.includes(m.userId)).map((m) => m.name).join(', ') || t('bots.st.noneSelected')}`}</p>
              ))}
            </div>
          )}
          <small className="svc-mut">{t('bots.st.reachNote')}</small>
        </Row>
        {/* 둔 곳은 보기만(r3 결정 D6): 두기·빼기는 채널 머리의 서비스 봇 칩에서. 칩을 누르면 그 채널로 가요 */}
        <Row title={t('bots.st.placeRow')} sub={t('bots.st.placeSub')}>
          <div className="svc-set-line wrap">
            {(bot.places || []).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} onClick={onOpenRoom ? () => onOpenRoom(p.roomId) : null} />)}
            {!(bot.places || []).length && <span className="svc-mut">{t('bots.st.noPlaces')}</span>}
          </div>
        </Row>
      </section>

      <section className="svc-set">
        <div className="svc-set-h">{t('bots.st.autoHead')} <small>{t('bots.st.autoHint')}</small></div>
        <AutoRows bot={bot} svc={svc} onToast={onToast} Row={Row} />
      </section>

      <section className="svc-set">
        <div className="svc-set-h">{t('bots.st.macHead')}</div>
        <Row title={t('bots.st.maxRuns')} sub={t('bots.st.maxRunsSub')}>
          {maxRuns !== null && <Select size="sm" value={String(maxRuns)} aria-label={t('bots.st.maxRunsAria')} onChange={(v) => run('max', async () => { try { setMaxRuns(await window.room.svcBotsSetMaxRuns(Number(v))); } catch (e) { onToast(e.message, null, 'error'); } })}
            options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: t('bots.st.maxRunsOpt', { n, def: n === 2 }) }))} />}
        </Row>
      </section>

      <section className="svc-set">
        <div className="svc-set-h">{t('bots.st.logHead')} <small>{t('bots.st.logHint')}</small></div>
        <div className="svc-audit">
          {audit === null && <LoadingText text={t('common.loading')} />}
          {audit?.length === 0 && <small className="svc-mut">{t('bots.st.noLog')}</small>}
          {(audit || []).map((a) => (
            <div key={a.id} className="svc-audit-row">
              <span>{agoText(a.at)}</span>
              <b>{a.action === 'skip' && SKIP[a.detail] ? `${a.source === 'lookaround' ? KIND_LABEL.lookaround : a.source === 'upkeep' ? KIND_LABEL.upkeep : KIND_LABEL.schedule} · ${SKIP[a.detail]}` : AUDIT[a.action] || a.action}</b>
              <small>{[a.roomId ? roomTitle(a.roomId) : '', a.source && a.source !== 'ohabout' ? a.source : '', a.detail && !['hook_call', 'hook_reject'].includes(a.action) && !(a.action === 'skip' && SKIP[a.detail]) ? DETAIL[a.detail] ?? a.detail : ''].filter(Boolean).join(' · ')}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
