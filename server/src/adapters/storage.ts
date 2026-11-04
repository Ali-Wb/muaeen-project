import { createClient } from '@supabase/supabase-js';
import { ServiceUnavailableError } from './errors';

/**
 * File storage adapter (Arch §5.1): Supabase Storage, private bucket (NFR-16).
 * Originals are stored unchanged (FR-19) and reached only through time-limited
 * signed links created by the server.
 */
export interface FileStorage {
  upload(path: string, data: Buffer, contentType: string): Promise<void>;
  download(path: string): Promise<Buffer>;
  /** A link valid for `seconds`; with `downloadAs` the browser saves the file under that name. */
  signedUrl(path: string, seconds: number, downloadAs?: string): Promise<string>;
  remove(paths: string[]): Promise<void>;
}

export function createSupabaseStorage(supabaseUrl: string, secretKey: string, bucket: string): FileStorage {
  const client = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const files = () => client.storage.from(bucket);
  const fail = (what: string, err: { message: string } | unknown) =>
    new ServiceUnavailableError('storage', `${what} failed: ${err instanceof Error ? err.message : (err as { message?: string })?.message ?? String(err)}`);

  return {
    async upload(path, data, contentType) {
      const { error } = await files().upload(path, data, { contentType, upsert: false });
      if (error) throw fail('upload', error);
    },
    async download(path) {
      const { data, error } = await files().download(path);
      if (error || !data) throw fail('download', error);
      return Buffer.from(await data.arrayBuffer());
    },
    async signedUrl(path, seconds, downloadAs) {
      const { data, error } = await files().createSignedUrl(path, seconds, downloadAs ? { download: downloadAs } : undefined);
      if (error || !data) throw fail('signed link', error);
      return data.signedUrl;
    },
    async remove(paths) {
      if (paths.length === 0) return;
      const { error } = await files().remove(paths);
      if (error) throw fail('remove', error);
    },
  };
}
