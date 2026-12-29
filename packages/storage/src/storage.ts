/**
 * Object storage as the API and the worker use it (ADR-040): S3-compatible buckets, R2 in
 * production and SeaweedFS locally (ADR-013). Browsers upload straight to the bucket with a
 * presigned PUT; the API only signs and checks, the worker reads originals and writes variants.
 */

export interface PresignPutInput {
  bucket: string;
  key: string;
  /** Signed, so the upload must send exactly this `Content-Type`. */
  contentType: string;
  /** Signed, so the upload must send exactly this `Content-Length`. */
  contentLength: number;
  expiresInSeconds: number;
}

export interface PresignedPut {
  url: string;
  method: 'PUT';
  /**
   * Headers the upload must send. The browser sets `Content-Length` from the body itself (it may
   * not be set by script), so only `Content-Type` is listed.
   */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface PresignGetInput {
  bucket: string;
  key: string;
  expiresInSeconds: number;
  /** Signed: the bucket answers with this type, whatever the object was stored as. */
  contentType: string;
}

export interface PresignedGet {
  url: string;
  expiresAt: Date;
}

/** What the bucket says about a stored object. */
export interface ObjectInfo {
  contentType: string | null;
  contentLength: number;
}

export interface PutObjectInput {
  bucket: string;
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl?: string;
}

export interface ObjectStorage {
  presignPut(input: PresignPutInput): Promise<PresignedPut>;
  /**
   * A link that shows one private object to whoever holds it, until it expires. The answer is
   * shown in the browser, never kept by it or by a proxy (`Cache-Control: private, no-store`).
   */
  presignGet(input: PresignGetInput): Promise<PresignedGet>;
  /** `null` when there is no such object. */
  head(bucket: string, key: string): Promise<ObjectInfo | null>;
  /**
   * The object's bytes, or `null` when there is none. Refuses an object larger than `maxBytes`
   * before reading it, so a caller never holds an unexpected size in memory.
   */
  get(bucket: string, key: string, maxBytes: number): Promise<Uint8Array | null>;
  put(input: PutObjectInput): Promise<void>;
  /** Succeeds when the object is already gone. */
  delete(bucket: string, key: string): Promise<void>;
}

/** Thrown by `get` when the stored object is larger than the caller allows. */
export class ObjectTooLargeError extends Error {
  constructor(
    readonly bytes: number,
    readonly maxBytes: number,
  ) {
    super(`object is ${String(bytes)} bytes, more than ${String(maxBytes)}`);
    this.name = 'ObjectTooLargeError';
  }
}
