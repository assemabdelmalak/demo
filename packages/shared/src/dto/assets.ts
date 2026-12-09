import { z } from 'zod';

import { ASSET_KINDS, ASSET_STATUSES } from '../enums.js';
import { nullableInt, nullableText } from './view.js';

// ── Upload rules (ADR-040) ──────────────────────────────────────────────────────────────────

const MB = 1024 * 1024;

/** Kinds a member may upload. `export` and `other` are written by the platform itself. */
export const UPLOADABLE_ASSET_KINDS = ['image', 'pdf', 'spreadsheet'] as const;
export type UploadableAssetKind = (typeof UPLOADABLE_ASSET_KINDS)[number];

/**
 * Accepted types and the size limit of each uploadable kind (P2-T02). HEIC is not among the
 * images: sharp's prebuilt binaries cannot decode it, and iPhone browsers send JPEG when a page
 * asks for images (ADR-040). CSV is `text/csv` only; a client that reports a CSV file as
 * `application/vnd.ms-excel` (Windows with Excel) corrects the type from the extension first.
 */
export const ASSET_UPLOAD_RULES = {
  image: { maxBytes: 10 * MB, mimes: ['image/jpeg', 'image/png', 'image/webp'] },
  pdf: { maxBytes: 20 * MB, mimes: ['application/pdf'] },
  spreadsheet: {
    maxBytes: 5 * MB,
    mimes: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv'],
  },
} as const satisfies Record<UploadableAssetKind, { maxBytes: number; mimes: readonly string[] }>;

/** HEIC and HEIF, refused with their own reason so the console can say what to do instead. */
export const HEIC_MIMES: readonly string[] = [
  'image/heic',
  'image/heif',
  'image/heic-sequence',
  'image/heif-sequence',
];

/** How long a presigned upload link stays valid. */
export const UPLOAD_URL_TTL_SECONDS = 600;

/**
 * Why an upload was refused: the `reason` of `422 UPLOAD_REJECTED`. The first three are decided
 * from what the client declares, before anything is uploaded; the others from what the bucket
 * holds when the upload is completed.
 */
export const UPLOAD_REJECTION_REASONS = [
  'type_not_allowed',
  'heic_not_supported',
  'too_large',
  'not_uploaded',
  'type_mismatch',
  'size_mismatch',
] as const;
export type UploadRejectionReason = (typeof UPLOAD_REJECTION_REASONS)[number];

/**
 * Whether a declared upload is allowed: `null`, or why not. The API decides with it, and the
 * console uses it to refuse a file before uploading it.
 */
export function uploadRejection(
  kind: UploadableAssetKind,
  mime: string,
  bytes: number,
): UploadRejectionReason | null {
  const rules = ASSET_UPLOAD_RULES[kind];
  if (!(rules.mimes as readonly string[]).includes(mime)) {
    return HEIC_MIMES.includes(mime) ? 'heic_not_supported' : 'type_not_allowed';
  }
  return bytes > rules.maxBytes ? 'too_large' : null;
}

/** `type/subtype` in lower case, without parameters such as `; charset=utf-8`. */
const mimeSchema = z
  .string()
  .trim()
  .toLowerCase()
  .overwrite((value) => value.split(';')[0]?.trim() ?? '')
  .regex(
    /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/,
    'Use a media type like image/jpeg',
  )
  .max(127);

/**
 * The file's name as shown back to the member: no folder, no control characters and no bidi
 * overrides, which could make `photo‮gpj.exe` read as `photo.exe.jpg`.
 */
const filenameSchema = z
  .string()
  .overwrite((value) =>
    value
      .replace(/^.*[\\/]/, '')
      .replace(/[\p{Cc}‪-‮⁦-⁩]/gu, '')
      .trim(),
  )
  .min(1, 'Give the file a name')
  .max(255);

/** `POST /v1/assets/presign`. */
export const presignAssetSchema = z.strictObject({
  kind: z.enum(UPLOADABLE_ASSET_KINDS),
  mime: mimeSchema,
  /** The exact size of the file; the upload link is signed for it. */
  bytes: z.int().min(1).max(2_147_483_647),
  filename: filenameSchema,
});
export type PresignAssetInput = z.infer<typeof presignAssetSchema>;

/** Where and how to upload: a PUT of the file's bytes with exactly these headers. */
export const presignedUploadSchema = z.object({
  assetId: z.uuid(),
  uploadUrl: z.url(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});
export type PresignedUpload = z.infer<typeof presignedUploadSchema>;

export const assetParamsSchema = z.strictObject({ id: z.uuid() });

/** A processed size of an image on the CDN. */
export const assetVariantSchema = z.object({
  format: z.enum(['avif', 'webp']),
  width: z.int(),
  url: z.url(),
});

/** `GET /v1/assets/{id}`: the console polls it until the asset is `ready` or `failed`. */
export const assetSchema = z.object({
  id: z.uuid(),
  kind: z.enum(ASSET_KINDS),
  status: z.enum(ASSET_STATUSES),
  mime: z.string(),
  bytes: z.int(),
  width: nullableInt('Width in pixels, once processed'),
  height: nullableInt('Height in pixels, once processed'),
  thumbhash: nullableText('Placeholder shown while the image loads, once processed'),
  variants: z.array(assetVariantSchema),
  originalFilename: nullableText('The name of the uploaded file'),
  createdAt: z.iso.datetime(),
});
export type AssetView = z.infer<typeof assetSchema>;
