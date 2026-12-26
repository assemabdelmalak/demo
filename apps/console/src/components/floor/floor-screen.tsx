'use client';

import { BellRing, BellOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { type Currency } from '@radd/shared';
import { Alert, Label, Switch } from '@radd/ui';

import { CallsPanel } from './calls-panel';
import { ReadyPanel } from './ready-panel';
import { RoundCard } from './round-card';
import { TableTiles } from './table-tiles';
import { useLiveFloor, useRefreshFloor } from './use-floor-api';

import { chimeReady, playChime, unlockChime } from '@/lib/chime';
import {
  FLOOR_EVENTS,
  isBillAsked,
  isNewCall,
  isNewPendingRound,
  isReadyAlert,
  type LiveFloor,
  readSoundOn,
  writeSoundOn,
} from '@/lib/floor';
import { useStaffSocket } from '@/lib/use-staff-socket';

/** How often the timers move; a minute is the smallest step they show. */
const TICK_MS = 15_000;
/** Events that arrive together (a round and the people it changed) make one read. */
const REFRESH_DELAY_MS = 80;

/** The tablet's sound switch, kept in `localStorage` and shared by every floor on the page. */
const soundListeners = new Set<() => void>();
function subscribeSound(listener: () => void): () => void {
  soundListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    soundListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function setSoundPreference(on: boolean): void {
  writeSoundOn(window.localStorage, on);
  for (const listener of soundListeners) listener();
}
const soundSnapshot = () => readSoundOn(window.localStorage);
// The server cannot know the tablet's choice; on is the default.
const soundServerSnapshot = () => true;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

export interface FloorScreenProps {
  restaurantId: string;
  currency: Currency;
  initial: LiveFloor;
  apiUrl: string;
  pinSession: boolean;
}

/**
 * The live floor (P4-T09.a, ADR-064; UX §7): the orders waiting for staff, oldest first, and
 * every table by area with its state and timers. The `/staff` channel says when something
 * changed and the floor reads it again from the API (Postgres is the truth, CLAUDE §3.6); a new
 * order, a ready dish, a call or a bill asked for rings, unless this tablet turned the sound off.
 * Works in portrait on a phone (the orders come first) and side by side on a tablet.
 */
export function FloorScreen({
  restaurantId,
  currency,
  initial,
  apiUrl,
  pinSession,
}: FloorScreenProps) {
  const t = useTranslations('floor');
  const query = useLiveFloor(restaurantId, pinSession, initial);
  const refresh = useRefreshFloor(restaurantId);
  const floor = query.data;
  const now = useNow();
  const soundOn = useSyncExternalStore(subscribeSound, soundSnapshot, soundServerSnapshot);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [chimes, setChimes] = useState(0);
  const soundRef = useRef(soundOn);
  const pending = useRef<number | undefined>(undefined);

  useEffect(() => {
    soundRef.current = soundOn;
  }, [soundOn]);

  // Browsers start sound only after a tap: the first tap anywhere on the page wakes it.
  useEffect(() => {
    const wake = () => {
      unlockChime();
      window.setTimeout(() => {
        if (chimeReady()) setSoundBlocked(false);
      }, 50);
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.removeEventListener('pointerdown', wake);
      window.removeEventListener('keydown', wake);
    };
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(pending.current);
    },
    [],
  );

  const scheduleRefresh = () => {
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      void refresh();
    }, REFRESH_DELAY_MS);
  };

  const live = useStaffSocket({
    apiUrl,
    restaurantId,
    pinSession,
    onEvent: (type, envelope) => {
      if (!FLOOR_EVENTS.has(type)) return;
      // A new order to decide, a dish the kitchen just finished (P4-T10), a table calling staff
      // (P4-T11) or asking for its bill (P5-T03.b) rings the floor.
      const alert =
        isNewPendingRound(type, envelope.payload) ||
        isReadyAlert(type, envelope.payload) ||
        isNewCall(type, envelope.payload) ||
        isBillAsked(type, envelope.payload);
      if (alert && soundRef.current) {
        setChimes((count) => count + 1);
        if (!playChime()) setSoundBlocked(true);
      }
      scheduleRefresh();
    },
    resync: refresh,
  });

  const toggleSound = (on: boolean) => {
    soundRef.current = on;
    setSoundPreference(on);
    if (on) {
      unlockChime();
      setSoundBlocked(false);
    }
  };

  const liveState = live.status.state;
  const rounds = floor.pendingRounds;

  return (
    <div
      data-testid="live-floor"
      data-live={liveState}
      data-chimes={chimes}
      data-sound={soundOn ? 'on' : 'off'}
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p role="status" className="flex items-center gap-2 text-small text-muted">
          <span
            aria-hidden="true"
            className={`size-2.5 rounded-full ${liveState === 'live' ? 'bg-success' : 'bg-warning'}`}
          />
          {t(`live.${liveState}`)}
        </p>
        <div className="flex items-center gap-2">
          {soundOn ? (
            <BellRing aria-hidden="true" className="size-5 text-muted" />
          ) : (
            <BellOff aria-hidden="true" className="size-5 text-muted" />
          )}
          <Switch id="floor-sound" checked={soundOn} onCheckedChange={toggleSound} />
          <Label htmlFor="floor-sound">{t('sound.label')}</Label>
        </div>
      </div>
      {soundOn && soundBlocked ? <Alert tone="info">{t('sound.blocked')}</Alert> : null}
      {query.isError ? <Alert tone="danger">{t('stale')}</Alert> : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <section aria-labelledby="floor-waiting" className="flex flex-col gap-3 lg:order-2">
          <h2 id="floor-waiting" className="text-body font-semibold">
            {t('waiting.title', { count: rounds.length })}
          </h2>
          {rounds.length === 0 ? (
            <p className="text-small text-muted">{t('waiting.none')}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {rounds.map((round) => (
                <li key={round.round.id}>
                  <RoundCard
                    round={round}
                    restaurantId={restaurantId}
                    currency={currency}
                    pinSession={pinSession}
                    now={now}
                    onChanged={refresh}
                  />
                </li>
              ))}
            </ul>
          )}
          <ReadyPanel
            lines={floor.readyLines}
            restaurantId={restaurantId}
            pinSession={pinSession}
            now={now}
            onChanged={refresh}
          />
          <CallsPanel
            calls={floor.calls}
            restaurantId={restaurantId}
            pinSession={pinSession}
            now={now}
            onChanged={refresh}
          />
        </section>

        <section aria-labelledby="floor-tables" className="flex flex-col gap-3 lg:order-1">
          <h2 id="floor-tables" className="text-body font-semibold">
            {t('tables.title')}
          </h2>
          <TableTiles floor={floor} now={now} restaurantId={restaurantId} />
        </section>
      </div>
    </div>
  );
}
