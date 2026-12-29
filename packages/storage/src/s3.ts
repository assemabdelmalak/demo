import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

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

export interface S3StorageConfig {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** SeaweedFS needs `bucket` in the path; R2 accepts both. */
  forcePathStyle: boolean;
}

/** The `S3_*` variables of the API and worker env (`.env.example`). */
export interface S3Env {
  S3_ENDPOINT: string;
  S3_REGION: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
  S3_FORCE_PATH_STYLE: boolean;
}

export function s3ConfigFromEnv(env: S3Env): S3StorageConfig {
  return {
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  };
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.$metadata.httpStatusCode === 404 ||
      error.name === 'NotFound' ||
      error.name === 'NoSuchKey')
  );
}

/** Stops reading a response body the caller will not use, so its socket is released. */
function discard(body: unknown): void {
  if (body && typeof body === 'object' && 'destroy' in body && typeof body.destroy === 'function') {
    (body as { destroy: () => void }).destroy();
  }
}

/** R2 in production, SeaweedFS locally and in tests (ADR-013, ADR-040). */
export class S3ObjectStorage implements ObjectStorage {
  readonly client: S3Client;

  constructor(config: S3StorageConfig) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // By default the SDK adds a CRC32 of an empty body to presigned PUTs, which R2 and
      // SeaweedFS refuse (ADR-013). Checksums only where an operation requires one.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: { connectionTimeout: 3_000, requestTimeout: 30_000 },
      maxAttempts: 3,
    });
  }

  async presignPut(input: PresignPutInput): Promise<PresignedPut> {
    const command = new PutObjectCommand({
      Bucket: input.bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: input.expiresInSeconds,
      // Signed as headers, so an upload of another type or size is refused by the bucket. The
      // API still reads both back before trusting the object (ADR-040).
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      url,
      method: 'PUT',
      headers: { 'content-type': input.contentType },
      expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000),
    };
  }

  async presignGet(input: PresignGetInput): Promise<PresignedGet> {
    const command = new GetObjectCommand({
      Bucket: input.bucket,
      Key: input.key,
      ResponseContentType: input.contentType,
      ResponseContentDisposition: 'inline',
      ResponseCacheControl: 'private, no-store',
    });
    const url = await getSignedUrl(this.client, command, { expiresIn: input.expiresInSeconds });
    return { url, expiresAt: new Date(Date.now() + input.expiresInSeconds * 1000) };
  }

  async head(bucket: string, key: string): Promise<ObjectInfo | null> {
    try {
      const answer = await this.client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return { contentType: answer.ContentType ?? null, contentLength: answer.ContentLength ?? 0 };
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async get(bucket: string, key: string, maxBytes: number): Promise<Uint8Array | null> {
    let answer;
    try {
      answer = await this.client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    if (!answer.Body) return new Uint8Array();
    const length = answer.ContentLength ?? 0;
    if (length > maxBytes) {
      discard(answer.Body);
      throw new ObjectTooLargeError(length, maxBytes);
    }
    const bytes = await answer.Body.transformToByteArray();
    // A server that misreported the length is caught here.
    if (bytes.byteLength > maxBytes) throw new ObjectTooLargeError(bytes.byteLength, maxBytes);
    return bytes;
  }

  async put(input: PutObjectInput): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: input.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.body.byteLength,
        ...(input.cacheControl ? { CacheControl: input.cacheControl } : {}),
      }),
    );
  }

  async delete(bucket: string, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  /** Closes the client's sockets (tests and shutdown). */
  close(): void {
    this.client.destroy();
  }
}
