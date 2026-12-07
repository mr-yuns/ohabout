import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, Modal, Seg, Select } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, dateText } from '../lib/format.js';
import { SERVICE_BOT, TEMPLATES, handleFrom, handleProblem, localZone, shortPath, triggerSummary } from '../lib/serviceBots.js';
import { josa, roomWord } from '../../core/roomTerms.mjs';
import { LOOK_DEFAULT, lookAroundSchedule, upkeepSchedule } from '../../core/serviceBotAuto.mjs';

// 서비스 봇 만들기 창(서비스 봇 설계안 7.4)과 채널·다이렉트 메시지 ⋯ › 서비스 봇 창(7.5).

/** 새 서비스 봇: 이름·핸들·한 문장 목적·실행만 묻고, 나머지는 만든 뒤 대화에서(결정 32). 템플릿의 트리거는 멈춘 채 만들어요. */
export function ServiceBotCreate({ svc, start = {}, onClose, onCreated, onToast }) {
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
      if (setupError) onToast('봇을 만들었어요. 초기 설정과 트리거를 확인해 주세요.', null, 'error');
      else onToast(template ? `‘${bot.name}’${josa(bot.name, '을/를')} 만들었어요. 템플릿의 트리거는 멈춘 채예요.` : `‘${bot.name}’${josa(bot.name, '을/를')} 만들었어요.`);
      const nextTab = rawTemplate ? 'connections' : 'chat';
      if (formRef.current) onCreated(bot, setupError ? 'settings' : nextTab);
    } catch (e) {
      if (svc.isCurrent() && formRef.current) setError(e.message);
    }
  });
  const pick = async (set) => { try { const p = await window.room.pickFolder(); if (p) set(p); } catch (e) { onToast(e.message, null, 'error'); } };
  const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ready) { e.preventDefault(); create(); } };
  return (
    <Modal title="새 서비스 봇" icon={<SvcGlyph size={18} />} size="lg" onClose={onClose} lockOutside={!!busy} lockEscape={!!busy}
      foot={<>
        <button type="button" className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy === 'create'} busyText="만드는 중" disabled={!ready || !!busy} onClick={create}>만들기 <kbd>⌘↵</kbd></BusyButton>
      </>}>
      <div ref={formRef} className="svc-create" onKeyDown={onKey}>
        <Seg value={mode} onChange={setMode} scratch aria-label="만들기 방식" options={[{ value: 'blank', label: '처음부터' }, { value: 'template', label: '템플릿에서' }]} />
        {mode === 'template' && (
          <div className="svc-tmpl-pick" role="radiogroup" aria-label="템플릿">
            {TEMPLATES.map((t) => (
              <button key={t.id} type="button" role="radio" aria-checked={tmpl === t.id} className={`svc-tmpl sm${tmpl === t.id ? ' on' : ''}`} onClick={() => setTmpl(t.id)}>
                <span className="svc-tmpl-icon" aria-hidden="true"><SvcGlyph kind={t.icon} size={14} /></span>
                <b>{t.name}</b>
                <span className="svc-chip"><Icon.Pause size={10} />{t.chip}</span>
              </button>
            ))}
          </div>
        )}
        <div className="svc-create-id">
          <SvcAvatar bot={{ id: 0, name: name || '봇' }} size={64} photo="" />
          <div className="svc-create-fields">
            <label className="svc-lab" htmlFor="svc-name">이름</label>
            <input id="svc-name" className="input" value={name} maxLength={40} autoFocus placeholder="예: CI 지킴이" onChange={(e) => { setName(e.target.value); if (!handleTouched) setHandle(handleFrom(e.target.value)); }} />
            <label className="svc-lab" htmlFor="svc-handle">핸들 <small>다른 곳(웹훅·나중의 GitHub·Slack)에서 부르는 영문 이름이에요</small></label>
            <div className="svc-handle-line">
              <span className="svc-at">@</span>
              <input id="svc-handle" className="input mono" value={handle} maxLength={30} placeholder="ci-guard" onChange={(e) => { setHandleTouched(true); setHandle(e.target.value.toLowerCase()); }} aria-invalid={!!hErr} />
              {h && <small className={hErr ? 'bad' : 'ok'}>{hErr || <><Icon.Check size={12} />형식이 맞아요 · 겹치면 만들 때 알려요</>}</small>}
            </div>
          </div>
        </div>
        <label className="svc-lab" htmlFor="svc-purpose">한 문장 목적 <small>선택 · SOUL.md에 들어가요</small></label>
        <input id="svc-purpose" className="input" value={purpose} maxLength={300} placeholder="예: CI가 깨지면 원인을 찾아 알려 줘요" onChange={(e) => setPurpose(e.target.value)} />
        <div className="svc-lab">실행 <small>연결된 플랫폼 · 실행 Mac · 봇 폴더 · 코드 저장소(선택)</small></div>
        <div className={`svc-run-box${needPlatform ? ' need' : ''}`}>
          {platforms === null && <LoadingText text="플랫폼을 확인하는 중" />}
          {rawTemplate && <span className="svc-mut">그대로 알림은 에이전트 연결 없이 웹훅 내용을 전달해요.</span>}
          {!rawTemplate && platforms && !platforms.length && <span className="bad"><Icon.Info size={12} />이 Mac에 연결된 에이전트 플랫폼이 없어요. 설정 › 에이전트에서 먼저 연결해 주세요.</span>}
          {platforms?.length > 0 && (
            <Select size="sm" value={platform} onChange={setPlatform} aria-label="플랫폼" placeholder="플랫폼 선택"
              options={platforms.map((id) => ({ value: id, label: aiLabelOf(id) || id, icon: <AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={14} /> }))} />
          )}
          <span className="svc-room"><Icon.Laptop size={13} />이 Mac{device.name ? `(${device.name})` : ''}</span>
          <span className="svc-room" title={folder || '봇 폴더'}><Icon.Folder size={13} />{folder ? shortPath(folder) : '봇 폴더(자동)'}</span>
          {repo && <span className="svc-room" title={repo}><Icon.Branch size={13} />{shortPath(repo)}</span>}
          <span className="grow" />
          <button type="button" className="btn sm" onClick={() => setMore(!more)}>{more ? '접기' : '바꾸기'}</button>
        </div>
        {more && (
          <div className="svc-run-more">
            <button type="button" className="btn sm" onClick={() => pick(setFolder)}><Icon.Folder size={12} />봇이 읽을 폴더{folder ? ' 바꾸기' : ' 선택'}</button>
            {folder && <button type="button" className="btn sm text" onClick={() => setFolder('')}>빼기</button>}
            <button type="button" className="btn sm" onClick={() => pick(setRepo)}><Icon.Branch size={12} />코드 저장소{repo ? ' 바꾸기' : ' 선택'}</button>
            {repo && <button type="button" className="btn sm text" onClick={() => setRepo('')}>빼기</button>}
            <small className="svc-mut">코드 저장소가 있으면 실행마다 새 worktree 에서 고치고 PR까지 해요. 실행 Mac은 지금 이 Mac이에요.</small>
          </div>
        )}
        {needPlatform && <p className="bad svc-small"><Icon.Info size={12} />봇이 쓸 플랫폼을 선택해 주세요.</p>}
        <p className="svc-create-note"><Icon.ServiceBot size={14} />{rawTemplate ? <span>만든 뒤 연결 탭에서 채널에 두세요. 트리거 탭에서 결과를 올릴 채널을 선택하고 웹훅을 켜면 돼요.</span> : <span>연결·트리거·둘 곳은 만든 뒤 대화에서 봇이 물어요. 처음엔 <b>나만</b> 부를 수 있고 <b>매번 묻기</b>로 시작해요.</span>}</p>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 방 목록의 트리거 요약 한 줄: "예약 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션" */
export { triggerSummary }; // 폰 방 정보·봇 자세히도 같은 글을 써서 lib/serviceBots.js 로 옮김

/** 채널·다이렉트 메시지 ⋯ › 서비스 봇(설계안 7.5): 내 봇 두기·바꾸기·빼기, 다른 사람의 봇 빼기(주인에게 알림) */
export function ServiceBotsRoom({ room, user, svc, onClose, onOpenScreen, onToast }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState('');
  const [menu, setMenu] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [busy, run] = useBusy();
  const word = roomWord(room, '');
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
    try { await window.room.api('DELETE', `/api/rooms/${room.id}/svc-bots/${b.id}`); await load(); void svc.reload(); if (!b.mine) onToast(`‘${b.name}’${josa(b.name, '을/를')} 뺐어요. ${b.ownerName || '주인'}님에게 알림이 갔어요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <Modal title={`이 ${word}의 서비스 봇`} desc={`${room.title} · ${SERVICE_BOT} ${data ? data.bots.length : 0}개`} icon={<SvcGlyph size={18} />} onClose={onClose}
      foot={<button type="button" className="btn primary" onClick={onClose}>닫기</button>}>
      <div className="svc-roomwin">
        {error && <p role="alert" className="hint warn">{error}</p>}
        {!data && !error && <LoadingText />}
        {data && (
          <>
            <div className="svc-rw-h"><b>내 봇</b><small>이 {word}에 하나까지</small></div>
            {mine ? (
              <div className="svc-rw-card">
                <SvcAvatar bot={mine} size={36} />
                <div className="svc-rw-t"><b>{mine.name}</b><small>{[mine.placedAt ? `${dateText(mine.placedAt)}에 둠` : '', triggerSummary(mine.triggers)].filter(Boolean).join(' · ')}</small></div>
                {myBots.length > 0 && <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} disabled={!!busy} onClick={(e) => setMenu(e.currentTarget)}>바꾸기 <Icon.Down size={11} /></button>}
                <button type="button" className="btn sm" disabled={!!busy} onClick={() => remove(mine)}>빼기</button>
                {menu && <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={220} label="바꿀 봇">{myBots.map((b) => <MenuItem key={b.id} icon={<SvcAvatar bot={b} size={18} />} onClick={() => { setMenu(null); place(b.id); }}>{b.name}</MenuItem>)}</Menu>}
              </div>
            ) : (svc.bots || []).length ? (
              <div className="svc-rw-card empty">
                <Select size="sm" value={pick} onChange={setPick} placeholder="내 서비스 봇 선택" aria-label="둘 봇" options={(svc.bots || []).map((b) => ({ value: String(b.id), label: b.name }))} />
                <button type="button" className="btn sm primary" disabled={!pick || !!busy} onClick={() => place(Number(pick))}>두기</button>
                <small className="svc-mut">두면 {word}에 안내 줄이 남아요{room.dm ? '(다이렉트 메시지는 동의 없이 둬요)' : ''}.</small>
              </div>
            ) : (
              <div className="svc-rw-card empty"><small className="svc-mut">아직 서비스 봇이 없어요.</small><button type="button" className="btn sm" onClick={onOpenScreen}>서비스 봇 만들기</button></div>
            )}
            <div className="svc-rw-h"><b>다른 사람의 봇</b>{others.length > 0 && <span className="svc-n">{others.length}</span>}</div>
            {!others.length && <small className="svc-mut svc-pad">다른 사람이 둔 서비스 봇이 없어요.</small>}
            {others.map((b) => (
              <div key={b.id} className="svc-rw-row">
                <SvcAvatar bot={b} size={32} />
                <div className="svc-rw-t"><b>{b.name} <span className="svc-owner">{b.ownerName}님</span></b><small>트리거: {triggerSummary(b.triggers)}{b.canAsk ? '' : ' · 나는 부를 수 없어요'}</small></div>
                <button type="button" className="btn sm" disabled={!!busy} onClick={() => setRemoving(b)}>빼기</button>
              </div>
            ))}
            <p className="svc-mut svc-rw-note">구성원은 누구나 남의 봇을 뺄 수 있어요. 빼면 주인에게 알림이 가고 {word}에 안내 줄이 남아요.</p>
            <button type="button" className="link-btn" onClick={onOpenScreen}><Icon.ServiceBot size={14} />서비스 봇 화면 열기 <Icon.Right size={11} /></button>
          </>
        )}
      </div>
      {removing && <Confirm title={`‘${removing.name}’${josa(removing.name, '을/를')} 뺄까요? ${removing.ownerName || '주인'}님에게 알림이 가요.`} confirmLabel="빼기" danger onClose={() => setRemoving(null)} onConfirm={async () => { await remove(removing); setRemoving(null); }} />}
    </Modal>
  );
}
