// One store per window. Heartbeats extend expiry without re-rendering messages.
const EMPTY = Object.freeze([]);

export function createRoomTyping({ later = setTimeout, cancel = clearTimeout } = {}) {
  const rooms = new Map();
  const listeners = new Map();
  function changed(roomId, room) {
    room.snapshot = [...room.timers.keys()].map(userId => ({ userId }));
    if (!room.snapshot.length) rooms.delete(roomId);
    for (const notify of listeners.get(roomId) || []) notify();
  }
  function stop(roomId, userId) {
    const room = rooms.get(roomId);
    if (!room?.timers.has(userId)) return;
    cancel(room.timers.get(userId));
    room.timers.delete(userId);
    changed(roomId, room);
  }
  function recordTyping(roomId, userId) {
    let room = rooms.get(roomId);
    if (!room) {
      room = { timers: new Map(), snapshot: EMPTY };
      rooms.set(roomId, room);
    }
    const active = room.timers.has(userId);
    if (active) cancel(room.timers.get(userId));
    const timer = later(() => {
      if (room.timers.get(userId) === timer) stop(roomId, userId);
    }, 4000);
    room.timers.set(userId, timer);
    if (!active) changed(roomId, room);
  }
  return {
    recordTyping, stop,
    snapshot: roomId => rooms.get(roomId)?.snapshot || EMPTY,
    subscribe(roomId, notify) {
      let group = listeners.get(roomId);
      if (!group) {
        group = new Set();
        listeners.set(roomId, group);
      }
      group.add(notify);
      return () => {
        group.delete(notify);
        if (!group.size) listeners.delete(roomId);
      };
    },
    clear() {
      for (const [roomId, room] of [...rooms]) {
        for (const timer of room.timers.values()) cancel(timer);
        room.timers.clear();
        changed(roomId, room);
      }
    },
  };
}
