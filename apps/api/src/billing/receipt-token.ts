import { createHmac, timingSafeEqual } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { isUuid, receiptUrl } from '@radd/shared';

import { API_ENV, type ApiEnv } from '../config/env.module';

/**
 * A receipt link's token (P5-T04.a, ADR-073): whose receipt it opens. Our own HMAC, as the
 * participant token has (ADR-059): the organisation, session and participant IDs, then the
 * first 128 bits of an HMAC-SHA256 over them under `RECEIPT_TOKEN_SECRET`: 64 bytes, 86 characters
 * of base64url. Kept short, since people share it as a link (and Fastify takes 100 at most).
 *
 * It holds no date: the same person at the same table always has the same link, whenever they ask,
 * and it stops opening 30 days after the table closed, which the session's row says.
 */
export interface ReceiptClaims {
  /** Organisation: the tenant the receipt is read in. */
  oid: string;
  /** Session. */
  sid: string;
  /** Participant. */
  pid: string;
}

/** Domain separation, so this key's MACs mean nothing anywhere else. */
const MAC_CONTEXT = 'radd.receipt.v1.';
const ID_BYTES = 16;
const IDS_BYTES = 3 * ID_BYTES;
const MAC_BYTES = 16;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{86}$/;

const idBytes = (id: string): Buffer => Buffer.from(id.replaceAll('-', ''), 'hex');

function idFrom(bytes: Buffer): string {
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

function mac(ids: Buffer, secret: string): Buffer {
  return createHmac('sha256', secret)
    .update(MAC_CONTEXT)
    .update(ids)
    .digest()
    .subarray(0, MAC_BYTES);
}

export function signReceiptToken({ oid, sid, pid }: ReceiptClaims, secret: string): string {
  if (![oid, sid, pid].every(isUuid)) throw new Error('a receipt token names three IDs');
  const ids = Buffer.concat([idBytes(oid), idBytes(sid), idBytes(pid)]);
  return Buffer.concat([ids, mac(ids, secret)]).toString('base64url');
}

/** Whose receipt it is, for a token exactly as `signReceiptToken` made it with `secret`. */
export function verifyReceiptToken(token: string, secret: string): ReceiptClaims | undefined {
  if (!TOKEN_PATTERN.test(token)) return undefined;
  const bytes = Buffer.from(token, 'base64url');
  // The last character has bits to spare: only the one spelling we made is taken.
  if (bytes.toString('base64url') !== token) return undefined;
  const ids = bytes.subarray(0, IDS_BYTES);
  if (!timingSafeEqual(bytes.subarray(IDS_BYTES), mac(ids, secret))) return undefined;
  const id = (index: number) => idFrom(ids.subarray(index * ID_BYTES, (index + 1) * ID_BYTES));
  return { oid: id(0), sid: id(1), pid: id(2) };
}

/** Makes people's receipt links: when the table closes, and for the phone that asks for its own. */
@Injectable()
export class ReceiptLinks {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  url(claims: ReceiptClaims): string {
    return receiptUrl(
      this.env.DINER_PUBLIC_URL,
      signReceiptToken(claims, this.env.RECEIPT_TOKEN_SECRET),
    );
  }

  read(token: string): ReceiptClaims | undefined {
    return verifyReceiptToken(token, this.env.RECEIPT_TOKEN_SECRET);
  }
}
