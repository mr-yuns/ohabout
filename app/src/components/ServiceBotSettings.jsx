import React, { useEffect, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, Icon, LoadingText, Menu, MenuItem, PickBox, Select, Toggle, radioFocusKeys, radioTabs } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcRoomChip, putSvcPhoto, useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { cropPhoto, loadPhoto } from '../lib/profiles.js';
import { FOREIGN_NOTE, PERMISSIONS, WHO, agoText, handleProblem, shortPath } from '../lib/serviceBots.js';
import { AutoRows } from './ServiceBotAuto.jsx';

// 봇 자세히의 설정 탭(서비스 봇 설계안 7.3.4): 봇(이름·사진·핸들·목적·실행) · 권한(권한 방식·누가 부를 수 있나 + 닿는 범위) · 자동(둘러보기·기억 정리, PR 13) · 기록(감사) · 이 Mac(동시 실행 수).
// 이름·핸들·누가 부를 수 있나는 서버 평문, 목적·플랫폼·폴더·저장소·권한 방식은 주인 열쇠로 잠근 설정(svcBotSaveSettings, 판이 다르면 stale).
// 외부 사람(외부 허용 목록·목록 밖 요청)·Google 쓰기는 연결 탭의 공급자 카드에서 정해요(PR 8·12).

const AUDIT = {
  create: '만듦', edit: '설정 바꿈', delete: '지움', place: '둠', unplace: '뺌', mention: '멘션으로 부름', skip: '멈춰 있어 건너뜀', chat: '봇 대화', run_now: '지금 실행',
  run_start: '실행 시작', run_end: '실행 끝', approve: '승인', deny: '거절', hook_call: '웹훅 받음', hook_reject: '웹훅 거절', rotate: '비밀값 바꿈', retry: '다시 보냄',
  trigger_add: '트리거 만듦', trigger_edit: '트리거 바꿈', trigger_delete: '트리거 지움', schedule: '예약 실행', expired: '만료',
  look_around: '둘러보기', memory_upkeep: '기억 정리', memory_revert: '기억 정리 되돌림', suggest_asked: '제안 시킴', suggest_dismissed: '제안 넘김',
};
// 건너뛴 까닭(감사 skip 의 detail)
const SKIP = { paused: '멈춰 있어 건너뜀', missed: '주인 Mac이 꺼져 있어 놓친 회차', no_new: '새 실행이 없어 건너뜀', busy: '앞 회차가 아직 돌고 있어 건너뜀' };
const DETAIL = { on_time: '제때', caught_up: '놓친 회차를 한 번 따라잡음' };
const PERM_RANK = { ask: 0, acceptEdits: 1, auto: 2, bypass: 3 };
const WIDEN_TEXT = {
  auto: '권한 방식을 ‘나 대신 판단’으로 바꿀까요? 봇이 묻지 않고 하는 일이 생겨요.',
  bypass: '권한 방식을 ‘모든 권한’으로 바꿀까요? 파일 쓰기·명령을 묻지 않고 해요.',
};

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

export default function ServiceBotSettings({ bot, svc, roomTitle, onTab, onToast }) {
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
      onToast('저장했어요.');
    } catch (e) { setError(e.code === 'stale' ? '다른 Mac에서 먼저 바꿨어요. 다시 열어 확인해 주세요.' : e.message); if (e.code === 'stale') await svc.reloadBot(bot.id); }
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
        <Confirm title={widen.kind === 'perm' ? WIDEN_TEXT[widen.value] : `둔 곳의 구성원 ${roomReach}명이 이 봇을 부르게 할까요? 내 Mac에서 내 권한으로 일해요.`}
          confirmLabel="바꾸기" danger={widen.value === 'bypass'} onClose={() => setWiden(null)}
          onConfirm={async () => { const w = widen; setWiden(null); if (w.kind === 'perm') await setPermission(w.value); else await setWho(w.value); }} />
      )}
      <section className="svc-set">
        <div className="svc-set-h">봇</div>
        <Row title="이름과 사진" sub="다른 이름과 겹치면 사용할 수 없어요">
          <div className="svc-set-line">
            <SvcAvatar bot={bot} size={36} />
            <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="이름" />
            <button type="button" className="btn sm" onClick={() => file.current?.click()}>사진 바꾸기</button>
            {bot.photoV > 0 && <BusyButton className="btn sm text" busy={busy === 'photo'} busyText="빼는 중" onClick={dropPhoto}>사진 빼기</BusyButton>}
            <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          </div>
        </Row>
        <Row title="핸들" sub="영문 소문자·숫자·-, 서버 안에서 하나">
          <div className="svc-set-line">
            <input className="input mono" value={handle} maxLength={30} onChange={(e) => setHandle(e.target.value.toLowerCase())} aria-label="핸들" aria-invalid={!!handleError} />
            {handle.trim() !== bot.handle && <small className={handleError ? 'bad' : 'warn'}><Icon.Info size={12} />{handleError || '바꾸면 부르는 말이 바뀌어요.'}</small>}
          </div>
        </Row>
        <Row title="목적" sub="처음 만들 때 SOUL.md 에 들어가요. 그 뒤로는 기억 탭에서 SOUL.md 를 고쳐요" wide>
          <AutoTextarea className="input svc-textarea" min={48} max={160} value={purpose} onChange={(e) => setField('purpose', e.target.value)} aria-label="목적" />
        </Row>
        <Row title="실행" sub="꺼져 있으면 요청을 24시간 기다려요" wide>
          <div className="svc-set-run">
            <Select size="sm" value={platform} onChange={(v) => setField('platform', v)} aria-label="플랫폼" placeholder="플랫폼 선택"
              options={[...new Set([...(platforms || []), ...(platform ? [platform] : [])])].map((id) => ({ value: id, label: aiLabelOf(id) || id, icon: <AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={14} />, ...(platforms && !platforms.includes(id) ? { muted: true, hint: '이 Mac에서 연결되지 않음' } : {}) }))} />
            <span className="svc-room"><Icon.Laptop size={13} />{bot.thisMac === false ? '다른 Mac' : '이 Mac'}</span>
            <button type="button" className="svc-room as-btn" onClick={() => pick((v) => setField('folder', v))} title={folder || '봇이 읽을 폴더(선택)'}><Icon.Folder size={13} />{folder ? shortPath(folder) : '읽을 폴더 선택'}</button>
            {folder && <button type="button" className="icon-btn sm" aria-label="폴더 빼기" onClick={() => setField('folder', '')}><Icon.Close size={11} /></button>}
            <button type="button" className="svc-room as-btn" onClick={() => pick((v) => setField('repo', v))} title={repo || '코드 저장소(선택)'}><Icon.Branch size={13} />{repo ? shortPath(repo) : '코드 저장소 선택'}</button>
            {repo && <button type="button" className="icon-btn sm" aria-label="저장소 빼기" onClick={() => setField('repo', '')}><Icon.Close size={11} /></button>}
          </div>
          <small className="svc-mut">코드 저장소를 선택하면 실행마다 새 worktree 에서 고치고 커밋 → push → PR 까지 해요(주인 gh·glab 로그인).</small>
        </Row>
        {(dirtyPlain || dirtySealed || error) && (
          <div className="svc-set-save">
            {error && <span className="bad" role="alert">{error}</span>}
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => { setName(bot.name); setHandle(bot.handle); setDraft({}); setError(''); }}>되돌리기</button>
            <button type="button" className="btn sm primary" disabled={!!busy || !!handleError || !name.trim()} onClick={save}>저장</button>
          </div>
        )}
      </section>

      <section className="svc-set">
        <div className="svc-set-h">권한</div>
        <Row title="권한 방식" wide>
          <div className="svc-choices four" role="radiogroup" aria-label="권한 방식" onKeyDown={radioFocusKeys}>
            {PERMISSIONS.map((p, i) => <Choice key={p.id} on={permSelected === p.id} label={p.label} sub={p.sub} tag={p.id === 'ask' ? '권해요' : ''} tabIndex={tabPerm(i)} disabled={!!busy} onClick={() => pickPermission(p.id)} />)}
          </div>
          <div className="svc-note sm"><Icon.Info size={13} /><span>{FOREIGN_NOTE} 병합·force push 같은 일은 주인이 시킨 경우에만 해요.</span></div>
        </Row>
        <Row title="원본 답 확인">
          <label className="svc-form-line"><Toggle checked={s.replyConfirm !== false} label="남이 부른 답은 보내기 전에 내 확인" disabled={!!busy} onChange={setReplyConfirm} />
            <span className="svc-mut">남이 GitHub·GitLab·Jira·Slack 에서 부른 실행의 답을 원본에 보내기 전에 내가 봐요(봇의 기억·지시문이 섞여 나가지 않게). 연결 규칙은 규칙마다 정해요.</span></label>
        </Row>
        <Row title="누가 부를 수 있나" wide>
          <div className="svc-who-line">
            <div className="svc-choices three" role="radiogroup" aria-label="누가 부를 수 있나" onKeyDown={radioFocusKeys}>
              {WHO.map((w, i) => <Choice key={w.id} on={whoSelected === w.id} label={w.label} sub={w.id === 'room' ? (bot.places || []).map((p) => roomTitle(p.roomId)).join('·') || '아직 둔 곳이 없어요' : w.sub} tag={w.id === 'me' ? '기본' : ''}
                tabIndex={tabWho(i)} disabled={whoDisabled(w)} onClick={() => pickWho(w.id)} />)}
            </div>
            <button type="button" className="icon-btn" aria-label="누가 부를 수 있나 메뉴" onClick={(e) => setWhoMenu(e.currentTarget)}><Icon.More size={15} /></button>
            {whoMenu && <Menu anchor={whoMenu} align="right" onClose={() => setWhoMenu(null)} width={170}><MenuItem onClick={() => { setWhoMenu(null); setWho('me'); }}>나만 남기기</MenuItem></Menu>}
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
              <b><Icon.Info size={13} />{bot.whoCanAsk === 'room' ? `둔 곳의 구성원 ${reach}명이 부를 수 있어요` : `선택한 사람 ${reach}명이 부를 수 있어요`}</b>
              <p>이 사람들이 내 Mac에서 내 권한으로 일을 시킬 수 있어요. 내 PC를 쓰는 일은 내가 승인해요.</p>
              {(people || []).map((p) => (
                <p key={p.roomId} className="svc-reach-names"><SvcRoomChip id={p.roomId} title={roomTitle(p.roomId)} />
                  {bot.whoCanAsk === 'room' ? `${p.members.length}명 · 이 봇을 부르면 봇이 이 Mac에서 일해요` : `${p.members.filter((m) => list.includes(m.userId)).map((m) => m.name).join(', ') || '선택한 사람 없음'}`}</p>
              ))}
            </div>
          )}
          <small className="svc-mut">예약·웹훅은 이 목록과 상관없이 내 권한으로 돌아요.</small>
        </Row>
        <Row title="둔 곳" sub="채널·다이렉트 메시지마다 사람당 하나">
          <div className="svc-set-line wrap">
            {(bot.places || []).map((p) => <SvcRoomChip key={p.roomId} id={p.roomId} title={roomTitle(p.roomId)} />)}
            {!(bot.places || []).length && <span className="svc-mut">아직 둔 곳이 없어요</span>}
            <button type="button" className="link-btn" onClick={() => onTab('connections')}>연결 탭에서 두기·빼기 <Icon.Right size={11} /></button>
          </div>
        </Row>
      </section>

      <section className="svc-set">
        <div className="svc-set-h">자동 <small>주인 플랜 사용량을 써요</small></div>
        <AutoRows bot={bot} svc={svc} onToast={onToast} Row={Row} />
      </section>

      <section className="svc-set">
        <div className="svc-set-h">이 Mac</div>
        <Row title="동시 실행" sub="이 Mac에서 한 번에 도는 서비스 봇 실행 수(봇마다는 하나씩)">
          {maxRuns !== null && <Select size="sm" value={String(maxRuns)} aria-label="동시 실행 수" onChange={(v) => run('max', async () => { try { setMaxRuns(await window.room.svcBotsSetMaxRuns(Number(v))); } catch (e) { onToast(e.message, null, 'error'); } })}
            options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: `${n}개${n === 2 ? ' (기본)' : ''}` }))} />}
        </Row>
      </section>

      <section className="svc-set">
        <div className="svc-set-h">기록 <small>최근 50개 · 90일 동안 남아요 · 내용은 남기지 않아요</small></div>
        <div className="svc-audit">
          {audit === null && <LoadingText />}
          {audit?.length === 0 && <small className="svc-mut">기록이 없어요.</small>}
          {(audit || []).map((a) => (
            <div key={a.id} className="svc-audit-row">
              <span>{agoText(a.at)}</span>
              <b>{a.action === 'skip' && SKIP[a.detail] ? `${a.source === 'lookaround' ? '둘러보기' : a.source === 'upkeep' ? '기억 정리' : '예약'} · ${SKIP[a.detail]}` : AUDIT[a.action] || a.action}</b>
              <small>{[a.roomId ? roomTitle(a.roomId) : '', a.source && a.source !== 'ohabout' ? a.source : '', a.detail && !['hook_call', 'hook_reject'].includes(a.action) && !(a.action === 'skip' && SKIP[a.detail]) ? DETAIL[a.detail] ?? a.detail : ''].filter(Boolean).join(' · ')}</small>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
