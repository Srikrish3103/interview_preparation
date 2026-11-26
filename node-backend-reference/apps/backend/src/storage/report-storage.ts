/**
 * TOPIC: AWS S3 object storage behind an interface (local disk in dev, S3 in prod).
 * Open/Closed principle: add a GCS adapter without touching ReportsService.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

export interface ReportStorage {
  put(key: string, body: string, contentType: string): Promise<string>; // returns location
}

export class LocalReportStorage implements ReportStorage {
  constructor(private readonly dir: string) {}
  async put(key: string, body: string): Promise<string> {
    const file = path.resolve(this.dir, key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, body, 'utf8');
    return `file://${file}`;
  }
}

export class S3ReportStorage implements ReportStorage {
  private s3: S3Client;
  constructor(
    private readonly bucket: string,
    region: string,
    endpoint?: string,
  ) {
    this.s3 = new S3Client({ region, endpoint, forcePathStyle: Boolean(endpoint) });
  }
  async put(key: string, body: string, contentType: string): Promise<string> {
    await this.s3.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, ServerSideEncryption: 'AES256' }),
    );
    return `s3://${this.bucket}/${key}`;
  }
}
