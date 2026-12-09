import { describe, expect, it } from 'vitest';

import { MemoryObjectStorage } from './memory.js';
import { ObjectTooLargeError } from './storage.js';

const presign = (storage: MemoryObjectStorage, expiresInSeconds = 60) =>
  storage.presignPut({
    bucket: 'private',
    key: 'uploads/a',
    contentType: 'image/png',
    contentLength: 3,
    expiresInSeconds,
  });

describe('MemoryObjectStorage', () => {
  it('accepts an upload that matches its presign, as a bucket would', async () => {
    const storage = new MemoryObjectStorage();
    const signed = await presign(storage);
    expect(signed).toMatchObject({
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      url: 'memory://private/uploads/a',
    });
    storage.upload('private', 'uploads/a', new Uint8Array([1, 2, 3]), 'image/png');
    await expect(storage.head('private', 'uploads/a')).resolves.toEqual({
      contentType: 'image/png',
      contentLength: 3,
    });
  });

  it('refuses an upload without a presign, after expiry, or of another type or size', async () => {
    const storage = new MemoryObjectStorage();
    const body = new Uint8Array([1, 2, 3]);
    expect(() => {
      storage.upload('private', 'uploads/a', body, 'image/png');
    }).toThrow();
    await presign(storage, -1);
    expect(() => {
      storage.upload('private', 'uploads/a', body, 'image/png');
    }).toThrow();
    await presign(storage);
    expect(() => {
      storage.upload('private', 'uploads/a', new Uint8Array(4), 'image/png');
    }).toThrow();
    expect(() => {
      storage.upload('private', 'uploads/a', body, 'image/jpeg');
    }).toThrow();
    await expect(storage.head('private', 'uploads/a')).resolves.toBeNull();
  });

  it('reads within a size limit, puts and deletes', async () => {
    const storage = new MemoryObjectStorage();
    await storage.put({ bucket: 'b', key: 'k', body: new Uint8Array(5), contentType: 'x/y' });
    await expect(storage.get('b', 'k', 5)).resolves.toHaveLength(5);
    await expect(storage.get('b', 'k', 4)).rejects.toBeInstanceOf(ObjectTooLargeError);
    await expect(storage.get('b', 'missing', 4)).resolves.toBeNull();
    await storage.delete('b', 'k');
    await storage.delete('b', 'k');
    await expect(storage.head('b', 'k')).resolves.toBeNull();
  });
});
