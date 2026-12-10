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
}

const FOLDER = 'feeflow-imports';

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
   * The backend signs; the browser uploads straight to Cloudinary.
   * The signature fixes a RANDOM public_id and type=authenticated (private), so the
   * browser cannot choose the name or make the file public. The secret never leaves the API.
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
    if (!fileId.startsWith(`${FOLDER}/`)) return null; // only our own uploads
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
}
