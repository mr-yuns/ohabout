// 대화 탭 큰 제목 아래의 워크스페이스 전환기: 지금 워크스페이스(타일 + 이름 + ▾) 단추, 누르면 목록 시트(체크 + 안 읽은 수).
// 회사 관리자는 첫 워크스페이스를 만들기 위해 전체 워크스페이스만 있는 상태에서도 이 단추를 엽니다.
import React, { useEffect, useState } from 'react';
import { Busy, Field, Icon, Sheet, haptic } from './parts.jsx';
import { orderSpaces, spaceLabel, spaceUnread } from './workspace.js';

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
  useEffect(() => {
    if (parentId && !parentOptions.some((item) => String(item.id) === parentId)) {
      setParentId('');
      setProject(false);
    }
  }, [parentId, spaces]);
  useEffect(() => {
    if (!creating || !api || !memberQuery.trim()) { setCandidates([]); return undefined; }
    let alive = true;
    const timer = setTimeout(() => api('GET', `/api/users?q=${encodeURIComponent(memberQuery.trim())}`).then((result) => alive && setCandidates((result.users || []).filter((candidate) => candidate.id !== userId))).catch(() => alive && setCandidates([])), 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [creating, memberQuery, api, userId]);
  if (!space) return null;
  const pick = (s) => { haptic('select'); setOpen(false); onSelect(s.id); };
  const close = () => { setOpen(false); setCreating(false); setError(''); };
  const create = async () => {
    if (!api || !name.trim()) return;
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
      setName(''); setDescription(''); setParentId(''); setProject(false); setCreating(false);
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
        {orderSpaces(spaces).map((s) => {
          const n = spaceUnread(rooms, s);
          const on = s.id === space.id;
          return (
            <div key={s.id} className="ws-item-wrap" style={{ paddingInlineStart: `${(s.treeDepth || 0) * 18}px` }}>
              <button type="button" className="sheet-item ws-item" role="radio" aria-checked={on} aria-label={`${spaceLabel(s)}${n ? `, 안 읽은 글 ${n}개` : ''}`} onClick={() => pick(s)}>
                <SpaceTile space={s} />
                <span className="ws-item-name">{spaceLabel(s)}</span>
                {n > 0 ? <span className="chat-chip-n" aria-hidden="true">{n > 99 ? '99+' : n}</span> : null}
                {on ? <Icon.Check size={20} className="ws-check" /> : null}
              </button>
              {canCreate && !s.isDefault && s.canManage ? <button type="button" className="ws-item-add" aria-label={`${spaceLabel(s)} 하위 워크스페이스 만들기`} onClick={() => { setOpen(false); setParentId(String(s.id)); setCreating(true); setOpen(true); }}><Icon.Plus size={16} /></button> : null}
            </div>
          );
        })}
        {canCreate && api ? (
          creating ? (
            <>
              <div className="form-card" aria-label="워크스페이스 만들기">
                <Field label="워크스페이스 이름"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 플랫폼팀" maxLength={30} /></Field>
                <Field label="설명(선택)"><input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={200} /></Field>
                {parentId ? <p className="sheet-note">상위 워크스페이스 · {parentOptions.find((item) => String(item.id) === parentId)?.name || '알 수 없음'}</p> : null}
                {parentId ? <label className="sheet-item"><input type="checkbox" checked={project} onChange={(event) => setProject(event.target.checked)} /> 여러 회사가 참여하는 프로젝트</label> : null}
                <Field label="초기 구성원(선택)"><input value={memberQuery} onChange={(event) => setMemberQuery(event.target.value)} placeholder="이름이나 이메일로 검색" /></Field>
                {candidates.length ? <div className="workspace-candidates">{candidates.map((candidate) => {
                  const selected = memberIds.includes(candidate.id);
                  return <button key={candidate.id} type="button" className={`sheet-item${selected ? ' selected' : ''}`} onClick={() => setMemberIds((ids) => selected ? ids.filter((id) => id !== candidate.id) : [...ids, candidate.id])}>{candidate.name}<small>{candidate.email}</small>{selected ? <Icon.Check size={18} /> : <Icon.Plus size={18} />}</button>;
                })}</div> : null}
                {memberIds.length ? <p className="sheet-note">초기 구성원 {memberIds.length}명을 공간 생성 후 추가합니다.</p> : null}
              </div>
              {error ? <p className="inline-error" role="alert">{error}</p> : null}
              <Busy className="sheet-item strong" disabled={!name.trim()} onClick={create}>만들기</Busy>
              <button type="button" className="sheet-item strong" onClick={() => { setCreating(false); setError(''); }}>취소</button>
            </>
          ) : <button type="button" className="sheet-item strong" onClick={() => setCreating(true)}><Icon.Plus size={18} /> 워크스페이스 만들기</button>
        ) : null}
      </Sheet>
    </>
  );
}
