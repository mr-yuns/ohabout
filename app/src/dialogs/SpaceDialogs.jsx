import React, { useEffect, useRef, useState } from 'react';
import { useRowGuard } from '../lib/rowGuard.js';
import { Avatar, BusyButton, Confirm, FailRow, Field, Icon, LoadingText, Menu, MenuItem, Modal, SUBMIT_KEY, Select } from '../ui.jsx';
import { UserSearch } from './RoomDialogs.jsx';
import { ExitConfirm } from '../components/ExitConfirm.jsx';
import PeoplePicker from '../components/PeoplePicker.jsx';
import { addEach, whyText } from '../lib/addEach.js';
import { modEnterHandler } from '../lib/submitKey.js';
import { sentenceLines } from '../lib/lines.js';
import { canSaveSpace, changeSpaceField, receiveSpaceEdits, resolveSpaceField, sameSpaceSettings, savedSpaceEdits, saveSpaceSettings, spaceEdit, spaceFieldLabels, splitSpaceEdits } from '../lib/spaceSave.js';
import { defaultStageList, roleLabel, spaceStages, stageLabelOf, stagesHold } from '../lib/stages.js';
import StageEditor from '../components/StageEditor.jsx';
import { useT } from '../lib/i18n.jsx';
import { showError } from '../lib/modal.js';
import { useLeaveSave, worthTelling } from '../lib/leaveSave.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import { shownName } from '../../core/displayNames.mjs';
import { canCreateTop, newSpaceParents, opensToAll } from '../lib/spaceMenu.js';
import { keepPeople } from '../lib/profiles.js';

const api = (...args) => window.room.api(...args);

// 공간 만들기. 만든 사람이 첫 공간 관리자가 됩니다.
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
  const top = canCreateTop(user);
  const parentChoices = pickParent ? newSpaceParents(spaces, user) : [];
  const [parentId, setParentId] = useState(pickParent && !parentChoices.some((s) => s.id === firstParent) ? (top ? null : parentChoices[0]?.id ?? null) : firstParent);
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
    <Modal lockOutside lockEscape={!!(name.trim() || description.trim())} title={parent && !pickParent ? t('space.dlg.subOf', { name: parent.name }) : t('space.dlg.new')} size="sm" onClose={onClose} foot={(cancel) => (
      <>
        <button className="btn text" onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('space.dlg.creating')} disabled={!name.trim()} why={t('common.need.name')} onClick={submit}>{t('space.dlg.create')}</BusyButton>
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
          <Select value={parentId ?? 0} onChange={(v) => setParentId(v || null)} options={[...(top ? [{ value: 0, label: t('nav.space.parentNone') }] : []), ...parentChoices.map((s) => ({ value: s.id, label: s.name }))]} />
        </Field>
      )}
      {parent && !pickParent && <p className="hint">{t('space.dlg.parent', { name: parent.name })}</p>}
      {parent && user?.orgAdmin && <label className="check-line"><input type="checkbox" checked={project} onChange={(e) => setProject(e.target.checked)} />{t('space.dlg.projectCheck')}</label>}
      {/* 선택 칸 표기는 모든 창에서 Field optional(라벨 옆 "(선택)") 하나로 */}
      <Field label={t('space.dlg.initialMembers')} optional>
        <UserSearch exclude={[user?.id, ...memberIds].filter(Boolean)} spaceId={opensToAll(user, parent, project) ? spaces.find((s) => s.isDefault)?.id : undefined} autoFocus={false} placeholder={t('space.dlg.searchAdd')} renderAction={(person) => <button type="button" className="btn sm" onClick={() => setSelectedMembers((rows) => rows.some((row) => row.id === person.id) ? rows : [...rows, person])}>{t('space.dlg.add')}</button>} />
        {selectedMembers.map((person) => <button key={person.id} type="button" className="btn sm" aria-label={t('space.dlg.removeMember', { name: person.name })} onClick={() => setSelectedMembers((rows) => rows.filter((row) => row.id !== person.id))}>{person.name} <Icon.Close size={12} /></button>)}
      </Field>
      {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

// 공간 설정·구성원 관리. 공간 관리자(와 서버 관리자)는 이름·설명을 고치고 구성원을 넣고 빼고 공간 관리자를 지정합니다.
// 그 밖의 구성원에게는 구성원 목록과 "공간 나가기"만 보입니다. 전체 공간은 보기만 합니다.
/** stillIn: 이 워크스페이스가 아직 내 목록에 있는지. 빠지거나 지워져서 창이 닫힌 것이면 그 알림이 이미 나와 있어, 저장하지 못했다는 말로 덮지 않아요. */
export function SpaceSettingsDialog({ space, user, online, fresh, initialAsk = null, stillIn = () => true, onClose, onToast, onChanged, onLeaving, onLeaveFailed, onLeft }) {
  const { t } = useT();
  const [members, setMembers] = useState(null);
  const [roomsNow, setRoomsNow] = useState(null); // 구성원과 함께 받은 채널 수(목록의 space.roomCount 보다 새 값). 지울 수 있는 사람에게만 옵니다.
  const roomCount = roomsNow ?? space.roomCount ?? 0;
  const [memberError, setMemberError] = useState('');
  const memberRead = useRef(0);
  const [edits, setEdits] = useState({});
  const [serverCopy, setServerCopy] = useState(null);
  // 목록이 아직 저장 앞의 값이면(구성원만 바뀌어 새로 온 것도) 서버의 답을, 목록이 한 번이라도 앞서면 그 뒤로는 목록을 봐요
  const behind = !!serverCopy && sameSpaceSettings(serverCopy.previous, space);
  const latest = behind ? serverCopy.current : space;
  useEffect(() => { if (serverCopy && !behind) setServerCopy(null); }, [serverCopy, behind]);
  // 서버가 방금 알려 준 값(내 저장의 답, 겹쳤을 때의 지금 값). 목록이 새로 오기를 기다리지 않고 바로 최신으로 써요: 이어서 고친 것을 내 앞선 저장과 겹친 것으로 보지 않게.
  const listed = useRef(space);
  listed.current = space;
  const known = useRef(latest); // 화면이 사라진 뒤(다시 그려지지 않음)에도 이어서 저장할 때 써요
  known.current = latest;
  const learn = (current) => { known.current = current; setServerCopy({ previous: listed.current, current }); };
  useEffect(() => { setEdits(prev => receiveSpaceEdits(prev, latest)); }, [latest]);
  const mayEditInfo = latest.canManage && space.canManage;
  const mayEditStages = latest.canStages && space.canStages;
  const editing = { ...latest, canManage: mayEditInfo, canStages: mayEditStages };
  const { values, patch, conflicts } = spaceEdit(editing, edits);
  const { name, description, defaultStages: stages } = values;
  const typed = useRef(edits); // 마지막으로 고친 것(화면이 사라지는 순간 들어온 담당 역할까지: 그때는 다시 그려지지 않아요)
  typed.current = edits;
  const changeField = (field, value) => {
    typed.current = changeSpaceField(typed.current, latest, field, value);
    setEdits(prev => changeSpaceField(prev, latest, field, value));
  };
  const [adding, setAdding] = useState(!!fresh);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(initialAsk ? { type: initialAsk } : null); // 확인 창: { type: 'leave' | 'remove' | 'delete' | 'deleteRooms', ... }. initialAsk: 위 막대 메뉴의 나가기·삭제로 열면 그 확인부터(U-026)
  const [row, setRow] = useState(null); // 열린 구성원 줄 메뉴 { id, anchor }
  const [leaveBlocked, setLeaveBlocked] = useState(false); // 마지막 관리자가 [나가기]를 눌렀음 → 그때만 까닭 한 줄
  const manage = space.canManage;
  const settings = manage || space.canStages; // 이 공간의 설정(이름·설명, 새 방의 기본 진행 단계) 가운데 하나라도 고칠 수 있음
  const stagesDirty = Object.hasOwn(patch, 'defaultStages');
  // 쓸 수 있는 공간 관리자 수. 사용이 중지된 계정은 세지 않습니다(서버도 같게 셉니다).
  const admins = (members || []).filter((m) => m.spaceAdmin && !m.disabled).length;
  const lastAdmin = admins === 1 && members?.some(m => m.id === user.id && m.spaceAdmin && !m.disabled);
  // 구성원이 없는 방(혼자 쓰던 사람이 공간에서 빠져 보관된 방). 만든 사람과 서버 관리자에게만 옵니다.
  const [orphans, setOrphans] = useState([]);
  const guard = useRowGuard(members && [...members.map((m) => `${m.id}:${m.spaceAdmin ? 1 : 0}`), ...orphans.map((r) => `r${r.id}`)].join(' ')); // 이어서 눌러 방금 정한 관리자를 도로 풀거나(MR-32) 다음 줄을 누르지 않게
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
    try {
      const r = keepPeople(await api('GET', `/api/spaces/${space.id}/members`));
      if (read === memberRead.current) { setMembers(r.members); setRoomsNow(r.space?.roomCount ?? null); setMemberError(''); }
    } catch (e) {
      if (read === memberRead.current) setMemberError(e || true);
    }
  }
  // 다른 창에서 관리자만 바뀌어도 구성원 수는 같습니다. 새 워크스페이스 목록을 받으면 역할도 확인합니다.
  useEffect(() => { load(); return () => { memberRead.current++; }; }, [space]);
  // 위로 당겨(또는 F5·⌘R) 구성원 목록을 새로 읽어요. 실패는 짧은 알림 줄(보이던 목록은 그대로).
  const pull = usePullRefresh(async () => {
    const read = ++memberRead.current;
    const r = keepPeople(await api('GET', `/api/spaces/${space.id}/members`));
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
  const settle = (sent) => {
    typed.current = savedSpaceEdits(typed.current, sent, known.current);
    setEdits((prev) => savedSpaceEdits(prev, sent, known.current));
  };
  const dirty = Object.hasOwn(patch, 'name') || Object.hasOwn(patch, 'description');
  const [saving, setSaving] = useState(false);
  const canSave = !saving && !conflicts.length && canSaveSpace({
    manage: mayEditInfo, canStages: mayEditStages, infoDirty: dirty, nameEmpty: !values.name.trim(), stagesDirty, stagesError: stagesHold(values.defaultStages),
  });
  // 이름·설명·기본 진행 단계는 바로 저장해요(구성원처럼, [저장] 단추 없음): 이 칸 묶음에서 포커스가 빠져나가면(다른 곳을 누름·Tab·Enter) 저장하고,
  // 창을 닫을 때 남은 바뀐 값이 있으면 저장한 뒤 닫아요. 실패하면 창을 닫지 않고 아래 줄에 까닭을 보여요. → 저장했거나 저장할 것이 없으면 true
  const saveRun = useRef(null); // 하고 있는 저장(닫기가 이것을 기다려요)
  const told = useRef(false); // 떠난 뒤 저장하지 못한 까닭을 알렸는지(이 저장에서)
  const saveAll = (away = false) => {
    if (!saveRun.current) { told.current = false; saveRun.current = saveNow(away).finally(() => { saveRun.current = null; }); }
    return saveRun.current;
  };
  const mine = () => ({ ...known.current, canManage: mayEditInfo, canStages: mayEditStages });
  const unsent = () => { const { send, held } = splitSpaceEdits(mine(), typed.current); return !!held || Object.keys(send).length > 0; };
  // [닫기]를 거치지 않고 창이 사라져도(⌘K·⌘N·⌘,·알림으로 다른 채널에 감, 앱 끄기) 닫을 때와 같이 저장해요. 저장하는 중이었으면 끝난 뒤 남은 것만.
  // 창이 아직 떠 있으면(끄기·창 닫기) 앞 저장이 실패했어도 보낼 수 있는 칸을 다시 보내고, 떠났으면 앞 저장이 떠난 뒤의 몫(나머지를 보내고 알리기)까지 했을 때는 되풀이하지 않아요.
  const left = useLeaveSave(async () => {
    const ok = !saveRun.current || await saveRun.current;
    if (!left.current || (ok && !told.current)) await saveAll(true);
    return !unsent();
  });
  /** away: 화면을 떠남. 여기서 더 고칠 수 없으니 저장할 수 있는 칸만이라도 보내고, 보내지 못한 칸은 알려요(머물러 있으면 고칠 때까지 모두 기다려요). refused: 서버가 받지 않은 칸의 까닭 */
  async function saveNow(away, refused = {}) {
    const { send, held } = splitSpaceEdits(mine(), typed.current, refused);
    const sent = Object.keys(send);
    const tell = (why) => { if (left.current) { told.current = true; onToast?.(why, null, 'error'); } };
    if (held && !away) return true;
    if (!sent.length) {
      if (held && stillIn()) tell(`${t('nav.app.saveFailed')} ${held}`);
      return true;
    }
    setSaving(true);
    setError('');
    try {
      const saved = (await saveSpaceSettings(space, spaceEdit(mine(), send).patch, api))?.space;
      if (saved) learn(saved);
      settle(send);
      onChanged?.(saved);
      if (held) tell(t('space.save.partial', { fields: sent.map((field) => spaceFieldLabels[field]).join(', '), message: held }));
      if (!left.current && refused.name) setError(refused.name); // 창을 닫으려다 남은 까닭
      return true;
    } catch (e) {
      if (e.detail?.space) {
        learn(e.detail.space);
        if (e.detail.saved?.length) settle(Object.fromEntries(e.detail.saved.map((field) => [field, send[field]])));
      }
      // 한 칸 때문에 거절됐으면(다른 관리자가 먼저 고침·이미 있는 이름) 떠날 때는 그 칸만 빼고 나머지를 보내요
      if ((away || left.current) && ['space_settings_changed', 'space_exists'].includes(e.code)) {
        const without = e.code === 'space_exists' ? { ...refused, name: e.message } : refused;
        const rest = Object.keys(splitSpaceEdits(mine(), typed.current, without).send).length;
        if (rest && rest < sent.length) return saveNow(true, without);
      }
      if (left.current) {
        if (worthTelling(left, e)) tell(e.message);
        return false;
      }
      if (e.detail || e.code === 'not_space_admin' || e.code === 'no_space') onChanged?.();
      if (e.code !== 'space_settings_changed' || e.detail?.saved?.length) setError(e.message);
      return false;
    } finally { setSaving(false); }
  }
  // 칸에 글을 쓰다 [닫기]를 누르면 누르는 순간 저장이 먼저 시작돼요. 닫기를 끄지 않고, 그 저장이 끝나면 닫아요(첫 클릭이 사라지지 않게).
  const closing = useRef(false);
  const closeSaved = async () => {
    if (closing.current) return;
    closing.current = true;
    const dropped = unsaved; // 저장할 수 없는 값이 사라진다고 묻고 [닫기]를 고름: 닫힌 뒤 또 저장하거나 알리지 않아요
    try {
      if (!(await saveAll())) return;
      if (dropped) typed.current = {};
      onClose();
    } finally { closing.current = false; }
  };
  const saveOnLeave = (e) => { if (!e.currentTarget.contains(e.relatedTarget)) void saveAll(); };
  const blurOnEnter = (e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.currentTarget.blur(); } };
  // 구성원 추가: 여러 명을 골라 한 번에. 모두 넣었으면 고르는 칸을 닫고(아래 목록에 보임), 일부만 됐으면 안 된 사람만 고른 채로 남겨요.
  const [adds, setAdds] = useState([]); // [{ id, name }]
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const addRun = useRef(false);
  const addBox = useRef(null);
  const endAdding = () => { setAdding(false); setAdds([]); setAddError(''); };
  const toggleAdd = (u) => {
    if (addRun.current) return;
    setAddError('');
    setAdds((rows) => (rows.some((row) => row.id === u.id) ? rows.filter((row) => row.id !== u.id) : [...rows, { id: u.id, name: u.name }]));
  };
  async function addPicked() {
    if (addRun.current || !adds.length) return;
    addRun.current = true;
    setAddBusy(true);
    setAddError('');
    const { left, why } = await addEach(adds, (u) => api('POST', `/api/spaces/${space.id}/members`, { userId: u.id }));
    if (left.length < adds.length) { await load(); onChanged?.(); }
    addRun.current = false;
    setAddBusy(false);
    if (!left.length) { endAdding(); return; }
    setAdds(left);
    setAddError(whyText({ left, why }));
  }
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
        typed.current = {}; // 나간 곳의 설정은 저장할 수 없어요
        setAsk(null);
        await onLeft?.();
      } else {
        // 남은 채널 수는 처음 창에서 이미 말했어요. 말한 수(rooms)를 함께 보내, 그사이 채널이 늘었으면 서버가 has_rooms 로 한 번 더 묻게 해요.
        onLeaving?.();
        await api('POST', `/api/spaces/${space.id}/delete`, a.type === 'deleteRooms' ? { confirm: true } : { confirm: roomCount > 0, rooms: roomCount });
        typed.current = {};
        setAsk(null);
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

  const unsaved = adds.length > 0 || (!saving && (conflicts.length > 0 || ((dirty || stagesDirty) && !canSave))); // 닫을 때 저장되지 않는 것이 남음
  const desc = space.isDefault || manage ? undefined : space.description || undefined;
  // 회사 기본 워크스페이스는 그 회사 사람이 나갈 수 없어요(서버도 막음). 다른 회사에서 초대받은 사람은 나갈 수 있어요.
  // 이메일이 비공개인 사람은 서버가 관리하는 사람에게 알려 준 표시(homeMate)로 봐요.
  const homeMate = (m) => m?.homeMate === true || !!space.orgHome && !!space.org && String(m?.email || '').toLowerCase().endsWith(`@${space.org}`);
  const homeLocked = homeMate(user);
  const rowOf = row && members?.find((m) => m.id === row.id);
  // 내보낼 수 없는 까닭(없으면 ''): 확인 창까지 누른 뒤에야 알려 주지 않게 메뉴에서 먼저 말해요(MA2-11)
  const kickBlock = (m) => (homeMate(m) ? t('space.dlg.kickHome') : m.spaceAdmin && !m.disabled && admins <= 1 ? t('space.dlg.needOneAdmin') : '');
  return (
    <>
      {/* 저장하는 동안 누른 닫기는 저장이 끝난 뒤 닫혀요(저장이 끝났는지 모른 채 창이 사라지지 않게).
          바로 저장하는 창이라 고친 값은 닫을 때 저장해요: '사라져요'라고 묻는 것은 저장할 수 없는 값(이름이 비었거나 다른 사람 것과 겹침)이나 골라 두고 추가하지 않은 사람이 남았을 때만(MA2-17). */}
      <Modal lockOutside dirty={unsaved} title={settings ? t('space.dlg.settingsTitle') : t('space.dlg.membersTitle', { name: space.name })} desc={desc} onClose={addBusy ? undefined : closeSaved} foot={(done) => (adding && manage && space.isAdmin ? (
        // 구성원을 고르는 동안에는 [N명 추가]가 늘 보이게 창 아래에 둬요(사람 초대 창과 같은 자리)
        <div className="modal-keys" onKeyDown={modEnterHandler(addPicked)}>
          <button type="button" className="btn text" disabled={addBusy} onClick={endAdding}>{t('common.cancel')}</button>
          <BusyButton className="btn primary" busy={addBusy} disabled={!adds.length} why={t('common.need.person')} onClick={addPicked} {...SUBMIT_KEY}>{adds.length ? t('space.dlg.addN', { n: adds.length }) : t('space.dlg.add')}</BusyButton>
        </div>
      ) : (
        <>
          {!space.isDefault && (space.canDelete ?? user.isAdmin) && <button className="btn text danger-text" onClick={() => setAsk({ type: 'delete' })}>{t('space.dlg.delete')}</button>}
          {/* 마지막 관리자는 나갈 수 없어요(규칙 그대로). 안내는 늘 보이지 않고 [나가기]를 눌렀을 때만 */}
          {!space.isDefault && !homeLocked && members?.some((m) => m.id === user.id) && <button className="btn text" aria-describedby={leaveBlocked && lastAdmin ? 'space-last-admin' : undefined} onClick={() => (lastAdmin ? setLeaveBlocked(true) : setAsk({ type: 'leave' }))}>{t('space.dlg.leave')}</button>}
          {/* 저장 상태는 [닫기] 옆에: 글이 생겨도 아래 구성원 목록이 밀리지 않아요 */}
          <span className="foot-gap space-save-row" role="status">{settings && saving ? <LoadingText text={t('space.dlg.saving')} /> : null}</span>
          {/* 이름·설명·진행 단계와 구성원 모두 바로 저장돼요: 바닥은 [닫기] 하나(닫을 때 남은 바뀐 값도 저장) */}
          <button className="btn" data-autofocus={settings ? undefined : true} onClick={done}>{t('common.close')}</button>
        </>
      ))}>
        <PullRefresh pull={pull} />
        {settings && <div className="space-save-box" data-autosave={(!unsaved && !error) || undefined} onBlur={saveOnLeave}>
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
        </div>}
        <div className="mini-label space-members-head">{t('space.dlg.members')} <span>{members ? t('space.menu.members', { n: members.filter((m) => !m.disabled).length }) : ''}</span></div>
        {/* 구성원을 넣는 일은 이 공간의 공간 관리자만 합니다. 서버 관리자여도 공간 관리자가 아니면 넣을 수 없습니다(공간의 대화는 구성원만 읽음). */}
        {manage && !space.isAdmin && <p className="hint">{sentenceLines(t('space.dlg.adminOnly'))}</p>}
        {manage && space.isAdmin && (adding
          ? (
            <div className="space-add" ref={addBox} onKeyDown={modEnterHandler(addPicked)}>
              <PeoplePicker compact autoFocus mode="multi" user={user} online={online} selected={adds.map((u) => u.id)} placeholder={t('room.dlg.peoplePh')} onToggle={toggleAdd}
                source={(q) => `/api/spaces/${space.id}/candidates?q=${encodeURIComponent(q)}`} exclude={[...(space.memberIds || []), ...(members || []).map((m) => m.id)]} emptyText={t('space.dlg.allInside')} />
              {adds.length > 0 && (
                <ul className="pick-chips" aria-label={t('room.dlg.pickedPeople')}>
                  {adds.map((u) => (
                    <li key={u.id} className="person-chip"><Avatar id={u.id} name={u.name} size="xs" /><span>{u.name}</span>
                      <button type="button" disabled={addBusy} aria-label={t('room.dlg.removeName', { name: u.name })} onClick={() => { toggleAdd(u); addBox.current?.querySelector('.pick input')?.focus({ preventScroll: true }); }}><Icon.Close size={12} /></button></li>
                  ))}
                </ul>
              )}
              {addError && <div ref={showError} className="error-text" role="alert">{sentenceLines(addError)}</div>}
            </div>
          )
          : <button type="button" className="quiet-row boxed" onClick={() => setAdding(true)}><Icon.PersonAdd size={16} />{t('space.dlg.searchSignedUp')}</button>)}
        {!space.isDefault && lastAdmin && leaveBlocked && <p className="hint" id="space-last-admin" role="alert">{t('space.dlg.lastAdmin')}</p>}
        {!members && !memberError && <p className="hint"><LoadingText /></p>}
        <ul className="user-list space-members" {...guard}>
          {(members || []).map((m) => (
            <li key={m.id}>
              <span className="avatar-wrap"><Avatar id={m.id} name={m.name} />{online?.has(m.id) && <i className="presence" />}</span>
              <span className="member-text">
                <span className="member-name">{m.name}{m.id === user.id && <span className="me-tag">{t('room.info.me')}</span>}{m.spaceAdmin && <span className="me-tag">{t('space.dlg.spaceAdmin')}</span>}{m.disabled && <span className="me-tag" title={t('space.dlg.disabledTip')}>{t('room.people.disabled')}</span>}{m.hidden && <span className="me-tag" title={t('space.dlg.hiddenTip')}>{t('space.dlg.hidden')}</span>}{m.selfHidden && <span className="me-tag" title={t('space.dlg.selfHiddenTip')}>{t('space.dlg.selfHidden')}</span>}</span>
                {(m.title || m.email) && <span className="member-sub">{[m.title, m.email].filter(Boolean).join(' · ')}</span>}
              </span>
              {manage && (m.id !== user.id || m.spaceAdmin || !m.disabled) && (
                <button type="button" className="icon-btn" aria-label={t('space.dlg.memberMenu', { name: m.name })} title={t('nav.row.more')} aria-haspopup="menu" aria-expanded={row?.id === m.id}
                  onClick={(e) => setRow(row?.id === m.id ? null : { id: m.id, anchor: e.currentTarget })}><Icon.More size={16} /></button>
              )}
            </li>
          ))}
        </ul>
        {memberError && <FailRow later={!!members} error={memberError} onRetry={load} />}
        {row && rowOf && (
          <Menu anchor={row.anchor} align="right" label={t('space.dlg.memberMenu', { name: rowOf.name })} onClose={() => setRow(null)}>
            {rowOf.spaceAdmin
              ? <MenuItem icon={<Icon.Shield size={16} />} disabled={!rowOf.disabled && admins <= 1} hint={!rowOf.disabled && admins <= 1 ? t('space.dlg.needOneAdmin') : undefined} onClick={() => { setRow(null); void setAdmin(rowOf, false); }}>{t('space.dlg.revokeAdmin')}</MenuItem>
              : !rowOf.disabled && <MenuItem icon={<Icon.Shield size={16} />} onClick={() => { setRow(null); void setAdmin(rowOf, true); }}>{t('space.dlg.grantAdmin')}</MenuItem>}
            {rowOf.id !== user.id && <MenuItem icon={<Icon.Exit size={16} />} danger={!kickBlock(rowOf)} disabled={!!kickBlock(rowOf)} hint={kickBlock(rowOf) || undefined} onClick={() => { setRow(null); setAsk({ type: 'remove', m: rowOf }); }}>{t('space.dlg.kick')}</MenuItem>}
          </Menu>
        )}
        {orphans.length > 0 && (
          <>
            <div className="mini-label space-orphans-head">{t('space.dlg.orphans')} <span>{t('space.dlg.orphanCount', { n: orphans.length })}</span></div>
            <ul className="user-list space-members" {...guard}>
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
        {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
      </Modal>
      {ask?.type === 'remove' && canRemoveTarget && (
        <Confirm title={t('space.dlg.askKick', { name: removeTarget.name })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'leave' && (
        <ExitConfirm space={space.id} title={t('space.dlg.askLeave', { name: space.name })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'delete' && (
        <ExitConfirm space={space.id} title={t('space.dlg.askDelete', { name: space.name, rooms: roomCount, restore: !!space.org })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
      {ask?.type === 'deleteRooms' && (
        <ExitConfirm space={space.id} title={t('space.dlg.askAgain', { message: ask.message })} onClose={() => setAsk(null)} onConfirm={confirmAsk} />
      )}
    </>
  );
}
