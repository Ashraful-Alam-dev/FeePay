import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';

export interface UploadTicket {
  uploadUrl: string;
  fields: Record<string, string>; // form fields the browser sends with the file
}

/**
 * Where CSV files live. The real one is Cloudinary; tests replace this provider
 * with an in-memory store (they must not depend on a file host).
 */
export abstract class FileStore {
  abstract signUpload(): UploadTicket;
  abstract size(fileId: string): Promise<number | null>; // null = not found
  abstract open(fileId: string): Promise<Readable>;
  abstract remove(fileId: string): Promise<void>;
  /** Server-side upload (expense receipts, payslips, reports). Returns the file id. */
  abstract put(
    folder: StoreFolder,
    content: Buffer,
    ext: string,
  ): Promise<string>;
}

/** Every folder we write to. A file id always starts with one of these. */
export type StoreFolder =
  | 'feepay-imports'
  | 'feepay-expenses'
  | 'feepay-payslips'
  | 'feepay-reports'
  | 'feepay-tmp';
export const STORE_FOLDERS: StoreFolder[] = [
  'feepay-imports',
  'feepay-expenses',
  'feepay-payslips',
  'feepay-reports',
  'feepay-tmp',
];
const ours = (fileId: string) =>
  STORE_FOLDERS.some((f) => fileId.startsWith(`${f}/`));

const FOLDER = 'feepay-imports';

@Injectable()
export class CloudinaryFileStore extends FileStore {
  constructor(config: ConfigService) {
    super();
    cloudinary.config({
      cloud_name: config.getOrThrow<string>('CLOUDINARY_CLOUD_NAME'),
      api_key: config.getOrThrow<string>('CLOUDINARY_API_KEY'),
      api_secret: config.getOrThrow<string>('CLOUDINARY_API_SECRET'),
      secure: true,
    });
  }

  /**
   * We sign, the browser uploads straight to Cloudinary. The signature pins a random,
   * private public_id, so the browser can't pick the name or make the file public.
   */
  signUpload(): UploadTicket {
    const { cloud_name, api_key, api_secret } = cloudinary.config();
    const params = {
      public_id: `${FOLDER}/${randomUUID()}`,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: 'authenticated',
    };
    const signature = cloudinary.utils.api_sign_request(
      params,
      api_secret as string,
    );
    return {
      uploadUrl: `https://api.cloudinary.com/v1_1/${cloud_name}/raw/upload`,
      fields: { ...params, api_key: api_key as string, signature },
    };
  }

  async size(fileId: string): Promise<number | null> {
    if (!ours(fileId)) return null; // only our own uploads
    try {
      const res = (await cloudinary.api.resource(fileId, {
        resource_type: 'raw',
        type: 'authenticated',
      })) as { bytes: number };
      return res.bytes;
    } catch {
      return null;
    }
  }

  /** A short-lived signed URL for the private file, streamed (never fully in memory). */
  async open(fileId: string): Promise<Readable> {
    if (!ours(fileId)) throw new Error('Not one of our files');
    const url = cloudinary.utils.private_download_url(fileId, '', {
      resource_type: 'raw',
      type: 'authenticated',
      expires_at: Math.floor(Date.now() / 1000) + 600,
    });
    const res = await fetch(url);
    if (!res.ok || !res.body)
      throw new Error(`File download failed: HTTP ${res.status}`);
    return Readable.fromWeb(res.body as never);
  }

  async remove(fileId: string): Promise<void> {
    await cloudinary.uploader.destroy(fileId, {
      resource_type: 'raw',
      type: 'authenticated',
    });
  }

  /** Private ("authenticated") raw file under a random name; only we can read it back. */
  async put(
    folder: StoreFolder,
    content: Buffer,
    ext: string,
  ): Promise<string> {
    const publicId = `${folder}/${randomUUID()}${ext ? `.${ext}` : ''}`;
    await new Promise<void>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { public_id: publicId, resource_type: 'raw', type: 'authenticated' },
        (err) => (err ? reject(new Error(err.message)) : resolve()),
      );
      stream.end(content);
    });
    return publicId;
  }
}
