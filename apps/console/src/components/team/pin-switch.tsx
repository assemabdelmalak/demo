'use client';

import { Delete } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type SyntheticEvent, useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '@radd/api-client/react';
import { PIN_PATTERN } from '@radd/shared';
import { Alert, Avatar, Button, Field, Input } from '@radd/ui';

import { useRememberedDevice } from './use-remembered-device';

import { AuthHeading } from '@/components/auth/auth-heading';
import { westernDigits } from '@/lib/numbers';
import {
  type DeviceMember,
  type DeviceMembers,
  minutesFrom,
  switchDestination,
  type SwitchProblem,
  switchProblem,
} from '@/lib/team';

type Listing =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'problem'; problem: SwitchProblem }
  | { state: 'ready'; data: DeviceMembers };

const PIN_MAX = 6;

/**
 * The shared tablet's switch page (P2-T11.b, ADR-026, ADR-044). Nobody needs to be signed in:
 * the browser proves it is the registered tablet with the device cookie the API set, the page
 * lists who may switch onto it, and a member's PIN opens a 12-hour session for them, which
 * signs out whoever used the tablet before. The browser calls the API itself, with credentials,
 * because the device cookie belongs to the API's host.
 */
export function PinSwitch({ signedInDeviceId }: { signedInDeviceId: string | null }) {
  const t = useTranslations('switch');
  const api = useApiClient();
  const { device: remembered, forget } = useRememberedDevice();
  const deviceId = remembered?.id ?? signedInDeviceId;
  const [listing, setListing] = useState<Listing>({ state: 'loading' });
  const [chosen, setChosen] = useState<DeviceMember | null>(null);

  const load = useCallback(
    async (id: string): Promise<Listing> => {
      try {
        const { data, error, response } = await api.GET('/v1/staff-devices/{id}/members', {
          params: { path: { id } },
        });
        if (data) return { state: 'ready', data };
        return {
          state: 'problem',
          problem: switchProblem(response.status, error, response.headers.get('retry-after')),
        };
      } catch {
        return { state: 'problem', problem: { kind: 'network' } };
      }
    },
    [api],
  );

  useEffect(() => {
    let current = true;
    if (!deviceId) {
      // Read after mount: the remembered tablet lives in this browser only.
      queueMicrotask(() => {
        if (current) setListing({ state: 'none' });
      });
      return () => {
        current = false;
      };
    }
    void load(deviceId).then((next) => {
      if (!current) return;
      // A tablet this browser no longer is: forget it, so the page stops asking about it.
      if (
        next.state === 'problem' &&
        (next.problem.kind === 'revoked' || next.problem.kind === 'refused')
      ) {
        forget();
      }
      setListing(next);
    });
    return () => {
      current = false;
    };
  }, [deviceId, load, forget]);

  if (listing.state === 'loading') {
    return (
      <>
        <AuthHeading title={t('title')} />
        <p role="status" className="text-muted">
          {t('loading')}
        </p>
      </>
    );
  }

  if (listing.state === 'none') {
    return (
      <>
        <AuthHeading title={t('title')} />
        <Alert tone="info">{t('notSetUp')}</Alert>
      </>
    );
  }

  if (listing.state === 'problem') {
    return (
      <>
        <AuthHeading title={t('title')} />
        <Alert tone={listing.problem.kind === 'refused' ? 'info' : 'danger'}>
          {listingMessage(t, listing.problem)}
        </Alert>
        {listing.problem.kind === 'network' || listing.problem.kind === 'unavailable' ? (
          <Button
            type="button"
            variant="secondary"
            className="self-start"
            onClick={() => {
              if (!deviceId) return;
              setListing({ state: 'loading' });
              void load(deviceId).then(setListing);
            }}
          >
            {t('retry')}
          </Button>
        ) : null}
      </>
    );
  }

  const { device, members } = listing.data;
  if (chosen) {
    return (
      <PinPad
        deviceId={device.id}
        member={chosen}
        onBack={() => {
          setChosen(null);
        }}
        onRevoked={() => {
          forget();
          setChosen(null);
          setListing({ state: 'problem', problem: { kind: 'revoked' } });
        }}
      />
    );
  }

  return (
    <>
      <AuthHeading title={t('title')} subtitle={t('whoIs', { device: device.name })} />
      {members.length === 0 ? (
        <Alert tone="info">{t('nobody')}</Alert>
      ) : (
        <ul className="grid grid-cols-2 gap-3">
          {members.map((member) => (
            <li key={member.id}>
              <button
                type="button"
                data-testid="switch-member"
                aria-describedby={member.pinDisabled ? `pin-off-${member.id}` : undefined}
                onClick={() => {
                  setChosen(member);
                }}
                className="flex min-h-24 w-full flex-col items-center justify-center gap-2 rounded-input border border-line p-3 text-center hover:bg-line/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <Avatar
                  name={member.name}
                  aria-hidden="true"
                  role={undefined}
                  aria-label={undefined}
                />
                <span className="font-semibold break-words">
                  <bdi>{member.name}</bdi>
                </span>
                {member.pinDisabled ? (
                  <span id={`pin-off-${member.id}`} className="text-caption text-danger-text">
                    {t('pinOff')}
                  </span>
                ) : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

type Translate = ReturnType<typeof useTranslations<'switch'>>;

function listingMessage(t: Translate, problem: SwitchProblem): string {
  switch (problem.kind) {
    case 'refused':
      return t('notRecognised');
    case 'revoked':
      return t('revoked');
    case 'slowDown':
      return problem.retryAfterSeconds === null
        ? t('slowDownLater')
        : t('slowDown', { minutes: minutesFrom(problem.retryAfterSeconds) });
    case 'unavailable':
      return t('unavailable');
    case 'network':
      return t('network');
    case 'locked':
    case 'other':
      return t('other');
  }
}

function pinMessage(t: Translate, problem: SwitchProblem): string {
  switch (problem.kind) {
    case 'refused':
      return t('wrongPin');
    case 'locked':
      if (problem.pinDisabled) return t('pinDisabled');
      return problem.retryAfterSeconds === null
        ? t('lockedLater')
        : t('locked', { minutes: minutesFrom(problem.retryAfterSeconds) });
    default:
      return listingMessage(t, problem);
  }
}

function PinPad({
  deviceId,
  member,
  onBack,
  onRevoked,
}: {
  deviceId: string;
  member: DeviceMember;
  onBack: () => void;
  onRevoked: () => void;
}) {
  const t = useTranslations('switch');
  const api = useApiClient();
  const [pin, setPin] = useState('');
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<SwitchProblem | null>(null);
  const [shapeError, setShapeError] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // The PIN field takes focus when the member is chosen, so typing starts at once.
  useEffect(() => {
    input.current?.focus();
  }, []);

  const type = (digit: string) => {
    setShapeError(false);
    setPin((current) => (current.length >= PIN_MAX ? current : current + digit));
    input.current?.focus();
  };

  const submit = async (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (pending) return;
    const typed = westernDigits(pin.trim());
    if (!PIN_PATTERN.test(typed)) {
      setShapeError(true);
      input.current?.focus();
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      const { data, error, response } = await api.POST('/v1/staff-devices/{id}/switch', {
        params: { path: { id: deviceId } },
        body: { memberId: member.id, pin: typed },
      });
      if (data) {
        // A full load, so the server renders the new member's shell with the new session.
        window.location.assign(switchDestination(member.role));
        return;
      }
      const next = switchProblem(response.status, error, response.headers.get('retry-after'));
      if (next.kind === 'revoked') {
        onRevoked();
        return;
      }
      setProblem(next);
    } catch {
      setProblem({ kind: 'network' });
    }
    setPending(false);
    setPin('');
    input.current?.focus();
  };

  const disabled = member.pinDisabled;
  return (
    <>
      <AuthHeading title={t('hello', { name: member.name })} subtitle={t('enterPin')} />
      {disabled ? <Alert tone="danger">{t('pinDisabled')}</Alert> : null}
      {problem ? <Alert tone="danger">{pinMessage(t, problem)}</Alert> : null}
      {disabled ? null : (
        <form noValidate onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
          <Field label={t('pin')} error={shapeError ? t('pinShape') : undefined}>
            {(wiring) => (
              <Input
                {...wiring}
                ref={input}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={PIN_MAX}
                dir="ltr"
                value={pin}
                onChange={(event) => {
                  setShapeError(false);
                  setPin(westernDigits(event.target.value).replace(/\D/g, '').slice(0, PIN_MAX));
                }}
                className="text-center text-title tracking-[0.5em]"
              />
            )}
          </Field>
          {/* The keypad is for touch screens; the field above takes the keyboard. */}
          <div dir="ltr" className="grid grid-cols-3 gap-2" aria-hidden="true">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <Button
                key={digit}
                type="button"
                variant="secondary"
                tabIndex={-1}
                className="h-14 text-title"
                onClick={() => {
                  type(digit);
                }}
              >
                {digit}
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              tabIndex={-1}
              className="h-14"
              onClick={() => {
                setPin('');
                input.current?.focus();
              }}
            >
              {t('clear')}
            </Button>
            <Button
              type="button"
              variant="secondary"
              tabIndex={-1}
              className="h-14 text-title"
              onClick={() => {
                type('0');
              }}
            >
              0
            </Button>
            <Button
              type="button"
              variant="ghost"
              tabIndex={-1}
              className="h-14"
              onClick={() => {
                setPin((current) => current.slice(0, -1));
                input.current?.focus();
              }}
            >
              <Delete aria-hidden="true" />
            </Button>
          </div>
          <Button type="submit" aria-disabled={pending} className="h-14">
            {pending ? t('switching') : t('submit')}
          </Button>
        </form>
      )}
      <Button type="button" variant="ghost" className="self-start" onClick={onBack}>
        {t('back')}
      </Button>
    </>
  );
}
