import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { ApiErrorBody, Profile } from '@muaeen/shared';
import { ServiceUnavailableError } from '../../adapters/errors';
import type { AccountAdmin } from '../../adapters/supabaseAuth';
import type { FileStorage } from '../../adapters/storage';
import type { UserService } from '../../services/userService';
import { currentUser } from '../middleware/auth';

const updateMeBody = z.strictObject({ interfaceLang: z.enum(['en', 'ar']) }); // NFR-18
const deleteMeBody = z.strictObject({ email: z.string().trim().min(1).max(320) });

export interface AccountDeletionDeps {
  admin: AccountAdmin;
  storage: Pick<FileStorage, 'remove'>;
  cleanupLater(paths: string[]): Promise<void>;
}

/**
 * DELETE /api/me — FR-6: the student deletes their account, confirming it by
 * typing their email. Their files are listed first; the Supabase Auth user is
 * deleted, and with it (by cascade) every workspace, file record, recording,
 * transcript, chunk, generated content, attempt and plan; then the files are
 * removed from Storage (retried in the background if Storage is unavailable).
 */
export function deleteMeHandler(users: UserService, deps: AccountDeletionDeps) {
  return async (req: Request, res: Response<ApiErrorBody>, next: NextFunction) => {
    const body = deleteMeBody.safeParse(req.body);
    const user = currentUser(res);
    if (!body.success || body.data.email.toLowerCase() !== user.email.toLowerCase()) {
      res.status(400).json({ error: { code: 'bad_request', message: 'Type your email address to confirm' } });
      return;
    }
    try {
      const paths = await users.storagePaths(user.id);
      await deps.admin.deleteUser(user.id);
      await users.deleteData(user.id); // already gone by cascade from auth.users; kept for a database without that trigger
      if (paths.length) {
        try {
          await deps.storage.remove(paths);
        } catch {
          await deps.cleanupLater(paths);
        }
      }
      res.status(204).end();
    } catch (err) {
      if (err instanceof ServiceUnavailableError) {
        res.status(503).json({ error: { code: 'service_unavailable', message: 'The account could not be deleted now; nothing was deleted. Try again.' } });
        return;
      }
      next(err);
    }
  };
}

/** GET /api/me and PATCH /api/me — the student's own profile (FR-7: interface language). */
export function meController(users: UserService) {
  return {
    async get(_req: Request, res: Response<Profile | ApiErrorBody>, next: NextFunction) {
      try {
        const profile = await users.getProfile(currentUser(res).id);
        if (!profile) {
          res.status(404).json({ error: { code: 'not_found', message: 'Profile not found' } });
          return;
        }
        res.json(profile);
      } catch (err) {
        next(err);
      }
    },

    async update(req: Request, res: Response<Profile | ApiErrorBody>, next: NextFunction) {
      const body = updateMeBody.safeParse(req.body);
      if (!body.success) {
        res.status(400).json({ error: { code: 'bad_request', message: body.error.issues.map((i) => i.message).join('; ') } });
        return;
      }
      try {
        const profile = await users.setInterfaceLanguage(currentUser(res).id, body.data.interfaceLang);
        if (!profile) {
          res.status(404).json({ error: { code: 'not_found', message: 'Profile not found' } });
          return;
        }
        res.json(profile);
      } catch (err) {
        next(err);
      }
    },
  };
}
