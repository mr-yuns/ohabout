// 응답이 유실됐을 수도 있는 전송 오류는 서버에서 처리 여부를 확인합니다.
export function uncertainPost(error) {
  return ['offline', 'server_busy', 'server_error', 'not_room_server', 'timeout', 'error'].includes(error?.code || 'error');
}
