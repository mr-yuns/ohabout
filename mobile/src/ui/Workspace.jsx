// 대화 탭 큰 제목 아래의 워크스페이스 전환기: 지금 워크스페이스(타일 + 이름 + ▾) 단추, 누르면 목록 시트(체크 + 안 읽은 수).
// 회사 관리자는 첫 워크스페이스를 만들기 위해 전체 워크스페이스만 있는 상태에서도 이 단추를 엽니다.
import React, { useEffect, useState } from 'react';
import { Avatar, Busy, Field, Icon, Sheet, haptic } from './parts.jsx';
import { orderSpaces, spaceLabel, spaceUnread } from './workspace.js';
import './workspaceSheet.css';

/** 워크스페이스 표시: 전체 워크스페이스는 겹친 판 아이콘, 팀 워크스페이스는 이름 첫 글자(Mac SpaceTile 과 같음). */
export function SpaceTile({ space }) {
  return <span className={`ws-tile${space?.isDefault ? ' all' : ''}`} aria-hidden="true">{space?.isDefault ? <Icon.Layers size={14} /> : (space?.name || '?').trim().slice(0, 1)}</span>;
}

export function SpaceSwitch({ spaces, space, rooms, onSelect, canCreate = false, userId, api = null, onCreated = null }) {
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState('');
  const [project, setProject] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [memberIds, setMemberIds] = useState([]);
  const [error, setError] = useState('');
  const parentOptions = (spaces || []).filter((item) => !item.isDefault && item.canManage);
  // 새 워크스페이스의 처음 구성원: 회사 워크스페이스는 같은 회사 사람만(번호를 빼면 서버가 같은 회사만 줌), 여러 회사 프로젝트는 전체 워크스페이스의 모든 사람 가운데에서 고릅니다.
  const pickSpaceId = project ? ((spaces || []).find((item) => item.isDefault)?.id ?? null) : null;
  useEffect(() => {
    if (parentId && !parentOptions.some((item) => String(item.id) === parentId)) {
      setParentId('');
      setProject(false);
    }
  }, [parentId, spaces]);
  useEffect(() => {
    if (!creating || !api) { setCandidates([]); return undefined; }
    let alive = true;
    const timer = setTimeout(() => api('GET', `/api/users?q=${encodeURIComponent(memberQuery.trim())}&limit=30${pickSpaceId ? `&spaceId=${pickSpaceId}` : ''}`).then((result) => alive && setCandidates((result.users || []).filter((candidate) => candidate.id !== userId))).catch(() => alive && setCandidates([])), 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [creating, memberQuery, api, userId, pickSpaceId]);
  if (!space) return null;
  const pick = (s) => { haptic('select'); setOpen(false); onSelect(s.id); };
  const close = () => setOpen(false);
  const closeCreate = () => { setCreating(false); setError(''); };
  // [워크스페이스 만들기]: 목록 시트를 닫고 만들기 시트를 열어요(처음 상위는 지금 보는 팀 워크스페이스).
  const startCreate = () => { haptic('tap'); setOpen(false); if (!parentId && !space.isDefault && parentOptions.some((item) => item.id === space.id)) setParentId(String(space.id)); setCreating(true); };
  const spaceSub = (s) => (s.isDefault ? '모든 워크스페이스의 채널을 한 목록으로' : s.parentId ? `상위 워크스페이스 · ${(spaces || []).find((x) => x.id === s.parentId)?.name || ''}` : s.description || (s.memberCount ? `구성원 ${s.memberCount}명` : ''));
  const create = async () => {
    if (!api) return;
    if (!name.trim()) { haptic('bad'); setError('워크스페이스 이름을 입력해 주세요.'); return; }
    const parent = parentOptions.find((item) => String(item.id) === parentId);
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
      setError(e?.message || '워크스페이스를 만들지 못했어요.');
    }
  };
  return (
    <>
      <button type="button" className="ws-switch" aria-haspopup="dialog" aria-expanded={open} aria-label={`워크스페이스 바꾸기, 지금은 ${spaceLabel(space)}`} onClick={() => { haptic('tap'); setOpen(true); }}>
        <SpaceTile space={space} />
        <span className="ws-name">{spaceLabel(space)}</span>
        <Icon.Down size={14} />
      </button>
      <Sheet open={open} onClose={close} title="워크스페이스">
        <div className="ws-group">
          {orderSpaces(spaces).map((s) => {
            const n = spaceUnread(rooms, s);
            const on = s.id === space.id;
            return (
              <button key={s.id} type="button" className="sheet-item ws-item" role="radio" aria-checked={on} aria-label={`${spaceLabel(s)}${n ? `, 안 읽은 글 ${n}개` : ''}`} onClick={() => pick(s)}>
                <SpaceTile space={s} />
                <span className="ws-item-tx"><span className="ws-item-name">{spaceLabel(s)}</span>{spaceSub(s) ? <small>{spaceSub(s)}</small> : null}</span>
                {n > 0 ? <span className="ws-count" aria-hidden="true">{n > 99 ? '99+' : n}</span> : null}
                <span className="ws-mark" aria-hidden="true">{on ? <Icon.Check size={20} className="ws-check" /> : null}</span>
              </button>
            );
          })}
        </div>
        {canCreate && api ? <button type="button" className="ws-new" onClick={startCreate}><span className="ws-new-tile" aria-hidden="true"><Icon.Plus size={18} /></span><span>워크스페이스 만들기</span></button> : null}
      </Sheet>
      <Sheet open={creating} onClose={closeCreate} title="워크스페이스 만들기">
        <div className="ws-form" aria-label="워크스페이스 만들기">
          <Field label="워크스페이스 이름"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 나들이 팀" maxLength={30} /></Field>
          <Field label="설명(선택)"><textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="이 워크스페이스에서 하는 일" maxLength={200} rows={3} /></Field>
          <Field label="상위 워크스페이스">
            <select value={parentId} onChange={(event) => { setParentId(event.target.value); if (!event.target.value) setProject(false); }}>
              <option value="">없음</option>
              {parentOptions.map((item) => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
            </select>
          </Field>
          {parentId ? <label className="ws-project"><input type="checkbox" checked={project} onChange={(event) => setProject(event.target.checked)} /> 여러 회사가 참여하는 프로젝트</label> : null}
          <Field label="초기 구성원(선택)"><input type="search" value={memberQuery} onChange={(event) => setMemberQuery(event.target.value)} placeholder="이름이나 이메일로 검색" /></Field>
          {candidates.length ? <div className="ws-people">{candidates.map((candidate) => {
            const selected = memberIds.includes(candidate.id);
            return (
              <button key={candidate.id} type="button" role="checkbox" aria-checked={selected} className={`ws-person${selected ? ' on' : ''}`} onClick={() => setMemberIds((ids) => selected ? ids.filter((id) => id !== candidate.id) : [...ids, candidate.id])}>
                <Avatar id={candidate.id} name={candidate.name} tone={candidate.tone} photoV={candidate.photoV} size="md" />
                <span className="ws-item-tx"><span className="ws-item-name">{candidate.name}</span><small>{[candidate.title, candidate.email].filter(Boolean).join(' · ')}</small></span>
                <span className="ws-mark" aria-hidden="true">{selected ? <Icon.Check size={18} className="ws-check" /> : null}</span>
              </button>
            );
          })}</div> : null}
          {memberIds.length ? <p className="sheet-note">만든 뒤에 {memberIds.length}명을 함께 넣어요.</p> : null}
          {error ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
        </div>
        <div className="ws-foot"><Busy className="btn primary big" onClick={create}>만들기</Busy></div>
      </Sheet>
    </>
  );
}
