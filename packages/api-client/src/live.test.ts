import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type DinerSocket, type EventEnvelope, type StaffSocket } from './events.js';
import {
  LIVE_PRESENCE_PING_MS,
  type LiveStatus,
  openSessionChannel,
  openStaffChannel,
  SessionFeed,
  sessionVersionOf,
  versionStep,
} from './live.js';

const SID = '01900000-0000-7000-8000-000000000001';
const OTHER = '01900000-0000-7000-8000-000000000002';

let counter = 0;
function event(version: number, sessionId = SID, type = 'participant.updated'): EventEnvelope {
  counter += 1;
  return {
    eventId: `e-${String(counter)}`,
    type,
    aggregate: { type: 'table_session', id: sessionId },
    occurredAt: '2026-12-18T10:00:00.000Z',
    payload: { sessionId, sessionVersion: version, at: '2026-12-18T10:00:00.000Z' },
  };
}

const publicEvent = (): EventEnvelope => {
  counter += 1;
  return {
    eventId: `p-${String(counter)}`,
    type: 'menu.published',
    aggregate: { type: 'menu', id: 'r' },
    occurredAt: '2026-12-18T10:00:00.000Z',
    payload: { version: 3 },
  };
};

/** Lets pending promise callbacks run. */
const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

/** A deferred promise, to hold a re-read open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/** Just enough of a Socket.IO client socket to drive the channels by hand. */
class FakeSocket {
  connected = false;
  active = false;
  connects = 0;
  disconnects = 0;
  readonly emitted: string[] = [];
  private readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  private readonly anyListeners = new Set<(type: string, ...args: unknown[]) => void>();

  on(name: string, listener: (...args: unknown[]) => void) {
    let set = this.listeners.get(name);
    if (!set) {
      set = new Set();
      this.listeners.set(name, set);
    }
    set.add(listener);
    return this;
  }
  off(name: string, listener: (...args: unknown[]) => void) {
    this.listeners.get(name)?.delete(listener);
    return this;
  }
  onAny(listener: (type: string, ...args: unknown[]) => void) {
    this.anyListeners.add(listener);
    return this;
  }
  offAny(listener: (type: string, ...args: unknown[]) => void) {
    this.anyListeners.delete(listener);
    return this;
  }
  emit(name: string) {
    this.emitted.push(name);
    return this;
  }
  connect() {
    this.connects += 1;
    this.active = true;
    return this;
  }
  disconnect() {
    this.disconnects += 1;
    const was = this.connected;
    this.connected = false;
    this.active = false;
    if (was) this.fire('disconnect', 'io client disconnect');
    return this;
  }

  // ── The server's side ──
  fire(name: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(name) ?? []) listener(...args);
  }
  open() {
    this.connected = true;
    this.active = true;
    this.fire('connect');
  }
  drop(reason: string) {
    this.connected = false;
    // Socket.IO keeps trying by itself except when the server or this side ended it.
    this.active = reason !== 'io server disconnect';
    this.fire('disconnect', reason);
  }
  refuse(code: string) {
    this.connected = false;
    this.active = false;
    this.fire('connect_error', Object.assign(new Error(code), { data: { code } }));
  }
  deliver(envelope: EventEnvelope) {
    for (const listener of this.anyListeners) listener(envelope.type, envelope);
  }
}

describe('versionStep and sessionVersionOf', () => {
  it('applies the next version, ignores older ones, and finds gaps', () => {
    expect(versionStep(4, 5)).toBe('apply');
    expect(versionStep(4, 4)).toBe('stale');
    expect(versionStep(4, 2)).toBe('stale');
    expect(versionStep(4, 6)).toBe('gap');
    // A change's second event, with the version its first one gave (P4-T04).
    expect(versionStep(4, 4, true)).toBe('apply');
    expect(versionStep(4, 3, true)).toBe('stale');
    expect(versionStep(4, 5, true)).toBe('apply');
  });

  it('reads the session and version of a session event only', () => {
    expect(sessionVersionOf(event(7))).toEqual({ sessionId: SID, version: 7 });
    expect(sessionVersionOf(publicEvent())).toBeUndefined();
    expect(sessionVersionOf({ payload: { sessionId: SID, sessionVersion: 1.5 } })).toBeUndefined();
    expect(sessionVersionOf({ payload: { sessionId: SID, sessionVersion: 0 } })).toBeUndefined();
    expect(sessionVersionOf(null)).toBeUndefined();
    expect(sessionVersionOf('x')).toBeUndefined();
  });
});

describe('SessionFeed', () => {
  function feed(version = 3, reread = vi.fn(() => Promise.resolve<number | null>(version))) {
    const applied: number[] = [];
    const types: string[] = [];
    const onEnded = vi.fn();
    const onResyncing = vi.fn();
    const live = new SessionFeed({
      sessionId: SID,
      version,
      reread,
      onEvent: (type, envelope) => {
        types.push(type);
        const named = sessionVersionOf(envelope);
        if (named) applied.push(named.version);
      },
      onEnded,
      onResyncing,
    });
    return { live, applied, types, reread, onEnded, onResyncing };
  }

  it('applies events one version at a time and ignores old and repeated ones', () => {
    const { live, applied, reread } = feed(3);
    const four = event(4);
    live.receive(four.type, four);
    live.receive(four.type, four);
    live.receive('participant.updated', event(3));
    live.receive('participant.updated', event(5));
    expect(applied).toEqual([4, 5]);
    expect(live.version).toBe(5);
    expect(reread).not.toHaveBeenCalled();
  });

  it('applies every event of one change, but none of a version a re-read covered', async () => {
    const { live, applied, types } = feed(3);
    // One change, two events with the same version (a join that makes someone host).
    live.receive('participant.joined', event(4, SID, 'participant.joined'));
    live.receive('session.updated', event(4, SID, 'session.updated'));
    expect(types).toEqual(['participant.joined', 'session.updated']);
    expect(applied).toEqual([4, 4]);

    // A re-read at version 5 covers every event of 5, even ones that arrive after it.
    await live.resync();
    const again = feed(5);
    again.live.receive('session.updated', event(5, SID, 'session.updated'));
    expect(again.applied).toEqual([]);
    await again.live.resync();
    again.live.receive('session.updated', event(5, SID, 'session.updated'));
    again.live.receive('participant.updated', event(6));
    again.live.receive('session.updated', event(6, SID, 'session.updated'));
    expect(again.applied).toEqual([6, 6]);
  });

  it('drops other sessions’ events and passes events without a version straight through', () => {
    const { live, applied, types } = feed(3);
    live.receive('participant.joined', event(4, OTHER));
    const menu = publicEvent();
    live.receive(menu.type, menu);
    expect(applied).toEqual([]);
    expect(types).toEqual(['menu.published']);
    expect(live.version).toBe(3);
  });

  it('re-reads on a gap, then applies only what the re-read did not cover', async () => {
    const read = deferred<number | null>();
    const { live, applied, reread, onResyncing } = feed(
      3,
      vi.fn(() => read.promise),
    );
    live.receive('participant.updated', event(6));
    expect(live.resyncing).toBe(true);
    expect(onResyncing).toHaveBeenLastCalledWith(true);
    // Events that arrive meanwhile wait, out of order too.
    live.receive('participant.updated', event(8));
    live.receive('participant.updated', event(7));
    live.receive('participant.updated', event(5));
    await settle();
    expect(reread).toHaveBeenCalledOnce();
    expect(applied).toEqual([]);

    read.resolve(6);
    await settle();
    expect(applied).toEqual([7, 8]);
    expect(live.version).toBe(8);
    expect(live.resyncing).toBe(false);
    expect(onResyncing).toHaveBeenLastCalledWith(false);
  });

  it('re-reads again when the queue itself has a gap after the re-read', async () => {
    const reads = [deferred<number | null>(), deferred<number | null>()];
    let call = 0;
    const { live, applied, reread } = feed(
      1,
      vi.fn(() => (reads[call++] ?? deferred<number | null>()).promise),
    );
    live.receive('participant.updated', event(3));
    live.receive('participant.updated', event(4));
    live.receive('participant.updated', event(7));
    reads[0]?.resolve(4);
    await settle();
    // 5 and 6 never arrived: a second re-read.
    expect(reread).toHaveBeenCalledTimes(2);
    expect(applied).toEqual([]);
    reads[1]?.resolve(7);
    await settle();
    expect(live.version).toBe(7);
    expect(applied).toEqual([]);
    live.receive('participant.updated', event(8));
    expect(applied).toEqual([8]);
  });

  it('shares one re-read between calls made while it runs', async () => {
    const read = deferred<number | null>();
    const { live, reread } = feed(
      2,
      vi.fn(() => read.promise),
    );
    const first = live.resync();
    const second = live.resync();
    expect(second).toBe(first);
    read.resolve(2);
    await first;
    expect(reread).toHaveBeenCalledOnce();
  });

  it('never goes back to an older version than events gave it', async () => {
    const read = deferred<number | null>();
    const { live, applied } = feed(
      2,
      vi.fn(() => read.promise),
    );
    void live.resync();
    read.resolve(1);
    await settle();
    expect(live.version).toBe(2);
    live.receive('participant.updated', event(3));
    expect(applied).toEqual([3]);
  });

  it('stops when the re-read says the phone is no longer at the table', async () => {
    const { live, applied, onEnded } = feed(
      2,
      vi.fn(() => Promise.resolve(null)),
    );
    await live.resync();
    expect(onEnded).toHaveBeenCalledOnce();
    expect(live.active).toBe(false);
    live.receive('participant.updated', event(3));
    expect(applied).toEqual([]);
    await live.resync();
    expect(onEnded).toHaveBeenCalledOnce();
  });

  describe('when a re-read fails', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('tries again after 1, 2, 4 … seconds and keeps the events meanwhile', async () => {
      let failures = 2;
      const reread = vi.fn(() => {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error('offline'));
        }
        return Promise.resolve<number | null>(5);
      });
      const { live, applied } = feed(3, reread);
      live.receive('participant.updated', event(5));
      live.receive('participant.updated', event(6));
      await vi.advanceTimersByTimeAsync(0);
      expect(reread).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(999);
      expect(reread).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(reread).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(reread).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(reread).toHaveBeenCalledTimes(3);
      expect(applied).toEqual([6]);
      expect(live.version).toBe(6);
      expect(live.resyncing).toBe(false);
    });

    it('does not try again after stop()', async () => {
      const reread = vi.fn(() => Promise.reject(new Error('offline')));
      const { live } = feed(3, reread);
      void live.resync();
      await vi.advanceTimersByTimeAsync(0);
      live.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(reread).toHaveBeenCalledOnce();
    });
  });
});

describe('openSessionChannel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function channel(reread = vi.fn(() => Promise.resolve<number | null>(3))) {
    const socket = new FakeSocket();
    const statuses: LiveStatus[] = [];
    const applied: number[] = [];
    const opened = openSessionChannel(socket as unknown as DinerSocket, {
      sessionId: SID,
      version: 3,
      reread,
      onEvent: (_type, envelope) => {
        const named = sessionVersionOf(envelope);
        if (named) applied.push(named.version);
      },
      onStatus: (status) => statuses.push(status),
    });
    return { socket, statuses, applied, reread, channel: opened };
  }

  it('connects, re-reads on every connection and pings while connected', async () => {
    const { socket, statuses, reread, channel: open } = channel();
    expect(socket.connects).toBe(1);
    expect(statuses).toEqual([{ state: 'connecting' }]);
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(reread).toHaveBeenCalledOnce();
    expect(statuses.at(-1)).toEqual({ state: 'live' });

    await vi.advanceTimersByTimeAsync(LIVE_PRESENCE_PING_MS);
    expect(socket.emitted).toEqual(['presence.ping']);

    // A lost connection: Socket.IO tries again by itself; no pings meanwhile.
    socket.drop('transport close');
    expect(statuses.at(-1)).toEqual({ state: 'reconnecting' });
    await vi.advanceTimersByTimeAsync(LIVE_PRESENCE_PING_MS * 2);
    expect(socket.emitted).toEqual(['presence.ping']);
    expect(socket.connects).toBe(1);

    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(reread).toHaveBeenCalledTimes(2);
    expect(statuses.at(-1)).toEqual({ state: 'live' });

    open.close();
    expect(socket.disconnects).toBe(1);
    await vi.advanceTimersByTimeAsync(LIVE_PRESENCE_PING_MS * 2);
    expect(socket.emitted).toEqual(['presence.ping']);
  });

  it('re-reads before connecting again after the server dropped it', async () => {
    const read = deferred<number | null>();
    const reread = vi
      .fn<() => Promise<number | null>>()
      .mockResolvedValueOnce(3)
      .mockImplementationOnce(() => read.promise)
      .mockResolvedValue(4);
    const { socket } = channel(reread);
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    socket.drop('io server disconnect');
    await vi.advanceTimersByTimeAsync(0);
    expect(reread).toHaveBeenCalledTimes(2);
    expect(socket.connects).toBe(1);
    read.resolve(4);
    await vi.advanceTimersByTimeAsync(0);
    expect(socket.connects).toBe(2);
  });

  it('stays away once the phone is no longer at the table', async () => {
    const reread = vi
      .fn<() => Promise<number | null>>()
      .mockResolvedValueOnce(3)
      .mockResolvedValue(null);
    const { socket, statuses, channel: open } = channel(reread);
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    socket.drop('io server disconnect');
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toEqual({ state: 'ended' });
    expect(socket.connects).toBe(1);
    expect(open.feed.active).toBe(false);
  });

  it('reports a refusal with its code and connects again only when asked', async () => {
    const { socket, statuses, channel: open } = channel();
    socket.refuse('PARTICIPANT_PENDING');
    expect(statuses.at(-1)).toEqual({ state: 'refused', code: 'PARTICIPANT_PENDING' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connects).toBe(1);
    open.retry();
    expect(socket.connects).toBe(2);
    socket.refuse('PARTICIPANT_PENDING');
    // The same refusal again is still reported.
    expect(statuses.filter((status) => status.state === 'refused')).toHaveLength(2);
    socket.fire('connect_error', new Error('xhr poll error'));
    expect(statuses.at(-1)).toEqual({ state: 'refused', code: 'UNAVAILABLE' });
  });

  it('applies the events it hears in order and nothing after close()', async () => {
    const { socket, applied, channel: open } = channel();
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    socket.deliver(event(4));
    socket.deliver(event(5));
    expect(applied).toEqual([4, 5]);
    open.close();
    socket.deliver(event(6));
    expect(applied).toEqual([4, 5]);
  });
});

describe('openStaffChannel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function staff(resync = vi.fn(() => Promise.resolve())) {
    const socket = new FakeSocket();
    const statuses: LiveStatus[] = [];
    const heard: string[] = [];
    const opened = openStaffChannel(socket as unknown as StaffSocket, {
      onEvent: (_type, envelope) => heard.push(envelope.eventId),
      resync,
      onStatus: (status) => statuses.push(status),
    });
    return { socket, statuses, heard, resync, channel: opened };
  }

  it('re-reads on every connection', async () => {
    const { socket, statuses, resync } = staff();
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).toHaveBeenCalledOnce();
    expect(statuses.at(-1)).toEqual({ state: 'live' });
    socket.drop('transport close');
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).toHaveBeenCalledTimes(2);
  });

  it('re-reads when a table’s versions skip one, once, and drops repeats and old events', async () => {
    const { socket, heard, resync } = staff();
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    const first = event(4);
    socket.deliver(first);
    socket.deliver(first);
    socket.deliver(event(4, OTHER));
    socket.deliver(event(5));
    socket.deliver(event(5 - 2));
    expect(heard).toHaveLength(3);
    expect(resync).toHaveBeenCalledOnce();
    const gap = event(9);
    socket.deliver(gap);
    expect(heard.at(-1)).toBe(gap.eventId);
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).toHaveBeenCalledTimes(2);
  });

  it('runs one re-read at a time and one more for what was asked meanwhile', async () => {
    const first = deferred<undefined>();
    const resync = vi
      .fn<() => Promise<undefined>>()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(undefined);
    const { socket } = staff(resync);
    socket.open();
    socket.drop('transport close');
    socket.open();
    socket.drop('transport close');
    socket.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).toHaveBeenCalledOnce();
    first.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(resync).toHaveBeenCalledTimes(2);
  });

  it('connects again after the server dropped it, waiting longer each time', async () => {
    const { socket } = staff();
    socket.open();
    socket.drop('io server disconnect');
    await vi.advanceTimersByTimeAsync(999);
    expect(socket.connects).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.connects).toBe(2);
    socket.drop('io server disconnect');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(socket.connects).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(socket.connects).toBe(3);
  });

  it('reports a refusal and stays quiet after close()', async () => {
    const { socket, statuses, channel: open } = staff();
    socket.refuse('FORBIDDEN');
    expect(statuses.at(-1)).toEqual({ state: 'refused', code: 'FORBIDDEN' });
    open.retry();
    expect(socket.connects).toBe(2);
    socket.open();
    socket.drop('io server disconnect');
    open.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connects).toBe(2);
  });
});
