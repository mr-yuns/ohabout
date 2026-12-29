// 진행 방식 카드(새 방 창)와 "내 방식으로 저장" 칸(새 방 창·방 설정). 판단은 lib/presets.js 가 맡습니다.
import React, { useEffect, useState } from 'react';
import { BusyButton, Confirm, FailRow, Icon, Menu, MenuItem, Modal, SlideGroup, radioKeys, radioTabs } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { useT } from '../lib/i18n.jsx';
import { BUILTIN_PRESETS, PRESETS_MAX, PRESET_NAME_MAX, mineKey, presetCardDesc, presetNameProblem, presetPayload, presetSaveProblem, presetSummary } from '../lib/presets.js';
import { useReread } from '../lib/useReread.js';

const PRESETS_PATH = '/api/me/stage-presets';

/**
 * 내 방식 목록을 서버에서 읽습니다. 읽기 전과 읽지 못한 동안은 null(몇 개인지 모름).
 * 내 방식을 모르는 예전 서버(없는 경로 not_found)만 빈 목록으로 두고, 그 밖의 실패는 load.failed 로 알려 그 자리 한 줄(FailRow, load.retry)로 다시 읽게 합니다.
 * 돌려주는 값: [mine, setMine, { failed, retry }]
 */
export function useMyPresets(enabled = true) {
  const [mine, setMine] = useState(null);
  const [failed, setFailed] = useState(false);
  const again = useReread();
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    window.room.api('GET', PRESETS_PATH).then((r) => { if (alive) { setMine(Array.isArray(r?.presets) ? r.presets : []); setFailed(false); } }).catch((e) => {
      if (!alive) return;
      if (e?.code === 'not_found') { setMine([]); setFailed(false); }
      else setFailed(true);
    }).finally(() => { if (alive) again.done(); });
    return () => { alive = false; };
  }, [enabled, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return [mine, setMine, { failed, retry: again.reread }];
}

// 실패 글: 무엇이 안 됐는지(사전 열쇠) + 서버가 준 까닭이 있으면 이어 붙여요.
const failText = (what, e) => `${what}${e?.message ? ` ${e.message}` : ''}`;

// 진행 방식 카드: 내장 방식(기능 개발·이슈 처리·공동 업무·자유 논의) → 내 방식 카드 → 맨 끝 [+ 저장] 카드(aside, 자유 논의일 때는 부르는 쪽이 넣지 않음).
// 모든 카드는 같은 크기(이름 한 줄 + 짧은 설명 한 줄, 넘치면 말줄임)이고 고른 카드 하나만 강조합니다. 카드는 라디오(radiogroup)이고,
// Tab 은 고른 카드 하나에만 서며 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys). 내 방식 카드의 ⋯ 와 [+ 저장] 은 따로 Tab 이 섭니다.
// 내 방식 카드 오른쪽 위 ⋯ 는 카드 고르기와 따로 눌리고(고르지 않음), 이름 바꾸기·지금 내용으로 덮어쓰기·지우기 메뉴를 엽니다.
// current: 덮어쓸 때 쓸 지금 내용 { stages, flow, guide }. canOverwrite: 덮어쓸 수 있는지(자유 논의를 고른 동안에는 막음, [+ 저장] 카드를 숨기는 조건과 같음)
// load: useMyPresets 의 { failed, retry }. 목록을 읽지 못했으면 카드 아래 한 줄(FailRow).
export function PresetCards({ value, onPick, mine, onMine, space, current, canOverwrite = true, aside, load }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null); // { id, anchor }
  const [renaming, setRenaming] = useState(null); // { id, name }
  const [ask, setAsk] = useState(null); // { kind: 'overwrite'|'remove', preset }
  const [error, setError] = useState('');
  const list = mine || [];
  const replace = (p) => onMine(list.map((x) => (x.id === p.id ? p : x)));
  async function act() {
    const { kind, preset } = ask;
    try {
      if (kind === 'remove') {
        await window.room.api('DELETE', `${PRESETS_PATH}/${preset.id}`);
        onMine(list.filter((x) => x.id !== preset.id));
        if (value === mineKey(preset.id)) onPick('');
      } else {
        const problem = presetSaveProblem({ ...current, mine: list, exceptId: preset.id });
        if (problem) throw new Error(problem);
        const r = await window.room.api('PATCH', `${PRESETS_PATH}/${preset.id}`, presetPayload(current));
        replace(r.preset);
      }
      setError('');
    } catch (e) { setError(failText(t(kind === 'remove' ? 'presets.card.removeFailed' : 'presets.card.overwriteFailed'), e)); }
    setAsk(null);
  }
  const pick = (key) => { setError(''); onPick(key); };
  const menuPreset = menu && list.find((p) => p.id === menu.id);
  const tabAt = radioTabs([...BUILTIN_PRESETS.map((p) => value === p.key), ...list.map((p) => value === mineKey(p.id))]);
  return (
    <>
      <SlideGroup className="preset-grid" variant="ring" role="radiogroup" aria-label={t('presets.card.groupLabel')} onKeyDown={radioKeys}>
        {BUILTIN_PRESETS.map((p, i) => {
          const desc = presetCardDesc(p.key, { space });
          return (
            <button key={p.key} type="button" role="radio" aria-checked={value === p.key} className={`seg-item tall preset-card${value === p.key ? ' on' : ''}`} title={[p.name, desc].filter(Boolean).join(' · ')} tabIndex={tabAt(i)} onClick={() => pick(p.key)}>
              <span className="seg-label">{p.name}</span>
              {desc && <span className="seg-desc">{desc}</span>}
            </button>
          );
        })}
        {list.map((p, i) => {
          const on = value === mineKey(p.id);
          const desc = presetCardDesc(mineKey(p.id), { mine: list });
          return (
            <div key={p.id} className={`seg-item tall preset-card mine${on ? ' on' : ''}`}>
              <button type="button" role="radio" aria-checked={on} className="preset-card-pick" title={`${p.name} · ${desc}`} tabIndex={tabAt(BUILTIN_PRESETS.length + i)} onClick={() => pick(mineKey(p.id))}>
                <span className="seg-label"><Icon.Star size={11} className="preset-mine-star" />{p.name}</span>
                <span className="seg-desc">{desc}</span>
              </button>
              <button type="button" className="preset-card-more" aria-haspopup="menu" aria-expanded={menu?.id === p.id} aria-label={t('presets.card.moreLabel', { name: p.name })} title={t('presets.card.moreTip')}
                onClick={(e) => { e.stopPropagation(); const anchor = e.currentTarget; setMenu((m) => (m?.id === p.id ? null : { id: p.id, anchor })); }}><Icon.More size={14} /></button>
            </div>
          );
        })}
        {aside}
      </SlideGroup>
      {load?.failed && <FailRow beside onRetry={load.retry} />}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
      {menuPreset && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={16} />} onClick={() => { setMenu(null); setError(''); setRenaming({ id: menuPreset.id, name: menuPreset.name }); }}>{t('presets.card.rename')}</MenuItem>
          {canOverwrite && <MenuItem icon={<Icon.Download size={16} />} onClick={() => { setMenu(null); setAsk({ kind: 'overwrite', preset: menuPreset }); }}>{t('presets.card.overwrite')}</MenuItem>}
          <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { setMenu(null); setAsk({ kind: 'remove', preset: menuPreset }); }}>{t('common.delete')}</MenuItem>
        </Menu>
      )}
      {renaming && (
        <RenameDialog preset={renaming} mine={list} onClose={() => setRenaming(null)} onDone={(p) => { replace(p); setRenaming(null); }} />
      )}
      {ask && (
        <Confirm title={t(ask.kind === 'remove' ? 'presets.card.askRemove' : 'presets.card.askOverwrite', { name: ask.preset.name })}
          onClose={() => setAsk(null)} onConfirm={act} />
      )}
    </>
  );
}

/** [+ 저장] 카드: 진행 방식 카드 격자의 맨 끝. 저장 칸을 열어도 강조하지 않습니다(강조는 고른 방식 카드 하나만). 내 방식이 가득 차면 막고 이유를 툴팁으로 보입니다.
 * 목록을 아직 모르면(읽는 중·읽지 못함, mine null) 몇 개인지 알 수 없으므로 막습니다(0개로 보고 저장하게 두지 않음). */
export function PresetSaveCard({ open, mine, onClick }) {
  const { t } = useT();
  const unknown = mine === null || mine === undefined;
  const full = (mine || []).length >= PRESETS_MAX;
  const blocked = unknown || full;
  const why = unknown ? t('presets.card.loadWait') : full ? t('presets.save.full', { max: PRESETS_MAX }) : undefined;
  return (
    <button type="button" className="seg-item tall preset-card add" aria-expanded={open} aria-disabled={blocked} title={why}
      onClick={() => { if (!blocked) onClick(); }}>
      <span className="seg-label"><Icon.Plus size={14} />{t('presets.save.card')}</span>
      {full && <span className="seg-desc">{t('presets.save.fullDesc', { max: PRESETS_MAX })}</span>}
    </button>
  );
}

// 내 방식 이름 바꾸기: 작은 창
function RenameDialog({ preset, mine, onClose, onDone }) {
  const { t } = useT();
  const [name, setName] = useState(preset.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const problem = presetNameProblem(name, mine, preset.id);
  async function save() {
    if (busy || problem) return;
    setBusy(true);
    setError('');
    try {
      const r = await window.room.api('PATCH', `${PRESETS_PATH}/${preset.id}`, { name });
      onDone(r.preset);
    } catch (e) { setError(failText(t('presets.card.renameFailed'), e)); setBusy(false); }
  }
  return (
    <Modal lockOutside size="sm" title={t('presets.rename.title')} onClose={onClose} dirty={name !== preset.name} foot={(close) => (
      <>
        <button className="btn text" onClick={close}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('presets.rename.busy')} disabled={!!problem} why={problem} onClick={save}>{t('presets.rename.button')}</BusyButton>
      </>
    )}>
      <input className="input" autoFocus data-autofocus value={name} maxLength={PRESET_NAME_MAX} aria-label={t('presets.rename.newName')}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Enter') { e.preventDefault(); save(); } }} />
      {name.trim() && problem && <span className="hint warn" role="alert">{sentenceLines(problem)}</span>}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
    </Modal>
  );
}

// "내 방식으로 저장" 칸: [내 방식으로 저장] 단추를 누르면 그 아래에 열립니다(이름·담길 내용 요약·안내·취소·저장).
// withGuideChoice 면 AI 지침을 함께 담을지 고릅니다(방 설정: 기본 꺼짐, 방의 지침은 방 열쇠로 잠긴 기획이라 그대로 서버에 평문으로 올리지 않게).
export function PresetSaveForm({ mine, stages, flow, guide, withGuideChoice = false, onSaved, onClose }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [withGuide, setWithGuide] = useState(!withGuideChoice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canGuide = withGuideChoice && !!String(guide || '').trim(); // 봇 지침이 없는 채널에는 담을 것이 없어 고르지 않아요
  const shownGuide = withGuide ? guide : '';
  // 내 방식 목록을 모르면(읽는 중·읽지 못함) 개수·이름 겹침을 확인할 수 없으므로 저장을 막습니다.
  const problem = mine ? presetSaveProblem({ name, stages, guide: shownGuide, mine }) : t('presets.card.loadWait');
  async function save() {
    if (busy || problem) return;
    setBusy(true);
    setError('');
    try {
      const r = await window.room.api('POST', PRESETS_PATH, presetPayload({ name, stages, flow, guide: shownGuide }));
      onSaved?.(r.preset);
      onClose();
    } catch (e) { setError(failText(t('presets.card.saveFailed'), e)); setBusy(false); }
  }
  return (
    <div className="preset-save">
      <div className="preset-save-row">
        <input className="input" autoFocus value={name} maxLength={PRESET_NAME_MAX} placeholder={t('presets.save.namePh')} aria-label={t('presets.save.nameLabel')}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          }} />
        <button type="button" className="btn text sm" onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary sm" busy={busy} busyText={t('presets.save.busy')} disabled={!!problem} why={problem} onClick={save}>{t('common.save')}</BusyButton>
      </div>
      {canGuide && (
        <label className="preset-save-check"><input type="checkbox" checked={withGuide} onChange={(e) => setWithGuide(e.target.checked)} />{t('presets.save.withGuide')}</label>
      )}
      {/* 방 열쇠로 잠긴 이 방의 지침이 평문으로 서버에 올라가므로, 켠 동안은 늘 보이게 알립니다. */}
      {canGuide && withGuide && <span className="hint warn">{sentenceLines(t('presets.save.guideWarn'))}</span>}
      {/* 담길 내용 요약(바뀌는 글)은 칸 아래에 */}
      <span className="preset-save-sum"><span className="hint">{presetSummary({ stages, flow, guide: shownGuide })}</span></span>
      {name.trim() && problem && <span className="hint warn" role="alert">{sentenceLines(problem)}</span>}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
    </div>
  );
}

/** [내 방식으로 저장] 보조 단추 */
export function PresetSaveButton({ open, onClick }) {
  const { t } = useT();
  return <button type="button" className="btn sm preset-save-btn" aria-expanded={open} onClick={onClick}>{t('presets.save.button')}</button>;
}
