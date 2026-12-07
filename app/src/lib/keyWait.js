// 열쇠를 기다리는 방의 안내 글(순수 함수. 시험: test/polish.test.mjs). 한 줄로 짧게 씁니다.
// wait: 메인 프로세스가 알려 준 { scope, making, review, names }. names 는 지금 열쇠를 가지고 있어 건네줄 수 있는 다른 구성원의 이름입니다.
// 누가 내 요청을 거절했는지는 방 서버도 내 앱도 알지 못합니다(거절은 그 사람의 열쇠 기억에만 남음). 그래서 이름에서 빼지는 못하고,
// 여러 사람의 확인을 기다릴 때는 "거절한 사람이 있으면 다른 구성원에게 부탁하세요"를 덧붙입니다.
export function keyWaitText(wait) {
  if (!wait || wait.making || !wait.names?.length) return '다른 구성원이 접속하거나 승인하면 보여요. 비밀번호를 다시 정했다면 원래 쓰던 기기에서 확인해 주세요.';
  const names = wait.names;
  const many = names.length > 1;
  const who = `${names.slice(0, 3).join(', ')} 님${names.length > 3 ? ` 외 ${names.length - 3}명` : ''}`;
  if (!wait.review) return `${who}${many ? ' 중 한 명이' : '이'} 접속하면 자동으로 보여요.`;
  return `${who}${many ? ' 중 한 명이' : '이'} 승인하면 보여요.`;
}
