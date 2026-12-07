import React, { useState } from 'react';
import { Modal, Select } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { dateText } from '../lib/format.js';

// 릴리스 노트 창: 공통 창(Modal) 머리·본문·아래 단추 줄을 그대로 씁니다.
// 버전마다 "새 기능"(기능 이름 + 한두 문장)과, 있으면 "버그 수정 및 기능 개선" 한 줄을 보입니다.
// 버전이 둘 이상일 때만 버전 고르기를 보입니다(하나뿐이면 고를 것이 없음).
// releases 가 비면 창을 띄우지 않습니다(App 이 진입점을 모두 숨김). 노트 형식: src/whats-new.md 머리 주석.
export default function WhatsNewDialog({ releases, onClose }) {
  const { t } = useT();
  const [version, setVersion] = useState('');
  if (!releases?.length) return null;
  const visible = version ? releases.filter(release => release.id === version) : releases;
  return (
    <Modal title={t('settings.whatsNew.title')} size="wn" onClose={onClose} containFocus
      foot={<button type="button" className="btn primary" data-autofocus onClick={onClose}>{t('common.close')}</button>}>
      {releases.length > 1 && (
        <div className="wn-filter">
          <Select scratch size="sm" aria-label={t('settings.whatsNew.version')} value={version} onChange={setVersion} options={[{ value: '', label: t('settings.whatsNew.allVersions') }, ...releases.map(release => ({ value: release.id, label: release.id }))]} />
        </div>
      )}
      {visible.map(release => (
        <article key={release.id} className="wn-release" aria-labelledby={'wn-title-' + release.id}>
          <header className="wn-meta">
            <h2 id={'wn-title-' + release.id}>{release.id}</h2>
            <time dateTime={release.date}>{dateText(release.date)}</time>
          </header>
          {release.features.length > 0 && (
            <section className="wn-section" aria-label={t('settings.whatsNew.features')}>
              <h3>{t('settings.whatsNew.features')}</h3>
              <ul className="wn-features">
                {release.features.map(feature => (
                  <li key={feature.name}>
                    <strong>{feature.name}</strong>
                    <p>{feature.text}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {release.fixes && <p className="wn-fixes">{t('settings.whatsNew.fixes')}</p>}
        </article>
      ))}
    </Modal>
  );
}
