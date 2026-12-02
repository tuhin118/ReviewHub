import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { apiRequest } from '../lib/apiClient';
import {
  classifyAuthError,
  mapBackendUserRole,
  type AuthErrorInfo,
  type AuthStatus,
} from '../lib/authLogic';
import type {
  AuthLoginData,
  AuthLoginRequest,
  AuthLogoutData,
  AuthRegisterData,
  AuthRegisterRequest,
  AuthSessionData,
  AuthUser,
  UserRole,
} from '../types/api';

interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  role: UserRole;
  error: AuthErrorInfo | null;
  sessionNotice: string | null;
  isLoggingOut: boolean;
  refreshSession: () => Promise<void>;
  login: (payload: AuthLoginRequest) => Promise<AuthUser>;
  register: (payload: AuthRegisterRequest) => Promise<AuthRegisterData>;
  logout: () => Promise<void>;
  markSessionExpired: (message?: string) => void;
  clearSessionNotice: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<AuthErrorInfo | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const isMountedRef = useRef(true);
  const refreshInFlightRef = useRef<Promise<void> | null>(null);
  const logoutInFlightRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refreshSession = useCallback(async () => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    if (isMountedRef.current) {
      setStatus('loading');
      setError(null);
    }

    const task = (async () => {
      try {
        const res = await apiRequest<AuthSessionData>('/auth/session', { method: 'GET' });
        if (!isMountedRef.current) return;

        if (res.data.authenticated && res.data.user) {
          setUser(res.data.user);
          setStatus('authenticated');
          setError(null);
          setSessionNotice(null);
        } else {
          setUser(null);
          setStatus('unauthenticated');
          setError(null);
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        setUser(null);
        setStatus('error');
        setError(classifyAuthError(err));
      } finally {
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = task;
    return task;
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const login = useCallback(async (payload: AuthLoginRequest): Promise<AuthUser> => {
    const res = await apiRequest<AuthLoginData>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    const authenticatedUser = res.data.user;
    if (isMountedRef.current) {
      setUser(authenticatedUser);
      setStatus('authenticated');
      setError(null);
      setSessionNotice(null);
    }

    return authenticatedUser;
  }, []);

  const register = useCallback(async (payload: AuthRegisterRequest): Promise<AuthRegisterData> => {
    const res = await apiRequest<AuthRegisterData>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return res.data;
  }, []);

  const logout = useCallback(async () => {
    if (logoutInFlightRef.current) return;
    logoutInFlightRef.current = true;
    if (isMountedRef.current) {
      setIsLoggingOut(true);
    }

    try {
      await apiRequest<AuthLogoutData>('/auth/logout', { method: 'POST' });
      if (isMountedRef.current) {
        setUser(null);
        setStatus('unauthenticated');
        setError(null);
        setSessionNotice(null);
      }
    } finally {
      logoutInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsLoggingOut(false);
      }
    }
  }, []);

  const markSessionExpired = useCallback(
    (message = 'Your session has expired. Please log in again.') => {
      if (!isMountedRef.current) return;
      setUser(null);
      setStatus('unauthenticated');
      setError(null);
      setSessionNotice(message);
    },
    [],
  );

  const clearSessionNotice = useCallback(() => {
    if (!isMountedRef.current) return;
    setSessionNotice(null);
  }, []);

  const role: UserRole = useMemo(() => {
    if (status !== 'authenticated' || !user) return 'guest';
    return mapBackendUserRole(user);
  }, [status, user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      role,
      error,
      sessionNotice,
      isLoggingOut,
      refreshSession,
      login,
      register,
      logout,
      markSessionExpired,
      clearSessionNotice,
    }),
    [
      status,
      user,
      role,
      error,
      sessionNotice,
      isLoggingOut,
      refreshSession,
      login,
      register,
      logout,
      markSessionExpired,
      clearSessionNotice,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
