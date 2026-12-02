export type UserRole = 'guest' | 'user' | 'publisher' | 'admin';

export type BackendAuthRole = 'user' | 'admin';

export interface AuthUser {
  id: string;
  name: string;
  username: string;
  role: BackendAuthRole;
  isPublisher: boolean;
  emailVerified?: boolean;
}

export type AuthSessionData =
  | {
      authenticated: false;
      user: null;
    }
  | {
      authenticated: true;
      user: AuthUser & { emailVerified: boolean };
    };

export interface AuthLoginRequest {
  email: string;
  password: string;
  turnstileToken: string;
}

export interface AuthLoginData {
  authenticated: true;
  user: AuthUser;
}

export interface AuthRegisterRequest {
  name: string;
  email: string;
  password: string;
  turnstileToken: string;
}

export interface AuthRegisterData {
  registered: boolean;
  emailVerificationPending: boolean;
  emailDeliveryAvailable: boolean;
  notice: string;
}

export interface AuthLogoutData {
  loggedOut: boolean;
}

export interface AuthVerifyEmailData {
  verified: boolean;
}

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  requestId: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
  };
  requestId: string;
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface HealthCheckData {
  service: string;
  apiPrefix: string;
  status: string;
  environment: string;
  timestamp: string;
}

export interface DbHealthData {
  database: string;
  connected: boolean;
  schemaReady: boolean;
  timestamp: string;
}

export interface AdminFoundationCounts {
  users: number;
  categories: number;
  listings: number;
  reviews: number;
  openTickets: number;
  activeBans: number;
  permissionsSeeded: number;
}

export interface AdminModuleReadiness {
  id: number;
  key: string;
  permission: string;
  status: string;
}

export interface AdminFoundationStatusData {
  adminId: string;
  counts: AdminFoundationCounts;
  modules: AdminModuleReadiness[];
}
