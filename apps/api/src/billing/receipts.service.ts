import { Inject, Injectable } from '@nestjs/common';

import {
  type DbHandle,
  type DbTransaction,
  findBillSnapshot,
  findRestaurantDefaultLocale,
  findSessionParticipant,
  findTableSession,
  isLiveSession,
  readBillDocument,
  type SessionRow,
  withTenant,
} from '@radd/db';
import {
  assertCan,
  type BillDocument,
  DomainError,
  hasReceipt,
  type MemberActor,
  type MyReceipt,
  type Receipt,
  receiptOf,
  type ReceiptPdfLanguage,
  receiptsExpired,
} from '@radd/shared';

import { DB } from '../db/db.module';
import { type ParticipantClaims } from '../sessions/participant-token';
import { scopeTx } from './billing.service';
import { renderReceiptPdf } from './receipt-pdf';
import { ReceiptLinks } from './receipt-token';

const receiptNotFound = () => new DomainError('NOT_FOUND', { detail: 'Receipt not found' });

/**
 * Receipts (P5-T04.a, ADR-073; GROUP_ORDERING §8): a person's own, by its signed link, and the
 * whole bill as a PDF for staff. Both read the same document: the live bill while the table is
 * open, the one kept in `bill_snapshots` once it closed, which nothing changes any more.
 */
@Injectable()
export class ReceiptsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly links: ReceiptLinks,
  ) {}

  /**
   * `GET /public/receipts/{token}`: one person's part. Whatever is wrong with the link (made up,
   * changed, older than 30 days, somebody with nothing on the bill) is the same `404`.
   */
  async read(token: string, now = new Date()): Promise<Receipt> {
    const claims = this.links.read(token);
    if (!claims) throw receiptNotFound();
    return withTenant(this.handle.db, claims.oid, async (tx) => {
      const session = await findTableSession(tx, claims.sid, { forShare: true });
      if (!session || receiptsExpired(session, now)) throw receiptNotFound();
      const document = await this.document(tx, session);
      const locale = await findRestaurantDefaultLocale(tx, session.restaurantId);
      const receipt = document && receiptOf(document, claims.pid, locale);
      if (!receipt) throw receiptNotFound();
      return receipt;
    });
  }

  /**
   * `GET /public/sessions/{sid}/receipt`: the phone's own link, once its person's part is paid or
   * the table closed. The token still names the phone's person after the close, as for the rating;
   * so a phone that was asleep then finds its receipt too.
   */
  async mine(claims: ParticipantClaims): Promise<MyReceipt> {
    return withTenant(this.handle.db, claims.oid, async (tx) => {
      const session = await findTableSession(tx, claims.sid, { forShare: true });
      const me = session && (await findSessionParticipant(tx, session.id, claims.pid));
      if (
        session?.restaurantId !== claims.rid ||
        me?.deviceId !== claims.dev ||
        (me.status !== 'active' && me.status !== 'left')
      ) {
        throw new DomainError('PARTICIPANT_NOT_ACTIVE');
      }
      const document = await this.document(tx, session);
      const card = document?.bill.people.find((person) => person.participantId === me.id);
      const ready =
        card !== undefined && hasReceipt(card) && (!isLiveSession(session) || card.dueMinor === 0);
      const { oid, sid, pid } = claims;
      return { receiptUrl: ready ? this.links.url({ oid, sid, pid }) : null };
    });
  }

  /**
   * `GET /restaurants/{rid}/sessions/{sid}/receipt.pdf`: the whole bill to print, open or closed.
   * A table let go with nothing on it has none.
   */
  async pdf(
    actor: MemberActor,
    restaurantId: string,
    sid: string,
    lang?: ReceiptPdfLanguage,
  ): Promise<Buffer> {
    assertCan(actor, 'session.read');
    const tx = scopeTx();
    const session = await findTableSession(tx, sid, { forShare: true });
    if (session?.restaurantId !== restaurantId) {
      throw new DomainError('NOT_FOUND', { detail: 'Table session not found' });
    }
    const document = await this.document(tx, session);
    if (!document) throw receiptNotFound();
    const language =
      lang ?? ((await findRestaurantDefaultLocale(tx, restaurantId)) === 'ar' ? 'ar' : 'en');
    return renderReceiptPdf(document, language, new Date());
  }

  private async document(
    tx: DbTransaction,
    session: SessionRow,
  ): Promise<BillDocument | undefined> {
    return isLiveSession(session)
      ? readBillDocument(tx, session)
      : findBillSnapshot(tx, session.id);
  }
}
