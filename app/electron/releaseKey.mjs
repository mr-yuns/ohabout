// 업데이트 서명을 확인하는 공개 키(Ed25519, base64 로 적은 SPKI).
// - 개인 키는 배포자의 Mac(~/.config/ohabout/release-key.pem)에만 있고 저장소에는 없습니다.
// - 키를 바꿀 때는 새 공개 키를 이 배열에 더한 버전을 먼저 배포하고(옛 키로 서명), 그 다음 버전부터 새 키로 서명합니다.
//   모든 사용자가 새 키가 든 버전으로 올라온 뒤에 옛 키를 뺍니다.
// - 공개 키를 만들거나 다시 보려면: node scripts/release-key.mjs
export const RELEASE_PUBLIC_KEYS = [
  'MCowBQYDK2VwAyEAa7pEFui1sdFSM+Ou58Z7qhsqns59PYAsWRUJN2PB0m0=', // 2026-11-11
];
