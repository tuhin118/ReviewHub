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

export interface AuthForgotPasswordRequest {
  email: string;
  turnstileToken: string;
}

export interface AuthForgotPasswordData {
  requested: boolean;
  notice: string;
}

export interface AuthResetPasswordRequest {
  token: string;
  password: string;
  turnstileToken: string;
}

export interface AuthResetPasswordData {
  reset: boolean;
  requiresLogin: boolean;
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

export interface AdminUserRoleTag {
  id: string;
  slug: string;
  name: string;
}

export interface AdminUserListItem {
  id: string;
  name: string;
  username: string;
  emailMasked: string;
  role: BackendAuthRole;
  isPublisher: boolean;
  emailVerified: boolean;
  accountStatus: 'active' | 'disabled';
  isLocked: boolean;
  createdAt: string;
  adminRoles: AdminUserRoleTag[];
}

export interface AdminUsersPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface AdminUsersFilters {
  search: string;
  role: 'all' | 'user' | 'admin';
  publisher: 'all' | 'true' | 'false';
  status: 'all' | 'active' | 'disabled';
  verified: 'all' | 'true' | 'false';
}

export interface AdminUsersListData {
  items: AdminUserListItem[];
  pagination: AdminUsersPagination;
  filters: AdminUsersFilters;
}

export interface AdminPublisherOwnedListing {
  id: string;
  slug: string;
  title: string;
  type: 'app' | 'website';
  status: 'Pending' | 'Approved' | 'Rejected';
  avgRating: number;
  reviewCount: number;
  createdAt: string;
}

export interface AdminPublisherListItem {
  id: string;
  name: string;
  username: string;
  emailMasked: string;
  role: BackendAuthRole;
  isPublisher: boolean;
  emailVerified: boolean;
  accountStatus: 'active' | 'disabled';
  isLocked: boolean;
  createdAt: string;
  listingsCount: number;
  approvedListingsCount: number;
  pendingListingsCount: number;
  rejectedListingsCount: number;
  avgRating: number | null;
  lastSubmissionAt: string | null;
  ownedListings: AdminPublisherOwnedListing[];
}

export interface AdminPublishersFilters {
  search: string;
  verification: 'all' | 'verified' | 'unverified';
  status: 'all' | 'active' | 'disabled';
}

export interface AdminPublishersListData {
  items: AdminPublisherListItem[];
  pagination: AdminUsersPagination;
  filters: AdminPublishersFilters;
}

export interface AdminAppListItem {
  id: string;
  slug: string;
  type: 'app';
  title: string;
  tagline: string;
  officialUrl: string;
  downloadUrl: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  avgRating: number;
  reviewCount: number;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    slug: string;
    name: string;
    code: string;
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminAppsFilters {
  search: string;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
}

export interface AdminAppsListData {
  items: AdminAppListItem[];
  pagination: AdminUsersPagination;
  filters: AdminAppsFilters;
}

export interface AdminWebsiteListItem {
  id: string;
  slug: string;
  type: 'website';
  title: string;
  tagline: string;
  officialUrl: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  avgRating: number;
  reviewCount: number;
  createdAt: string;
  updatedAt: string;
  category: {
    id: string;
    slug: string;
    name: string;
    code: string;
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminWebsitesFilters {
  search: string;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
}

export interface AdminWebsitesListData {
  items: AdminWebsiteListItem[];
  pagination: AdminUsersPagination;
  filters: AdminWebsitesFilters;
}

export interface AdminReviewListItem {
  id: string;
  rating: number;
  title: string;
  body: string;
  screenshotUrl: string | null;
  status: 'Pending' | 'Approved' | 'Rejected';
  helpfulCount: number;
  createdAt: string;
  updatedAt: string;
  reviewer: {
    id: string;
    name: string;
    username: string;
  };
  listing: {
    id: string;
    title: string;
    slug: string;
    type: 'app' | 'website';
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminReviewsFilters {
  search: string;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  rating: number | null;
}

export interface AdminReviewsListData {
  items: AdminReviewListItem[];
  pagination: AdminUsersPagination;
  filters: AdminReviewsFilters;
}

export interface AdminRatingDistributionRow {
  stars: 5 | 4 | 3 | 2 | 1;
  approvedCount: number;
  totalCount: number;
  approvedPercent: number;
}

export interface AdminRatingsOverview {
  totalRatings: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  approvedAverageRating: number | null;
  distribution: AdminRatingDistributionRow[];
}

export interface AdminRatingListItem {
  id: string;
  rating: number;
  reviewTitle: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  helpfulCount: number;
  createdAt: string;
  updatedAt: string;
  reviewer: {
    id: string;
    name: string;
    username: string;
  };
  listing: {
    id: string;
    title: string;
    slug: string;
    type: 'app' | 'website';
    avgRating: number;
    reviewCount: number;
  };
  publisher: {
    id: string;
    name: string;
    username: string;
    isPublisher: boolean;
  };
}

export interface AdminRatingsFilters {
  search: string;
  status: 'all' | 'Pending' | 'Approved' | 'Rejected';
  rating: number | null;
}

export interface AdminRatingsListData {
  overview: AdminRatingsOverview;
  items: AdminRatingListItem[];
  pagination: AdminUsersPagination;
  filters: AdminRatingsFilters;
}

export interface AdminBootstrapData {
  bootstrapped: true;
  adminId: string;
  assignedRole: 'super_admin';
  nextAction: string;
}
