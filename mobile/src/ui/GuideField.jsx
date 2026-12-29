// 봇 지침 칸. 새 채널 만들기(PeoplePick.jsx)와 채널 설정(RoomSettings.jsx)이 같이 써요. 채널 설정은 따로 받는 화면이라 이 칸만 나눠 뒀어요.
import React, { useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { GUIDE_MAX, GUIDE_NEAR, guideOver, readGuideFiles } from '@app/lib/guideFile.js';
import { AutoTextarea, Icon } from './parts.jsx';
import './stageRows.css'; // 채널 설정의 단계 줄(StageRows.jsx)은 나중에 받아도 모양은 처음에 이 차례로 받아요(settingsCss.js 와 같은 까닭)
import './roomSettings.css';

/** 봇 지침 칸(Mac GuideEditor 의 폰 모양): 직접 쓰기 · md·txt 파일 붙이기(쓴 글이 있으면 뒤에 붙임) · 글자 수 */
// fill: 화면 하나를 다 쓰는 지침 화면. 글 칸이 머리 아래부터 키보드 위까지 차고 칸 안에서 굴러요(메모 앱처럼, DP-83)
export function GuideField({ value, onChange, disabled = false, placeholder, label = 'room.dlg.botGuide', fill = false }) {
  const Area = fill ? 'textarea' : AutoTextarea;
  const { t } = useT();
  const [error, setError] = useState('');
  const input = useRef(null);
  const load = async (files) => {
    if (!files?.length) return;
    const r = await readGuideFiles(Array.from(files));
    if (r.error) { setError(r.error); return; }
    const before = value.trim();
    onChange(before ? `${value.trimEnd()}\n\n${r.text}` : r.text);
    setError('');
  };
  const n = value.trim().length;
  return (
    <>
      <Area className={fill ? 'rs-guide-fill' : 'rs-guide'} value={value} disabled={disabled} placeholder={placeholder} aria-label={t(label)}
        onChange={(e) => { setError(''); onChange(e.target.value); }} />
      {!disabled ? (
        <>
          <input ref={input} type="file" multiple accept=".md,.markdown,.txt,text/plain,text/markdown" hidden onChange={(e) => { void load(e.target.files); e.target.value = ''; }} />
          <div className="rs-guide-tools">
            <button type="button" className="btn sm" onClick={() => input.current?.click()}><Icon.Clip size={14} />{t('settings.guide.attach')}</button>
            {n >= GUIDE_NEAR ? <span className={`rs-guide-count${n > GUIDE_MAX ? ' over' : ''}`}>{t('settings.guide.count', { n, max: GUIDE_MAX })}</span> : null}
          </div>
          {error || guideOver(n) ? <span className="field-hint warn" role="alert">{error || guideOver(n)}</span> : null}
        </>
      ) : null}
    </>
  );
}
