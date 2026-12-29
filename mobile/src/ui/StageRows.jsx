// 진행 단계 고치기(채널 설정 › 진행 단계): 줄마다 번호 · 이름(담당 역할을 정했으면 그 아래) · ≡. 줄을 누르면 그 단계만 고치는 시트가 열리고, ≡ 를 끌면 차례가 바뀌어요.
// 저장 단추는 없어요. 시트를 닫거나 ≡ 를 놓으면 바로 모두에게 바뀌어요(@app/lib/stageEdit.js StageSaver, Mac 의 "단계 고치기" 창과 같은 저장).
// 끌기 어려운 사람을 위한 [위로 옮기기]·[아래로 옮기기]는 화면 읽기에만 들려요. 할 일이 있는 단계는 삭제하지 못해요(D-19).
import React, { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useT } from '@app/lib/i18n.jsx';
import { STAGES_MAX, STAGES_MIN, STAGE_LABEL_MAX, STAGE_ROLES_MAX, STAGE_ROLE_MAX, moveStage, newStageKeys, renameStage, roleLabel, sameStages, stageErrors, stageLabel, stageLabelOf, stageRoles } from '@app/lib/stages.js';
import { STAGE_ROLE_CHOICES, addRole, rolesText, sameRole, toggleRole } from '@app/lib/flow.js';
import { defaultsOver, differsFrom, losesTasks, putStageBack, stageHasTasks, tidyStages } from '@app/lib/stageEdit.js';
import { ConfirmSheet, Icon, Sheet, SheetFooter, haptic } from './parts.jsx';
import { isTextField } from './focusZoom.js';
import { prefersReducedMotion } from './motion.js';
import './stageRows.css';

const nameOf = (s, t) => stageLabelOf(s, t).trim() || t('presets.editor.noName');
const Grip = () => <svg width="18" height="12" viewBox="0 0 18 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M1 1.5h16M1 6h16M1 10.5h16" /></svg>;
const SETTLE_MS = 160; // 놓은 줄이 제자리로 가는 시간(stageRows.css 의 --dur-fast 140 보다 조금 길게)
const EDGE = 72; // 화면 끝에서 이만큼 안쪽이면 목록이 스스로 굴러요

/** 끌던 줄이 들어갈 자리(순수). rows: 줄마다 { top, h }, from: 끌기 시작한 줄, dy: 끈 거리 → { to, offset: 그 자리까지의 거리 } */
export function dropSpot(rows, from, dy) {
  const me = rows[from];
  let to = from;
  let offset = 0;
  if (dy > 0) for (let i = from + 1; i < rows.length && me.top + me.h + dy > rows[i].top + rows[i].h / 2; i += 1) { to = i; offset += rows[i].h; }
  else for (let i = from - 1; i >= 0 && me.top + dy < rows[i].top + rows[i].h / 2; i -= 1) { to = i; offset -= rows[i].h; }
  return { to, offset };
}

/** ≡ 끌기. 손가락을 따라가는 것은 화면을 다시 그리지 않고 그 줄만 옮겨요(매끄럽게). onMove(끈 줄의 열쇠, 놓은 자리에 있던 줄의 열쇠): 끄는 사이 다른 사람이 목록을 바꿔도 다른 줄이 옮겨지지 않게 열쇠로 알려요 */
function useRowDrag(list, onMove) {
  const box = useRef(null);
  const live = useRef(null); // { from, id, startY, y, rows, scroller, top, raf, dy }
  const [drag, setDrag] = useState(null); // { from, to, settle }
  const lift = (dy) => { const el = live.current && box.current?.children[live.current.from]; if (el) el.style.transform = `translateY(${dy}px)`; };
  const track = () => {
    const d = live.current;
    if (!d) return;
    d.dy = d.y - d.startY + (d.scroller ? d.scroller.scrollTop - d.top : 0);
    lift(d.dy);
    const { to } = dropSpot(d.rows, d.from, d.dy);
    if (to !== d.to) { d.to = to; haptic('select'); setDrag({ from: d.from, to, settle: false }); }
  };
  // 목록이 화면보다 길 때: 손가락이 위아래 끝에 있으면 그쪽으로 굴러가요
  const edge = () => {
    const d = live.current;
    if (!d) return;
    d.raf = requestAnimationFrame(edge);
    const s = d.scroller;
    if (!s) return;
    const r = s.getBoundingClientRect();
    const push = d.y < r.top + EDGE ? d.y - (r.top + EDGE) : d.y > r.bottom - EDGE ? d.y - (r.bottom - EDGE) : 0;
    if (!push) return;
    const was = s.scrollTop;
    s.scrollTop = was + Math.max(-12, Math.min(12, push / 5));
    if (s.scrollTop !== was) track();
  };
  const stop = () => { const d = live.current; if (d) cancelAnimationFrame(d.raf); return d; };
  const finish = (d, commit) => {
    live.current = null;
    const { to, offset } = commit ? dropSpot(d.rows, d.from, d.dy) : { to: d.from, offset: 0 };
    const el = box.current?.children[d.from];
    // 새 차례를 그린 바로 뒤에 옮긴 표시를 떼요(그 사이 한 장면이라도 줄이 옛 자리로 튀어 보이지 않게)
    const land = () => { flushSync(() => { setDrag(null); if (to !== d.from) onMove(d.keys[d.from], d.keys[to]); }); if (el) el.style.transform = ''; };
    if (prefersReducedMotion() || !el) { land(); return; }
    setDrag({ from: d.from, to, settle: true });
    el.style.transform = `translateY(${offset}px)`;
    setTimeout(land, SETTLE_MS);
  };
  useLayoutEffect(() => () => { stop(); live.current = null; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const grip = (i) => ({
    onPointerDown: (e) => {
      if (live.current || drag || (e.button ?? 0) !== 0) return;
      const rows = [...box.current.children].map((el) => ({ top: el.offsetTop, h: el.offsetHeight }));
      const scroller = box.current.closest('.scroll');
      e.currentTarget.setPointerCapture?.(e.pointerId);
      live.current = { from: i, to: i, keys: list.map((s) => s.key), id: e.pointerId, startY: e.clientY, y: e.clientY, rows, scroller, top: scroller?.scrollTop || 0, dy: 0, raf: 0 };
      live.current.raf = requestAnimationFrame(edge);
      haptic('press');
      setDrag({ from: i, to: i, settle: false });
    },
    onPointerMove: (e) => { const d = live.current; if (!d || e.pointerId !== d.id) return; d.y = e.clientY; track(); },
    onPointerUp: (e) => { const d = live.current; if (!d || e.pointerId !== d.id) return; stop(); finish(d, true); },
    onPointerCancel: (e) => { const d = live.current; if (!d || e.pointerId !== d.id) return; stop(); finish(d, false); },
  });
  // 비켜 주는 줄들: 끄는 줄의 높이만큼. 끄는 줄 자신은 위 lift 가 옮겨요
  const shift = (i) => {
    if (!drag || i === drag.from) return undefined;
    const h = box.current?.children[drag.from]?.offsetHeight || 52;
    if (i > drag.from && i <= drag.to) return { transform: `translateY(${-h}px)` };
    if (i < drag.from && i >= drag.to) return { transform: `translateY(${h}px)` };
    return undefined;
  };
  return { box, drag, grip, shift };
}

/** 단계 하나를 고치는 시트의 역할 칩: 정해 둔 역할 · 직접 입력한 역할 · [직접 입력] */
function RoleChips({ roles, onChange }) {
  const { t } = useT();
  const [custom, setCustom] = useState(null); // 직접 입력하는 글(null = 접음)
  const full = roles.length >= STAGE_ROLES_MAX;
  const extra = roles.filter((r) => !STAGE_ROLE_CHOICES.some((p) => sameRole(p, r)));
  const add = (text = custom) => { const next = addRole(roles, text); setCustom(null); if (next !== roles) onChange(next); };
  return (
    <div className="field">
      <span className="field-label" id="rs-roles">{t('mobile.stage.roles')}</span>
      <div className="role-chips" role="group" aria-labelledby="rs-roles">
        <button type="button" className={`role-chip${!roles.length ? ' on' : ''}`} aria-pressed={!roles.length} onClick={() => { haptic('select'); onChange([]); }}>{t('flow.roles.botDecides')}</button>
        {[...STAGE_ROLE_CHOICES, ...extra].map((r) => {
          const on = roles.some((x) => sameRole(x, r));
          return <button key={r} type="button" className={`role-chip${on ? ' on' : ''}`} aria-pressed={on} disabled={!on && full} onClick={() => { haptic('select'); onChange(toggleRole(roles, r)); }}>{roleLabel(r, t)}</button>;
        })}
        {custom === null ? <button type="button" className="role-chip dashed" disabled={full} onClick={() => setCustom('')}>{t('presets.editor.customPh')}</button>
          : <input className="role-chip-input" data-scratch="" autoFocus value={custom} maxLength={STAGE_ROLE_MAX} aria-label={t('presets.editor.customLabel')} enterKeyHint="done" onChange={(e) => setCustom(e.target.value)} onBlur={(e) => add(e.target.value)}
            onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); add(); } }} />}
      </div>
      {full ? <span className="field-hint">{t('mobile.stage.rolesFull', { max: STAGE_ROLES_MAX })}</span> : null}
    </div>
  );
}

/**
 * saver·state: useStageSaver 가 준 것. defaults: [워크스페이스 기본 단계로 바꾸기]의 목록. current: 지금 단계의 번호.
 * tasks: 채널의 할 일(할 일이 있는 단계는 삭제할 수 없어요). toast: 삭제한 뒤 [되돌리기]
 */
export function StageRows({ saver, state, defaults, current, tasks = [], toast = null }) {
  const { t } = useT();
  const { list, error, kept } = state;
  const [key, setKey] = useState(''); // 고치는 단계의 열쇠
  const [goneAsk, setGoneAsk] = useState(false);
  const [resetAsk, setResetAsk] = useState(false);
  const at = key ? list.findIndex((s) => s.key === key) : -1;
  const stage = at >= 0 ? list[at] : null;
  const openKey = useRef('');
  openKey.current = key;
  const isNew = !!stage && !stage.id;
  const label = stageLabel(stage?.label);
  // 이름을 저장하지 못하는 까닭(Mac 과 같은 판단). 고치고 있는 단계는 시트에서, 나머지는 그 줄에서 말해요
  const { rows: errors, rest } = stageErrors(list, { base: saver.base, touched: new Set(list.keys()) });
  const clash = label && at >= 0 ? errors[at] : '';
  const save = () => saver.commit();
  const move = (from, to) => { saver.edit(moveStage(saver.state.list, from, to)); void save(); };
  const rowOf = (k) => saver.state.list.findIndex((s) => s.key === k);
  const { box, drag, grip, shift } = useRowDrag(list, (mine, spot) => { if (rowOf(mine) >= 0 && rowOf(spot) >= 0) move(rowOf(mine), rowOf(spot)); });
  const patch = (more) => saver.edit(saver.state.list.map((s) => (s.key === key ? { ...s, ...more } : s)));
  // 역할을 적던 칸은 시트가 닫힌 뒤에 떠날 수도 있어요. 그때는 저장해 줄 [완료]가 더 없으니 바로 저장해요(줄에만 보이고 서버에는 없는 역할이 남지 않게)
  const cast = (roles) => { patch({ roles }); if (openKey.current !== key) void save(); };
  const edit = (s) => { haptic('tap'); setKey(s.key); };
  const add = () => { haptic('tap'); const [k] = newStageKeys(1); saver.edit([...saver.state.list, { key: k, label: '' }]); setKey(k); };
  // 시트를 어떻게 닫아도([완료]·아래로 밀기) 고친 대로 저장해요. 이름을 적지 않은 새 단계는 만들지 않고, 비우거나 겹치는 이름은 저장된 이름으로 둬요(되돌린 단계라 저장된 이름이 없으면 그 줄에 까닭을 남겨요).
  const done = () => {
    const typing = document.activeElement;
    if (isTextField(typing)) flushSync(() => typing.blur()); // 적던 역할은 칸을 떠날 때 들어가요: 먼저 떠나서 이름과 함께 한 번에 저장
    const now = saver.state.list;
    const held = clash && (isNew || saver.saved(stage)) ? now.map((s) => (s.key === key ? { ...s, label: '' } : s)) : now;
    const tidy = tidyStages(held, saver.base);
    if (!sameStages(tidy, now)) saver.edit(tidy);
    setKey('');
    void save();
  };
  const drop = async () => {
    const before = saver.state.list;
    const gone = before.find((s) => s.key === key);
    setGoneAsk(false); setKey('');
    if (!gone) return;
    const saved = saver.saved(gone);
    saver.edit(before.filter((s) => s !== gone));
    await save();
    // 지금 단계는 삭제하기 전에 물었으므로 되돌리기를 권하지 않아요. 그사이 할 일이 생겨 되돌아온 줄에는 까닭이 보여요
    if (saved && gone.id !== current && !saver.saved(gone) && !saver.state.list.some((s) => s.key === gone.key)) {
      toast?.(t('presets.editor.removed', { stage: nameOf(saved, t) }), '', 5000, { label: t('flow.panel.task.undo'), onClick: () => { saver.edit(putStageBack(saver.state.list, before, saved)); void save(); } });
    }
  };
  const near = at > 0 ? list[at - 1] : list[1];
  const next = defaultsOver(list, defaults);
  const busy = stageHasTasks(stage, tasks);
  return (
    <>
      <div className="rs-stage-card">
        <ol ref={box} className={`rs-stage-rows${drag ? ' dragging' : ''}${drag?.settle ? ' settle' : ''}`}>
          {list.map((s, i) => {
            const now = current && s.id === current;
            const who = stageRoles(s).length ? rolesText(s, i === list.length - 1) : '';
            return (
              <li key={s.key} className={drag?.from === i ? 'lift' : undefined} style={shift(i)}>
                <button type="button" className="rs-stage-row" onClick={() => edit(s)}>
                  <span className={`rs-stage-n${now ? ' now' : ''}`}>{i + 1}</span>
                  <span className="nav-text"><span className="rs-stage-name">{nameOf(s, t)}</span>{who ? <span className="nav-sub">{who}</span> : null}{errors[i] && i !== at ? <span className="nav-sub rs-stage-err" role="alert">{errors[i]}</span> : kept === s.key ? <span className="nav-sub" role="status">{t('presets.editor.keep')}</span> : null}</span>
                  {now ? <span className="rs-stage-now">{t('presets.editor.now')}</span> : null}
                </button>
                <span className="rs-stage-grip" aria-hidden="true" {...grip(i)}><Grip /></span>
              </li>
            );
          })}
        </ol>
        {list.length < STAGES_MAX ? <button type="button" className="rs-stage-add" onClick={add}><Icon.Plus size={18} />{t('presets.editor.add')}</button> : null}
      </div>
      {error || rest ? <p className="inline-error" role="alert">{error?.text || rest}</p> : null}
      {differsFrom(list, defaults) ? <button type="button" className="rs-stage-reset" onClick={() => { haptic('tap'); setResetAsk(true); }}>{t('presets.editor.resetSpace')}</button> : null}
      <Sheet open={!!stage && !goneAsk} onClose={done} title={t(isNew ? 'presets.editor.add' : 'presets.editor.oneTitle')}>
        {stage ? (
          <div className="rs-stage-edit">
            <label className="field">
              <span className="field-label">{t('presets.editor.namePh')}</span>
              <input value={stageLabelOf(stage, t)} data-scratch="" maxLength={STAGE_LABEL_MAX} autoFocus={isNew} enterKeyHint="done" onChange={(e) => patch(renameStage(stage, e.target.value))} />
              {clash ? <span className="field-hint warn" role="alert">{clash}</span> : null}
            </label>
            <RoleChips roles={stageRoles(stage)} onChange={cast} />
            {!isNew ? <>
              <div className="sr-only">
                <button type="button" disabled={at === 0} onClick={() => { haptic('select'); move(at, at - 1); }}>{t('mobile.roomSettings.moveUp', { n: at + 1 })}</button>
                <button type="button" disabled={at === list.length - 1} onClick={() => { haptic('select'); move(at, at + 1); }}>{t('mobile.roomSettings.moveDown', { n: at + 1 })}</button>
              </div>
              {busy ? <p className="rs-stage-keep">{t('presets.editor.keep')}</p>
                : list.length > STAGES_MIN ? <button type="button" className="rs-stage-del" onClick={() => { haptic('tap'); if (stage.id === current) setGoneAsk(true); else void drop(); }}>{t('mobile.stage.remove')}</button> : null}
            </> : null}
          </div>
        ) : null}
        <SheetFooter><button type="button" className="btn primary lg wide" disabled={!!clash || (isNew && !label)} onClick={() => { haptic('tap'); done(); }}>{t('presets.editor.done')}</button></SheetFooter>
      </Sheet>
      {/* 지금 단계를 삭제하면 모두의 지금 단계가 앞 단계로 바뀌므로 한 번 물어요(할 일이 없을 때만 여기까지 와요) */}
      <ConfirmSheet open={goneAsk && !!stage} onClose={() => setGoneAsk(false)} title={t('room.stageGone.askNow')} note={near ? t('presets.editor.goneNow', { stage: nameOf(near, t) }) : ''} confirm={t('room.stageGone.confirm')} danger onConfirm={drop} />
      <ConfirmSheet open={resetAsk} onClose={() => setResetAsk(false)} title={t('presets.editor.resetAsk')} note={losesTasks(list, next, tasks) ? t('presets.editor.resetNote') : ''} confirm={t('presets.editor.resetGo')} danger={false} onConfirm={() => { setResetAsk(false); void saver.replace(next); }} />
    </>
  );
}
