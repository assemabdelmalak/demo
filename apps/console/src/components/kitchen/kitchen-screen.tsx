'use client';

import { BellOff, BellRing } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { Alert, cn, Label, Switch, useToast } from '@radd/ui';

import { TicketCard } from './ticket-card';
import { useBumpOrder, useKitchenBoard, useMoveDish, useRefreshKitchen } from './use-kitchen-api';

import { useSignedOutRedirect } from '@/components/settings/use-settings-form';
import { type Failure, failureMessage } from '@/lib/auth-errors';
import { chimeReady, playChime, unlockChime } from '@/lib/chime';
import { localized, readSoundOn, writeSoundOn } from '@/lib/floor';
import {
  isNewKitchenOrder,
  KITCHEN_EVENTS,
  type KitchenBoard,
  type KitchenLine,
  type KitchenStatus,
  type KitchenTicket,
  pickedStation,
  readStation,
  ticketsForStation,
  writeStation,
} from '@/lib/kitchen';
import { useStaffSocket } from '@/lib/use-staff-socket';

/** How often the timers move; a minute is the smallest step they show. */
const TICK_MS = 15_000;
/** Events that arrive together (a bump of four dishes) make one read. */
const REFRESH_DELAY_MS = 80;

/** Refusals that mean another screen got there first: say so and read the board again. */
const KITCHEN_CODES: Readonly<Record<string, string>> = {
  ITEM_STATUS_CHANGED: 'statusChanged',
  ITEM_NOT_IN_KITCHEN: 'notInKitchen',
  NOTHING_TO_BUMP: 'nothingToBump',
  SESSION_CLOSED: 'sessionClosed',
  NOT_FOUND: 'notInKitchen',
};

// The tablet's sound switch, shared with the floor (one tablet, one choice), and its station.
const listeners = new Set<() => void>();
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function notify(): void {
  for (const listener of listeners) listener();
}
const soundSnapshot = () => readSoundOn(window.localStorage);
const soundServerSnapshot = () => true;
const stationSnapshot = () => readStation(window.localStorage);
const stationServerSnapshot = () => null;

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

export interface KitchenScreenProps {
  restaurantId: string;
  initial: KitchenBoard;
  apiUrl: string;
  pinSession: boolean;
}

/**
 * The kitchen display (P4-T10, ADR-064; UX §7): dark, large type, one card per order in the
 * time it was accepted, a station filter kept per tablet, a tap that moves a dish on, "Bump
 * order", and timers that turn amber at 8 and red at 15 minutes. The `/staff` channel (the
 * kitchen room) says when something changed and the board is read again from the API; a new
 * order rings, unless this tablet turned the sound off. Built for a 10" landscape tablet.
 */
export function KitchenScreen({ restaurantId, initial, apiUrl, pinSession }: KitchenScreenProps) {
  const t = useTranslations('kitchen');
  const locale = useLocale();
  const tErrors = useTranslations('errors');
  const { toast } = useToast();
  const signedOut = useSignedOutRedirect();
  const query = useKitchenBoard(restaurantId, pinSession, initial);
  const refresh = useRefreshKitchen(restaurantId);
  const moveDish = useMoveDish(restaurantId, pinSession);
  const bumpOrder = useBumpOrder(restaurantId, pinSession);
  const board = query.data;
  const now = useNow();
  const soundOn = useSyncExternalStore(subscribe, soundSnapshot, soundServerSnapshot);
  const stored = useSyncExternalStore(subscribe, stationSnapshot, stationServerSnapshot);
  const station = pickedStation(board.stations, stored);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const [chimes, setChimes] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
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
      if (!KITCHEN_EVENTS.has(type)) return;
      if (isNewKitchenOrder(type, envelope.payload) && soundRef.current) {
        setChimes((count) => count + 1);
        if (!playChime()) setSoundBlocked(true);
      }
      scheduleRefresh();
    },
    resync: refresh,
  });

  const failed = (failure: Failure) => {
    if (signedOut(failure)) return;
    const code = failure.kind === 'code' ? failure.code : null;
    const own = code ? KITCHEN_CODES[code] : undefined;
    if (own) {
      toast({ title: t(`errors.${own}`), tone: 'danger' });
    } else {
      const { key, values } = failureMessage(failure);
      toast({ title: tErrors(key, values), tone: 'danger' });
    }
    void refresh();
  };

  const onMove = async (line: KitchenLine, to: KitchenStatus) => {
    if (busy) return;
    setBusy(line.id);
    const result = await moveDish({ itemId: line.id, from: line.status, to });
    if (result.ok) await refresh();
    else failed(result.failure);
    setBusy(null);
  };

  const onBump = async (ticket: KitchenTicket) => {
    if (busy) return;
    setBusy(ticket.roundId);
    const result = await bumpOrder({ roundId: ticket.roundId, stationId: station });
    if (result.ok) await refresh();
    else failed(result.failure);
    setBusy(null);
  };

  const toggleSound = (on: boolean) => {
    soundRef.current = on;
    writeSoundOn(window.localStorage, on);
    notify();
    if (on) {
      unlockChime();
      setSoundBlocked(false);
    }
  };

  const pickStation = (id: string | null) => {
    writeStation(window.localStorage, id);
    notify();
  };

  const liveState = live.status.state;
  const tickets = ticketsForStation(board, station);
  const ticketBusy = (ticket: KitchenTicket) =>
    busy !== null && (busy === ticket.roundId || ticket.lines.some((line) => line.id === busy));

  return (
    <div
      data-theme="dark"
      data-testid="kitchen-display"
      data-live={liveState}
      data-chimes={chimes}
      data-sound={soundOn ? 'on' : 'off'}
      data-station={station ?? 'all'}
      className="flex min-h-[calc(100dvh-8rem)] flex-col gap-4 rounded-sheet bg-background p-4 text-foreground"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <p role="status" className="flex items-center gap-2 text-body">
          <span
            aria-hidden="true"
            className={cn(
              'size-3 rounded-full',
              liveState === 'live' ? 'bg-[#4cc38a]' : 'bg-[#e8a33d]',
            )}
          />
          {t(`live.${liveState}`)}
        </p>
        {board.stations.length > 0 ? (
          <div role="group" aria-label={t('stations.label')} className="flex flex-wrap gap-2">
            {[null, ...board.stations.map((each) => each.id)].map((id) => {
              const named = id ? board.stations.find((each) => each.id === id) : undefined;
              return (
                <button
                  key={id ?? 'all'}
                  type="button"
                  data-testid="kitchen-station"
                  aria-pressed={station === id}
                  onClick={() => {
                    pickStation(id);
                  }}
                  className="min-h-11 rounded-chip border border-border px-4 text-body font-semibold aria-pressed:bg-foreground aria-pressed:text-background focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {named ? <bdi>{localized(named.name, locale)}</bdi> : t('stations.all')}
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="flex items-center gap-2 ms-auto">
          {soundOn ? (
            <BellRing aria-hidden="true" className="size-5" />
          ) : (
            <BellOff aria-hidden="true" className="size-5" />
          )}
          <Switch id="kitchen-sound" checked={soundOn} onCheckedChange={toggleSound} />
          <Label htmlFor="kitchen-sound">{t('sound.label')}</Label>
        </div>
      </div>
      {soundOn && soundBlocked ? <Alert tone="info">{t('sound.blocked')}</Alert> : null}
      {query.isError ? <Alert tone="danger">{t('stale')}</Alert> : null}
      <p className="text-body text-muted-foreground">{t('hint')}</p>

      {tickets.length === 0 ? (
        <p data-testid="kitchen-empty" className="py-12 text-center text-title">
          {station ? t('emptyStation') : t('empty')}
        </p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] items-start gap-4">
          {tickets.map((ticket) => (
            <li key={ticket.roundId}>
              <TicketCard
                ticket={ticket}
                now={now}
                busy={ticketBusy(ticket)}
                onMove={(line, to) => void onMove(line, to)}
                onBump={(each) => void onBump(each)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
