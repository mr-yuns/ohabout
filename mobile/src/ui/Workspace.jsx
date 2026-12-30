// 홈 큰 제목 아래의 워크스페이스 전환기: 지금 워크스페이스(이름 + ▾) 한 줄, 누르면 목록 시트(체크).
// 첫 워크스페이스를 만들 수 있게, 전체 워크스페이스만 있는 상태에서도 만들 수 있는 사람에게는 이 단추가 보입니다.
import React, { useEffect, useState } from 'react';
import { Avatar, Busy, ErrorLine, Field, Icon, LoadingLine, NewDot, Sheet, SheetFooter, errorText, haptic } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { useReread } from '@app/lib/useReread.js';
import { keepPeople } from '@app/lib/profiles.js';
import { canCreateTop, newSpaceParents, opensToAll } from '@app/lib/spaceMenu.js';
import { orderSpaces, spaceLabel, spaceUnread } from './workspace.js';
import './workspaceSheet.css';

/** 워크스페이스 표시: 전체 워크스페이스는 겹친 판 아이콘, 팀 워크스페이스는 이름 첫 글자(Mac SpaceTile 과 같음). */
export function SpaceTile({ space }) {
  return <span className={`ws-tile${space?.isDefault ? ' all' : ''}`} aria-hidden="true">{space?.isDefault ? <Icon.Layers size={14} /> : (space?.name || '?').trim().slice(0, 1)}</span>;
}

// 단추는 홈 큰 제목 아래 한 줄(이름 ▾, B2: 워크스페이스 고르개는 홈 한 곳)
export function SpaceSwitch({ spaces, space, rooms, onSelect, canCreate = false, user = null, api = null, onCreated = null }) {
  const { t } = useT();
  const userId = user?.id, top = canCreateTop(user);
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState('');
  const [project, setProject] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [candidates, setCandidates] = useState(null); // null: 찾는 중
  const [findFailed, setFindFailed] = useState('');
  const findAgain = useReread();
  const [memberIds, setMemberIds] = useState([]);
  const [error, setError] = useState('');
  const parentOptions = newSpaceParents(spaces, user);
  const parent = parentOptions.find((item) => String(item.id) === parentId);
  // 새 워크스페이스의 처음 구성원: 회사 워크스페이스는 같은 회사 사람만(번호를 빼면 서버가 같은 회사만 줌), 회사 것이 아니면 전체 워크스페이스의 모든 사람 가운데에서 고릅니다.
  const pickSpaceId = opensToAll(user, parent, project) ? ((spaces || []).find((item) => item.isDefault)?.id ?? null) : null;
  useEffect(() => {
    if (parentId && !parentOptions.some((item) => String(item.id) === parentId)) {
      setParentId(top ? '' : String(parentOptions[0]?.id ?? '')); // 맨 위에 만들 수 없으면 남은 첫 상위로
      setProject(false);
    }
  }, [parentId, spaces]);
  useEffect(() => {
    if (!creating || !api) { setCandidates(null); return undefined; }
    let alive = true;
    if (!findAgain.again.current) setFindFailed(''); // 다시 찾는 동안 실패 줄을 그대로 둬요
    const timer = setTimeout(() => api('GET', `/api/users?q=${encodeURIComponent(memberQuery.trim())}&limit=30${pickSpaceId ? `&spaceId=${pickSpaceId}` : ''}`).then(keepPeople).then((result) => { if (alive) { setFindFailed(''); setCandidates((result.users || []).filter((candidate) => candidate.id !== userId)); } }).catch((e) => { if (alive) { setCandidates([]); setFindFailed(errorText(e, t('nav.people.loadFailed'))); } }).finally(() => { if (alive) findAgain.done(); }), 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [creating, memberQuery, api, userId, pickSpaceId, findAgain]);
  if (!space) return null;
  const pick = (s) => { haptic('select'); setOpen(false); onSelect(s.id); };
  const close = () => setOpen(false);
  const closeCreate = () => { setCreating(false); setError(''); };
  // [워크스페이스 만들기]: 목록 시트를 닫고 만들기 시트를 열어요(처음 상위는 지금 보는 팀 워크스페이스).
  const startCreate = () => { haptic('tap'); setOpen(false); if (!parentId) { const first = parentOptions.find((item) => item.id === space.id) || (top ? null : parentOptions[0]); if (first) setParentId(String(first.id)); } setCreating(true); };
  // 줄 아래 작은 글은 하위 워크스페이스의 상위 이름만(B9: 첫 줄 설명·설명·인원 수 줄은 뺐어요)
  const spaceSub = (s) => (s.parentId ? t('space.dlg.parent', { name: (spaces || []).find((x) => x.id === s.parentId)?.name || '' }) : '');
  const create = async () => {
    if (!api) return;
    if (!name.trim()) { haptic('bad'); setError(t('mobile.workspace.nameRequired')); return; }
    setError('');
    try {
      const { space: created } = await api('POST', '/api/spaces', {
        name: name.trim(), description: description.trim(),
        ...(parent ? { parentId: parent.id } : {}),
        project: !!parent && project,
      });
      const failures = [];
      for (const userId of memberIds) {
        try { await api('POST', `/api/spaces/${created.id}/members`, { userId }); }
        catch (cause) { failures.push(cause.message || String(userId)); }
      }
      setName(''); setDescription(''); setParentId(''); setProject(false); setCreating(false); setOpen(false);
      setMemberQuery(''); setCandidates([]); setMemberIds([]);
      await onCreated?.(created, failures);
      if (created?.id) pick(created);
    } catch (e) {
      setError(e?.message || t('mobile.workspace.createFailed'));
    }
  };
  return (
    <>
      <button type="button" className="big-sub-btn" aria-haspopup="dialog" aria-expanded={open} aria-label={t('nav.space.switchLabel', { name: spaceLabel(space) })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span className="ws-name">{spaceLabel(space)}</span>
        <Icon.Down size={14} />
      </button>
      <Sheet open={open} onClose={close} title={t('room.dlg.workspace')}>
        <div className="ws-group">
          {orderSpaces(spaces).map((s) => {
            const n = spaceUnread(rooms, s);
            const on = s.id === space.id;
            return (
              <button key={s.id} type="button" className="sheet-item ws-item" role="radio" aria-checked={on} aria-label={n ? t('mobile.workspace.itemUnread', { name: spaceLabel(s), n }) : spaceLabel(s)} onClick={() => pick(s)}>
                <SpaceTile space={s} />
                <span className="ws-item-tx"><span className="ws-item-name">{spaceLabel(s)}</span>{spaceSub(s) ? <small>{spaceSub(s)}</small> : null}</span>
                {/* 안 읽은 것이 있으면 작은 점 하나(수는 없음, 소유자 결정). 수는 화면 읽기 이름에만 */}
                {n > 0 ? <NewDot className="ws-dot" /> : null}
                <span className="ws-mark" aria-hidden="true">{on ? <Icon.Check size={20} className="ws-check" /> : null}</span>
              </button>
            );
          })}
        </div>
        {canCreate && api ? <button type="button" className="ws-new" onClick={startCreate}><span className="ws-new-tile" aria-hidden="true"><Icon.Plus size={18} /></span><span>{t('nav.space.create')}</span></button> : null}
      </Sheet>
      <Sheet open={creating} onClose={closeCreate} title={t('nav.space.create')}>
        <div className="ws-form" aria-label={t('nav.space.create')}>
          <Field label={t('space.field.name')}><input value={name} onChange={(event) => setName(event.target.value)} placeholder={t('mobile.workspace.namePh')} maxLength={30} /></Field>
          <Field label={<>{t('space.dlg.descLabel')} <small>{t('ui.optional')}</small></>}><textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t('mobile.workspace.descPh')} maxLength={200} rows={3} /></Field>
          <Field label={t('mobile.workspace.parent')}>
            <select value={parentId} onChange={(event) => { setParentId(event.target.value); if (!event.target.value) setProject(false); }}>
              {top ? <option value="">{t('mobile.workspace.none')}</option> : null}
              {parentOptions.map((item) => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
            </select>
          </Field>
          {parentId && user?.orgAdmin ? <label className="ws-project"><input type="checkbox" checked={project} onChange={(event) => setProject(event.target.checked)} /> {t('mobile.workspace.project')}</label> : null}
          <div className="field"><span className="field-label">{t('space.dlg.initialMembers')} <small>{t('ui.optional')}</small></span><SearchField value={memberQuery} onChange={setMemberQuery} label={t('room.dlg.searchPh')} /></div>
          {!candidates ? <p className="sheet-note"><LoadingLine active text={t('common.loading')} /></p>
            : findFailed ? <ErrorLine text={findFailed} onRetry={findAgain.reread} />
              : candidates.length ? <div className="ws-people">{candidates.map((candidate) => {
            const selected = memberIds.includes(candidate.id);
            return (
              <button key={candidate.id} type="button" role="checkbox" aria-checked={selected} className={`ws-person${selected ? ' on' : ''}`} onClick={() => setMemberIds((ids) => selected ? ids.filter((id) => id !== candidate.id) : [...ids, candidate.id])}>
                <Avatar id={candidate.id} name={candidate.name} tone={candidate.tone} photoV={candidate.photoV} size="md" />
                <span className="ws-item-tx"><span className="ws-item-name">{candidate.name}</span>{candidate.title || candidate.email ? <small>{[candidate.title, candidate.email].filter(Boolean).join(' · ')}</small> : null}</span>
                <span className="ws-mark" aria-hidden="true">{selected ? <Icon.Check size={18} className="ws-check" /> : null}</span>
              </button>
            );
          })}</div> : <p className="sheet-note">{memberQuery.trim() ? t('nav.people.noMatch', { q: memberQuery.trim() }) : t('nav.people.none')}</p>}
          {error ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
        </div>
        <SheetFooter><Busy className="btn primary lg wide" onClick={create}>{t('space.dlg.create')}</Busy></SheetFooter>
      </Sheet>
    </>
  );
}
