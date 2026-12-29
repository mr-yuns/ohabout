// 배포할 앱 버전을 정합니다(앱을 내보내는 릴리스 스크립트가 부름). 사람은 주·부 번호만 정하고, 끝자리는 배포마다 1씩 올립니다.
//   node scripts/next-version.mjs <package.json 의 버전> <방 서버가 지금 알리는 버전 | none | 빈 글자>
//   두 번째 값: 버전(예 1.0.4) · none(서버는 정상인데 아직 올라간 앱이 없음) · 빈 글자(서버를 읽지 못함)
// 규칙
// - 주·부 번호(예: 1.0)는 app/package.json 에서 읽습니다. 기능 단위로 올릴 때만 사람이 고칩니다(예: 1.1.0).
// - 서버가 같은 주·부 번호를 알리고 있으면 그 끝자리 + 1(1.0.4 → 1.0.5). 파이프라인 번호를 쓰지 않아 번호가 건너뛰지 않습니다.
// - package.json 의 주·부 번호가 서버보다 높으면 그 번호의 .0 부터(0.5.73 → 1.0.0).
// - 서버에 아직 앱이 없으면(none: health 는 정상인데 appVersion 이 없음. 새 서버의 첫 배포) package.json 의 주·부 번호의 .0 부터(1.0 → 1.0.0).
//   번호를 1.0.0 부터 새로 시작할 때도 이 길이에요: 서버의 내려받기 폴더에서 옛 version.json 을 먼저 비워요. 남아 있으면(1.0.97) 1.0.98 이 나와요.
// - 서버 버전을 모르거나(읽기 실패) package.json 이 서버보다 낮으면 짐작하지 않고 멈춥니다(같은 번호를 두 번 내거나 낮은 버전을 내지 않게).
// 시험: test/nextVersion.test.mjs

export const NO_APP = 'none'; // 서버는 정상인데 올라간 앱이 아직 없다는 표시

const parse = (v) => {
  const m = /^(\d{1,4})\.(\d{1,4})\.(\d{1,6})$/.exec(String(v || '').trim());
  return m ? m.slice(1).map(Number) : null;
};

export function nextVersion(pkgVersion, serverVersion) {
  const pkg = parse(pkgVersion);
  if (!pkg) throw new Error(`app/package.json 의 버전이 맞지 않아요: ${pkgVersion}`);
  if (serverVersion === NO_APP) return `${pkg[0]}.${pkg[1]}.0`;
  const now = parse(serverVersion);
  if (!now) throw new Error('방 서버가 알리는 앱 버전을 읽지 못해 버전을 정하지 않았어요. 서버 상태를 확인한 뒤 다시 실행해 주세요.');
  const [maj, min] = pkg;
  if (maj === now[0] && min === now[1]) return `${maj}.${min}.${now[2] + 1}`;
  if (maj > now[0] || (maj === now[0] && min > now[1])) return `${maj}.${min}.0`;
  throw new Error(`app/package.json 의 버전(${maj}.${min})이 서버의 버전(${serverVersion})보다 낮아요. 주·부 번호를 서버보다 낮게 둘 수 없어요.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.stdout.write(nextVersion(process.argv[2], process.argv[3]));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(1);
  }
}
