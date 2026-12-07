import React, { useEffect, useRef, useState } from 'react';
import { Avatar, BusyButton, Confirm, Field, Icon, LoadingText, Modal } from '../ui.jsx';
import { UserSearch } from './RoomDialogs.jsx';
import { sentenceLines } from '../lib/lines.js';
import { canSaveSpace, changeSpaceField, receiveSpaceEdits, resolveSpaceField, saveSpaceSettings, spaceEdit, spaceFieldLabels } from '../lib/spaceSave.js';
import { defaultStageList, spaceStages, stagesProblem } from '../lib/stages.js';
import StageEditor from '../components/StageEditor.jsx';

const api = (...args) => window.room.api(...args);

// 공간 만들기(서버 관리자). 만든 사람이 첫 공간 관리자가 됩니다.
export function NewSpaceDialog({ onClose, onCreated, spaces = [], parentId = null, user = null }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [project, setProject] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const parent = parentId ? spaces.find((s) => s.id === parentId) : null;
  const memberIds = selectedMembers.map(({ id }) => id);
  async function submit() {
    if (running.current || !name.trim()) return;
    if (parentId && !parent?.canManage) { setError('상위 워크스페이스를 관리할 권한이 없어요.'); return; }
    running.current = true;
    setBusy(true);
    setError('');
    try {
      const { space } = await api('POST', '/api/spaces', {
        name: name.trim(),
        description: description.trim(),
        ...(parent ? { parentId: parent.id } : {}),
        project: !!parent && project,
      });
      await onCreated(space, memberIds);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    } finally {
      running.current = false;
    }
  }
  return (
    <Modal lockOutside lockEscape={!!(name.trim() || description.trim())} title={parent ? `‘${parent.name}’ 하위 워크스페이스` : '새 워크스페이스'} size="sm" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="만드는 중" disabled={!name.trim()} onClick={submit}>만들기</BusyButton>
      </>
    )}>
      <Field label="워크스페이스 이름" htmlFor="space-name">
        <input id="space-name" className="input" autoFocus value={name} maxLength={30} placeholder="예: 플랫폼팀" onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
      </Field>
      <Field label="설명" htmlFor="space-desc" optional>
        <input id="space-desc" className="input" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {parent && <p className="hint">상위 워크스페이스 · {parent.name}</p>}
      {parent && <label className="check-line"><input type="checkbox" checked={project} onChange={(e) => setProject(e.target.checked)} /> 여러 회사가 참여하는 프로젝트 워크스페이스</label>}
      {/* 선택 칸 표기는 모든 창에서 Field optional(라벨 옆 "(선택)") 하나로 */}
      <Field label="초기 구성원" optional>
        <UserSearch exclude={[user?.id, ...memberIds].filter(Boolean)} spaceId={parent && project ? spaces.find((s) => s.isDefault)?.id : undefined} autoFocus={false} placeholder="이름이나 이메일로 검색해서 추가" renderAction={(person) => <button type="button" className="btn sm" onClick={() => setSelectedMembers((rows) => rows.some((row) => row.id === person.id) ? rows : [...rows, person])}>추가</button>} />
        {selectedMembers.map((person) => <button key={person.id} type="button" className="btn sm" aria-label={`${person.name} 구성원 빼기`} onClick={() => setSelectedMembers((rows) => rows.filter((row) => row.id !== person.id))}>{person.name} <Icon.Close size={12} /></button>)}
      </Field>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

// 공간 설정·구성원 관리. 공간 관리자(와 서버 관리자)는 이름·설명을 고치고 구성원을 넣고 빼고 공간 관리자를 지정합니다.
// 그 밖의 구성원에게는 구성원 목록과 "공간 나가기"만 보입니다. 전체 공간은 보기만 합니다.
export function SpaceSettingsDialog({ space, user, online, fresh, onClose, onToast, onChanged, onLeaving, onLeaveFailed, onLeft }) {
  const [members, setMembers] = useState(null);
  const [memberError, setMemberError] = useState('');
  const memberRead = useRef(0);
  const [edits, setEdits] = useState({});
  const [serverCopy, setServerCopy] = useState(null);
  const latest = serverCopy?.previous === space ? serverCopy.current : space;
  useEffect(() => { setEdits(prev => receiveSpaceEdits(prev, latest)); }, [latest]);
  const mayEditInfo = latest.canManage && space.canManage;
  const mayEditStages = latest.canStages && space.canStages;
  const { values, patch, conflicts } = spaceEdit({ ...latest, canManage: mayEditInfo, canStages: mayEditStages }, edits);
  const { name, description, defaultStages: stages } = values;
  const changeField = (field, value) => setEdits(prev => changeSpaceField(prev, latest, field, value));
  const [adding, setAdding] = useState(!!fresh);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // 확인 창: { type: 'leave' | 'remove' | 'delete' | 'deleteRooms', ... }
  const manage = space.canManage;
  const settings = manage || space.canStages; // 이 공간의 설정(이름·설명, 새 방의 기본 진행 단계) 가운데 하나라도 고칠 수 있음
  const stagesDirty = Object.hasOwn(patch, 'defaultStages');
  const stagesError = stagesProblem(stages);
  // 쓸 수 있는 공간 관리자 수. 사용이 중지된 계정은 세지 않습니다(서버도 같게 셉니다).
  const admins = (members || []).filter((m) => m.spaceAdmin && !m.disabled).length;
  const lastAdmin = admins === 1 && members?.some(m => m.id === user.id && m.spaceAdmin && !m.disabled);
  // 구성원이 없는 방(혼자 쓰던 사람이 공간에서 빠져 보관된 방). 만든 사람과 서버 관리자에게만 옵니다.
  const [orphans, setOrphans] = useState([]);
  const loadOrphans = () => api('GET', `/api/spaces/${space.id}/orphan-rooms`).then((r) => setOrphans(r.rooms)).catch(() => {});
  useEffect(() => { loadOrphans(); }, [space.id, space.memberCount]);
  async function reopen(r) {
    setError('');
    try {
      await api('POST', `/api/rooms/${r.id}/reopen`, {});
      onToast?.(`‘${r.title}’ 채널을 다시 열었어요. 채널 목록에서 볼 수 있어요.`);
      await loadOrphans();
      onChanged?.();
    } catch (e) {
      setError(e.message);
    }
  }

  async function load() {
    const read = ++memberRead.current;
    setMemberError('');
    try {
      const r = await api('GET', `/api/spaces/${space.id}/members`);
      if (read === memberRead.current) setMembers(r.members);
    } catch (e) {
      if (read === memberRead.current) setMemberError(e.message);
    }
  }
  // 다른 창에서 관리자만 바뀌어도 구성원 수는 같습니다. 새 워크스페이스 목록을 받으면 역할도 확인합니다.
  useEffect(() => { load(); return () => { memberRead.current++; }; }, [space]);
  const removeTarget = ask?.type === 'remove' && members?.find(m => m.id === ask.m.id);
  const canRemoveTarget = manage && removeTarget && (!removeTarget.spaceAdmin || removeTarget.disabled || admins > 1);
  useEffect(() => {
    if ((ask?.type === 'remove' && !canRemoveTarget) || (ask?.type === 'leave' && lastAdmin)) setAsk(null);
  }, [ask, canRemoveTarget, lastAdmin]);

  async function run(fn) {
    const read = memberRead.current;
    setError('');
    try {
      const r = await fn();
      if (r?.members && read === memberRead.current) {
        memberRead.current++;
        setMembers(r.members);
        setMemberError('');
      }
      onChanged?.();
      return r;
    } catch (e) {
      setError(e.message);
      return null;
    }
  }
  const dirty = Object.hasOwn(patch, 'name') || Object.hasOwn(patch, 'description');
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  useEffect(() => () => { saveLock.current = false; }, []);
  const canSave = !conflicts.length && canSaveSpace({ manage: mayEditInfo, canStages: mayEditStages, infoDirty: dirty, nameEmpty: !name.trim(), stagesDirty, stagesError, saving });
  async function saveAll() {
    if (!canSave || saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setError('');
    try {
      await saveSpaceSettings(space, patch, api, () => saveLock.current);
      if (!saveLock.current) return;
      onChanged?.();
      onToast?.('워크스페이스 정보를 수정했어요.');
      onClose();
    } catch (e) {
      if (!saveLock.current) return;
      if (e.detail?.space) {
        setServerCopy({ previous: space, current: e.detail.space });
        if (e.detail.saved?.length) setEdits(prev => Object.fromEntries(Object.entries(prev).filter(([field]) => !e.detail.saved.includes(field))));
      }
      if (e.detail || e.code === 'not_space_admin' || e.code === 'no_space') onChanged?.();
      if (e.code !== 'space_settings_changed' || e.detail?.saved?.length) setError(e.message);
    } finally { saveLock.current = false; setSaving(false); }
  }
  const add = u => run(() => api('POST', `/api/spaces/${space.id}/members`, {userId: u.id}));
  const setAdmin = (m, on) => run(() => api('PATCH', `/api/spaces/${space.id}/members/${m.id}`, { isAdmin: on }));

  async function confirmAsk() {
    const a = ask;
    setError('');
    try {
      if (a.type === 'remove') {
        await api('DELETE', `/api/spaces/${space.id}/members/${a.m.id}`);
        setAsk(null);
        await load();
        onChanged?.();
      } else if (a.type === 'leave') {
        onLeaving?.();
        await api('DELETE', `/api/spaces/${space.id}/members/${user.id}`);
        setAsk(null);
        onToast?.(`‘${space.name}’ 워크스페이스에서 나갔어요.`);
        await onLeft?.();
      } else {
        // 방이 남아 있으면 서버가 한 번 더 확인을 받습니다.
        onLeaving?.();
        await api('POST', `/api/spaces/${space.id}/delete`, { confirm: a.type === 'deleteRooms' });
        setAsk(null);
        onToast?.(`‘${space.name}’ 워크스페이스를 삭제했어요. 설정 › 사용자 관리에서 되살릴 수 있어요.`);
        await onLeft?.();
      }
    } catch (e) {
      // 나가기·지우기가 실패했으면 "방금 내가 나갔음" 표시를 되돌립니다(나중에 실제로 빠졌을 때 안내가 나오게).
      if (a.type !== 'remove') onLeaveFailed?.();
      if (a.type === 'delete' && e.code === 'has_rooms') return setAsk({ type: 'deleteRooms', message: e.message });
      setAsk(null);
      setError(e.message);
    }
  }

  const desc = space.isDefault || manage ? undefined : space.description || undefined;
  return (
    <>
      {/* 저장하는 동안에는 ×·[취소]로 닫지 않습니다(저장이 끝났는지 모른 채 창이 사라지지 않게). */}
      <Modal lockOutside lockEscape={dirty || stagesDirty || saving} title={settings ? '워크스페이스 설정·구성원 관리' : `${space.name} 구성원`} desc={desc} onClose={saving ? undefined : onClose} foot={(
        <>
          {!space.isDefault && (space.canDelete ?? user.isAdmin) && <button className="btn text danger-text" onClick={() => setAsk({ type: 'delete' })}>워크스페이스 삭제</button>}
          {!space.isDefault && members?.some((m) => m.id === user.id) && <button className="btn text" disabled={lastAdmin} aria-describedby={lastAdmin ? 'space-last-admin' : undefined} onClick={() => setAsk({ type: 'leave' })}>워크스페이스 나가기</button>}
          <span className="foot-gap" />
          {settings
            ? (<><button className="btn text" disabled={saving} onClick={onClose}>취소</button><BusyButton className="btn primary" busyText="저장하는 중" disabled={!canSave} onClick={saveAll}>저장</BusyButton></>)
            : <button className="btn" data-autofocus onClick={onClose}>닫기</button>}
        </>
      )}>
        <fieldset disabled={saving} style={{ display: 'contents' }}>
        {mayEditInfo && (
          <>
            <Field label="워크스페이스 이름" htmlFor="space-edit-name">
              <input id="space-edit-name" className="input" value={name} maxLength={30} onChange={(e) => changeField('name', e.target.value)} />
            </Field>
            <Field label="설명" htmlFor="space-edit-desc" optional>
              <input id="space-edit-desc" className="input" value={description} maxLength={200} onChange={(e) => changeField('description', e.target.value)} />
            </Field>
          </>
        )}
        {mayEditStages && (
          <Field label="새 채널의 기본 진행 단계">
            <StageEditor value={stages} onChange={(value) => changeField('defaultStages', value)} defaults={defaultStageList()} />
          </Field>
        )}
        </fieldset>
        {conflicts.map(field => {
          const label = spaceFieldLabels[field];
          const display = value => field === 'defaultStages'
            ? value.map(s => `${s.label}${s.roles?.length ? ` (${s.roles.join('·')})` : ''}`).join(' → ') : value || '(비어 있음)';
          return <div className="flow-task-conflict" key={field} role="group" aria-label={label + ' 충돌 해결'}>
            <b>다른 관리자가 {label} 항목을 수정했어요.</b>
            <span className="flow-task-conflict-value">내 수정 · {display(values[field])}</span>
            <button type="button" className="btn sm" onClick={() => setEdits(prev => resolveSpaceField(prev, latest, field, true))}>내 수정 사용</button>
            <span className="flow-task-conflict-value">최신 저장본 · {display(field === 'defaultStages' ? spaceStages(latest) : latest[field])}</span>
            <button type="button" className="btn sm" onClick={() => setEdits(prev => resolveSpaceField(prev, latest, field, false))}>최신 저장본 사용</button>
          </div>;
        })}
        <div className="mini-label space-members-head">구성원 <span>{members ? `${members.filter((m) => !m.disabled).length}명` : ''}</span></div>
        {/* 구성원을 넣는 일은 이 공간의 공간 관리자만 합니다. 서버 관리자여도 공간 관리자가 아니면 넣을 수 없습니다(공간의 대화는 구성원만 읽음). */}
        {manage && !space.isAdmin && <p className="hint">{sentenceLines('구성원은 워크스페이스 관리자만 추가할 수 있어요.')}</p>}
        {manage && space.isAdmin && (adding
          ? (
            <div className="space-add">
              <UserSearch refreshKey={members} exclude={space.memberIds} autoFocus placeholder="이름이나 이메일" source={(q) => `/api/spaces/${space.id}/candidates?q=${encodeURIComponent(q)}`}
                emptyText="가입한 사람이 모두 이 워크스페이스에 있어요." renderAction={(u) => <BusyButton className="btn sm" onClick={() => add(u)}>추가</BusyButton>} />
              <button className="btn text sm" onClick={() => setAdding(false)}>검색 닫기</button>
            </div>
          )
          : <button type="button" className="quiet-row boxed" onClick={() => setAdding(true)}><Icon.PersonAdd size={16} />가입한 사람 검색해서 추가</button>)}
        {!space.isDefault && lastAdmin && <p className="hint" id="space-last-admin">나가려면 다른 구성원을 먼저 관리자로 지정해 주세요.</p>}
        {memberError && <div className="error-text" role="alert">{memberError} <BusyButton className="link-btn" onClick={load}>다시 시도</BusyButton></div>}
        {!members && !memberError && <p className="hint"><LoadingText /></p>}
        <ul className="user-list space-members">
          {(members || []).map((m) => (
            <li key={m.id}>
              <span className="avatar-wrap"><Avatar id={m.id} name={m.name} />{online?.has(m.id) && <i className="presence" />}</span>
              <span className="member-text">
                <span className="member-name">{m.name}{m.id === user.id && <span className="me-tag">나</span>}{m.spaceAdmin && <span className="me-tag">워크스페이스 관리자</span>}{m.disabled && <span className="me-tag" title="사용이 중지된 계정이에요.">사용 중지</span>}{m.hidden && <span className="me-tag" title="구성원 목록과 사람 검색에서 숨긴 계정이에요. 관리하는 사람에게만 보여요.">숨김</span>}{m.selfHidden && <span className="me-tag" title="본인이 구성원 목록과 사람 검색에서 숨었어요. 관리하는 사람에게만 보여요.">본인이 숨김</span>}</span>
                <span className="member-sub">{[m.title, m.email].filter(Boolean).join(' · ')}</span>
              </span>
              {manage && (
                <span className="space-row-actions">
                  {m.spaceAdmin
                    ? <BusyButton key="revoke-admin" className="btn text sm" disabled={!m.disabled && admins <= 1} title={!m.disabled && admins <= 1 ? '워크스페이스 관리자가 한 명은 있어야 해요.' : '워크스페이스 관리자에서 내려요.'} onClick={() => setAdmin(m, false)}>관리자 해제</BusyButton>
                    : !m.disabled && <BusyButton key="grant-admin" className="btn text sm" title="구성원을 추가하고 내보내고 워크스페이스 정보를 수정할 수 있게 해요." onClick={() => setAdmin(m, true)}>관리자로 지정</BusyButton>}
                  {m.id !== user.id && <button className="btn text sm" disabled={m.spaceAdmin && !m.disabled && admins <= 1} onClick={() => setAsk({ type: 'remove', m })}>내보내기</button>}
                </span>
              )}
            </li>
          ))}
        </ul>
        {orphans.length > 0 && (
          <>
            <div className="mini-label space-orphans-head">구성원이 없는 채널 <span>{orphans.length}개</span></div>
            <ul className="user-list space-members">
              {orphans.map((r) => (
                <li key={r.id}>
                  <span className="member-text">
                    <span className="member-name">{r.title}</span>
                    <span className="member-sub">{`${r.createdByName} 님이 만든 채널${r.archived ? ' · 보관됨' : ''}`}</span>
                  </span>
                  <BusyButton className="btn sm" onClick={() => reopen(r)}>다시 열기</BusyButton>
                </li>
              ))}
            </ul>
            <p className="hint">{sentenceLines(`구성원이 모두 나간 채널이에요. 다시 열면 내가 구성원이 돼요.${orphans.some((r) => r.createdBy !== user.id) ? ' 감사 기록에 남아요.' : ''}`)}</p>
          </>
        )}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      </Modal>
      {ask?.type === 'remove' && canRemoveTarget && (
        <Confirm title={`${removeTarget.name} 님을 이 워크스페이스에서 내보낼까요? 채널과 다이렉트 메시지에서도 함께 나가요.`} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'leave' && (
        <Confirm title={`‘${space.name}’ 워크스페이스에서 나갈까요? 관리자가 추가해야 다시 들어와요.`} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'delete' && (
        <Confirm title={`‘${space.name}’ 워크스페이스를 삭제할까요? 구성원 모두 볼 수 없게 돼요. 설정 › 사용자 관리에서 되살릴 수 있어요.`} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'deleteRooms' && (
        <Confirm title={`그래도 삭제할까요? ${ask.message}`} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
    </>
  );
}
