import {
  type ObjectInfo,
  type ObjectStorage,
  ObjectTooLargeError,
  type PresignedGet,
  type PresignedPut,
  type PresignGetInput,
  type PresignPutInput,
  type PutObjectInput,
} from './storage.js';

interface StoredObject {
  body: Uint8Array;
  contentType: string;
}

const id = (bucket: string, key: string) => `${bucket}/${key}`;

/**
 * Object storage in memory, for unit tests. `upload` stands in for the browser's presigned PUT
 * and refuses what a real bucket refuses: no presign, an expired one, or another type or size.
 * `store` puts an object without those checks, e.g. one that a misbehaving bucket accepted.
 */
export class MemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, StoredObject>();
  private readonly presigned = new Map<string, PresignPutInput & { expiresAt: number }>();

  presignPut(input: PresignPutInput): Promise<PresignedPut> {
    const expiresAt = Date.now() + input.expiresInSeconds * 1000;
    this.presigned.set(id(input.bucket, input.key), { ...input, expiresAt });
    return Promise.resolve({
      url: `memory://${input.bucket}/${input.key}`,
      method: 'PUT',
      headers: { 'content-type': input.contentType },
      expiresAt: new Date(expiresAt),
    });
  }

  presignGet(input: PresignGetInput): Promise<PresignedGet> {
    return Promise.resolve({
      url: `memory://${input.bucket}/${input.key}`,
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    });
  }

  upload(bucket: string, key: string, body: Uint8Array, contentType: string): void {
    const signed = this.presigned.get(id(bucket, key));
    if (!signed || signed.expiresAt < Date.now()) throw new Error('no valid presigned upload');
    if (signed.contentType !== contentType || signed.contentLength !== body.byteLength) {
      throw new Error('upload does not match the signed type and length');
    }
    this.store(bucket, key, body, contentType);
  }

  store(bucket: string, key: string, body: Uint8Array, contentType: string): void {
    this.objects.set(id(bucket, key), { body: body.slice(), contentType });
  }

  head(bucket: string, key: string): Promise<ObjectInfo | null> {
    const object = this.objects.get(id(bucket, key));
    return Promise.resolve(
      object ? { contentType: object.contentType, contentLength: object.body.byteLength } : null,
    );
  }

  get(bucket: string, key: string, maxBytes: number): Promise<Uint8Array | null> {
    const object = this.objects.get(id(bucket, key));
    if (!object) return Promise.resolve(null);
    if (object.body.byteLength > maxBytes) {
      return Promise.reject(new ObjectTooLargeError(object.body.byteLength, maxBytes));
    }
    return Promise.resolve(object.body.slice());
  }

  put(input: PutObjectInput): Promise<void> {
    this.store(input.bucket, input.key, input.body, input.contentType);
    return Promise.resolve();
  }

  delete(bucket: string, key: string): Promise<void> {
    this.objects.delete(id(bucket, key));
    return Promise.resolve();
  }
}
