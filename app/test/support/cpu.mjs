// 계산이 빠른지 보는 시험의 자. 벽시계 대신 이 프로세스가 쓴 CPU 시간으로 재요: 다른 일에 밀려 돌지 못한 시간은 세지 않고, 느린 계산은 그대로 길게 나와요.
/** run(기다림 없는 함수)이 쓴 CPU 시간(ms). 세 번 불러 가장 짧은 것(느린 계산은 몇 번을 불러도 느려요) */
export function cpuMs(run) {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const from = process.cpuUsage();
    run();
    const { user, system } = process.cpuUsage(from);
    best = Math.min(best, (user + system) / 1000);
  }
  return best;
}
