import React from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { START_HINTS } from '../../core/onboarding.mjs';
import { Mark } from './authParts.jsx';
import '../onboarding.css';

// 단계 이름표: onboarding.steps.<단계>.label (Onboarding.jsx 의 stepOf 와 같은 키)
const stepLabel = (t, k) => t(`onboarding.steps.${k}.label`);

// ---------- 홈 맨 위에 남는 카드: 이어 하기, 시작 목록
/** 그만둔 처음 설정 이어 하기: 시작 목록과 같은 자리·같은 판의 한 줄(글 · 진행 막대 · [다음에] [이어 하기]). */
export function ResumeCard({ progress, onGo, onLater }) {
  const { t } = useT();
  const { total, done, next } = progress;
  const text = done >= total ? t('onboarding.resume.last') : `${done === 0 ? t('onboarding.resume.notStarted', { total }) : t('onboarding.resume.progress', { total, done })}${next ? ` · ${t('onboarding.resume.next', { label: stepLabel(t, next) })}` : ''}`;
  return (
    <section className="ob-resume board-start" aria-label={t('onboarding.resume.label')}>
      <Mark size={26} />
      <div className="grow"><b>{t('onboarding.resume.title')}</b><small>{text}</small>
        <div className="ob-rsbar" aria-hidden="true">{Array.from({ length: total }, (_, j) => <i key={j} className={j < done ? 'done' : j === done ? 'now' : ''} />)}</div></div>
      <button type="button" className="btn text" onClick={onLater}>{t('onboarding.resume.later')}</button>
      <button type="button" className="btn primary" onClick={onGo}>{t('onboarding.resume.go')}</button>
    </section>
  );
}
// 완료 표시는 이 Mac 에 저장한 번호를 그대로 쓰고, 개인 작업을 맨 위에 보여 줍니다.
// 시작 목록은 떠 있는 판이 아니라 홈 맨 위 한 줄 카드예요(다 끝내기 전까지): '시작 목록 · 남은 것 n개 ›' 를 누르면 그 카드 안에서 펼치고 접어요. 다 끝내면 앱이 그리지 않아요.
const START_TASKS = [[3, 'delegate'], [0, 'channel'], [1, 'invite'], [2, 'mention']];
export function StartList({ done = [], folded = false, onToggle, onDo, onFold, onClose }) {
  const { t } = useT();
  const left = START_TASKS.length - done.length;
  return (
    <section className={`ob-check board-start${folded ? ' folded' : ''}`} aria-label={t('onboarding.startList.title')}>
      <div className="ob-chh">
        <button type="button" className="ob-chtoggle" aria-expanded={!folded} onClick={onFold}>
          <Icon.Sparkle size={15} /><b>{t('onboarding.startList.title')}</b><span className="ob-chleft">{t('onboarding.startList.left', { n: left })}</span><Icon.Right size={12} />
        </button>
        <button type="button" className="icon-btn" title={t('onboarding.startList.close')} aria-label={t('onboarding.startList.close')} onClick={onClose}><Icon.Close size={13} /></button></div>
      <div className="ob-chl">{START_TASKS.map(([i, id]) => (
        <div className={`ob-chi${done.includes(i) ? ' done' : ''}`} key={id}>
          <button type="button" className={`ck${done.includes(i) ? ' on' : ''}`} aria-label={t('onboarding.startList.markDone', { name: t(`onboarding.startList.${id}.n`) })} aria-pressed={done.includes(i)} onClick={() => onToggle(i)}><span className="ck-box">{done.includes(i) ? <Icon.Check size={12} /> : null}</span></button>
          <button type="button" className="ob-cht" onClick={() => onDo(i)}><span className="grow">{t(`onboarding.startList.${id}.n`)}{START_HINTS.includes(id) && <small>{t(`onboarding.startList.${id}.d`)}</small>}</span><span className="ob-chgo">{t('onboarding.startList.tryIt')}<Icon.Chevron size={12} /></span></button>
        </div>))}</div>
    </section>
  );
}
