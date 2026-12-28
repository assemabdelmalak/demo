import { randomUUID } from 'node:crypto';

import { CreateBucketCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { detectIntegrationRuntime, startSeaweedfs, type StartedS3 } from '@radd/config/testing';

import { S3ObjectStorage } from './s3.js';
import { ObjectTooLargeError } from './storage.js';

const runtime = await detectIntegrationRuntime(['s3']);

const bytes = (length: number, fill = 7) => new Uint8Array(length).fill(fill);

describe.skipIf(!runtime.ready)('S3ObjectStorage against SeaweedFS', () => {
  let s3: StartedS3;
  let storage: S3ObjectStorage;
  // Its own bucket, so a shared local server never mixes runs.
  const bucket = `storage-test-${randomUUID()}`;

  beforeAll(async () => {
    s3 = await startSeaweedfs();
    storage = new S3ObjectStorage({
      endpoint: s3.url,
      region: 'auto',
      accessKeyId: s3.accessKeyId,
      secretAccessKey: s3.secretAccessKey,
      forcePathStyle: true,
    });
    await storage.client.send(new CreateBucketCommand({ Bucket: bucket }));
  }, 180_000);

  afterAll(async () => {
    storage.close();
    await s3.stop();
  });

  const upload = async (
    key: string,
    signed: { type: string; length: number },
    sent: { type: string; body: Uint8Array },
    expiresInSeconds = 60,
  ) => {
    const presigned = await storage.presignPut({
      bucket,
      key,
      contentType: signed.type,
      contentLength: signed.length,
      expiresInSeconds,
    });
    return fetch(presigned.url, {
      method: presigned.method,
      headers: { ...presigned.headers, 'content-type': sent.type },
      body: sent.body,
    });
  };

  it('accepts a presigned upload of exactly the signed type and size', async () => {
    const response = await upload(
      'exact',
      { type: 'image/png', length: 10 },
      { type: 'image/png', body: bytes(10) },
    );
    expect(response.status).toBe(200);
    await expect(storage.head(bucket, 'exact')).resolves.toEqual({
      contentType: 'image/png',
      contentLength: 10,
    });
    await expect(storage.get(bucket, 'exact', 10)).resolves.toEqual(bytes(10));
  });

  it('signs the type and the length as headers, never the body', async () => {
    const presigned = await storage.presignPut({
      bucket,
      key: 'signed',
      contentType: 'image/webp',
      contentLength: 5,
      expiresInSeconds: 60,
    });
    const url = new URL(presigned.url);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host');
    // No checksum of an empty body (ADR-013).
    expect([...url.searchParams.keys()].some((name) => /checksum/i.test(name))).toBe(false);
    expect(presigned.headers).toEqual({ 'content-type': 'image/webp' });
  });

  // P2-T02's quick check (ADR-040): the bucket itself refuses what was not signed.
  it.each([
    ['a larger body', { type: 'image/png', body: bytes(5_000) }],
    ['a smaller body', { type: 'image/png', body: bytes(3) }],
    ['another type', { type: 'text/html', body: bytes(10) }],
  ])('refuses %s than was signed and stores nothing', async (_label, sent) => {
    const key = `refused-${randomUUID()}`;
    const response = await upload(key, { type: 'image/png', length: 10 }, sent);
    expect(response.status).toBe(403);
    await expect(storage.head(bucket, key)).resolves.toBeNull();
  });

  it('refuses an upload after the link has expired', async () => {
    const key = `late-${randomUUID()}`;
    const presigned = await storage.presignPut({
      bucket,
      key,
      contentType: 'image/png',
      contentLength: 4,
      expiresInSeconds: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    const response = await fetch(presigned.url, {
      method: 'PUT',
      headers: presigned.headers,
      body: bytes(4),
    });
    expect(response.status).toBe(403);
    await expect(storage.head(bucket, key)).resolves.toBeNull();
  });

  it('puts, reads within a size limit, and deletes (twice is fine)', async () => {
    await storage.put({
      bucket,
      key: 'variant/640.webp',
      body: bytes(64, 1),
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable',
    });
    await expect(storage.get(bucket, 'variant/640.webp', 64)).resolves.toEqual(bytes(64, 1));
    await expect(storage.get(bucket, 'variant/640.webp', 63)).rejects.toBeInstanceOf(
      ObjectTooLargeError,
    );
    await storage.delete(bucket, 'variant/640.webp');
    await storage.delete(bucket, 'variant/640.webp');
    await expect(storage.head(bucket, 'variant/640.webp')).resolves.toBeNull();
  });

  it('shows a private object through a link, for as long as it lasts (ADR-076)', async () => {
    const key = `page-${randomUUID()}.jpg`;
    await storage.put({ bucket, key, body: bytes(12), contentType: 'application/octet-stream' });
    // Nobody reads the object without a link.
    expect((await fetch(`${s3.url}/${bucket}/${key}`)).status).toBe(403);

    const link = (expiresInSeconds: number) =>
      storage.presignGet({ bucket, key, expiresInSeconds, contentType: 'image/jpeg' });
    const response = await fetch((await link(60)).url);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes(12));
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(response.headers.get('cache-control')).toBe('private, no-store');

    const short = await link(1);
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    expect((await fetch(short.url)).status).toBe(403);
    // A link is for its own object alone.
    const other = (await link(60)).url.replace(key, 'exact');
    expect((await fetch(other)).status).toBe(403);
  });

  it('answers null for an object that does not exist', async () => {
    await expect(storage.head(bucket, 'missing')).resolves.toBeNull();
    await expect(storage.get(bucket, 'missing', 10)).resolves.toBeNull();
  });
});
