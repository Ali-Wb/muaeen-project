import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import type { ApiErrorBody, Profile } from '@muaeen/shared';
import type { UserService } from '../../services/userService';
import { currentUser } from '../middleware/auth';

const updateMeBody = z.strictObject({ interfaceLang: z.enum(['en', 'ar']) }); // NFR-18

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
