import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Readable } from "stream";

export const FILE_STORE = Symbol("FILE_STORE");

export type StoredFile = { stream: Readable; size: number | undefined };

/** Where lease PDFs live. The database only keeps the key. */
export interface FileStore {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  delete(key: string): Promise<void>;
}

/**
 * AWS S3, or any S3-compatible server for local dev (`S3_ENDPOINT=http://localhost:9090`).
 * Credentials come from the standard AWS chain: on AWS that is the task's IAM role (no keys in the app); locally, AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY.
 */
export class S3FileStore implements FileStore {
  private readonly s3: S3Client;

  constructor(private readonly bucket: string, opts: { region?: string; endpoint?: string } = {}) {
    this.s3 = new S3Client({ region: opts.region ?? "us-east-1", ...(opts.endpoint ? { endpoint: opts.endpoint, forcePathStyle: true } : {}) });
  }

  static fromEnv(env = process.env): S3FileStore {
    if (!env.S3_BUCKET) throw new Error("S3_BUCKET is not set");
    return new S3FileStore(env.S3_BUCKET, { region: env.S3_REGION ?? env.AWS_REGION, endpoint: env.S3_ENDPOINT });
  }

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: bytes, ContentType: contentType, ServerSideEncryption: "AES256" }));
  }

  async get(key: string): Promise<StoredFile | null> {
    try {
      const out = await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return out.Body ? { stream: out.Body as Readable, size: out.ContentLength } : null;
    } catch (err) {
      if ((err as { name?: string }).name === "NoSuchKey") return null;
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}
