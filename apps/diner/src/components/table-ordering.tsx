'use client';

import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { type SubmitEvent, useEffect, useMemo, useRef, useState } from 'react';

import { participantInitial, type SessionStateParticipant } from '@radd/shared';
import { type UiLocale } from '@radd/shared/i18n';
import {
  Button,
  cn,
  Field,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@radd/ui';

import { ReceiptLink } from '@/components/receipt-link';
import { TableBar } from '@/components/table-bar';
import { type TableJoinProps, type TableOrderInfo } from '@/components/table-join';
import { TablePill } from '@/components/table-pill';
import { myCalls } from '@/lib/call-staff';
import { callStore } from '@/lib/call-store';
import { draftHandle } from '@/lib/draft-items';
import { menuFeed } from '@/lib/menu-feed';
import { seatStore } from '@/lib/seat';
import {
  decideJoin,
  forgetTicket,
  JOIN_EMOJI,
  joinTable,
  type JoinPhase,
  type NameProblem,
  nameProblem,
  phaseAfterEnd,
  phaseAfterJoin,
  phaseAfterMe,
  rateVisit,
  readMe,
  saveName,
  savedName,
  savedTicket,
  saveTicket,
  WAITING_POLL_MS,
} from '@/lib/table-join';
import { tableOrder } from '@/lib/table-order';
import { connectionEnded, useTableSession } from '@/lib/table-session';

export interface TableOrderingProps extends TableJoinProps {
  /** Open the join sheet at once (the pill or a dish sheet asked before this loaded). */
  openFirst: boolean;
}

/** Where the join starts: a session this phone joined before is looked up, else out. */
function firstPhase(qrToken: string, sessionId: string | undefined): JoinPhase {
  const ticket = savedTicket(qrToken);
  if (ticket && ticket.sessionId === sessionId) return { kind: 'restoring' };
  if (ticket) forgetTicket(qrToken);
  return { kind: 'out' };
}

/**
 * Joining the table, on its menu (P4-T02.b, UX §6.4, GROUP_ORDERING §4 and §3.4): the pill, the
 * join sheet ("Who's ordering?"), waiting for the table's yes on a locked table, "Ask your table
 * to let you in" when nobody let the phone in, and, once in, the live table (`JoinedTable`).
 * Loaded with `import()` by `TableJoin` (ADR-061).
 *
 * A phone that joined before (a reload, the same phone tomorrow at the same live session) is
 * looked up with the token it kept; a token that ran out joins again with the kept name, which
 * brings the same person back (ADR-059).
 */
export function TableOrdering(props: TableOrderingProps) {
  const { qrToken, label, orderingMode, summary, apiUrl, openFirst, order } = props;
  const t = useTranslations('table');
  const router = useRouter();
  const locale = useLocale() as UiLocale;
  const [phase, setPhase] = useState<JoinPhase>(() => firstPhase(qrToken, summary?.id));
  const [sheetOpen, setSheetOpen] = useState(openFirst);
  const phaseRef = useRef(phase);

  useEffect(() => {
    phaseRef.current = phase;
  });

  // The pill or a dish sheet asking again after this loaded opens the sheet (set while rendering,
  // as React advises for state that follows a prop).
  const [askedFirst, setAskedFirst] = useState(openFirst);
  if (openFirst !== askedFirst) {
    setAskedFirst(openFirst);
    if (openFirst) setSheetOpen(true);
  }

  // The dish sheet reads where the diner sits.
  useEffect(() => {
    seatStore.sit(orderingMode, phase.kind === 'in');
  }, [orderingMode, phase.kind]);

  // The ticket is kept while the phone is in or waiting, and forgotten once it is turned away.
  useEffect(() => {
    if (phase.kind === 'in' || phase.kind === 'waiting') {
      saveTicket(qrToken, { sessionId: phase.sessionId, token: phase.token });
    } else if (phase.kind === 'turnedAway' || phase.kind === 'closed') {
      forgetTicket(qrToken);
    }
  }, [phase, qrToken]);

  const join = async (name: { displayName: string; emoji: string | null }) => {
    setPhase({ kind: 'joining' });
    const answer = await joinTable(apiUrl, qrToken, {
      displayName: name.displayName,
      locale,
      ...(name.emoji ? { emoji: name.emoji } : {}),
    });
    const next = phaseAfterJoin(answer);
    if (answer.kind === 'in') saveName(name);
    setPhase(next);
    if (next.kind === 'in') setSheetOpen(false);
  };

  // A dish sheet's "Join table to order"; or a waiter call that joined the phone silently as
  // "Guest" (P4-T11, ADR-065), whose ticket the call kept: the phone is then at the table.
  useEffect(() => {
    let seen = seatStore.asks();
    let calls = seatStore.joinsByCall();
    return seatStore.subscribe(() => {
      if (seatStore.joinsByCall() !== calls) {
        calls = seatStore.joinsByCall();
        const kind = phaseRef.current.kind;
        if ((kind === 'out' || kind === 'refused') && savedTicket(qrToken)) {
          setPhase({ kind: 'restoring' });
        }
      }
      if (seatStore.asks() === seen) return;
      seen = seatStore.asks();
      if (phaseRef.current.kind !== 'in') setSheetOpen(true);
    });
  }, [qrToken]);

  // After a reload: where this phone stands at the session it joined before.
  useEffect(() => {
    if (phase.kind !== 'restoring') return;
    const ticket = savedTicket(qrToken);
    let gone = false;
    (ticket ? readMe(apiUrl, ticket.sessionId) : Promise.resolve(null))
      .then(async (read) => {
        if (gone) return;
        if (!read || !ticket) {
          setPhase({ kind: 'out' });
          return;
        }
        if (read.kind === 'me') {
          setPhase(phaseAfterMe(read.me, ticket.token));
          return;
        }
        forgetTicket(qrToken);
        const name = savedName();
        if (read.kind === 'expired' && name) {
          // The same phone joining again gets the same person back, with a fresh token.
          await join(name);
          return;
        }
        setPhase({ kind: 'out' });
      })
      .catch(() => {
        if (!gone) setPhase({ kind: 'out' });
      });
    return () => {
      gone = true;
    };
    // `join` is the same work on every render; the look-up runs once per restore.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind, apiUrl, qrToken]);

  // Waiting for the table's yes: ask every few seconds until let in or turned away.
  useEffect(() => {
    if (phase.kind !== 'waiting') return;
    const { sessionId, token } = phase;
    const timer = window.setInterval(() => {
      readMe(apiUrl, sessionId)
        .then((read) => {
          if (read.kind === 'me') {
            const next = phaseAfterMe(read.me, token);
            if (next.kind === 'waiting') return;
            setPhase(next);
            if (next.kind === 'in') setSheetOpen(false);
            else setSheetOpen(true);
          } else {
            setPhase({ kind: 'turnedAway' });
            setSheetOpen(true);
          }
        })
        .catch(() => {
          // A passing failure: asked again at the next tick.
        });
    }, WAITING_POLL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [phase, apiUrl]);

  if (phase.kind === 'in') {
    return (
      <JoinedTable
        key={phase.sessionId}
        apiUrl={apiUrl}
        sessionId={phase.sessionId}
        token={phase.token}
        label={label}
        order={order}
        onEnded={() => {
          forgetTicket(qrToken);
          const sessionId = phase.sessionId;
          // Why the view ended (P4-T12): the table closed (the thank-you screen), someone removed
          // this person ("Ask your table to let you in"), or they left (back to the pill).
          void readMe(apiUrl, sessionId)
            .catch(() => null)
            .then((read) => {
              const next = phaseAfterEnd(sessionId, read);
              setPhase(next);
              if (next.kind !== 'out') setSheetOpen(true);
              // The pill's people come from the table's code again.
              router.refresh();
            });
        }}
      />
    );
  }

  const people = summary?.participants ?? [];
  const pillAction =
    phase.kind === 'waiting'
      ? t('waiting.pill')
      : phase.kind === 'turnedAway'
        ? t('turnedAway.title')
        : phase.kind === 'closed'
          ? t('closed.pill')
          : t('join');

  return (
    <>
      <TablePill
        label={label}
        people={people}
        action={pillAction}
        state={phase.kind}
        onPress={() => {
          setSheetOpen(true);
        }}
      />
      <Sheet
        open={sheetOpen}
        onOpenChange={(next) => {
          setSheetOpen(next);
          // After the thank-you screen, the pill offers to join the table's next session (E13).
          if (!next && phase.kind === 'closed') setPhase({ kind: 'out' });
        }}
      >
        <SheetContent
          side="bottom"
          className="mx-auto max-w-md"
          data-testid="join-sheet"
          data-phase={phase.kind}
          // Every view but the brief look-up has its own description.
          {...(phase.kind === 'restoring' ? { 'aria-describedby': undefined } : {})}
        >
          {phase.kind === 'closed' ? (
            <ThankYouView
              apiUrl={apiUrl}
              sessionId={phase.sessionId}
              restaurantId={order.restaurantId}
              onDone={() => {
                setSheetOpen(false);
                setPhase({ kind: 'out' });
              }}
            />
          ) : phase.kind === 'waiting' ? (
            <WaitingView />
          ) : phase.kind === 'turnedAway' ? (
            <TurnedAwayView
              onAskAgain={() => {
                const name = savedName();
                if (name) void join(name);
                else setPhase({ kind: 'out' });
              }}
            />
          ) : phase.kind === 'restoring' ? (
            <SheetTitle>{t('sheet.title')}</SheetTitle>
          ) : (
            <JoinForm
              label={label}
              busy={phase.kind === 'joining'}
              refusal={phase.kind === 'refused' ? phase.code : null}
              onJoin={(name) => void join(name)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** "Who's ordering?" (UX §6.4): the name (kept from last time), an emoji, "Join table 5". */
function JoinForm({
  label,
  busy,
  refusal,
  onJoin,
}: {
  label: string;
  busy: boolean;
  refusal: string | null;
  onJoin: (name: { displayName: string; emoji: string | null }) => void;
}) {
  const t = useTranslations('table');
  const [initial] = useState(() => savedName());
  const [displayName, setDisplayName] = useState(initial?.displayName ?? '');
  const [emoji, setEmoji] = useState<string | null>(initial?.emoji ?? null);
  const [problem, setProblem] = useState<NameProblem | null>(null);

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = nameProblem(displayName);
    setProblem(found);
    if (found || busy) return;
    onJoin({ displayName: displayName.normalize('NFC').replace(/\s+/gu, ' ').trim(), emoji });
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <SheetTitle>{t('sheet.title')}</SheetTitle>
      <Field
        label={t('sheet.name')}
        hint={t('sheet.nameHint')}
        error={problem ? t(`sheet.problem.${problem}`) : undefined}
        required
      >
        {(control) => (
          <Input
            {...control}
            name="displayName"
            autoComplete="nickname"
            enterKeyHint="go"
            maxLength={64}
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              if (problem) setProblem(null);
            }}
          />
        )}
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-small font-semibold">{t('sheet.emoji')}</legend>
        <div className="flex flex-wrap gap-2" data-testid="join-emoji">
          {[null, ...JOIN_EMOJI].map((option) => {
            const chosen = emoji === option;
            return (
              <label
                key={option ?? 'none'}
                className={cn(
                  'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-chip border px-2 text-body has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary',
                  chosen ? 'border-primary bg-primary/10' : 'border-line',
                )}
              >
                <input
                  type="radio"
                  name="emoji"
                  className="sr-only"
                  value={option ?? ''}
                  checked={chosen}
                  onChange={() => {
                    setEmoji(option);
                  }}
                />
                {option === null ? (
                  <span className="text-small">{t('sheet.noEmoji')}</span>
                ) : (
                  <span>{option}</span>
                )}
              </label>
            );
          })}
        </div>
      </fieldset>
      {refusal ? (
        <p
          role="alert"
          className="text-small font-semibold text-danger-text"
          data-testid="join-refusal"
        >
          {t(`refusal.${refusal}`)}
        </p>
      ) : null}
      <Button type="submit" disabled={busy} aria-disabled={busy}>
        {busy ? t('sheet.joining') : t('sheet.submit', { label })}
      </Button>
      <SheetDescription className="text-caption text-muted">
        {t('sheet.smallPrint')}
      </SheetDescription>
    </form>
  );
}

/** Waiting for the table's yes on a locked table (GROUP_ORDERING §3.4). */
function WaitingView() {
  const t = useTranslations('table');
  return (
    <div className="flex flex-col gap-3" role="status" data-testid="join-waiting">
      <SheetTitle>{t('waiting.title')}</SheetTitle>
      <SheetDescription className="text-body text-muted">{t('waiting.body')}</SheetDescription>
    </div>
  );
}

/** Nobody let the phone in (a no, or no answer within 120 s): "Ask your table to let you in". */
function TurnedAwayView({ onAskAgain }: { onAskAgain: () => void }) {
  const t = useTranslations('table');
  return (
    <div className="flex flex-col gap-3" data-testid="join-turned-away">
      <SheetTitle>{t('turnedAway.title')}</SheetTitle>
      <SheetDescription className="text-body text-muted">{t('turnedAway.body')}</SheetDescription>
      <Button type="button" onClick={onAskAgain}>
        {t('turnedAway.again')}
      </Button>
    </div>
  );
}

/**
 * The table closed while the phone was at it (P4-T12, GROUP_ORDERING §3.1, E15): "Thanks for
 * coming!", this person's receipt when they have one (P5-T04.b, ADR-073) and a 1–5 rating, sent
 * once and changeable.
 */
function ThankYouView({
  apiUrl,
  sessionId,
  restaurantId,
  onDone,
}: {
  apiUrl: string;
  sessionId: string;
  restaurantId: string;
  onDone: () => void;
}) {
  const t = useTranslations('table.closed');
  const [rating, setRating] = useState<number | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'kept' | 'failed'>('idle');
  const rate = async (value: number) => {
    setRating(value);
    setState('busy');
    setState((await rateVisit(apiUrl, sessionId, value)) ? 'kept' : 'failed');
  };
  return (
    <div className="flex flex-col gap-3" data-testid="thank-you">
      <SheetTitle>{t('title')}</SheetTitle>
      <SheetDescription className="text-body text-muted">{t('body')}</SheetDescription>
      <div className="flex gap-2" role="group" aria-label={t('body')} data-testid="rating">
        {[1, 2, 3, 4, 5].map((value) => {
          const chosen = rating !== null && value <= rating;
          return (
            <button
              key={value}
              type="button"
              aria-label={t('rate', { rating: String(value) })}
              aria-pressed={rating === value}
              disabled={state === 'busy'}
              data-rating={value}
              className={cn(
                'inline-flex size-11 items-center justify-center rounded-full border text-title focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                chosen ? 'border-primary bg-primary/10 text-primary' : 'border-line text-muted',
              )}
              onClick={() => void rate(value)}
            >
              <span aria-hidden>{chosen ? '★' : '☆'}</span>
            </button>
          );
        })}
      </div>
      <p role="status" className="text-small" data-testid="rating-status">
        {state === 'kept' ? t('thanks') : null}
      </p>
      {state === 'failed' ? (
        <p role="alert" className="text-small font-semibold text-danger-text">
          {t('failed')}
        </p>
      ) : null}
      <ReceiptLink apiUrl={apiUrl} sessionId={sessionId} restaurantId={restaurantId} />
      <Button type="button" variant="secondary" onClick={onDone}>
        {t('done')}
      </Button>
    </div>
  );
}

/** A person's avatar letter: their emoji when they chose one, else their first letter. */
function initialOf(person: Pick<SessionStateParticipant, 'emoji' | 'displayName'>): string {
  return person.emoji ?? participantInitial(person.displayName);
}

/**
 * The phone at its table (ADR-061): the live session (`useTableSession`) behind the pill, the
 * host's prompts for people waiting to be let in, and the table bar with its Table sheet (P4-T07). Its socket also carries the menu's live events
 * (`menuFeed`), so `LiveMenu` closes its own while this is mounted.
 */
function JoinedTable({
  apiUrl,
  sessionId,
  token,
  label,
  order,
  onEnded,
}: {
  apiUrl: string;
  sessionId: string;
  token: string;
  label: string;
  order: TableOrderInfo;
  onEnded: () => void;
}) {
  const t = useTranslations('table');
  const [carrier] = useState(() => menuFeed.carry());
  const table = useTableSession({
    apiUrl,
    sessionId,
    token,
    onEvent: (type, envelope) => {
      carrier.event(type, envelope);
    },
  });
  const endedRef = useRef(onEnded);

  useEffect(() => {
    endedRef.current = onEnded;
  });

  useEffect(
    () => () => {
      carrier.release();
    },
    [carrier],
  );

  const status = table.status.state;
  useEffect(() => {
    if (status === 'live') carrier.connection(true);
    else if (status === 'reconnecting') carrier.connection(false);
    else if (status === 'refused') carrier.release();
  }, [carrier, status]);

  const ended = table.ended || connectionEnded(table.status);
  useEffect(() => {
    if (ended) endedRef.current();
  }, [ended]);

  const state = table.state;

  // The header's "Call staff" shows this person's calls as the table hears them (P4-T11).
  useEffect(() => {
    if (state) callStore.set(myCalls(state.waiterCalls, state.me.participantId));
  }, [state]);

  // The dish sheet adds and changes this phone's lines through the table's live session.
  const handle = useMemo(
    () => draftHandle({ apiUrl, sessionId, state, optimistic: table.optimistic }),
    [apiUrl, sessionId, state, table.optimistic],
  );
  const detachRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    detachRef.current = tableOrder.attach(handle);
  }, [handle]);
  useEffect(
    () => () => {
      detachRef.current?.();
    },
    [],
  );

  const active = state?.participants.filter((person) => person.status === 'active') ?? [];
  const me = state?.participants.find((person) => person.id === state.me.participantId);
  const isHost = state !== null && state.session.hostParticipantId === state.me.participantId;
  const waiting = isHost
    ? state.participants.filter((person) => person.status === 'pending_approval')
    : [];

  return (
    <div className="flex flex-col gap-3" data-testid="joined-table" data-live={status}>
      <TablePill
        label={label}
        people={active.map((person) => ({ color: person.color, initial: initialOf(person) }))}
        action={me ? t('youAre', { name: me.displayName }) : null}
        state={isHost ? 'host' : 'in'}
      />
      {waiting.length > 0 ? (
        <section
          aria-label={t('requests.title')}
          className="flex flex-col gap-2 rounded-image border border-line p-3"
          data-testid="join-requests"
        >
          {waiting.map((person) => (
            <JoinRequest key={person.id} apiUrl={apiUrl} sessionId={sessionId} person={person} />
          ))}
        </section>
      ) : null}
      <TableBar
        apiUrl={apiUrl}
        sessionId={sessionId}
        label={label}
        handle={handle}
        order={order}
        optimistic={table.optimistic}
      />
    </div>
  );
}

/** One person waiting for the host's yes: "Nour wants to join · Let in · Not now". */
function JoinRequest({
  apiUrl,
  sessionId,
  person,
}: {
  apiUrl: string;
  sessionId: string;
  person: SessionStateParticipant;
}) {
  const t = useTranslations('table');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const decide = async (decision: 'approve' | 'deny') => {
    setBusy(true);
    setFailed(false);
    const done = await decideJoin(apiUrl, sessionId, person.id, decision);
    // On success the table's event takes the request away; on failure it stays to try again.
    setBusy(false);
    if (!done) setFailed(true);
  };
  return (
    <div
      className="flex flex-col gap-2"
      data-testid="join-request"
      role="group"
      aria-label={person.displayName}
    >
      <p className="text-body" aria-live="polite">
        {t.rich('requests.wants', {
          name: () => <bdi>{person.displayName}</bdi>,
        })}
      </p>
      <div className="flex gap-2">
        <Button type="button" size="sm" disabled={busy} onClick={() => void decide('approve')}>
          {t('requests.approve')}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void decide('deny')}
        >
          {t('requests.deny')}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="text-caption font-semibold text-danger-text">
          {t('requests.failed')}
        </p>
      ) : null}
    </div>
  );
}
