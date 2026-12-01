export type UserRole = 'guest' | 'user' | 'publisher' | 'admin';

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
