// 알림 받는 시간의 시각 고르기(설정 › 알림, 처음 설정): 30분 단위(저장된 값이 그 사이 시각이면 그것도 보입니다).
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
export const timeOptions = (value) => (HALF_HOURS.includes(value) ? HALF_HOURS : [...HALF_HOURS, value].sort());
