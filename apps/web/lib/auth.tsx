'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, refreshAccessToken } from './api';
import type { Role, User } from './types';

interface AuthContextValue {
  user: User | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  login: (email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshUser: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<'loading' | 'authenticated' | 'anonymous'>('loading');
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      try {
        const current = await api.get<User>('/auth/me');
        if (cancelled) return;
        setUser(current);
        setStatus('authenticated');
      } catch {
        const refreshed = await refreshAccessToken();
        if (!refreshed) {
          if (!cancelled) {
            setUser(null);
            setStatus('anonymous');
          }
          return;
        }
        try {
          const current = await api.get<User>('/auth/me');
          if (cancelled) return;
          setUser(current);
          setStatus('authenticated');
        } catch {
          if (!cancelled) {
            setUser(null);
            setStatus('anonymous');
          }
        }
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const payload = await api.login(email, password);
    setUser(payload.user);
    setStatus('authenticated');
    return payload.user;
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setStatus('anonymous');
    router.replace('/login');
  }, [router]);

  const logoutAll = useCallback(async () => {
    await api.logoutAll();
    setUser(null);
    setStatus('anonymous');
    router.replace('/login');
  }, [router]);

  const refreshUser = useCallback(async () => {
    const current = await api.get<User>('/auth/me');
    setUser(current);
    setStatus('authenticated');
  }, []);

  const hasRole = useCallback(
    (...roles: Role[]) => Boolean(user && roles.includes(user.role)),
    [user],
  );

  const value = useMemo(
    () => ({ user, status, login, logout, logoutAll, refreshUser, hasRole }),
    [user, status, login, logout, logoutAll, refreshUser, hasRole],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
