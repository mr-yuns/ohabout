// 사이드바 왼쪽 아래 업데이트 진행 줄의 글(시험: test/updateProgress.test.mjs).
// 메인 프로세스가 보내는 진행 상황 { stage, received, total, bytesPerSec, seconds, reason } 을 한두 줄 글과 막대 비율로 바꿉니다.

/** 크기: 1024 단위, MB 는 소수 한 자리, 1GB 부터는 GB 소수 두 자리. 1MB 아래는 KB. */
export function formatBytes(n) {
  const b = Math.max(0, Number(n) || 0);
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)}GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)}MB`;
  return `${Math.round(b / 1024)}KB`;
}

/** 속도: "4.2MB/s"(재지 못했으면 빈 글) */
export const formatSpeed = (bps) => (Number(bps) > 0 ? `${formatBytes(bps)}/s` : '');

/** 남은 시간: "약 20초 남음", "약 3분 남음". 크기·속도를 모르면 빈 글. */
export function formatRemaining(received, total, bps) {
  if (!(total > 0) || !(bps > 0) || !Number.isFinite(bps) || received >= total) return '';
  const seconds = (total - received) / bps;
  if (seconds < 10) return `약 ${Math.max(1, Math.ceil(seconds))}초 남음`;
  const rounded = Math.round(seconds / 5) * 5;
  return rounded < 60 ? `약 ${rounded}초 남음` : `약 ${Math.round(seconds / 60)}분 남음`;
}

/** 실패 이유 한 줄: 메인이 준 글의 첫 문장(없으면 연결 안내). */
export function failReason(p) {
  const text = String(p?.reason || '').trim();
  if (!text) return '연결을 확인하고 다시 시도해 주세요.';
  const m = text.match(/^.+?[.?!요](?=\s|$)/);
  return (m ? m[0] : text).slice(0, 80);
}

/**
 * 진행 줄에 그릴 것. title 은 첫 줄, detail 은 둘째 줄(작은 글씨), pct 는 막대(0~100, 막대가 없으면 null),
 * busy 는 막대 없이 움직이는 표시, retry 는 [다시 시도] 단추를 보일지.
 */
export function updateLine(p) {
  if (!p || !p.stage) return null;
  switch (p.stage) {
    case 'prepare':
      return { title: '업데이트를 준비하고 있어요', detail: '', pct: null, busy: true };
    case 'download': {
      const known = p.total > 0;
      const pct = known ? Math.min(100, Math.floor(Math.max(0, p.received || 0) * 100 / p.total)) : null;
      // 사용자 요청: 받는 양·속도는 보이지 않고 몇 퍼센트와 남은 시간만 한 줄로 보입니다.
      const measuring = known && p.received < p.total;
      // 받는 속도로 보아 아주 오래 걸리면 "연결이 느려요"를 보이고, 남은 시간을 셀 수 있으면 둘째 줄에 보입니다.
      const remaining = formatRemaining(p.received, p.total, p.bytesPerSec);
      const slow = p.slow && !p.waiting && measuring;
      const left = p.waiting ? '수신 대기 중' : slow ? '연결이 느려요' : remaining || (measuring ? '시간 계산 중' : '');
      return { title: [known ? `다운로드 중 ${pct}%` : '다운로드 중', left].filter(Boolean).join(' · '), detail: slow ? remaining : '', pct, busy: !known };
    }
    case 'verify':
      return { title: '받은 파일을 확인하고 있어요', detail: '', pct: null, busy: true };
    case 'install':
      return { title: '설치하고 있어요', detail: '', pct: null, busy: true };
    case 'restart':
      return p.seconds > 0
        ? { title: '다시 시작을 준비하고 있어요', detail: `${p.seconds}초 뒤 다시 시작해요.`, pct: null, busy: false }
        : { title: '앱을 다시 시작하고 있어요', detail: '', pct: null, busy: false };
    case 'failed':
      return { title: '업데이트하지 못했어요.', detail: failReason(p), pct: null, busy: false, retry: true, failed: true };
    default:
      return null;
  }
}
