import { z } from 'zod';

import { localizedTextSchema } from '../localized-text.js';
import { qrTokenSchema } from '../tables.js';
import { localizedTextViewSchema } from './restaurants.js';

/**
 * Tables, areas and QR codes (P2-T10, ADR-043), owners and managers (`tables.manage`). Every
 * write takes an `Idempotency-Key`. A table's label is what diners and staff call it ("12",
 * "T3", "Bar 2"); an area groups tables on the floor (Indoor, Terrace).
 */

export const AREA_NAME_MAX = 40;
export const TABLE_LABEL_MAX = 20;
export const TABLE_SEATS_MAX = 99;
/** A restaurant's tables in one print job, and far more than any dining room has. */
export const MAX_TABLES_PER_PRINT = 200;
export const QR_PDF_LAYOUTS = ['a6', 'a4x4'] as const;
export type QrPdfLayout = (typeof QR_PDF_LAYOUTS)[number];

// ── Areas ───────────────────────────────────────────────────────────────────────────────────

export const diningAreaSchema = z.object({
  id: z.uuid(),
  name: localizedTextViewSchema,
  position: z.int(),
  /** Live tables in the area. */
  tableCount: z.int(),
});
export type DiningAreaView = z.infer<typeof diningAreaSchema>;

export const diningAreaInputSchema = z.strictObject({
  name: localizedTextSchema(AREA_NAME_MAX),
});
export type DiningAreaInput = z.infer<typeof diningAreaInputSchema>;

// ── Tables ──────────────────────────────────────────────────────────────────────────────────

export const diningTableSchema = z.object({
  id: z.uuid(),
  areaId: z.uuid().nullable(),
  label: z.string(),
  seats: z.int().nullable(),
  /** What the printed code carries; the diner's address is `{DINER_PUBLIC_URL}/t/{qrToken}`. */
  qrToken: qrTokenSchema,
  /** An inactive table's code answers "This QR code is no longer active" (Phase 3). */
  isActive: z.boolean(),
  position: z.int(),
  /** A session is open or waiting for its bill: the table cannot be deleted or deactivated. */
  hasLiveSession: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type DiningTableView = z.infer<typeof diningTableSchema>;

/** The floor: areas in order, then every live table, ordered by area, position and label. */
export const diningFloorSchema = z.object({
  areas: z.array(diningAreaSchema),
  tables: z.array(diningTableSchema),
});
export type DiningFloor = z.infer<typeof diningFloorSchema>;

const tableLabel = z
  .string()
  .trim()
  .min(1)
  .max(TABLE_LABEL_MAX)
  // One line on a tent: no control characters or line breaks.
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const tableSeats = z.int().min(1).max(TABLE_SEATS_MAX);

export const createDiningTableSchema = z.strictObject({
  label: tableLabel,
  seats: tableSeats.nullable().default(null),
  areaId: z.uuid().nullable().default(null),
  isActive: z.boolean().default(true),
});
export type CreateDiningTableInput = z.input<typeof createDiningTableSchema>;
export type CreateDiningTable = z.output<typeof createDiningTableSchema>;

export const updateDiningTableSchema = z
  .strictObject({
    label: tableLabel.optional(),
    seats: tableSeats.nullable().optional(),
    areaId: z.uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((entry: unknown) => entry !== undefined), {
    error: 'Nothing to change',
  });
export type UpdateDiningTable = z.infer<typeof updateDiningTableSchema>;

/**
 * `GET /restaurants/{rid}/tables/qr.pdf?layout=a6|a4x4&tableIds=a,b,c`: the chosen live tables,
 * or every active one when `tableIds` is left out, in floor order.
 */
export const qrPdfQuerySchema = z.strictObject({
  layout: z.enum(QR_PDF_LAYOUTS).default('a6'),
  tableIds: z
    .string()
    .transform((value) => value.split(',').filter((part) => part !== ''))
    .pipe(z.array(z.uuid()).min(1).max(MAX_TABLES_PER_PRINT))
    .optional(),
});
export type QrPdfQuery = z.output<typeof qrPdfQuerySchema>;
