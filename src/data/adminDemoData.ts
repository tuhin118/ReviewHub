export type AdminModuleId =
  | 'dashboard'
  | 'user_management'
  | 'publisher_management'
  | 'apps_management'
  | 'website_management'
  | 'reviews_management'
  | 'ratings_management'
  | 'approval_center'
  | 'ban_management'
  | 'security_center'
  | 'reports_analytics'
  | 'audit_logs'
  | 'admin_settings'
  | 'support_center'
  | 'content_categories'
  | 'notification_center'
  | 'system_maintenance'
  | 'backup_recovery'
  | 'role_permission_management'
  | 'global_search'
  | 'admin_profile'
  | 'email_domain_management';

export type AdminModuleGroup =
  | 'Core Operations'
  | 'Moderation & Content'
  | 'Security & Governance'
  | 'Intelligence & Support'
  | 'System & Preferences';

export interface AdminModuleMeta {
  id: AdminModuleId;
  number: string;
  label: string;
  shortLabel: string;
  group: AdminModuleGroup;
  permission: string;
  description: string;
  badgeText?: string;
}

export interface AdminStatSummary {
  id: string;
  label: string;
  value: string;
  delta: string;
  tone: 'ok' | 'info' | 'warn' | 'danger';
  hint: string;
}

export interface AdminWeeklyActivity {
  day: string;
  reviews: number;
  approvals: number;
  alerts: number;
}

export interface AdminApprovalItem {
  id: string;
  title: string;
  kind: 'New Listing' | 'Listing Revision' | 'New Review' | 'Review Revision';
  submittedBy: string;
  priority: 'High' | 'Normal' | 'Low';
  submittedAt: string;
  summary: string;
}

export interface AdminActivityItem {
  id: string;
  actor: string;
  action: string;
  target: string;
  timestamp: string;
  tone: 'ok' | 'info' | 'warn';
}

export interface AdminUserRecord {
  id: string;
  name: string;
  username: string;
  emailPreview: string;
  role: 'User' | 'Verified Publisher' | 'Moderator' | 'Super Admin';
  emailVerified: boolean;
  status: 'Active' | 'Restricted' | 'Disabled';
  reviewsCount: number;
}

export interface AdminPublisherRecord {
  id: string;
  organization: string;
  handle: string;
  status: 'Verified' | 'Pending' | 'Suspended';
  listingsCount: number;
  avgRating: string;
  lastSubmission: string;
}

export interface AdminListingRecord {
  id: string;
  title: string;
  type: 'app' | 'website';
  category: string;
  publisher: string;
  status: 'Approved' | 'Pending' | 'Rejected';
  rating: string;
  reviews: number;
  domain: string;
}

export interface AdminReviewRecord {
  id: string;
  listingTitle: string;
  reviewer: string;
  rating: number;
  status: 'Approved' | 'Pending' | 'Pending Revision' | 'Rejected';
  helpfulCount: number;
  excerpt: string;
  submittedAt: string;
}

export interface AdminBanRecord {
  id: string;
  subject: string;
  banType: 'Login Ban' | 'Posting Ban' | 'IP Ban';
  scope: 'Temporary (7d)' | 'Temporary (24h)' | 'Permanent';
  status: 'Active' | 'Appeal Pending' | 'Expired';
  reason: string;
}

export interface AdminSecurityAlert {
  id: string;
  eventType: string;
  severity: 'High' | 'Medium' | 'Low';
  sourceSummary: string;
  observedAt: string;
  status: 'Open' | 'Investigating' | 'Resolved';
}

export interface AdminAuditRecord {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  note: string;
}

export interface AdminSupportTicket {
  id: string;
  subject: string;
  requester: string;
  priority: 'Urgent' | 'High' | 'Normal';
  status: 'Open' | 'InProgress' | 'Resolved';
  source: 'NEXORA Escalation' | 'Direct Form';
  updatedAt: string;
}

export interface AdminCategoryRecord {
  id: string;
  code: string;
  name: string;
  scope: 'Both' | 'Android Apps' | 'Websites';
  itemCount: number;
  active: boolean;
}

export interface AdminNotificationRecord {
  id: string;
  title: string;
  audience: 'All Users' | 'Verified Publishers' | 'Admins';
  channel: 'In-App' | 'Security Alert';
  status: 'Draft (Preview)' | 'Scheduled (Demo)';
  updatedAt: string;
}

export interface AdminBackupRecord {
  id: string;
  checkpointName: string;
  backupType: 'Manual Export' | 'Time Travel Point' | 'Integrity Check';
  status: 'Verified (Demo)' | 'Recorded (Demo)';
  sizeSummary: string;
  createdAt: string;
}

export interface AdminRoleRecord {
  id: string;
  name: string;
  tier: string;
  summary: string;
  stepUpRequired: boolean;
  permissions: string[];
}

export interface AdminDomainRecord {
  id: string;
  domain: string;
  policy: 'Allowed' | 'Blocked (Disposable)';
  active: boolean;
  note: string;
}

export const ADMIN_MODULE_GROUPS: readonly AdminModuleGroup[] = [
  'Core Operations',
  'Moderation & Content',
  'Security & Governance',
  'Intelligence & Support',
  'System & Preferences',
];

export const ADMIN_MODULES: readonly AdminModuleMeta[] = [
  {
    id: 'dashboard',
    number: '01',
    label: 'Dashboard',
    shortLabel: 'Dashboard',
    group: 'Core Operations',
    permission: 'module.dashboard',
    description: 'Platform overview, demo metrics, pending queues, and recent activity feed.',
  },
  {
    id: 'user_management',
    number: '02',
    label: 'User Management',
    shortLabel: 'Users',
    group: 'Core Operations',
    permission: 'module.users',
    description: 'Search user accounts, inspect verification status, and review role assignments.',
  },
  {
    id: 'publisher_management',
    number: '03',
    label: 'Publisher Management',
    shortLabel: 'Publishers',
    group: 'Core Operations',
    permission: 'module.publishers',
    description: 'Manage administrator-granted Verified Publisher privileges and listing ownership.',
  },
  {
    id: 'apps_management',
    number: '04',
    label: 'Apps Management',
    shortLabel: 'Apps',
    group: 'Core Operations',
    permission: 'module.apps',
    description: 'Inspect Android application listings, approval state, and rating summaries.',
  },
  {
    id: 'website_management',
    number: '05',
    label: 'Website Management',
    shortLabel: 'Websites',
    group: 'Core Operations',
    permission: 'module.websites',
    description: 'Review website listings, HTTPS targets, and revision queues.',
  },
  {
    id: 'reviews_management',
    number: '06',
    label: 'Reviews Management',
    shortLabel: 'Reviews',
    group: 'Moderation & Content',
    permission: 'module.reviews',
    description: 'Filter user reviews, pending edits, and community report flags.',
  },
  {
    id: 'ratings_management',
    number: '07',
    label: 'Ratings Management',
    shortLabel: 'Ratings',
    group: 'Moderation & Content',
    permission: 'module.ratings',
    description: 'Monitor 1–5 star distribution and ensure only approved reviews affect averages.',
  },
  {
    id: 'approval_center',
    number: '08',
    label: 'Approval Center',
    shortLabel: 'Approvals',
    group: 'Moderation & Content',
    permission: 'module.approvals',
    description: 'Unified moderation queue for new listings, revisions, and pending reviews.',
    badgeText: '14 DEMO',
  },
  {
    id: 'content_categories',
    number: '15',
    label: 'Content & Category Management',
    shortLabel: 'Categories',
    group: 'Moderation & Content',
    permission: 'module.content',
    description: 'Organize taxonomy sectors, active visibility, and sort ordering.',
  },
  {
    id: 'ban_management',
    number: '09',
    label: 'Ban Management',
    shortLabel: 'Bans',
    group: 'Security & Governance',
    permission: 'module.bans',
    description: 'Inspect Login, Posting, and IP ban records with expiration and appeals.',
  },
  {
    id: 'security_center',
    number: '10',
    label: 'Security Center',
    shortLabel: 'Security',
    group: 'Security & Governance',
    permission: 'module.security',
    description: 'Monitor lockout bursts, CSRF rejections, Turnstile status, and XELVOR preview.',
    badgeText: '3 DEMO',
  },
  {
    id: 'audit_logs',
    number: '12',
    label: 'Audit Logs',
    shortLabel: 'Audit Logs',
    group: 'Security & Governance',
    permission: 'module.audit_logs',
    description: 'Append-only style administrative action timeline with sensitive field redaction.',
  },
  {
    id: 'role_permission_management',
    number: '19',
    label: 'Advanced Role & Permission Management',
    shortLabel: 'RBAC Roles',
    group: 'Security & Governance',
    permission: 'module.rbac',
    description: 'Role hierarchy, module access matrix, and step-up authentication boundaries.',
  },
  {
    id: 'email_domain_management',
    number: '22',
    label: 'Email Domain Management',
    shortLabel: 'Email Domains',
    group: 'Security & Governance',
    permission: 'module.email_domains',
    description: 'Allowlist rules (Gmail, Outlook, Hotmail, Live, Yahoo) and disposable blocking.',
  },
  {
    id: 'reports_analytics',
    number: '11',
    label: 'Reports & Analytics',
    shortLabel: 'Analytics',
    group: 'Intelligence & Support',
    permission: 'module.analytics',
    description: 'Discovery velocity, approval throughput, and rating trend charts (Demo).',
  },
  {
    id: 'support_center',
    number: '14',
    label: 'Support Center',
    shortLabel: 'Support',
    group: 'Intelligence & Support',
    permission: 'module.support',
    description: 'User support tickets and unresolved NEXORA escalation queue.',
  },
  {
    id: 'notification_center',
    number: '16',
    label: 'Notification Center',
    shortLabel: 'Notifications',
    group: 'Intelligence & Support',
    permission: 'module.notifications',
    description: 'Draft platform announcements and review/security alert templates.',
  },
  {
    id: 'global_search',
    number: '20',
    label: 'Global Search & Command Center',
    shortLabel: 'Global Search',
    group: 'Intelligence & Support',
    permission: 'module.search',
    description: 'Cross-entity search across demo users, listings, reviews, tickets, and logs.',
  },
  {
    id: 'admin_settings',
    number: '13',
    label: 'Admin Settings & Permissions',
    shortLabel: 'Settings',
    group: 'System & Preferences',
    permission: 'module.settings',
    description: 'Platform configuration summary, upload caps (10MB/5/50MB), and AI policy.',
  },
  {
    id: 'system_maintenance',
    number: '17',
    label: 'System Maintenance Center',
    shortLabel: 'Maintenance',
    group: 'System & Preferences',
    permission: 'module.maintenance',
    description: 'Maintenance mode toggle preview, API/D1/Email/AI health cards (Demo).',
  },
  {
    id: 'backup_recovery',
    number: '18',
    label: 'Database Backup & Recovery',
    shortLabel: 'Backups',
    group: 'System & Preferences',
    permission: 'module.backups',
    description: 'D1 Time Travel checkpoints, integrity check logs, and restore safeguards.',
  },
  {
    id: 'admin_profile',
    number: '21',
    label: 'Admin Profile & Personalization',
    shortLabel: 'Profile',
    group: 'System & Preferences',
    permission: 'module.admin_profile',
    description: 'Operator profile card, density preferences, and personal session history preview.',
  },
];

export const ADMIN_DASHBOARD_KPI: readonly AdminStatSummary[] = [
  {
    id: 'kpi-users',
    label: 'Total Users (Demo)',
    value: '1,248',
    delta: '+4.8%',
    tone: 'ok',
    hint: 'Sample registered accounts',
  },
  {
    id: 'kpi-publishers',
    label: 'Verified Publishers (Demo)',
    value: '28',
    delta: 'Admin Granted',
    tone: 'info',
    hint: 'Sample verified organizations',
  },
  {
    id: 'kpi-approvals',
    label: 'Pending Approvals (Demo)',
    value: '14',
    delta: '6 High Priority',
    tone: 'warn',
    hint: 'Listings, revisions & reviews',
  },
  {
    id: 'kpi-alerts',
    label: 'Security Signals (Demo)',
    value: '3',
    delta: 'Monitoring',
    tone: 'danger',
    hint: 'Sample lockout & rate events',
  },
];

export const ADMIN_WEEKLY_ACTIVITY: readonly AdminWeeklyActivity[] = [
  { day: 'Mon', reviews: 42, approvals: 31, alerts: 2 },
  { day: 'Tue', reviews: 58, approvals: 46, alerts: 1 },
  { day: 'Wed', reviews: 51, approvals: 39, alerts: 4 },
  { day: 'Thu', reviews: 74, approvals: 61, alerts: 2 },
  { day: 'Fri', reviews: 68, approvals: 55, alerts: 3 },
  { day: 'Sat', reviews: 86, approvals: 72, alerts: 1 },
  { day: 'Sun', reviews: 92, approvals: 78, alerts: 3 },
];

export const ADMIN_APPROVAL_QUEUE: readonly AdminApprovalItem[] = [
  {
    id: 'APR-101',
    title: 'PacketGuard DNS v2.4',
    kind: 'New Listing',
    submittedBy: 'SignalZero Org (Demo)',
    priority: 'High',
    submittedAt: '12 mins ago',
    summary: 'New Android app submission under Security & Privacy.',
  },
  {
    id: 'APR-102',
    title: 'AegisGrid Vault Changelog',
    kind: 'Listing Revision',
    submittedBy: 'Kestrel Sec Labs (Demo)',
    priority: 'Normal',
    submittedAt: '48 mins ago',
    summary: 'Approved listing remains public until revision approval.',
  },
  {
    id: 'APR-103',
    title: 'EdgePulse Inspector — 5★ Review',
    kind: 'New Review',
    submittedBy: 'siam.c (Demo)',
    priority: 'Normal',
    submittedAt: '1 hour ago',
    summary: 'Pending moderation before affecting public rating aggregate.',
  },
  {
    id: 'APR-104',
    title: 'ShellDock Mobile — Edited Review',
    kind: 'Review Revision',
    submittedBy: 'rafiul.k (Demo)',
    priority: 'Low',
    submittedAt: '3 hours ago',
    summary: 'Previous approved review stays visible until replacement check.',
  },
];

export const ADMIN_RECENT_ACTIVITIES: readonly AdminActivityItem[] = [
  {
    id: 'ACT-01',
    actor: 'admin_preview',
    action: 'REVIEW_APPROVED (DEMO)',
    target: 'AegisGrid Vault #rev-101',
    timestamp: '10 mins ago',
    tone: 'ok',
  },
  {
    id: 'ACT-02',
    actor: 'security_engine',
    action: 'LOCKOUT_RECORDED (DEMO)',
    target: '5 failed attempts / 15m',
    timestamp: '27 mins ago',
    tone: 'warn',
  },
  {
    id: 'ACT-03',
    actor: 'admin_preview',
    action: 'PUBLISHER_GRANTED (DEMO)',
    target: 'CoreRoute Systems',
    timestamp: '1 hour ago',
    tone: 'info',
  },
  {
    id: 'ACT-04',
    actor: 'admin_preview',
    action: 'DOMAIN_VERIFIED (DEMO)',
    target: 'outlook.com allowlist active',
    timestamp: '2 hours ago',
    tone: 'ok',
  },
];

export const ADMIN_USERS: readonly AdminUserRecord[] = [
  {
    id: 'USR-001',
    name: 'Nadia Rahman',
    username: 'nadia_r',
    emailPreview: 'nadia.***@gmail.com',
    role: 'User',
    emailVerified: true,
    status: 'Active',
    reviewsCount: 11,
  },
  {
    id: 'USR-002',
    name: 'Tariq Hasan',
    username: 'tariq_sec',
    emailPreview: 'tariq.***@outlook.com',
    role: 'Verified Publisher',
    emailVerified: true,
    status: 'Active',
    reviewsCount: 6,
  },
  {
    id: 'USR-003',
    name: 'Farhana Akter',
    username: 'farhana_m',
    emailPreview: 'farhana.***@yahoo.com',
    role: 'Moderator',
    emailVerified: true,
    status: 'Active',
    reviewsCount: 19,
  },
  {
    id: 'USR-004',
    name: 'Sample Locked Account',
    username: 'demo_flagged',
    emailPreview: 'demo.***@hotmail.com',
    role: 'User',
    emailVerified: false,
    status: 'Restricted',
    reviewsCount: 0,
  },
];

export const ADMIN_PUBLISHERS: readonly AdminPublisherRecord[] = [
  {
    id: 'PUB-01',
    organization: 'Kestrel Sec Labs',
    handle: '@kestrel_sec',
    status: 'Verified',
    listingsCount: 3,
    avgRating: '4.9',
    lastSubmission: '2 days ago',
  },
  {
    id: 'PUB-02',
    organization: 'CoreRoute Systems',
    handle: '@coreroute',
    status: 'Verified',
    listingsCount: 2,
    avgRating: '4.8',
    lastSubmission: '5 days ago',
  },
  {
    id: 'PUB-03',
    organization: 'SignalZero Org',
    handle: '@signalzero',
    status: 'Pending',
    listingsCount: 1,
    avgRating: '—',
    lastSubmission: '12 mins ago',
  },
];

export const ADMIN_APPS: readonly AdminListingRecord[] = [
  {
    id: 'APP-01',
    title: 'AegisGrid Vault',
    type: 'app',
    category: 'Security & Privacy',
    publisher: 'Kestrel Sec Labs',
    status: 'Approved',
    rating: '4.9',
    reviews: 418,
    domain: 'aegisgrid.example.org',
  },
  {
    id: 'APP-02',
    title: 'ShellDock Mobile',
    type: 'app',
    category: 'Developer Utilities',
    publisher: 'Vektor Mobile',
    status: 'Approved',
    rating: '4.7',
    reviews: 362,
    domain: 'shelldock.example.dev',
  },
  {
    id: 'APP-03',
    title: 'PacketGuard DNS',
    type: 'app',
    category: 'Security & Privacy',
    publisher: 'SignalZero Org',
    status: 'Pending',
    rating: '—',
    reviews: 0,
    domain: 'packetguard.example.org',
  },
];

export const ADMIN_WEBSITES: readonly AdminListingRecord[] = [
  {
    id: 'WEB-01',
    title: 'EdgePulse Inspector',
    type: 'website',
    category: 'Network & Cloud',
    publisher: 'CoreRoute Systems',
    status: 'Approved',
    rating: '4.8',
    reviews: 295,
    domain: 'edgepulse.example.net',
  },
  {
    id: 'WEB-02',
    title: 'SynthNote Matrix',
    type: 'website',
    category: 'Productivity',
    publisher: 'MonoLeaf Studio',
    status: 'Approved',
    rating: '4.8',
    reviews: 510,
    domain: 'synthnote.example.io',
  },
  {
    id: 'WEB-03',
    title: 'VectorForge Lab',
    type: 'website',
    category: 'Media & Design',
    publisher: 'HexaCraft Design',
    status: 'Approved',
    rating: '4.9',
    reviews: 247,
    domain: 'vectorforge.example.design',
  },
];

export const ADMIN_REVIEWS: readonly AdminReviewRecord[] = [
  {
    id: 'REV-301',
    listingTitle: 'AegisGrid Vault',
    reviewer: 'Nadia Rahman',
    rating: 5,
    status: 'Approved',
    helpfulCount: 38,
    excerpt: 'Fast cold start, clean encrypted backups, and zero background trackers.',
    submittedAt: '2026-11-12',
  },
  {
    id: 'REV-302',
    listingTitle: 'EdgePulse Inspector',
    reviewer: 'Siam Chowdhury',
    rating: 5,
    status: 'Pending',
    helpfulCount: 0,
    excerpt: 'Caught a misconfigured Referrer-Policy header on our staging site.',
    submittedAt: '2026-11-29',
  },
  {
    id: 'REV-303',
    listingTitle: 'ShellDock Mobile',
    reviewer: 'Rafiul Karim',
    rating: 4,
    status: 'Pending Revision',
    helpfulCount: 14,
    excerpt: 'Updated macro gesture notes after latest Android build.',
    submittedAt: '2026-11-28',
  },
  {
    id: 'REV-304',
    listingTitle: 'PromptBench Studio',
    reviewer: 'Demo Spam Flagged',
    rating: 1,
    status: 'Rejected',
    helpfulCount: 0,
    excerpt: 'Contains promotional referral links violating review guidelines.',
    submittedAt: '2026-11-20',
  },
];

export const ADMIN_RATING_DISTRIBUTION = [
  { stars: 5, count: 1420, percent: 72 },
  { stars: 4, count: 382, percent: 19 },
  { stars: 3, count: 108, percent: 5 },
  { stars: 2, count: 44, percent: 2 },
  { stars: 1, count: 36, percent: 2 },
] as const;

export const ADMIN_BANS: readonly AdminBanRecord[] = [
  {
    id: 'BAN-401',
    subject: 'user_demo_441',
    banType: 'Posting Ban',
    scope: 'Temporary (7d)',
    status: 'Active',
    reason: 'Repeated duplicate promotional review submissions.',
  },
  {
    id: 'BAN-402',
    subject: '198.51.100.x (Sample)',
    banType: 'IP Ban',
    scope: 'Temporary (24h)',
    status: 'Active',
    reason: 'Automated credential spray burst against /api/v1/auth/login.',
  },
  {
    id: 'BAN-403',
    subject: 'user_demo_902',
    banType: 'Login Ban',
    scope: 'Permanent',
    status: 'Appeal Pending',
    reason: 'Policy abuse confirmed in demo moderation queue.',
  },
];

export const ADMIN_SECURITY_ALERTS: readonly AdminSecurityAlert[] = [
  {
    id: 'SEC-901',
    eventType: 'ACCOUNT_LOCKED_15M (DEMO)',
    severity: 'High',
    sourceSummary: '5 failed password attempts detected on sample user',
    observedAt: '27 mins ago',
    status: 'Open',
  },
  {
    id: 'SEC-902',
    eventType: 'CSRF_ORIGIN_MISMATCH (DEMO)',
    severity: 'Medium',
    sourceSummary: 'Cross-origin POST rejected by same-origin guard',
    observedAt: '2 hours ago',
    status: 'Investigating',
  },
  {
    id: 'SEC-903',
    eventType: 'DISPOSABLE_DOMAIN_BLOCKED (DEMO)',
    severity: 'Low',
    sourceSummary: 'Registration blocked outside approved domain list',
    observedAt: '5 hours ago',
    status: 'Resolved',
  },
];

export const ADMIN_AUDIT_LOGS: readonly AdminAuditRecord[] = [
  {
    id: 'AUD-7001',
    timestamp: '2026-12-01T09:12:00Z',
    actor: 'admin_preview',
    action: 'APPROVE_LISTING_REVISION',
    targetType: 'listing',
    targetId: 'lst_aegisgrid',
    note: 'Sample audit entry — append-only policy (sensitive fields redacted).',
  },
  {
    id: 'AUD-7002',
    timestamp: '2026-12-01T08:40:00Z',
    actor: 'admin_preview',
    action: 'GRANT_VERIFIED_PUBLISHER',
    targetType: 'user',
    targetId: 'usr_coreroute',
    note: 'Verified domain ownership before granting publisher flag.',
  },
  {
    id: 'AUD-7003',
    timestamp: '2026-11-30T21:15:00Z',
    actor: 'security_admin',
    action: 'ISSUE_TEMP_IP_RESTRICTION',
    targetType: 'ip_ban',
    targetId: 'ip_sample_198',
    note: '24h temporary expiry applied; CGNAT false-positive check noted.',
  },
];

export const ADMIN_SUPPORT_TICKETS: readonly AdminSupportTicket[] = [
  {
    id: 'TKT-201',
    subject: 'Verification email not received on Outlook',
    requester: 'tariq_sec',
    priority: 'High',
    status: 'Open',
    source: 'NEXORA Escalation',
    updatedAt: '18 mins ago',
  },
  {
    id: 'TKT-202',
    subject: 'Request to verify publisher domain ownership',
    requester: 'SignalZero Org',
    priority: 'Normal',
    status: 'InProgress',
    source: 'Direct Form',
    updatedAt: '1 hour ago',
  },
  {
    id: 'TKT-203',
    subject: 'How to edit an already approved review',
    requester: 'nadia_r',
    priority: 'Normal',
    status: 'Resolved',
    source: 'NEXORA Escalation',
    updatedAt: 'Yesterday',
  },
];

export const ADMIN_CATEGORIES: readonly AdminCategoryRecord[] = [
  { id: 'cat-1', code: 'SEC-01', name: 'Security & Privacy', scope: 'Both', itemCount: 70, active: true },
  { id: 'cat-2', code: 'AI-02', name: 'AI & Automation', scope: 'Both', itemCount: 90, active: true },
  { id: 'cat-3', code: 'DEV-03', name: 'Developer Utilities', scope: 'Both', itemCount: 76, active: true },
  { id: 'cat-4', code: 'PRD-04', name: 'Productivity', scope: 'Both', itemCount: 84, active: true },
  { id: 'cat-5', code: 'MED-05', name: 'Media & Design', scope: 'Websites', itemCount: 55, active: true },
  { id: 'cat-6', code: 'NET-06', name: 'Network & Cloud', scope: 'Both', itemCount: 57, active: true },
];

export const ADMIN_NOTIFICATIONS: readonly AdminNotificationRecord[] = [
  {
    id: 'NTF-11',
    title: 'Scheduled Maintenance Window Notice (Demo)',
    audience: 'All Users',
    channel: 'In-App',
    status: 'Draft (Preview)',
    updatedAt: 'Today',
  },
  {
    id: 'NTF-12',
    title: 'New Image Limit Policy (10 MB / 5 Images)',
    audience: 'Verified Publishers',
    channel: 'In-App',
    status: 'Scheduled (Demo)',
    updatedAt: 'Yesterday',
  },
  {
    id: 'NTF-13',
    title: 'High Lockout Burst Detected (Sample Alert)',
    audience: 'Admins',
    channel: 'Security Alert',
    status: 'Draft (Preview)',
    updatedAt: '27 mins ago',
  },
];

export const ADMIN_BACKUPS: readonly AdminBackupRecord[] = [
  {
    id: 'BKP-01',
    checkpointName: 'd1-time-travel-baseline (Demo)',
    backupType: 'Time Travel Point',
    status: 'Verified (Demo)',
    sizeSummary: '14.2 MB / 500 MB free cap',
    createdAt: '2026-12-01 04:00 UTC',
  },
  {
    id: 'BKP-02',
    checkpointName: 'schema-integrity-audit-01 (Demo)',
    backupType: 'Integrity Check',
    status: 'Verified (Demo)',
    sizeSummary: '0 FK violations',
    createdAt: '2026-11-30 18:00 UTC',
  },
  {
    id: 'BKP-03',
    checkpointName: 'manual-export-snapshot (Demo)',
    backupType: 'Manual Export',
    status: 'Recorded (Demo)',
    sizeSummary: 'Checksum pending Phase 12',
    createdAt: '2026-11-29 12:00 UTC',
  },
];

export const ADMIN_ROLES: readonly AdminRoleRecord[] = [
  {
    id: 'role_super_admin',
    name: 'Super Admin',
    tier: 'Tier 1 (Seeded)',
    summary: 'Full 22-module governance; sensitive actions require step-up verification.',
    stepUpRequired: true,
    permissions: [
      'module.dashboard',
      'module.users',
      'module.publishers',
      'module.security',
      'module.audit_logs',
      'module.rbac',
      'module.backups',
      'users.manage',
      'bans.manage',
      'rbac.manage',
      'backups.manage',
    ],
  },
  {
    id: 'role_moderator',
    name: 'Content Moderator',
    tier: 'Tier 2',
    summary: 'Moderates listings, revisions, reviews, ratings, categories, and support.',
    stepUpRequired: false,
    permissions: [
      'module.dashboard',
      'module.apps',
      'module.websites',
      'module.reviews',
      'module.ratings',
      'module.approvals',
      'module.support',
      'module.content',
      'listings.moderate',
      'reviews.moderate',
    ],
  },
  {
    id: 'role_security_analyst',
    name: 'Security Analyst',
    tier: 'Tier 2',
    summary: 'Inspects security alerts, audit timelines, ban appeals, and XELVOR insights.',
    stepUpRequired: true,
    permissions: [
      'module.dashboard',
      'module.security',
      'module.audit_logs',
      'module.bans',
      'xelvor.use',
    ],
  },
];

export const ADMIN_EMAIL_DOMAINS: readonly AdminDomainRecord[] = [
  { id: 'dom-1', domain: 'gmail.com', policy: 'Allowed', active: true, note: 'Primary consumer provider' },
  { id: 'dom-2', domain: 'outlook.com', policy: 'Allowed', active: true, note: 'Microsoft ecosystem' },
  { id: 'dom-3', domain: 'hotmail.com', policy: 'Allowed', active: true, note: 'Legacy Microsoft domain' },
  { id: 'dom-4', domain: 'live.com', policy: 'Allowed', active: true, note: 'Microsoft live domain' },
  { id: 'dom-5', domain: 'yahoo.com', policy: 'Allowed', active: true, note: 'Yahoo mail provider' },
  {
    id: 'dom-6',
    domain: 'tempmail.example',
    policy: 'Blocked (Disposable)',
    active: false,
    note: 'Illustrative disposable email rejection policy',
  },
];
