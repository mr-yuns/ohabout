import React, { useLayoutEffect, useRef, useState } from 'react';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { STAGES_MAX, STAGES_MIN, STAGE_LABEL_MAX, STAGE_ROLES_MAX, STAGE_ROLE_MAX, followStageSnap, moveStage, sameStages, newStageKeys, slotToIndex, snapshotStages, stageKeysStale, stageLabel, stageLabelOf, stageRoles, stagesProblem, roleLabel } from '../lib/stages.js';
import { useT } from '../lib/i18n.jsx';
import { STAGE_ROLE_CHOICES, addRole, roleCells, rolesHint, rolesText, sameRole, stageRowErrors, stepRoles, stepperFit, toggleRole } from '../lib/flow.js';

// 보기 줄: ① 기획 — ② 디자인 — ③ 퍼블리싱 … 번호가 선으로 이어지고 이름 아래에 담당 역할이 작게 보입니다.
// 폭이 모자라면 앞쪽 단계만 보이고 나머지는 "+N" 한 칸으로 줄입니다(가로로 넘기거나 줄바꿈하지 않음).
// 이름을 아직 적지 않은 단계의 자리 글(줄임표로 두지 않습니다). 기본 단계 이름은 보는 사람의 언어로 보입니다.
const stepName = (s, t) => stageLabelOf(s, t).trim() || t('presets.editor.noName');

function Stepper({ list, current }) {
  const { t } = useT();
  const box = useRef(null);
  const [width, setWidth] = useState(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    setWidth(Math.round(el.getBoundingClientRect().width));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { shown, more } = stepperFit(width, list.length);
  const hidden = list.slice(shown);
  return (
    <ol ref={box} className="stepper" aria-label={t('room.dlg.stages')}>
      {list.slice(0, shown).map((s, i) => {
        const roles = stepRoles(s, i === list.length - 1);
        const name = stepName(s, t);
        return (
          <li key={s.id || `n-${i}`} className={`step${current && s.id === current ? ' now' : ''}`} title={roles ? t('presets.editor.stepTitle', { name, roles }) : name}>
            <span className="step-n">{i + 1}</span>
            <span className="step-name">{name}</span>
            <span className="step-roles">{roles}</span>
          </li>
        );
      })}
      {more > 0 && (
        <li className="step more" title={hidden.map((s, k) => `${shown + k + 1}. ${stepName(s, t)}`).join('\n')}>
          <span className="step-n">+{more}</span>
          <span className="step-name">{t('presets.editor.more')}</span>
          <span className="step-roles" />
        </li>
      )}
    </ol>
  );
}

// 담당 역할 고르기: 그 줄의 역할 칸에서 열리는 작은 창. 정해 둔 역할은 체크로 켜고 끄고, 그 밖의 이름은 맨 아래에 직접 입력합니다(0~5개).
function RolesMenu({ anchor, stage, last, onChange, onClose }) {
  const { t } = useT();
  const roles = stageRoles(stage);
  const [text, setText] = useState('');
  const full = roles.length >= STAGE_ROLES_MAX;
  const has = (n) => roles.some((r) => sameRole(r, n));
  const custom = roles.filter((r) => !STAGE_ROLE_CHOICES.some((p) => sameRole(p, r)));
  const add = () => { onChange(addRole(roles, text)); setText(''); };
  return (
    <Menu anchor={anchor} align="right" beside width={272} onClose={onClose} reflow={roles.join('|')}>
      <div className="menu-label">{t('presets.editor.rolesLabel', { max: STAGE_ROLES_MAX })}</div>
      {STAGE_ROLE_CHOICES.map((p) => (
        <MenuItem key={p} checked={has(p)} disabled={!has(p) && full} onClick={() => onChange(toggleRole(roles, p))}>{roleLabel(p, t)}</MenuItem>
      ))}
      {custom.map((r) => <MenuItem key={r} checked title={t('presets.editor.removeRole')} onClick={() => onChange(toggleRole(roles, r))}>{r}</MenuItem>)}
      <div className="roles-input">
        <input className="input" value={text} maxLength={STAGE_ROLE_MAX} placeholder={t('presets.editor.customPh')} title={t('presets.editor.customTip')} disabled={full} aria-label={t('presets.editor.customLabel')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      </div>
      <div className="menu-label roles-hint">{rolesHint(stage, last)}</div>
    </Menu>
  );
}

const GripDots = () => (
  <svg width="8" height="12" viewBox="0 0 8 12" aria-hidden="true" fill="currentColor">
    <circle cx="1.5" cy="2" r="1" /><circle cx="6.5" cy="2" r="1" />
    <circle cx="1.5" cy="6" r="1" /><circle cx="6.5" cy="6" r="1" />
    <circle cx="1.5" cy="10" r="1" /><circle cx="6.5" cy="10" r="1" />
  </svg>
);

// 진행 단계 편집기(방 만들기·방 설정·공간 기본값에서 같이 씁니다).
// 평소에는 가로 한 줄 보기 + [바꾸기]. 누르면 그 자리에서 한 줄에 단계 하나인 목록이 열리고 그 시점의 목록을 기억해 둡니다: [취소] 는 그 목록으로 되돌리고, [완료] 는 지금 목록을 둔 채 접습니다.
// value: [{ id?, label, roles? }] 순서대로. 이름 고치기·추가·삭제·끌어서(또는 ↑↓) 옮기기·담당 역할·기본값으로. 고칠 때마다 onChange 로 새 목록을 돌려줍니다.
// defaults: [기본값으로] 가 되돌아갈 목록. 이름이 같은 단계는 지금 단계의 id 를 이어받습니다(현재 단계가 유지되게).
export default function StageEditor({ value, onChange: onChangeProp, defaults, current }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const snap = useRef(null); // 편집을 시작한 시점의 목록([취소]가 되돌아갈 곳). 편집 중 밖에서 목록이 통째로 바뀌면 그 목록으로 옮깁니다.
  const [drag, setDrag] = useState(null); // { from, slot } 끄는 줄 번호와 놓일 틈 번호
  const [menu, setMenu] = useState(null); // 담당 역할을 고르는 줄 { key, anchor }
  const [touched, setTouched] = useState(() => new Set()); // 이름 칸을 한 번 떠난 줄의 열쇠(빈 이름 오류를 그때부터 보임)
  const handles = useRef([]);
  const inputs = useRef([]);
  const foldButton = useRef(null); // [바꾸기]: [완료]·[취소]로 접은 뒤 포커스를 돌려줄 곳
  // 줄마다의 화면용 열쇠: 목록과 같은 순서로 두고, 옮기기·지우기·추가 때 함께 바꿉니다(새 단계끼리 옮겨도 입력칸이 단계를 따라가게).
  // 밖에서 목록이 통째로 바뀌었으면(줄 수가 다르거나, 이 편집기가 내보낸 것과 다른 내용) 새로 만듭니다(lib/stages.js stageKeysStale).
  const keys = useRef([]);
  const sent = useRef(value); // 이 편집기가 마지막으로 내보낸(또는 받은) 목록
  const stale = stageKeysStale(keys.current.length, value, sent.current);
  if (stale) keys.current = newStageKeys(value.length);
  // 밖에서 내용이 바뀌었는지는 담당 역할까지 봅니다(열쇠는 이름·번호만 보지만, [취소]가 다른 사람의 역할 변경도 되돌리지 않게).
  const external = value !== sent.current && Array.isArray(sent.current) && !sameStages(value, sent.current);
  snap.current = followStageSnap(snap.current, stale || external, value);
  sent.current = value;
  const onChange = (next) => { sent.current = next; onChangeProp(next); };
  // 접으면 눌렀던 단추가 사라지므로 [바꾸기]로 포커스를 옮깁니다(키보드로 눌러도 포커스가 문서 맨 앞으로 가지 않게).
  const close = () => { setOpen(false); setDrag(null); setMenu(null); setTouched(new Set()); requestAnimationFrame(() => foldButton.current?.focus()); };
  const begin = () => { snap.current = snapshotStages(value); setOpen(true); };
  const cancel = () => { const back = snap.current; if (back) { keys.current = newStageKeys(back.length); onChange(back); } close(); };
  if (!open) {
    return (
      <div className="stage-fold">
        <Stepper list={value} current={current} />
        <button type="button" ref={foldButton} className="btn sm" onClick={begin}>{t('presets.editor.change')}</button>
      </div>
    );
  }
  const set = (i, patch) => onChange(value.map((s, k) => (k === i ? { ...s, ...patch } : s)));
  const reset = () => {
    keys.current = newStageKeys(defaults.length);
    setMenu(null);
    onChange(defaults.map((d) => {
      const same = value.find((s) => String(s.label ?? '').trim() === d.label);
      return { ...(same?.id ? { id: same.id } : {}), label: d.label, ...(Array.isArray(d.roles) ? { roles: [...d.roles] } : {}) };
    }));
  };
  // 순서 바꾸기·지우기·추가: 열쇠 목록도 같은 자리로 함께 바꿉니다.
  const move = (from, to) => { keys.current = moveStage(keys.current, from, to); onChange(moveStage(value, from, to)); };
  // 지우면 ✕ 단추도 사라지므로 같은 자리(마지막 줄이었으면 앞 줄)의 이름 칸으로 포커스를 옮깁니다.
  const remove = (i) => {
    if (menu?.key === keys.current[i]) setMenu(null);
    keys.current = keys.current.filter((_, k) => k !== i);
    onChange(value.filter((_, k) => k !== i));
    requestAnimationFrame(() => inputs.current[Math.min(i, value.length - 2)]?.focus());
  };
  const add = () => {
    if (value.length >= STAGES_MAX) return;
    const at = value.length;
    keys.current = [...keys.current, ...newStageKeys(1)];
    onChange([...value, { label: '' }]);
    requestAnimationFrame(() => inputs.current[at]?.focus());
  };
  const shift = (i, d) => {
    if (i + d < 0 || i + d >= value.length) return;
    move(i, i + d);
    requestAnimationFrame(() => handles.current[i + d]?.focus());
  };
  const onGripKey = (e, i) => {
    if (e.key === 'ArrowUp') { e.preventDefault(); shift(i, -1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); shift(i, 1); }
  };
  const onNameKey = (e, i) => {
    if (e.nativeEvent.isComposing || e.key !== 'Enter') return;
    e.preventDefault();
    if (i < value.length - 1) inputs.current[i + 1]?.focus(); else add();
  };
  const over = (e, i) => {
    if (!drag) return;
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const slot = e.clientY < r.top + r.height / 2 ? i : i + 1;
    if (slot !== drag.slot) setDrag({ ...drag, slot });
  };
  const drop = (e) => {
    e.preventDefault();
    if (drag) move(drag.from, slotToIndex(drag.from, drag.slot));
    setDrag(null);
  };
  // 제자리(앞뒤 틈)에는 삽입선을 그리지 않습니다.
  const showLine = (slot) => drag && drag.slot === slot && slot !== drag.from && slot !== drag.from + 1;
  const touchedIdx = new Set(value.map((_, i) => i).filter((i) => touched.has(keys.current[i])));
  const errors = stageRowErrors(value, touchedIdx, stageLabel);
  const problem = stagesProblem(value);
  const menuIdx = menu ? keys.current.indexOf(menu.key) : -1;
  return (
    <div className="stage-edit">
      <ol className="stage-rows" onDrop={drop} onDragOver={(e) => drag && e.preventDefault()}>
        {value.map((s, i) => {
          const last = i === value.length - 1;
          const cells = roleCells(s, last);
          const key = keys.current[i];
          return (
            <li key={keys.current[i]} className={`stage-row${drag?.from === i ? ' dragging' : ''}${showLine(i) ? ' line-before' : ''}${showLine(i + 1) && last ? ' line-after' : ''}`} onDragOver={(e) => over(e, i)}>
              <div className="stage-row-main">
                <button type="button" ref={(el) => { handles.current[i] = el; }} className="stage-grip" draggable aria-label={t('presets.editor.gripLabel', { n: i + 1 })} title={t('presets.editor.gripTip')}
                  onKeyDown={(e) => onGripKey(e, i)}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', String(i));
                    e.dataTransfer.setDragImage(e.currentTarget.closest('.stage-row'), 12, 12);
                    setDrag({ from: i, slot: i });
                  }}
                  onDragEnd={() => setDrag(null)}><GripDots /></button>
                <span className={`stage-num${current && s.id === current ? ' now' : ''}`} aria-hidden="true">{i + 1}</span>
                {/* 기본 단계 이름은 보는 사람의 언어로 보이고, 고치지 않으면 저장된 이름(한국어)이 그대로 올라갑니다. 고치면 쓴 글자가 이름이 됩니다. */}
                <span className="stage-name-cell">
                  <input ref={(el) => { inputs.current[i] = el; }} className={`stage-name-input${errors[i] ? ' invalid' : ''}`} value={stageLabelOf(s, t)} maxLength={STAGE_LABEL_MAX} placeholder={t('presets.editor.namePh')} aria-label={t('presets.editor.nameLabel', { n: i + 1 })} aria-invalid={!!errors[i]}
                    onChange={(e) => set(i, { label: e.target.value })} onKeyDown={(e) => onNameKey(e, i)}
                    onBlur={() => setTouched((seen) => (seen.has(key) ? seen : new Set(seen).add(key)))} />
                  {current && s.id === current && <span className="stage-now">{t('presets.editor.now')}</span>}
                </span>
                <button type="button" className="stage-roles-btn" aria-haspopup="menu" aria-expanded={menu?.key === key} aria-label={t('presets.editor.rolesBtnLabel', { n: i + 1, roles: rolesText(s, last) })} title={t('presets.editor.rolesBtnTip', { roles: rolesText(s, last) })}
                  onClick={(e) => { const anchor = e.currentTarget; setMenu((m) => (m?.key === key ? null : { key, anchor })); }}>
                  {cells.chips.map((r) => <span key={r} className="role-chip">{r}</span>)}
                  {cells.more > 0 && <span className="role-more">+{cells.more}</span>}
                  {cells.text && <span className="role-none">{cells.text}</span>}
                  <Icon.Down size={12} />
                </button>
                <button type="button" className="stage-x" disabled={value.length <= STAGES_MIN} aria-label={t('presets.editor.removeLabel', { n: i + 1 })} title={value.length <= STAGES_MIN ? t('presets.stages.minTip', { min: STAGES_MIN }) : t('common.delete')} onClick={() => remove(i)}><Icon.Close size={14} /></button>
              </div>
              {errors[i] && <p className="stage-row-err" role="alert">{errors[i]}</p>}
            </li>
          );
        })}
      </ol>
      {value.length < STAGES_MAX && <button type="button" className="stage-add" onClick={add}><Icon.Plus size={14} />{t('presets.editor.add')}</button>}
      {problem && !errors.some(Boolean) && value.every((s) => stageLabel(s.label)) && <p className="stage-row-err" role="alert">{problem}</p>}
      <div className="stage-foot">
        <button type="button" className="btn text sm" onClick={reset}>{t('presets.editor.reset')}</button>
        <button type="button" className="btn text sm" onClick={cancel}>{t('common.cancel')}</button>
        <button type="button" className="btn primary sm" disabled={!!problem} title={problem || undefined} onClick={close}>{t('presets.editor.done')}</button>
      </div>
      {menu && menuIdx >= 0 && (
        <RolesMenu anchor={menu.anchor} stage={value[menuIdx]} last={menuIdx === value.length - 1} onChange={(roles) => set(menuIdx, { roles })} onClose={() => setMenu(null)} />
      )}
    </div>
  );
}
