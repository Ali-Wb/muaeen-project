import type { NextFunction, Request, Response } from 'express';
import type { ApiErrorBody } from '@muaeen/shared';
import type { TokenVerifier, VerifiedUser } from '../../adapters/supabaseAuth';
import type { UserService } from '../../services/userService';

/**
 * Auth middleware (Arch §5.2; FR-3, FR-5, NFR-14). Every request under the
 * protected routes must carry `Authorization: Bearer <Supabase access token>`.
 * The token is verified on each request; nothing about the student is kept in
 * memory between requests (NFR-34).
 */
export function requireAuth(verifier: TokenVerifier, users: UserService) {
  return async (req: Request, res: Response<ApiErrorBody>, next: NextFunction) => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const user = match ? await verifier.verify(match[1]!) : null;
    if (!user) {
      res.status(401).json({ error: { code: 'unauthorized', message: 'Missing or invalid access token' } });
      return;
    }
    try {
      await users.ensure(user.id, user.email);
    } catch (err) {
      next(err);
      return;
    }
    res.locals.user = user;
    next();
  };
}

/** The authenticated student of this request. Only valid behind requireAuth. */
export function currentUser(res: Response): VerifiedUser {
  const user = res.locals.user as VerifiedUser | undefined;
  if (!user) throw new Error('currentUser() used on a route without requireAuth');
  return user;
}
