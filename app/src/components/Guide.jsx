import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { Markdown } from '../lib/markdown.jsx';
import { sentenceLines } from '../lib/lines.js';
import { LOCKED_LONG } from '../lib/locked.js';
import { GUIDE_MAX, readGuideFiles } from '../lib/guideFile.js';

// 이 방의 AI 지침: 마크다운으로 그리고, 길면 처음 몇 줄만 보여 줍니다.
// 펼치면 지침 전체가 패널 안에서 이어져 보이고(안쪽 스크롤 없음), 접기 단추는 읽는 동안 아래에 붙어 있어요.
export function GuideText({ text, open, onToggle }) {
  const { t } = useT();
  const long = text.length > 400 || text.split('\n').length > 8;
  return (
    <>
      <Markdown text={text} className={`ai-guide ai-text selectable${long && !open ? ' clamped' : ''}`} />
      {long && <div className={`guide-toggle${open ? ' sticky' : ''}`}><button className="link-btn" aria-expanded={open} onClick={onToggle}>{open ? t('settings.guide.less') : t('settings.guide.more')}</button></div>}
    </>
  );
}

// 채널 정보의 "이 방의 AI 지침" 구역(제목 줄 아래의 내용). 구성원 누구나 봐요.
// 고치기는 다른 구역과 같이 제목 줄 오른쪽의 연필 단추(GuideEditButton, 링크 줄의 연필과 같은 모양)로 해요.
export function GuideSection({ room, open, onToggle }) {
  const { t } = useT();
  return room.aiGuideLocked ? <p className="section-empty">{sentenceLines(LOCKED_LONG[room.aiGuideLocked] || LOCKED_LONG.failed)}</p>
    : room.aiGuide ? <GuideText text={room.aiGuide} open={open} onToggle={onToggle} />
      : <p className="section-empty">{t('settings.guide.none')}</p>;
}

// 지침 구역 제목 줄 오른쪽의 연필 단추. 열쇠를 기다리는 중이면 지침 칸이 막혀 있으므로 숨깁니다(링크 줄과 같음).
export function GuideEditButton({ room, canEdit, onEdit }) {
  const { t } = useT();
  if (room.aiGuideLocked === 'waiting' || !canEdit || room.archived) return null;
  const label = room.aiGuide ? t('settings.guide.edit') : t('settings.guide.write');
  return <button type="button" className="room-link-edit fold-edit" aria-label={label} title={label} onClick={onEdit}><Icon.Edit size={14} /></button>;
}

// 지침 입력칸(새 방·방 설정이 같이 씁니다): 직접 쓰기, md·txt 파일 끌어다 놓기·첨부, 글자 수. 한도를 넘으면 칸 아래에 알립니다.
export function GuideEditor({ id, value, onChange, onLoadingChange, disabled = false, placeholder }) {
  const { t } = useT();
  const [file, setFile] = useState(''); // 지침을 가져온 파일 이름(저장하지 않는 화면 상태)
  const [note, setNote] = useState('');
  const [appended, setAppended] = useState(false);
  const input = useRef(null);
  const generation = useRef(0);
  const currentValue = useRef(value);
  currentValue.current = value;
  useEffect(() => () => { generation.current++; onLoadingChange?.(false); }, [onLoadingChange]);
  const load = async (files) => {
    if (!files?.length) return;
    const request = ++generation.current;
    onLoadingChange?.(true);
    const r = await readGuideFiles(Array.from(files));
    if (request !== generation.current) return;
    onLoadingChange?.(false);
    if (value !== currentValue.current) return;
    if (r.error) { setNote(r.error); return; }
    // 이미 적은 지침이 있으면 덮어쓰지 않고 뒤에 붙입니다(쓰던 글이 확인 없이 사라지지 않게). 필요 없는 부분은 지우면 됩니다.
    const before = value.trim();
    onChange(before ? `${value.replace(/\s+$/, '')}\n\n${r.text}` : r.text);
    setAppended(!!before);
    setFile(r.name);
    setNote('');
  };
  const n = value.trim().length;
  return (
    <>
      <textarea id={id} className="input area guide-area" value={value} disabled={disabled} placeholder={placeholder}
        onChange={(e) => { generation.current++; onLoadingChange?.(false); setFile(''); setNote(''); onChange(e.target.value); }}
        onDragOver={(e) => { if (!disabled) e.preventDefault(); }}
        onDrop={(e) => { if (disabled) return; e.preventDefault(); load(e.dataTransfer.files); }} />
      {!disabled && (
        <>
          <input ref={input} type="file" multiple accept=".md,.markdown,.txt" hidden onChange={(e) => { load(e.target.files); e.target.value = ''; }} />
          <div className="guide-tools">
            <button type="button" className="btn sm" onClick={() => input.current?.click()}><Icon.Clip size={14} />{t('settings.guide.attach')}</button>
            <span className={`guide-count${n > GUIDE_MAX ? ' over' : ''}`}>{t('settings.guide.count', { n, max: GUIDE_MAX })}</span>
          </div>
          {file && !note && <span className="guide-note">{appended ? t('settings.guide.appended', { file }) : t('settings.guide.imported', { file })}</span>}
          {note && <span className="guide-note error-text" role="alert">{note}</span>}
        </>
      )}
    </>
  );
}
