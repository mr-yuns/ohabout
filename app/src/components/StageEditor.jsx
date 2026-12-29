import React, { useLayoutEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, Icon, Menu, MenuItem, Modal } from '../ui.jsx';
import { STAGES_MAX, STAGES_MIN, STAGE_LABEL_MAX, STAGE_ROLES_MAX, STAGE_ROLE_MAX, followStageSnap, moveStage, sameStages, newStageKeys, renameStage, slotToIndex, snapshotStages, stageErrors, stageKeysStale, stageLabelOf, stageRoles, stagesHold, roleLabel } from '../lib/stages.js';
import { defaultsOver, differsFrom, losesTasks, putStageBack, stageHasTasks, tidyStages } from '../lib/stageEdit.js';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';
import { useLeaveSave, useLeaveTyped, worthTelling } from '../lib/leaveSave.js';
import { STAGE_ROLE_CHOICES, addRole, roleCells, rolesHint, rolesText, sameRole, stepRoles, stepperFit, toggleRole } from '../lib/flow.js';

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

// 담당 역할 고르기: 그 줄의 역할 칸에서 열리는 작은 창. 정해 둔 역할은 체크로 켜고 끄고, 그 밖의 이름은 맨 아래에 직접 입력합니다(0~5개, Enter 없이 메뉴를 닫아도 넣어요).
function RolesMenu({ beside = true, anchor, stage, last, field, onChange, onClose }) {
  const { t } = useT();
  const roles = stageRoles(stage);
  const [text, setText] = useState('');
  const full = roles.length >= STAGE_ROLES_MAX;
  const has = (n) => roles.some((r) => sameRole(r, n));
  const custom = roles.filter((r) => !STAGE_ROLE_CHOICES.some((p) => sameRole(p, r)));
  const add = () => { onChange(addRole(roles, text)); setText(''); };
  // 칸의 글을 바로 읽어요: 한글을 조합하는 중에 바깥을 눌러도 보이는 글자 그대로 들어가게. 이미 있는 역할이면 바꾸지 않아요
  const leave = () => { const next = addRole(roles, field.current?.value); if (next !== roles) onChange(next); onClose(); };
  return (
    <Menu anchor={anchor} align="right" beside={beside} width={272} onClose={leave} reflow={roles.join('|')}>
      <div className="menu-label">{t('presets.editor.rolesLabel', { max: STAGE_ROLES_MAX })}</div>
      {STAGE_ROLE_CHOICES.map((p) => (
        <MenuItem key={p} checked={has(p)} disabled={!has(p) && full} onClick={() => onChange(toggleRole(roles, p))}>{roleLabel(p, t)}</MenuItem>
      ))}
      {custom.map((r) => <MenuItem key={r} checked title={t('presets.editor.removeRole')} onClick={() => onChange(toggleRole(roles, r))}>{r}</MenuItem>)}
      <div className="roles-input">
        <input ref={field} className="input" value={text} maxLength={STAGE_ROLE_MAX} placeholder={t('presets.editor.customPh')} title={t('presets.editor.customTip')} disabled={full} aria-label={t('presets.editor.customLabel')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      </div>
      {rolesHint(stage, last) && <div className="menu-label roles-hint">{rolesHint(stage, last)}</div>}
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

// 단계 줄들: 한 줄에 단계 하나(≡ · 번호 · 이름 · 담당 역할 · 휴지통). 이름 고치기·추가·삭제·끌어서(또는 ↑↓) 옮기기·담당 역할.
// keys: 줄마다의 화면용 열쇠(value 와 같은 순서). 옮기기·지우기·추가 때 함께 바꿔 입력칸이 자기 단계를 따라가요.
// put(목록, 열쇠들): 고친 목록을 돌려줘요. live(바로 저장하는 창)면 onDone 이 저장할 때(칸을 떠남·놓음·메뉴를 닫음)를 알려 줘요.
function StageRows({ value, base = null, keys, current, tasks = null, live = false, kept = '', put, onDone = () => {}, mayRemove = () => true, onRemoved = null, onBlocked = null }) {
  const { t } = useT();
  const [drag, setDrag] = useState(null); // { from, slot } 끄는 줄 번호와 놓일 틈 번호
  const [menu, setMenu] = useState(null); // 담당 역할을 고르는 줄 { key, anchor }
  const [touched, setTouched] = useState(() => new Set()); // 이름 칸을 한 번 떠난 줄의 열쇠(빈 이름 오류를 그때부터 보임)
  const handles = useRef([]);
  const inputs = useRef([]);
  const focus = (list, i) => requestAnimationFrame(() => list.current[i]?.focus());
  const set = (i, patch) => put(value.map((s, k) => (k === i ? { ...s, ...patch } : s)), keys);
  const move = (from, to) => { put(moveStage(value, from, to), moveStage(keys, from, to)); onDone(); };
  const remove = (i) => {
    if (stageHasTasks(value[i], tasks)) return onBlocked?.(keys[i]);
    if (menu?.key === keys[i]) setMenu(null);
    if (!mayRemove(value[i])) return undefined;
    put(value.filter((_, k) => k !== i), keys.filter((_, k) => k !== i));
    onRemoved?.(value[i], value);
    onDone();
    // 지우면 휴지통 단추도 사라지므로 같은 자리(마지막 줄이었으면 앞 줄)로 포커스를 옮깁니다. 바로 저장하는 창에서는 이름 칸이 열린 것처럼 보이지 않게 손잡이로요.
    return focus(live ? handles : inputs, Math.min(i, value.length - 2));
  };
  const add = () => {
    if (value.length >= STAGES_MAX) return;
    const [key] = newStageKeys(1);
    put([...value, { label: '', ...(live ? { key } : {}) }], [...keys, key]);
    focus(inputs, value.length);
  };
  const shift = (i, d) => {
    if (i + d < 0 || i + d >= value.length) return;
    move(i, i + d);
    focus(handles, i + d);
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
  const { rows: errors, rest } = stageErrors(value, { base, touched: new Set(value.map((_, i) => i).filter((i) => touched.has(keys[i]))) });
  const menuIdx = menu ? keys.indexOf(menu.key) : -1;
  // 역할을 적던 채로 화면이 사라져도(단축키·알림으로 다른 대화로 감·앱을 끔) 메뉴를 닫은 것과 같이 넣어요.
  const roleField = useRef(null);
  useLeaveTyped(() => {
    if (menuIdx < 0) return;
    const roles = stageRoles(value[menuIdx]);
    const next = addRole(roles, roleField.current?.value);
    if (next !== roles) { set(menuIdx, { roles: next }); onDone(); }
  });
  return (
    <>
      <ol className="stage-rows" onDrop={drop} onDragOver={(e) => drag && e.preventDefault()}>
        {value.map((s, i) => {
          const last = i === value.length - 1;
          const cells = roleCells(s, last);
          const key = keys[i];
          const busy = stageHasTasks(s, tasks); // 할 일이 있는 단계는 삭제할 수 없어요(D-19)
          const few = value.length <= STAGES_MIN;
          return (
            <li key={key} className={`stage-row${drag?.from === i ? ' dragging' : ''}${showLine(i) ? ' line-before' : ''}${showLine(i + 1) && last ? ' line-after' : ''}`} onDragOver={(e) => over(e, i)}>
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
                    onChange={(e) => set(i, renameStage(s, e.target.value))} onKeyDown={(e) => onNameKey(e, i)}
                    onBlur={() => { setTouched((seen) => (seen.has(key) ? seen : new Set(seen).add(key))); onDone(); }} />
                  {current && s.id === current && <span className="stage-now">{t('presets.editor.now')}</span>}
                </span>
                <button type="button" className={`stage-roles-btn${cells.text ? ' none' : ''}`} aria-haspopup="menu" aria-expanded={menu?.key === key} aria-label={t('presets.editor.rolesBtnLabel', { n: i + 1, roles: rolesText(s, last) })} title={t('presets.editor.rolesBtnTip', { roles: rolesText(s, last) })}
                  onClick={(e) => { const anchor = e.currentTarget; setMenu((m) => (m?.key === key ? null : { key, anchor })); }}>
                  {cells.chips.map((r) => <span key={r} className="role-chip">{r}</span>)}
                  {cells.more > 0 && <span className="role-more">+{cells.more}</span>}
                  {cells.text && <span className="role-none">{live ? t('presets.editor.addRole') : cells.text}</span>}
                  <Icon.Down size={12} />
                </button>
                <button type="button" className={`stage-x${busy ? ' kept' : ''}`} disabled={few} aria-disabled={busy || undefined} aria-label={t('presets.editor.removeLabel', { n: i + 1 })} title={few ? t('presets.stages.minTip', { min: STAGES_MIN }) : busy ? t('presets.editor.keep') : t('common.delete')} onClick={() => remove(i)}><Icon.Trash size={15} /></button>
              </div>
              {errors[i] ? <p className="stage-row-err" role="alert">{errors[i]}</p> : kept === key && <p className="stage-row-err stage-row-keep" role="status">{t('presets.editor.keep')}</p>}
            </li>
          );
        })}
      </ol>
      {value.length < STAGES_MAX && <button type="button" className="stage-add" onClick={add}><Icon.Plus size={14} />{t('presets.editor.add')}</button>}
      {rest && <p className="stage-row-err" role="alert">{rest}</p>}
      {menu && menuIdx >= 0 && (
        <RolesMenu field={roleField} beside={!live} anchor={menu.anchor} stage={value[menuIdx]} last={menuIdx === value.length - 1} onChange={(roles) => set(menuIdx, { roles })} onClose={() => { setMenu(null); onDone(); }} />
      )}
    </>
  );
}

// 진행 단계 편집기(채널 만들기·워크스페이스 기본값): 그 창의 [만들기]·[저장]이 저장해요.
// 평소에는 가로 한 줄 보기 + [고치기]. 누르면 그 자리에서 목록이 열리고 그 시점의 목록을 기억해 둡니다: [취소] 는 그 목록으로 되돌리고, [완료] 는 지금 목록을 둔 채 접습니다.
// value: [{ id?, label, roles? }] 순서대로. 고칠 때마다 onChange 로 새 목록을 돌려줍니다. defaults: [기본값으로] 가 되돌아갈 목록.
export default function StageEditor({ value, onChange: onChangeProp, defaults, current }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const snap = useRef(null); // 편집을 시작한 시점의 목록([취소]가 되돌아갈 곳). 편집 중 밖에서 목록이 통째로 바뀌면 그 목록으로 옮깁니다.
  const foldButton = useRef(null); // [고치기]: [완료]·[취소]로 접은 뒤 포커스를 돌려줄 곳
  // 밖에서 목록이 통째로 바뀌었으면(줄 수가 다르거나, 이 편집기가 내보낸 것과 다른 내용) 열쇠를 새로 만듭니다(lib/stages.js stageKeysStale).
  const keys = useRef([]);
  const sent = useRef(value); // 이 편집기가 마지막으로 내보낸(또는 받은) 목록
  const stale = stageKeysStale(keys.current.length, value, sent.current);
  if (stale) keys.current = newStageKeys(value.length);
  // 밖에서 내용이 바뀌었는지는 담당 역할까지 봅니다(열쇠는 이름·번호만 보지만, [취소]가 다른 사람의 역할 변경도 되돌리지 않게).
  const external = value !== sent.current && Array.isArray(sent.current) && !sameStages(value, sent.current);
  snap.current = followStageSnap(snap.current, stale || external, value);
  sent.current = value;
  const put = (next, nextKeys = newStageKeys(next.length)) => { keys.current = nextKeys; sent.current = next; onChangeProp(next); };
  // 접으면 눌렀던 단추가 사라지므로 [고치기]로 포커스를 옮깁니다(키보드로 눌러도 포커스가 문서 맨 앞으로 가지 않게).
  const close = () => { setOpen(false); requestAnimationFrame(() => foldButton.current?.focus()); };
  if (!open) {
    return (
      <div className="stage-fold">
        <Stepper list={value} current={current} />
        <button type="button" ref={foldButton} className="btn sm" onClick={() => { snap.current = snapshotStages(value); setOpen(true); }}>{t('presets.editor.fix')}</button>
      </div>
    );
  }
  const problem = stagesHold(value);
  return (
    <div className="stage-edit">
      <StageRows value={value} keys={keys.current} current={current} put={put} />
      <div className="stage-foot">
        <button type="button" className="btn text sm" onClick={() => put(defaultsOver(value, defaults))}>{t('presets.editor.reset')}</button>
        <button type="button" className="btn text sm" onClick={() => { if (snap.current) put(snap.current); close(); }}>{t('common.cancel')}</button>
        <BusyButton className="btn primary sm" disabled={!!problem} why={problem} onClick={close}>{t('presets.editor.done')}</BusyButton>
      </div>
    </div>
  );
}

// 채널 설정의 "단계 5개 · 고치기 ›" 한 줄과, 누르면 열리는 "단계 고치기" 창. 좁은 옆 칸에서 이름이 잘리지 않게 창에서 고쳐요.
// 저장 단추 없이 고치는 대로 저장해요(lib/stageEdit.js, iPhone 의 진행 단계 설정과 같음). [완료]는 남은 것을 저장하고 닫아요. 저장하지 못했으면 창을 그대로 두고 까닭을 말해요.
export function StageWindow({ saver, state, defaults, current, tasks, onToast = null }) {
  const { t } = useT();
  const { list, error } = state;
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [kept, setKept] = useState(''); // 할 일이 있어서 삭제하지 못한 줄의 열쇠(까닭 한 줄)
  const [undo, setUndo] = useState(null); // 방금 삭제한 단계 { stage, before }
  const [ask, setAsk] = useState(null); // 물음 { kind: 'gone'(지금 단계 삭제) | 'reset' | 'drop'(저장하지 못한 것을 버리고 닫기), key? }
  const row = useRef(null); // 창을 닫은 뒤 포커스를 돌려줄 곳
  const save = () => void saver.commit();
  const begin = () => { setKept(''); setUndo(null); setOpen(true); };
  const close = () => { setOpen(false); requestAnimationFrame(() => row.current?.focus()); };
  const put = (next) => { setKept(''); setUndo(null); saver.edit(next); };
  // [되돌리기]는 삭제가 저장된 뒤에 보여요: 그사이 할 일이 생겨 서버가 되돌린 단계를 "삭제했어요"라고 말하지 않게
  const removed = async (stage, before) => {
    const saved = saver.saved(stage);
    await saver.commit();
    if (saved && !saver.saved(stage) && !saver.state.list.some((s) => s.key === stage.key)) setUndo({ stage: saved, before });
  };
  // 지금 단계는 먼저 물어요: 되돌려도 지금 단계는 돌아오지 않아서 [되돌리기]를 권하지 않아요
  const mayRemove = (stage) => { if (!stage.id || stage.id !== current) return true; setAsk({ kind: 'gone', key: stage.key }); return false; };
  const finish = async () => {
    const tidy = tidyStages(list, saver.base);
    if (!sameStages(tidy, list)) saver.edit(tidy);
    if (closing || stagesHold(tidy, saver.base)) return;
    setClosing(true);
    try { if (await saver.commit()) close(); } finally { setClosing(false); }
  };
  // 이름이나 역할을 적던 채로 다른 대화로 가도(알림·단축키) 저장해요. 그때 실패하면 창이 없으니 알림으로 말해요
  const left = useLeaveSave(async () => {
    if (!saver.dirty || (await saver.commit())) return true;
    if (saver.failed && left.current && worthTelling(left, saver.failed)) onToast?.(saver.failed.message, null, 'error');
    return false;
  });
  const held = saver.dirty && (error || stagesHold(tidyStages(list, saver.base), saver.base)); // 저장하지 못한 것이 남음
  const leave = () => (held ? setAsk({ kind: 'drop' }) : void finish());
  const next = defaultsOver(list, defaults);
  const goneAt = ask?.kind === 'gone' ? list.findIndex((s) => s.key === ask.key) : -1;
  const answer = {
    gone: () => { put(list.filter((s) => s.key !== ask.key)); save(); },
    reset: () => { setKept(''); setUndo(null); void saver.replace(next); },
    drop: () => { saver.drop(); close(); },
  };
  return (
    <>
      <button type="button" ref={row} className="stage-open" aria-haspopup="dialog" aria-expanded={open} onClick={begin}>
        <span className="stage-open-text"><b>{t('presets.editor.count', { n: list.length })}</b><span>{list.map((s) => stepName(s, t)).join(' · ')}</span></span>
        <span className="stage-open-go">{t('presets.editor.fix')}<Icon.Right size={14} /></span>
      </button>
      {open && <Modal title={t('presets.editor.windowTitle')} size="stages" dirty={false} onClose={leave} foot={<>
        <span className="stage-foot-left">{undo
          ? <span role="status"><span>{t('presets.editor.removed', { stage: stageLabelOf(undo.stage, t) })}</span><button type="button" className="link-btn" onClick={() => { put(putStageBack(list, undo.before, undo.stage)); save(); }}>{t('flow.panel.task.undo')}</button></span>
          : differsFrom(list, defaults) && <button type="button" className="link-btn" onClick={() => setAsk({ kind: 'reset' })}>{t('presets.editor.resetSpace')}</button>}</span>
        <BusyButton className="btn primary" data-autofocus busy={closing} onClick={finish}>{t('presets.editor.done')}</BusyButton>
      </>}>
        <div className="stage-edit" data-autosave={!held || undefined}>
          <StageRows live value={list} base={saver.base} keys={list.map((s) => s.key)} current={current} tasks={tasks} kept={kept || state.kept} put={put} onDone={save} mayRemove={mayRemove} onRemoved={removed} onBlocked={setKept} />
          {error && <p className="stage-row-err" role="alert">{sentenceLines(error.text)}</p>}
        </div>
      </Modal>}
      {goneAt >= 0 && <Confirm title={`${t('room.stageGone.askNow')}\n${t('presets.editor.goneNow', { stage: stepName(list[goneAt > 0 ? goneAt - 1 : 1], t) })}`} confirmLabel={t('room.stageGone.confirm')} danger onClose={() => setAsk(null)} onConfirm={() => { answer.gone(); setAsk(null); }} />}
      {ask?.kind === 'reset' && <Confirm title={[t('presets.editor.resetAsk'), losesTasks(list, next, tasks) && t('presets.editor.resetNote')].filter(Boolean).join('\n')} confirmLabel={t('presets.editor.resetGo')} danger={false} onClose={() => setAsk(null)} onConfirm={() => { answer.reset(); setAsk(null); }} />}
      {ask?.kind === 'drop' && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} confirmLabel={t('common.close')} danger onClose={() => setAsk(null)} onConfirm={() => { answer.drop(); setAsk(null); }} />}
    </>
  );
}
