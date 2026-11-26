/** React Context for auth state: token lives in memory + sessionStorage (cleared when the tab closes). */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { createApi, type Api } from '../api/client';
import type { Token } from '../api/types';

interface AuthState {
  token: Token | null;
  api: Api;
  setToken: (t: Token | null) => void;
}

const Ctx = createContext<AuthState | null>(null);
const KEY = 'cost-tracker-token';

function readStored(): Token | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Token) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children, api: injected }: { children: ReactNode; api?: Api }) {
  const [token, setTokenState] = useState<Token | null>(readStored);
  const setToken = useCallback((t: Token | null) => {
    setTokenState(t);
    try {
      if (t) sessionStorage.setItem(KEY, JSON.stringify(t));
      else sessionStorage.removeItem(KEY);
    } catch {
      /* storage unavailable: keep in memory only */
    }
  }, []);
  // useMemo: a stable api object so effects depending on it don't re-run every render.
  const api = useMemo(() => injected ?? createApi(() => readStored()?.accessToken ?? null), [injected]);
  const value = useMemo(() => ({ token, api, setToken }), [token, api, setToken]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}
