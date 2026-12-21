import React from 'react';
import { useT } from './lib/i18n.jsx';
import { FailRetry, RetryButton } from './ui.jsx';

// 화면 오류 경계: 그리기 오류 하나가 앱 전체를 흰 화면으로 만들지 않게 합니다.
//   · 앱 최상위(fallback="app"): 전체가 그려지지 않으면 "문제가 생겼어요" 화면과 [다시 불러오기]
//   · 독립된 부분(메시지 한 줄, 내 AI 말풍선 하나, 방 정보, 사이드바): 그 부분만 "이 부분을 보여 줄 수 없어요" 한 줄
// 오류 내용은 화면에 보이지 않고 메인 프로세스의 기록(logs/main.log)에 남깁니다(window.room.logError).
// resetKey 가 바뀌면(다른 메시지·다른 방) 다시 그려 봅니다.

/** 화면 오류를 메인 프로세스의 기록에 남깁니다(실패해도 조용히 넘어감). 메시지·호출 위치만 보내고 화면의 글은 보내지 않습니다. */
export function reportError(where, error, extraStack = '') {
  try {
    const e = error instanceof Error ? error : new Error(String(error?.message ?? error ?? ''));
    const stack = [String(e.stack || ''), String(extraStack || '').trim()].filter(Boolean).join('\n');
    window.roomBridge?.logError?.({ where, name: e.name, message: String(e.message || '').slice(0, 300), stack: stack.slice(0, 2000) })?.catch?.(() => {});
  } catch { /* 기록을 못 남겨도 화면은 이어 갑니다 */ }
}

export function AppCrash() {
  const { t } = useT();
  return (
    <div className="app-crash" role="alert">
      <h1>{t('ui.crashTitle')}</h1>
      <p>{t('ui.crashHint')}</p>
      <RetryButton className="btn primary lg" onClick={() => window.location.reload()}>{t('common.retry')}</RetryButton>
    </div>
  );
}

function PartError({ className, onRetry }) {
  const { t } = useT();
  return <div className={`part-error${className ? ` ${className}` : ''}`} role="alert"><FailRetry text={t('ui.partError')} label={t('ui.partRetry')} onClick={onRetry} /></div>;
}

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, key: props.resetKey };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  static getDerivedStateFromProps(props, state) {
    // 다른 대상(다른 메시지·방)으로 바뀌면 오류 표시를 풀고 다시 그려 봅니다.
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error, info) {
    reportError(this.props.where || 'part', error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback === 'app') return <AppCrash />;
    // 부분 오류도 앱을 다시 켜지 않고 다시 그려 볼 수 있게 합니다(같은 대상에서 한 번 더 그림).
    return <PartError className={this.props.className} onRetry={() => this.setState({ error: null })} />;
  }
}
