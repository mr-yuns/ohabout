// 진행 방식 카드(새 방 창)와 "내 방식으로 저장" 칸(새 방 창·방 설정). 판단은 lib/presets.js 가 맡습니다.
import React, { useEffect, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Icon, Menu, MenuItem, Modal, radioKeys, radioTabs } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { BUILTIN_PRESETS, PRESETS_MAX, PRESET_NAME_MAX, mineKey, presetCardDesc, presetNameProblem, presetPayload, presetSaveProblem, presetSummary } from '../lib/presets.js';

const PRESETS_PATH = '/api/me/stage-presets';

export const PRESETS_LOAD_FAILED = '내 방식을 불러오지 못했어요.';
// 목록을 모르는 동안 저장을 막는 까닭(몇 개 저장했는지 알 수 없음)
const PRESETS_LOAD_WAIT = '내 방식을 불러온 뒤 저장할 수 있어요.';

/**
 * 내 방식 목록을 서버에서 읽습니다. 읽기 전과 읽지 못한 동안은 null(몇 개인지 모름).
 * 내 방식을 모르는 예전 서버(없는 경로 not_found)만 빈 목록으로 두고, 그 밖의 실패는 load.failed 로 알려 [다시 시도](load.retry)를 보이게 합니다.
 * 돌려주는 값: [mine, setMine, { failed, retry }]
 */
export function useMyPresets(enabled = true) {
  const [mine, setMine] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    setFailed(false);
    window.room.api('GET', PRESETS_PATH).then((r) => alive && setMine(Array.isArray(r?.presets) ? r.presets : [])).catch((e) => {
      if (!alive) return;
      if (e?.code === 'not_found') setMine([]);
      else setFailed(true);
    });
    return () => { alive = false; };
  }, [enabled, attempt]);
  return [mine, setMine, { failed, retry: () => setAttempt((n) => n + 1) }];
}

const failText = (what, e) => `${what} 못했어요.${e?.message ? ` ${e.message}` : ''}`;

// 진행 방식 카드: 내장 방식(기능 개발·이슈 처리·공동 업무·자유 논의) → 내 방식 카드 → 맨 끝 [+ 저장] 카드(aside, 자유 논의일 때는 부르는 쪽이 넣지 않음).
// 모든 카드는 같은 크기(이름 한 줄 + 짧은 설명 한 줄, 넘치면 말줄임)이고 고른 카드 하나만 강조합니다. 카드는 라디오(radiogroup)이고,
// Tab 은 고른 카드 하나에만 서며 방향키·Home·End 로 고릅니다(ui.jsx 의 radioKeys). 내 방식 카드의 ⋯ 와 [+ 저장] 은 따로 Tab 이 섭니다.
// 내 방식 카드 오른쪽 위 ⋯ 는 카드 고르기와 따로 눌리고(고르지 않음), 이름 바꾸기·지금 내용으로 덮어쓰기·지우기 메뉴를 엽니다.
// current: 덮어쓸 때 쓸 지금 내용 { stages, flow, guide }. canOverwrite: 덮어쓸 수 있는지(자유 논의를 고른 동안에는 막음, [+ 저장] 카드를 숨기는 조건과 같음)
// load: useMyPresets 의 { failed, retry }. 목록을 읽지 못했으면 카드 아래에 알리고 [다시 시도]를 둡니다.
export function PresetCards({ value, onPick, mine, onMine, space, current, canOverwrite = true, aside, load }) {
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
    } catch (e) { setError(failText(kind === 'remove' ? '삭제하지' : '덮어쓰지', e)); }
    setAsk(null);
  }
  const pick = (key) => { setError(''); onPick(key); };
  const menuPreset = menu && list.find((p) => p.id === menu.id);
  const tabAt = radioTabs([...BUILTIN_PRESETS.map((p) => value === p.key), ...list.map((p) => value === mineKey(p.id))]);
  return (
    <>
      <div className="preset-grid" role="radiogroup" aria-label="진행 방식" onKeyDown={radioKeys}>
        {BUILTIN_PRESETS.map((p, i) => {
          const desc = presetCardDesc(p.key, { space });
          return (
            <button key={p.key} type="button" role="radio" aria-checked={value === p.key} className={`seg-item tall preset-card${value === p.key ? ' on' : ''}`} title={`${p.name} · ${desc}`} tabIndex={tabAt(i)} onClick={() => pick(p.key)}>
              <span className="seg-label">{p.name}</span>
              <span className="seg-desc">{desc}</span>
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
              <button type="button" className="preset-card-more" aria-haspopup="menu" aria-expanded={menu?.id === p.id} aria-label={`‘${p.name}’ 방식 이름 바꾸기·덮어쓰기·삭제`} title="이름 바꾸기·덮어쓰기·삭제"
                onClick={(e) => { e.stopPropagation(); const anchor = e.currentTarget; setMenu((m) => (m?.id === p.id ? null : { id: p.id, anchor })); }}><Icon.More size={14} /></button>
            </div>
          );
        })}
        {aside}
      </div>
      {load?.failed && <ErrorLine text={PRESETS_LOAD_FAILED} onRetry={load.retry} />}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
      {menuPreset && (
        <Menu anchor={menu.anchor} align="right" onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={16} />} onClick={() => { setMenu(null); setError(''); setRenaming({ id: menuPreset.id, name: menuPreset.name }); }}>이름 바꾸기</MenuItem>
          {canOverwrite && <MenuItem icon={<Icon.Refresh size={16} />} onClick={() => { setMenu(null); setAsk({ kind: 'overwrite', preset: menuPreset }); }}>지금 내용으로 덮어쓰기</MenuItem>}
          <MenuItem icon={<Icon.Trash size={16} />} danger onClick={() => { setMenu(null); setAsk({ kind: 'remove', preset: menuPreset }); }}>삭제</MenuItem>
        </Menu>
      )}
      {renaming && (
        <RenameDialog preset={renaming} mine={list} onClose={() => setRenaming(null)} onDone={(p) => { replace(p); setRenaming(null); }} />
      )}
      {ask && (
        <Confirm title={ask.kind === 'remove' ? `‘${ask.preset.name}’ 방식을 삭제할까요?\n되돌릴 수 없고, 이미 만든 채널은 그대로예요.` : `‘${ask.preset.name}’ 방식을 지금 내용으로 덮어쓸까요?`}
          onClose={() => setAsk(null)} onConfirm={act} />
      )}
    </>
  );
}

/** [+ 저장] 카드: 진행 방식 카드 격자의 맨 끝. 저장 칸을 열어도 강조하지 않습니다(강조는 고른 방식 카드 하나만). 내 방식이 가득 차면 막고 이유를 툴팁으로 보입니다.
 * 목록을 아직 모르면(읽는 중·읽지 못함, mine null) 몇 개인지 알 수 없으므로 막습니다(0개로 보고 저장하게 두지 않음). */
export function PresetSaveCard({ open, mine, onClick }) {
  const unknown = mine === null || mine === undefined;
  const full = (mine || []).length >= PRESETS_MAX;
  const blocked = unknown || full;
  const why = unknown ? PRESETS_LOAD_WAIT : full ? `내 방식은 ${PRESETS_MAX}개까지예요. 사용하지 않는 방식을 삭제해 주세요.` : '지금 진행 단계·작업 흐름·봇 지침을 내 방식으로 저장해요.';
  return (
    <button type="button" className="seg-item tall preset-card add" aria-expanded={open} aria-disabled={blocked} title={why}
      onClick={() => { if (!blocked) onClick(); }}>
      <span className="seg-label"><Icon.Plus size={14} />저장</span>
      <span className="seg-desc">{full ? `${PRESETS_MAX}개까지 저장해요` : '내 방식으로'}</span>
    </button>
  );
}

// 내 방식 이름 바꾸기: 작은 창
function RenameDialog({ preset, mine, onClose, onDone }) {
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
    } catch (e) { setError(failText('이름을 바꾸지', e)); setBusy(false); }
  }
  return (
    <Modal lockOutside size="sm" title="내 방식 이름 바꾸기" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="바꾸는 중" disabled={!!problem} title={problem || undefined} onClick={save}>바꾸기</BusyButton>
      </>
    )}>
      <input className="input" autoFocus data-autofocus value={name} maxLength={PRESET_NAME_MAX} aria-label="새 이름"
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
  const [name, setName] = useState('');
  const [withGuide, setWithGuide] = useState(!withGuideChoice);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shownGuide = withGuide ? guide : '';
  // 내 방식 목록을 모르면(읽는 중·읽지 못함) 개수·이름 겹침을 확인할 수 없으므로 저장을 막습니다.
  const problem = mine ? presetSaveProblem({ name, stages, guide: shownGuide, mine }) : PRESETS_LOAD_WAIT;
  async function save() {
    if (busy || problem) return;
    setBusy(true);
    setError('');
    try {
      const r = await window.room.api('POST', PRESETS_PATH, presetPayload({ name, stages, flow, guide: shownGuide }));
      onSaved?.(r.preset);
      onClose();
    } catch (e) { setError(failText('저장하지', e)); setBusy(false); }
  }
  return (
    <div className="preset-save">
      <div className="preset-save-row">
        <input className="input" autoFocus value={name} maxLength={PRESET_NAME_MAX} placeholder="방식 이름 (예: 우리 팀 이슈 처리)" aria-label="내 방식 이름"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          }} />
        <button type="button" className="btn text sm" onClick={onClose}>취소</button>
        <BusyButton className="btn primary sm" busy={busy} busyText="저장하는 중" disabled={!!problem} title={problem || undefined} onClick={save}>저장</BusyButton>
      </div>
      {withGuideChoice && (
        <label className="preset-save-check"><input type="checkbox" checked={withGuide} onChange={(e) => setWithGuide(e.target.checked)} />이 채널의 봇 지침도 서식으로 담기</label>
      )}
      {/* 방 열쇠로 잠긴 이 방의 지침이 평문으로 서버에 올라가므로, 켠 동안은 늘 보이게 알립니다. */}
      {withGuideChoice && withGuide && <span className="hint warn">{sentenceLines('서버 관리자가 이 지침을 볼 수 있어요. 민감한 내용은 담지 마세요.')}</span>}
      {/* 담길 내용 요약(바뀌는 글)은 칸 아래에 */}
      <span className="preset-save-sum"><span className="hint">{presetSummary({ stages, flow, guide: shownGuide })}</span></span>
      {name.trim() && problem && <span className="hint warn" role="alert">{sentenceLines(problem)}</span>}
      {error && <span className="hint warn" role="alert">{sentenceLines(error)}</span>}
    </div>
  );
}

/** [내 방식으로 저장] 보조 단추 */
export const PresetSaveButton = ({ open, onClick }) => (
  <button type="button" className="btn sm preset-save-btn" aria-expanded={open} onClick={onClick}>내 방식으로 저장</button>
);
