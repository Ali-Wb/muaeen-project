import type { Pool } from 'pg';
import type { InterfaceLanguage, Profile } from '@muaeen/shared';

/** Student accounts (Arch §5.2). Every query is limited to the authenticated user's own row (FR-5, G13). */
export interface UserService {
  /** Creates the users row on a student's first request if the sign-up trigger has not already (Arch §5.2). */
  ensure(userId: string, email: string): Promise<void>;
  getProfile(userId: string): Promise<Profile | null>;
  setInterfaceLanguage(userId: string, lang: InterfaceLanguage): Promise<Profile | null>;
  /** FR-6: the Storage paths of every file the student uploaded or recorded. */
  storagePaths(userId: string): Promise<string[]>;
  /** FR-6: removes the student's data rows (everything cascades from the users row). */
  deleteData(userId: string): Promise<void>;
}

const PROFILE_COLUMNS = `id, email, display_name as "displayName", interface_lang as "interfaceLang"`;

export function createUserService(pool: Pool): UserService {
  return {
    async ensure(userId, email) {
      await pool.query(`insert into public.users (id, email) values ($1, $2) on conflict (id) do nothing`, [userId, email]);
    },
    async getProfile(userId) {
      const r = await pool.query<Profile>(`select ${PROFILE_COLUMNS} from public.users where id = $1`, [userId]);
      return r.rows[0] ?? null;
    },
    async setInterfaceLanguage(userId, lang) {
      const r = await pool.query<Profile>(
        `update public.users set interface_lang = $2 where id = $1 returning ${PROFILE_COLUMNS}`,
        [userId, lang],
      );
      return r.rows[0] ?? null;
    },
    async storagePaths(userId) {
      const r = await pool.query<{ path: string }>(
        `select storage_path as path from public.documents where user_id = $1 and storage_path is not null
         union all select storage_path from public.recordings where user_id = $1 and storage_path is not null`,
        [userId],
      );
      return r.rows.map((x) => x.path);
    },
    async deleteData(userId) {
      // Workspaces, material, recordings, chunks, generated content, attempts, plans and jobs cascade (FR-6, FR-10).
      await pool.query(`delete from public.users where id = $1`, [userId]);
    },
  };
}
