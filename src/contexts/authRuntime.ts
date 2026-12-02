import * as React from 'react';
import type { ReactNode } from 'react';
import { apiRequest } from '../lib/apiClient.ts';
import {
  classifyAuthError,
  createAuthSessionController,
  type AuthErrorInfo,
  type AuthRequestFn,
  type AuthSessionController,
  type AuthSessionSnapshot,
  type AuthStatus,
} from '../lib/authLogic.ts';
import type {
  AuthLoginRequest,
  AuthRegisterData,
  AuthRegisterRequest,
  AuthUser,
  UserRole,
} from '../types/api.ts';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthUser | null;
  role: UserRole;
  error: AuthErrorInfo | null;
  sessionNotice: string | null;
  isLoggingOut: boolean;
  logoutError: AuthErrorInfo | null;
  refreshSession: () => Promise<void>;
  login: (payload: AuthLoginRequest) => Promise<AuthUser>;
  register: (payload: AuthRegisterRequest) => Promise<AuthRegisterData>;
  logout: () => Promise<void>;
  markSessionExpired: (message?: string) => void;
  clearSessionNotice: () => void;
  clearLogoutError: () => void;
}

export type ReactHookAdapter = Pick<
  typeof React,
  | 'createContext'
  | 'createElement'
  | 'useCallback'
  | 'useContext'
  | 'useEffect'
  | 'useMemo'
  | 'useRef'
  | 'useState'
>;

export function createAuthBindings(
  reactHooks: ReactHookAdapter = React,
  requestFn: AuthRequestFn = apiRequest,
) {
  const AuthContext = reactHooks.createContext<AuthContextValue | null>(null);

  function AuthProvider({ children }: { children: ReactNode }) {
    const controllerRef = reactHooks.useRef<AuthSessionController | null>(null);
    if (!controllerRef.current) {
      controllerRef.current = createAuthSessionController(requestFn);
    }
    const controller = controllerRef.current;

    const [snapshot, setSnapshot] = reactHooks.useState<AuthSessionSnapshot>(() =>
      controller.getSnapshot(),
    );
    const [isLoggingOut, setIsLoggingOut] = reactHooks.useState(false);
    const [logoutError, setLogoutError] = reactHooks.useState<AuthErrorInfo | null>(null);

    const isMountedRef = reactHooks.useRef(true);
    const didHydrateRef = reactHooks.useRef(false);
    const logoutInFlightRef = reactHooks.useRef(false);

    reactHooks.useEffect(() => {
      isMountedRef.current = true;
      const unsubscribe = controller.subscribe((next) => {
        if (isMountedRef.current) {
          setSnapshot(next);
        }
      });

      // Sync immediately in case controller settled between unmount and StrictMode remount
      setSnapshot(controller.getSnapshot());

      if (!didHydrateRef.current) {
        didHydrateRef.current = true;
        void controller.refreshSession();
      }

      return () => {
        isMountedRef.current = false;
        unsubscribe();
      };
    }, [controller]);

    const refreshSession = reactHooks.useCallback(async () => {
      await controller.refreshSession();
    }, [controller]);

    const login = reactHooks.useCallback(
      async (payload: AuthLoginRequest): Promise<AuthUser> => {
        if (isMountedRef.current) {
          setLogoutError(null);
        }
        return controller.login(payload);
      },
      [controller],
    );

    const register = reactHooks.useCallback(
      async (payload: AuthRegisterRequest): Promise<AuthRegisterData> => {
        return controller.register(payload);
      },
      [controller],
    );

    const logout = reactHooks.useCallback(async () => {
      if (logoutInFlightRef.current) return;
      logoutInFlightRef.current = true;

      if (isMountedRef.current) {
        setIsLoggingOut(true);
        setLogoutError(null);
      }

      try {
        await controller.logout();
      } catch (err) {
        const classified = classifyAuthError(err);
        if (isMountedRef.current) {
          setLogoutError(classified);
        }
        throw err;
      } finally {
        logoutInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsLoggingOut(false);
        }
      }
    }, [controller]);

    const markSessionExpired = reactHooks.useCallback(
      (message?: string) => {
        controller.markSessionExpired(message);
      },
      [controller],
    );

    const clearSessionNotice = reactHooks.useCallback(() => {
      controller.clearSessionNotice();
    }, [controller]);

    const clearLogoutError = reactHooks.useCallback(() => {
      if (isMountedRef.current) {
        setLogoutError(null);
      }
    }, []);

    const value = reactHooks.useMemo<AuthContextValue>(
      () => ({
        status: snapshot.status,
        user: snapshot.user,
        role: snapshot.role,
        error: snapshot.error,
        sessionNotice: snapshot.sessionNotice,
        isLoggingOut,
        logoutError,
        refreshSession,
        login,
        register,
        logout,
        markSessionExpired,
        clearSessionNotice,
        clearLogoutError,
      }),
      [
        snapshot,
        isLoggingOut,
        logoutError,
        refreshSession,
        login,
        register,
        logout,
        markSessionExpired,
        clearSessionNotice,
        clearLogoutError,
      ],
    );

    return reactHooks.createElement(AuthContext.Provider, { value }, children);
  }

  function useAuth(): AuthContextValue {
    const ctx = reactHooks.useContext(AuthContext);
    if (!ctx) {
      throw new Error('useAuth must be used within an AuthProvider');
    }
    return ctx;
  }

  return { AuthProvider, useAuth };
}

export const { AuthProvider, useAuth } = createAuthBindings();
