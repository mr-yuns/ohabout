import React, { useEffect, useRef, useState } from 'react';
import { Avatar, BusyButton, Confirm, Field, Icon, LoadingText, Modal, Select } from '../ui.jsx';
import { UserSearch } from './RoomDialogs.jsx';
import { sentenceLines } from '../lib/lines.js';
import { canSaveSpace, changeSpaceField, receiveSpaceEdits, resolveSpaceField, saveSpaceSettings, spaceEdit, spaceFieldLabels } from '../lib/spaceSave.js';
import { defaultStageList, roleLabel, spaceStages, stageLabelOf, stagesProblem } from '../lib/stages.js';
import StageEditor from '../components/StageEditor.jsx';
import { useT } from '../lib/i18n.jsx';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { shownName } from '../../core/displayNames.mjs';
import { newSpaceParents } from '../lib/spaceMenu.js';

const api = (...args) => window.room.api(...args);

// 공간 만들기(서버 관리자). 만든 사람이 첫 공간 관리자가 됩니다.
// pickParent: 창 안에서 '어디 아래'(맨 위 또는 관리할 수 있는 워크스페이스)를 고르기(위 막대 메뉴의 '새 워크스페이스' 하나, U-026). parentId 는 처음 고른 값.
export function NewSpaceDialog({ onClose, onCreated, spaces = [], parentId: firstParent = null, pickParent = false, user = null }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [project, setProject] = useState(false);
  const [selectedMembers, setSelectedMembers] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  const [parentId, setParentId] = useState(firstParent);
  const parentChoices = pickParent ? newSpaceParents(spaces) : [];
  const parent = parentId ? spaces.find((s) => s.id === parentId) : null;
  const memberIds = selectedMembers.map(({ id }) => id);
  async function submit() {
    if (running.current || !name.trim()) return;
    if (parentId && !parent?.canManage) { setError(t('space.dlg.noParentRight')); return; }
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
    <Modal lockOutside lockEscape={!!(name.trim() || description.trim())} title={parent && !pickParent ? t('space.dlg.subOf', { name: parent.name }) : t('space.dlg.new')} size="sm" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('space.dlg.creating')} disabled={!name.trim()} onClick={submit}>{t('space.dlg.create')}</BusyButton>
      </>
    )}>
      <Field label={t('space.dlg.nameLabel')} htmlFor="space-name">
        <input id="space-name" className="input" autoFocus value={name} maxLength={30} placeholder={t('space.dlg.namePh')} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && submit()} />
      </Field>
      <Field label={t('space.dlg.descLabel')} htmlFor="space-desc" optional>
        <input id="space-desc" className="input" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      {parentChoices.length > 0 && (
        <Field label={t('nav.space.parentLabel')}>
          <Select value={parentId ?? 0} onChange={(v) => setParentId(v || null)} options={[{ value: 0, label: t('nav.space.parentNone') }, ...parentChoices.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
      )}
      {parent && !pickParent && <p className="hint">{t('space.dlg.parent', { name: parent.name })}</p>}
      {parent && <label className="check-line"><input type="checkbox" checked={project} onChange={(e) => setProject(e.target.checked)} />{t('space.dlg.projectCheck')}</label>}
      {/* 선택 칸 표기는 모든 창에서 Field optional(라벨 옆 "(선택)") 하나로 */}
      <Field label={t('space.dlg.initialMembers')} optional>
        <UserSearch exclude={[user?.id, ...memberIds].filter(Boolean)} spaceId={parent && project ? spaces.find((s) => s.isDefault)?.id : undefined} autoFocus={false} placeholder={t('space.dlg.searchAdd')} renderAction={(person) => <button type="button" className="btn sm" onClick={() => setSelectedMembers((rows) => rows.some((row) => row.id === person.id) ? rows : [...rows, person])}>{t('space.dlg.add')}</button>} />
        {selectedMembers.map((person) => <button key={person.id} type="button" className="btn sm" aria-label={t('space.dlg.removeMember', { name: person.name })} onClick={() => setSelectedMembers((rows) => rows.filter((row) => row.id !== person.id))}>{person.name} <Icon.Close size={12} /></button>)}
      </Field>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

// 공간 설정·구성원 관리. 공간 관리자(와 서버 관리자)는 이름·설명을 고치고 구성원을 넣고 빼고 공간 관리자를 지정합니다.
// 그 밖의 구성원에게는 구성원 목록과 "공간 나가기"만 보입니다. 전체 공간은 보기만 합니다.
export function SpaceSettingsDialog({ space, user, online, fresh, initialAsk = null, onClose, onToast, onChanged, onLeaving, onLeaveFailed, onLeft }) {
  const { t } = useT();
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
  const [ask, setAsk] = useState(initialAsk ? { type: initialAsk } : null); // 확인 창: { type: 'leave' | 'remove' | 'delete' | 'deleteRooms', ... }. initialAsk: 위 막대 메뉴의 나가기·삭제로 열면 그 확인부터(U-026)
  const [leaveBlocked, setLeaveBlocked] = useState(false); // 마지막 관리자가 [나가기]를 눌렀음 → 그때만 까닭 한 줄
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
      onToast?.(t('space.dlg.reopened', { title: r.title }));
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
  // 위로 당겨(또는 F5·⌘R) 구성원 목록을 새로 읽어요. 실패는 맨 위 한 줄(보이던 목록은 그대로).
  const pull = usePullRefresh(async () => {
    const read = ++memberRead.current;
    const r = await api('GET', `/api/spaces/${space.id}/members`);
    if (read === memberRead.current) { setMembers(r.members); setMemberError(''); }
    await loadOrphans();
  });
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
  // 이름·설명·기본 진행 단계는 바로 저장해요(구성원처럼, [저장] 단추 없음): 이 칸 묶음에서 포커스가 빠져나가면(다른 곳을 누름·Tab·Enter) 저장하고,
  // 창을 닫을 때 남은 바뀐 값이 있으면 저장한 뒤 닫아요. 실패하면 창을 닫지 않고 아래 줄에 까닭을 보여요. → 저장했거나 저장할 것이 없으면 true
  const [savedOnce, setSavedOnce] = useState(false);
  async function saveAll() {
    if (!canSave) return !saveLock.current;
    if (saveLock.current) return false;
    saveLock.current = true;
    setSaving(true);
    setError('');
    try {
      await saveSpaceSettings(space, patch, api, () => saveLock.current);
      if (!saveLock.current) return false;
      onChanged?.();
      setSavedOnce(true);
      return true;
    } catch (e) {
      if (!saveLock.current) return false;
      if (e.detail?.space) {
        setServerCopy({ previous: space, current: e.detail.space });
        if (e.detail.saved?.length) setEdits(prev => Object.fromEntries(Object.entries(prev).filter(([field]) => !e.detail.saved.includes(field))));
      }
      if (e.detail || e.code === 'not_space_admin' || e.code === 'no_space') onChanged?.();
      if (e.code !== 'space_settings_changed' || e.detail?.saved?.length) setError(e.message);
      return false;
    } finally { saveLock.current = false; setSaving(false); }
  }
  const closeSaved = async () => { if (await saveAll()) onClose(); };
  const saveOnLeave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) void saveAll(); };
  const blurOnEnter = (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.currentTarget.blur(); } };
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
        onToast?.(t('space.dlg.left', { name: space.name }));
        await onLeft?.();
      } else {
        // 방이 남아 있으면 서버가 한 번 더 확인을 받습니다.
        onLeaving?.();
        await api('POST', `/api/spaces/${space.id}/delete`, { confirm: a.type === 'deleteRooms' });
        setAsk(null);
        onToast?.(t('space.dlg.deleted', { name: space.name }));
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
  // 회사 기본 워크스페이스는 그 회사 사람이 나갈 수 없어요(서버도 막음). 다른 회사에서 초대받은 사람은 나갈 수 있어요.
  const homeLocked = !!space.orgHome && !!space.org && String(user.email || '').toLowerCase().endsWith(`@${space.org}`);
  return (
    <>
      {/* 저장하는 동안에는 ×·[취소]로 닫지 않습니다(저장이 끝났는지 모른 채 창이 사라지지 않게). */}
      <Modal lockOutside lockEscape={dirty || stagesDirty || saving} title={settings ? t('space.dlg.settingsTitle') : t('space.dlg.membersTitle', { name: space.name })} desc={desc} onClose={saving ? undefined : closeSaved} foot={(
        <>
          {!space.isDefault && (space.canDelete ?? user.isAdmin) && <button className="btn text danger-text" onClick={() => setAsk({ type: 'delete' })}>{t('space.dlg.delete')}</button>}
          {/* 마지막 관리자는 나갈 수 없어요(규칙 그대로). 안내는 늘 보이지 않고 [나가기]를 눌렀을 때만 */}
          {!space.isDefault && !homeLocked && members?.some((m) => m.id === user.id) && <button className="btn text" aria-describedby={leaveBlocked && lastAdmin ? 'space-last-admin' : undefined} onClick={() => (lastAdmin ? setLeaveBlocked(true) : setAsk({ type: 'leave' }))}>{t('space.dlg.leave')}</button>}
          <span className="foot-gap" />
          {/* 이름·설명·진행 단계와 구성원 모두 바로 저장돼요: 바닥은 [닫기] 하나(닫을 때 남은 바뀐 값도 저장) */}
          <button className="btn" data-autofocus={settings ? undefined : true} disabled={saving} onClick={closeSaved}>{t('common.close')}</button>
        </>
      )}>
        <PullRefresh pull={pull} />
        {settings && <div className="space-save-box" onBlur={saveOnLeave}>
        <fieldset disabled={saving} style={{ display: 'contents' }}>
        {mayEditInfo && (
          <>
            <Field label={t('space.dlg.nameLabel')} htmlFor="space-edit-name">
              <input id="space-edit-name" className="input" value={name} maxLength={30} onKeyDown={blurOnEnter} onChange={(e) => changeField('name', e.target.value)} />
            </Field>
            <Field label={t('space.dlg.descLabel')} htmlFor="space-edit-desc" optional>
              <input id="space-edit-desc" className="input" value={description} maxLength={200} onKeyDown={blurOnEnter} onChange={(e) => changeField('description', e.target.value)} />
            </Field>
          </>
        )}
        {mayEditStages && (
          <Field label={t('space.dlg.defaultStages')}>
            <StageEditor value={stages} onChange={(value) => changeField('defaultStages', value)} defaults={defaultStageList()} />
          </Field>
        )}
        </fieldset>
        {conflicts.map(field => {
          const label = spaceFieldLabels[field];
          const display = value => field === 'defaultStages'
            ? value.map(s => `${stageLabelOf(s, t)}${s.roles?.length ? ` (${s.roles.map(r => roleLabel(r, t)).join('·')})` : ''}`).join(' → ') : value || t('space.dlg.empty');
          return <div className="flow-task-conflict" key={field} role="group" aria-label={t('space.dlg.conflictAria', { label })}>
            <b>{t('space.dlg.conflictBy', { label })}</b>
            <span className="flow-task-conflict-value">{t('space.dlg.mine', { value: display(values[field]) })}</span>
            <button type="button" className="btn sm" onClick={() => setEdits(prev => resolveSpaceField(prev, latest, field, true))}>{t('space.dlg.useMine')}</button>
            <span className="flow-task-conflict-value">{t('space.dlg.latest', { value: display(field === 'defaultStages' ? spaceStages(latest) : latest[field]) })}</span>
            <button type="button" className="btn sm" onClick={() => setEdits(prev => resolveSpaceField(prev, latest, field, false))}>{t('space.dlg.useLatest')}</button>
          </div>;
        })}
          <p className="space-save-row" role="status">{saving ? <LoadingText text={t('space.dlg.saving')} /> : savedOnce && !dirty && !stagesDirty ? t('space.dlg.updated') : ''}</p>
        </div>}
        <div className="mini-label space-members-head">{t('space.dlg.members')} <span>{members ? t('space.menu.members', { n: members.filter((m) => !m.disabled).length }) : ''}</span></div>
        {/* 구성원을 넣는 일은 이 공간의 공간 관리자만 합니다. 서버 관리자여도 공간 관리자가 아니면 넣을 수 없습니다(공간의 대화는 구성원만 읽음). */}
        {manage && !space.isAdmin && <p className="hint">{sentenceLines(t('space.dlg.adminOnly'))}</p>}
        {manage && space.isAdmin && (adding
          ? (
            <div className="space-add">
              <UserSearch refreshKey={members} exclude={space.memberIds || []} autoFocus placeholder={t('space.dlg.nameOrEmail')} source={(q) => `/api/spaces/${space.id}/candidates?q=${encodeURIComponent(q)}`}
                emptyText={t('space.dlg.allInside')} renderAction={(u) => <BusyButton className="btn sm" onClick={() => add(u)}>{t('space.dlg.add')}</BusyButton>} />
              <button className="btn text sm" onClick={() => setAdding(false)}>{t('space.dlg.closeSearch')}</button>
            </div>
          )
          : <button type="button" className="quiet-row boxed" onClick={() => setAdding(true)}><Icon.PersonAdd size={16} />{t('space.dlg.searchSignedUp')}</button>)}
        {!space.isDefault && lastAdmin && leaveBlocked && <p className="hint" id="space-last-admin" role="alert">{t('space.dlg.lastAdmin')}</p>}
        {memberError && <div className="error-text" role="alert">{memberError} <BusyButton className="link-btn" onClick={load}>{t('common.retry')}</BusyButton></div>}
        {!members && !memberError && <p className="hint"><LoadingText /></p>}
        <ul className="user-list space-members">
          {(members || []).map((m) => (
            <li key={m.id}>
              <span className="avatar-wrap"><Avatar id={m.id} name={m.name} />{online?.has(m.id) && <i className="presence" />}</span>
              <span className="member-text">
                <span className="member-name">{m.name}{m.id === user.id && <span className="me-tag">{t('room.info.me')}</span>}{m.spaceAdmin && <span className="me-tag">{t('space.dlg.spaceAdmin')}</span>}{m.disabled && <span className="me-tag" title={t('space.dlg.disabledTip')}>{t('room.people.disabled')}</span>}{m.hidden && <span className="me-tag" title={t('space.dlg.hiddenTip')}>{t('space.dlg.hidden')}</span>}{m.selfHidden && <span className="me-tag" title={t('space.dlg.selfHiddenTip')}>{t('space.dlg.selfHidden')}</span>}</span>
                <span className="member-sub">{[m.title, m.email].filter(Boolean).join(' · ')}</span>
              </span>
              {manage && (
                <span className="space-row-actions">
                  {m.spaceAdmin
                    ? <BusyButton key="revoke-admin" className="btn text sm" disabled={!m.disabled && admins <= 1} title={!m.disabled && admins <= 1 ? t('space.dlg.needOneAdmin') : t('space.dlg.demoteTip')} onClick={() => setAdmin(m, false)}>{t('space.dlg.revokeAdmin')}</BusyButton>
                    : !m.disabled && <BusyButton key="grant-admin" className="btn text sm" title={t('space.dlg.grantTip')} onClick={() => setAdmin(m, true)}>{t('space.dlg.grantAdmin')}</BusyButton>}
                  {m.id !== user.id && <button className="btn text sm" disabled={m.spaceAdmin && !m.disabled && admins <= 1} onClick={() => setAsk({ type: 'remove', m })}>{t('space.dlg.kick')}</button>}
                </span>
              )}
            </li>
          ))}
        </ul>
        {orphans.length > 0 && (
          <>
            <div className="mini-label space-orphans-head">{t('space.dlg.orphans')} <span>{t('space.dlg.orphanCount', { n: orphans.length })}</span></div>
            <ul className="user-list space-members">
              {orphans.map((r) => (
                <li key={r.id}>
                  <span className="member-text">
                    <span className="member-name">{r.title}</span>
                    <span className="member-sub">{`${t('space.dlg.createdBy', { name: shownName(r.createdByName, t) })}${r.archived ? t('space.dlg.archivedSuffix') : ''}`}</span>
                  </span>
                  <BusyButton className="btn sm" onClick={() => reopen(r)}>{t('space.dlg.reopen')}</BusyButton>
                </li>
              ))}
            </ul>
            <p className="hint">{sentenceLines(`${t('space.dlg.orphanHint')}${orphans.some((r) => r.createdBy !== user.id) ? t('space.dlg.audited') : ''}`)}</p>
          </>
        )}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      </Modal>
      {ask?.type === 'remove' && canRemoveTarget && (
        <Confirm title={t('space.dlg.askKick', { name: removeTarget.name })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'leave' && (
        <Confirm title={t('space.dlg.askLeave', { name: space.name })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'delete' && (
        <Confirm title={t('space.dlg.askDelete', { name: space.name })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'deleteRooms' && (
        <Confirm title={t('space.dlg.askAgain', { message: ask.message })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
    </>
  );
}
