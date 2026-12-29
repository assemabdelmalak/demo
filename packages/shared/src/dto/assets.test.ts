import { describe, expect, it } from 'vitest';

import { ERROR_CATALOGUE } from '../errors.js';
import { parseQueuePayload } from '../queues.js';
import {
  ASSET_UPLOAD_RULES,
  assetSchema,
  imageVariantWidths,
  presignAssetSchema,
  UPLOAD_REJECTION_REASONS,
  uploadRejection,
} from './assets.js';

const MB = 1024 * 1024;

describe('uploadRejection (ADR-040)', () => {
  it('allows each accepted type up to its limit, inclusive', () => {
    expect(uploadRejection('image', 'image/jpeg', 10 * MB)).toBeNull();
    expect(uploadRejection('image', 'image/png', 1)).toBeNull();
    expect(uploadRejection('image', 'image/webp', 5 * MB)).toBeNull();
    expect(uploadRejection('pdf', 'application/pdf', 20 * MB)).toBeNull();
    expect(uploadRejection('spreadsheet', 'text/csv', 5 * MB)).toBeNull();
    expect(
      uploadRejection(
        'spreadsheet',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        5 * MB,
      ),
    ).toBeNull();
  });

  it('refuses one byte over the limit of the kind', () => {
    expect(uploadRejection('image', 'image/jpeg', 10 * MB + 1)).toBe('too_large');
    expect(uploadRejection('pdf', 'application/pdf', 20 * MB + 1)).toBe('too_large');
    expect(uploadRejection('spreadsheet', 'text/csv', 5 * MB + 1)).toBe('too_large');
  });

  it('takes the same photos as a menu page as for a dish, and no other file (ADR-076)', () => {
    expect(ASSET_UPLOAD_RULES.menu_page.mimes).toEqual(ASSET_UPLOAD_RULES.image.mimes);
    expect(uploadRejection('menu_page', 'image/jpeg', 10 * MB)).toBeNull();
    expect(uploadRejection('menu_page', 'image/jpeg', 10 * MB + 1)).toBe('too_large');
    expect(uploadRejection('menu_page', 'image/heic', 1_000)).toBe('heic_not_supported');
    expect(uploadRejection('menu_page', 'application/pdf', 1_000)).toBe('type_not_allowed');
  });

  it('refuses HEIC with its own reason, and any other type', () => {
    for (const heic of ['image/heic', 'image/heif', 'image/heic-sequence']) {
      expect(uploadRejection('image', heic, 1_000)).toBe('heic_not_supported');
    }
    expect(uploadRejection('image', 'image/gif', 1_000)).toBe('type_not_allowed');
    expect(uploadRejection('image', 'image/svg+xml', 1_000)).toBe('type_not_allowed');
    expect(uploadRejection('image', 'application/pdf', 1_000)).toBe('type_not_allowed');
    expect(uploadRejection('pdf', 'image/jpeg', 1_000)).toBe('type_not_allowed');
    expect(uploadRejection('spreadsheet', 'application/vnd.ms-excel', 1_000)).toBe(
      'type_not_allowed',
    );
  });

  it('never accepts a type it lists for another kind', () => {
    const kinds = Object.keys(ASSET_UPLOAD_RULES) as (keyof typeof ASSET_UPLOAD_RULES)[];
    for (const kind of kinds) {
      for (const other of kinds.filter((candidate) => candidate !== kind)) {
        for (const mime of ASSET_UPLOAD_RULES[other].mimes) {
          // A menu page is a photo too: those two kinds take the same types (ADR-076).
          if ((ASSET_UPLOAD_RULES[kind].mimes as readonly string[]).includes(mime)) continue;
          expect(uploadRejection(kind, mime, 1)).toBe('type_not_allowed');
        }
      }
    }
  });
});

describe('presignAssetSchema', () => {
  const valid = { kind: 'image', mime: 'image/jpeg', bytes: 2_000_000, filename: 'hummus.jpg' };

  it('normalises the media type: lower case, no parameters', () => {
    expect(
      presignAssetSchema.parse({ ...valid, mime: ' Text/CSV; charset=UTF-8 ', kind: 'spreadsheet' })
        .mime,
    ).toBe('text/csv');
  });

  it('keeps only the file name, without folders, control characters or bidi overrides', () => {
    const parse = (filename: string) => presignAssetSchema.parse({ ...valid, filename }).filename;
    expect(parse('C:\\Users\\rana\\Pictures\\hummus.jpg')).toBe('hummus.jpg');
    expect(parse('../../etc/passwd')).toBe('passwd');
    expect(parse('photo\u202Egpj.exe')).toBe('photogpj.exe');
    expect(parse('menu\u0000\u0007.pdf')).toBe('menu.pdf');
    expect(parse('قائمة الطعام.pdf')).toBe('قائمة الطعام.pdf');
  });

  it('refuses a name that is empty once cleaned, a platform kind, an empty file or extra fields', () => {
    const fails = (input: Record<string, unknown>) => {
      expect(presignAssetSchema.safeParse({ ...valid, ...input }).success).toBe(false);
    };
    fails({ filename: 'folder/' });
    fails({ filename: '\u202E' });
    fails({ filename: 'x'.repeat(256) });
    fails({ kind: 'export' });
    fails({ kind: 'other' });
    fails({ bytes: 0 });
    fails({ bytes: 1.5 });
    fails({ mime: 'jpeg' });
    fails({ bucket: 'radd-assets' });
  });
});

describe('uploads in the shared registries', () => {
  it('has the two upload errors, and UPLOAD_REJECTED reasons cover every check', () => {
    expect(ERROR_CATALOGUE.UPLOAD_REJECTED.status).toBe(422);
    expect(ERROR_CATALOGUE.ASSET_NOT_READY.status).toBe(409);
    expect(UPLOAD_REJECTION_REASONS).toEqual([
      'type_not_allowed',
      'heic_not_supported',
      'too_large',
      'not_uploaded',
      'type_mismatch',
      'size_mismatch',
    ]);
  });

  it('queues image.process with the asset and its organisation, and nothing else', () => {
    const payload = {
      assetId: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
      organizationId: '0199f2a4-5b6c-7d8e-9f01-23456789abce',
    };
    expect(parseQueuePayload('image.process', payload)).toEqual(payload);
    expect(() => parseQueuePayload('image.process', { ...payload, key: 'x' })).toThrow();
    expect(() => parseQueuePayload('image.process', { assetId: payload.assetId })).toThrow();
  });
});

describe('imageVariantWidths (ADR-040)', () => {
  it('makes 320, 640 and 1280 of a large image', () => {
    expect(imageVariantWidths(4032)).toEqual([320, 640, 1280]);
    expect(imageVariantWidths(1280)).toEqual([320, 640, 1280]);
  });

  it('never enlarges: a smaller image stops at its own width', () => {
    expect(imageVariantWidths(1000)).toEqual([320, 640, 1000]);
    expect(imageVariantWidths(500)).toEqual([320, 500]);
    expect(imageVariantWidths(320)).toEqual([320]);
    expect(imageVariantWidths(64)).toEqual([64]);
  });
});

describe('assetSchema', () => {
  const view = {
    id: '0199f2a4-5b6c-7d8e-9f01-23456789abcd',
    kind: 'image',
    status: 'failed',
    mime: 'image/png',
    bytes: 10,
    width: null,
    height: null,
    thumbhash: null,
    variants: [],
    failureReason: 'type_mismatch',
    originalFilename: 'dish.png',
    createdAt: '2026-12-09T10:00:00.000Z',
  };

  it('carries why processing failed, or null', () => {
    expect(assetSchema.parse(view).failureReason).toBe('type_mismatch');
    expect(
      assetSchema.parse({ ...view, status: 'pending', failureReason: null }).failureReason,
    ).toBeNull();
    expect(() => assetSchema.parse({ ...view, failureReason: 'gremlins' })).toThrow();
  });
});
