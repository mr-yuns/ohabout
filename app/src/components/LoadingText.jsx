// 기다리는 동안의 짧은 글: 작은 스피너(.spin.sm) + "~하는 중"(불러오기 표시 C, docs/design/principles.md 8절).
// 사람이 누르지 않은 기다림(목록 불러오기·검색·더 불러오기·확인)이라 300ms 안에 끝나면 보이지 않아요. 자리는 지켜 둬서
// 늦게 나타나도 아래 글이 튀지 않아요. 한 번 보이면 500ms 는 남아요(lib/loadPhase.js 의 useShownWhile).
// 폰도 함께 쓰는 부품(ReportHistory·UserBlocks)이 가져다 써서 React 와 lib/loadPhase.js 만 써요. 모양은 loading.css 의 .loading-text.
import React from 'react';
import { useShownWhile } from '../lib/loadPhase.js';
import { useT } from '../lib/i18n.jsx';

export default function LoadingText({ text: given, className = '' }) {
  const { t } = useT();
  const text = given ?? t('common.loading');
  const shown = useShownWhile(true);
  return <span className={`loading-text${shown ? '' : ' waiting'}${className ? ` ${className}` : ''}`}><i className="spin sm" aria-hidden="true" />{text}</span>;
}
