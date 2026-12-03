import type { AuthUser } from '../lib/auth';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      authUser?: AuthUser;
    }
  }
}

export {};
