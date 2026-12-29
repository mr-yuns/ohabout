// 크게 자란 WAL 의 내용을 DB 파일로 옮깁니다(server.js 의 emptyWal 이 부름). 옮기는 데 1초 넘게 걸릴 수 있어 서버의 이벤트 루프 밖(작업 스레드)에서 합니다.
// PASSIVE 는 읽고 쓰는 쪽을 기다리게 하지 않습니다. 파일을 자르는 일은 남은 것이 거의 없어 금방 끝나므로, 이 일이 끝난 뒤 서버가 합니다(db.js trimWal).
import { parentPort, workerData } from 'node:worker_threads';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(workerData.dbPath);
try { db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get(); } finally { db.close(); }
parentPort.postMessage({ ok: true });
