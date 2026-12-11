// Concurrent refreshes may share reads only while they target the same Mac and connection.
const reads = new WeakMap();
export const MAC_WAIT_DELAY = 4000;
export function readMacOnce(remote, key, read) {
  let pending = reads.get(remote);
  if (!pending) { pending = new Map(); reads.set(remote, pending); }
  const id = JSON.stringify([remote.mac?.sid, remote.macGen, key]);
  if (pending.has(id)) return pending.get(id);
  const promise = (async () => read())().finally(() => pending.delete(id));
  pending.set(id, promise);
  return promise;
}
