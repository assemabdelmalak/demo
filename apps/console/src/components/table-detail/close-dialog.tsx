'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  useToast,
} from '@radd/ui';

import { ReasonField } from './bill-change-dialogs';
import { type TableDialogProps } from './table-dialogs';
import { useBillMoney } from './use-bill-money';
import { useCloseTable, useTableBill } from './use-table-api';

import { useFloorFailure } from '@/components/floor/use-floor-failure';
import { type BillPowers, type CloseReading, readClose } from '@/lib/bill-changes';
import { floorLinks } from '@/lib/navigation';
import { type StaffBill } from '@/lib/table-bill';

interface CloseDialogProps extends TableDialogProps {
  powers: BillPowers;
  /** Shows the Bill tab, where what is left is paid. */
  onShowBill: () => void;
}

/**
 * Closes the table (P4-T12, P5-T04.a; GROUP_ORDERING §3.1, §8): every phone at it shows the
 * thank-you screen and the next scan opens a new session. It closes once everybody's part is paid;
 * until then the dialog says who still owes what, and only a manager closes it, with a reason.
 * Calls not yet done are cancelled; an order still waiting for a decision is refused, so staff
 * decide it first. Back to the floor once it is done.
 */
export function CloseDialog(props: CloseDialogProps) {
  const t = useTranslations('floor.detail.close');
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent closeLabel={t('cancel')}>
        {props.open ? <CloseBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/** Who owes, or is owed, how much: "Rami $3.00". */
function Amounts({
  bill,
  entries,
  nameOf,
}: {
  bill: StaffBill;
  entries: CloseReading['owing'];
  nameOf: (participantId: string) => string;
}) {
  const money = useBillMoney(bill);
  return (
    <ul className="mt-1 flex flex-col gap-1">
      {entries.map(({ participantId, amountMinor }) => (
        <li key={participantId} className="flex items-baseline justify-between gap-3">
          <bdi className="min-w-0 truncate">{nameOf(participantId)}</bdi>
          <bdi className="shrink-0 font-semibold tabular-nums">{money.base(amountMinor)}</bdi>
        </li>
      ))}
    </ul>
  );
}

function CloseBody({
  detail,
  restaurantId,
  pinSession,
  powers,
  onClose,
  onChanged,
  onShowBill,
}: CloseDialogProps) {
  const t = useTranslations('floor.detail.close');
  const tBill = useTranslations('floor.bill');
  const tRound = useTranslations('floor.round');
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const bill = useTableBill(restaurantId, detail.session.id, pinSession);
  const close = useCloseTable(restaurantId, detail.session.id, pinSession);
  const failed = useFloorFailure(onChanged);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [tried, setTried] = useState(false);

  // Without the bill (it could not be read), the API still says whether anything is left to pay.
  const read = bill.data ? readClose(bill.data, text, powers) : null;
  const blocked = read?.needsReason === true && !powers.forceClose;
  const nameOf = (participantId: string) =>
    detail.participants.find((person) => person.id === participantId)?.displayName ??
    tBill('someone');

  const confirm = async () => {
    if (busy || bill.isLoading) return;
    if (read?.body === null) {
      setTried(true);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await close(read?.body ?? {});
    setBusy(false);
    if (result.ok) {
      toast({ title: t('done', { label: detail.table.label }), tone: 'success' });
      onClose();
      router.push(floorLinks(pathname, restaurantId).floor);
      return;
    }
    setError(failed(result.failure));
  };

  return (
    <>
      <DialogTitle>
        <bdi>{t('title', { label: detail.table.label })}</bdi>
      </DialogTitle>
      <DialogDescription>{t('intro')}</DialogDescription>
      {bill.data && read?.needsReason ? (
        <Alert tone="info" data-testid="close-table-owing">
          {t('owing')}
          <Amounts bill={bill.data} entries={read.owing} nameOf={nameOf} />
          <p className="mt-2">{t(powers.forceClose ? 'manager' : 'waiter')}</p>
        </Alert>
      ) : null}
      {bill.data && read && read.toReturn.length > 0 ? (
        <Alert tone="info" data-testid="close-table-return">
          {t('toReturn')}
          <Amounts bill={bill.data} entries={read.toReturn} nameOf={nameOf} />
        </Alert>
      ) : null}
      {read?.needsReason && powers.forceClose ? (
        <ReasonField
          hint={t('reasonHint')}
          error={tried && read.body === null ? t('reasonMissing') : undefined}
          value={text}
          onChange={setText}
          onEnter={() => void confirm()}
        />
      ) : null}
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={onClose}>
          {t('cancel')}
        </Button>
        {read?.needsReason ? (
          <Button
            type="button"
            variant={blocked ? 'primary' : 'secondary'}
            data-testid="close-table-show-bill"
            onClick={() => {
              onClose();
              onShowBill();
            }}
          >
            {t('showBill')}
          </Button>
        ) : null}
        {blocked ? null : (
          <Button
            type="button"
            variant="danger"
            aria-disabled={busy || bill.isLoading}
            data-testid="close-table-confirm"
            onClick={() => void confirm()}
          >
            {busy ? tRound('working') : t(read?.needsReason ? 'force' : 'confirm')}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
