import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ADMIN_APPROVAL_QUEUE,
  ADMIN_AUDIT_LOGS,
  ADMIN_BACKUPS,
  ADMIN_BANS,
  ADMIN_CATEGORIES,
  ADMIN_EMAIL_DOMAINS,
  ADMIN_NOTIFICATIONS,
  ADMIN_ROLES,
  ADMIN_SECURITY_ALERTS,
  ADMIN_SUPPORT_TICKETS,
  ADMIN_WEEKLY_ACTIVITY,
  type AdminModuleId,
} from '../../data/adminDemoData';
import { AdminEmptyState, AdminGlassPanel, AdminStatusBadge } from './AdminShellPrimitives';

interface AdminDemoModulesPanelProps {
  activeModule: AdminModuleId;
  isUiPreview: boolean;
  onPreviewAction: (actionLabel: string) => void;
}

export function AdminDemoModulesPanel({
  activeModule,
  isUiPreview,
  onPreviewAction,
}: AdminDemoModulesPanelProps) {
  const [localSearch, setLocalSearch] = useState('');
  const [approvalFilter, setApprovalFilter] = useState<string>('All');
  const [banFilter, setBanFilter] = useState<string>('All');
  const [securitySeverity, setSecuritySeverity] = useState<string>('All');
  const [analyticsRange, setAnalyticsRange] = useState<'7D' | '30D' | '90D'>('7D');
  const [settingsTab, setSettingsTab] = useState<'general' | 'security' | 'uploads' | 'ai'>('general');
  const [supportStatusFilter, setSupportStatusFilter] = useState<string>('All');
  const [selectedRoleId, setSelectedRoleId] = useState<string>(ADMIN_ROLES[0].id);
  const [domainFilter, setDomainFilter] = useState<'All' | 'Allowed' | 'Blocked'>('All');
  const [draftNotifTitle, setDraftNotifTitle] = useState('Platform Security Notice (Draft)');
  const [draftNotifAudience, setDraftNotifAudience] = useState('All Users');
  const [maintenancePreview, setMaintenancePreview] = useState(false);
  const [densityMode, setDensityMode] = useState<'compact' | 'comfortable'>('comfortable');

  const normalizedLocal = localSearch.trim().toLowerCase();

  const filteredApprovals = useMemo(() => {
    return ADMIN_APPROVAL_QUEUE.filter((item) => {
      if (approvalFilter !== 'All' && item.kind !== approvalFilter) return false;
      if (!normalizedLocal) return true;
      return `${item.title} ${item.submittedBy} ${item.summary}`
        .toLowerCase()
        .includes(normalizedLocal);
    });
  }, [approvalFilter, normalizedLocal]);

  const filteredBans = useMemo(() => {
    return ADMIN_BANS.filter((b) => {
      if (banFilter !== 'All' && b.banType !== banFilter) return false;
      if (!normalizedLocal) return true;
      return `${b.subject} ${b.reason} ${b.banType}`.toLowerCase().includes(normalizedLocal);
    });
  }, [banFilter, normalizedLocal]);

  const filteredAlerts = useMemo(() => {
    return ADMIN_SECURITY_ALERTS.filter((a) => {
      if (securitySeverity !== 'All' && a.severity !== securitySeverity) return false;
      if (!normalizedLocal) return true;
      return `${a.eventType} ${a.sourceSummary}`.toLowerCase().includes(normalizedLocal);
    });
  }, [securitySeverity, normalizedLocal]);

  const filteredAudit = useMemo(() => {
    return ADMIN_AUDIT_LOGS.filter((log) => {
      if (!normalizedLocal) return true;
      return `${log.actor} ${log.action} ${log.targetType} ${log.targetId} ${log.note}`
        .toLowerCase()
        .includes(normalizedLocal);
    });
  }, [normalizedLocal]);

  const filteredTickets = useMemo(() => {
    return ADMIN_SUPPORT_TICKETS.filter((t) => {
      if (supportStatusFilter !== 'All' && t.status !== supportStatusFilter) return false;
      if (!normalizedLocal) return true;
      return `${t.subject} ${t.requester} ${t.source}`.toLowerCase().includes(normalizedLocal);
    });
  }, [supportStatusFilter, normalizedLocal]);

  const filteredDomains = useMemo(() => {
    return ADMIN_EMAIL_DOMAINS.filter((d) => {
      if (domainFilter === 'Allowed' && d.policy !== 'Allowed') return false;
      if (domainFilter === 'Blocked' && d.policy === 'Allowed') return false;
      if (!normalizedLocal) return true;
      return `${d.domain} ${d.note}`.toLowerCase().includes(normalizedLocal);
    });
  }, [domainFilter, normalizedLocal]);

  const selectedRole =
    ADMIN_ROLES.find((role) => role.id === selectedRoleId) ?? ADMIN_ROLES[0];

  const resetLocalFilters = () => {
    setLocalSearch('');
    setApprovalFilter('All');
    setBanFilter('All');
    setSecuritySeverity('All');
    setSupportStatusFilter('All');
    setDomainFilter('All');
  };

  return (
    <>
      {activeModule === 'approval_center' && (
        <AdminGlassPanel
          title="Unified Approval Center (Demo)"
          subtitle="Central queue for new listings, listing revisions, reviews, and review edits"
        >
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search pending queue..."
              aria-label="Filter approval queue"
            />
            <div className="adm-tabs">
              {['All', 'New Listing', 'Listing Revision', 'New Review', 'Review Revision'].map(
                (kind) => (
                  <button
                    key={kind}
                    type="button"
                    className={`adm-tab ${approvalFilter === kind ? 'adm-tab--active' : ''}`}
                    onClick={() => setApprovalFilter(kind)}
                  >
                    {kind}
                  </button>
                ),
              )}
            </div>
          </div>

          {filteredApprovals.length === 0 ? (
            <AdminEmptyState
              title="Queue filter empty"
              message="No demo queue items matched this filter."
              onReset={resetLocalFilters}
            />
          ) : (
            <div className="adm-list">
              {filteredApprovals.map((item) => (
                <div key={item.id} className="adm-list-row">
                  <div className="adm-list-row__main">
                    <strong>{item.title}</strong>
                    <p className="adm-list-row__sub">
                      {item.kind} • {item.submittedBy} • {item.summary}
                    </p>
                  </div>
                  <div className="adm-list-row__actions">
                    <AdminStatusBadge
                      tone={item.priority === 'High' ? 'danger' : 'warn'}
                      label={item.priority}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onPreviewAction(`Preview Approve: ${item.title}`)}
                    >
                      Approve (UI)
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => onPreviewAction(`Preview Reject: ${item.title}`)}
                    >
                      Reject (UI)
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'ban_management' && (
        <AdminGlassPanel
          title="Three-Level Ban Matrix (Demo)"
          subtitle="Login Bans, Posting Bans, and temporary IP Bans with expiry & appeal support"
        >
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filter subject or reason..."
              aria-label="Filter ban records"
            />
            <div className="adm-tabs">
              {['All', 'Login Ban', 'Posting Ban', 'IP Ban'].map((bt) => (
                <button
                  key={bt}
                  type="button"
                  className={`adm-tab ${banFilter === bt ? 'adm-tab--active' : ''}`}
                  onClick={() => setBanFilter(bt)}
                >
                  {bt}
                </button>
              ))}
            </div>
          </div>

          {filteredBans.length === 0 ? (
            <AdminEmptyState
              title="No ban records matched"
              message="Reset filters to view sample ban matrix."
              onReset={resetLocalFilters}
            />
          ) : (
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Type</th>
                    <th>Duration</th>
                    <th>Status</th>
                    <th>Reason</th>
                    <th>Preview Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBans.map((ban) => (
                    <tr key={ban.id}>
                      <td>
                        <strong>{ban.subject}</strong>
                      </td>
                      <td>{ban.banType}</td>
                      <td>{ban.scope}</td>
                      <td>
                        <AdminStatusBadge
                          tone={ban.status === 'Active' ? 'danger' : 'warn'}
                          label={ban.status}
                        />
                      </td>
                      <td>{ban.reason}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={() => onPreviewAction(`Review ban ${ban.id}`)}
                        >
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'security_center' && (
        <AdminGlassPanel
          title="Security Event Stream (Demo)"
          actions={
            <Link
              to={isUiPreview ? '/admin/xelvor?preview=ui' : '/admin/xelvor'}
              className="btn btn-secondary"
            >
              Open XELVOR Console
            </Link>
          }
        >
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filter security events..."
              aria-label="Filter security events"
            />
            <div className="adm-tabs">
              {['All', 'High', 'Medium', 'Low'].map((sev) => (
                <button
                  key={sev}
                  type="button"
                  className={`adm-tab ${securitySeverity === sev ? 'adm-tab--active' : ''}`}
                  onClick={() => setSecuritySeverity(sev)}
                >
                  {sev}
                </button>
              ))}
            </div>
          </div>

          <div className="adm-list">
            {filteredAlerts.map((al) => (
              <div key={al.id} className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>{al.eventType}</strong>
                  <p className="adm-list-row__sub">
                    {al.sourceSummary} • {al.observedAt}
                  </p>
                </div>
                <div className="adm-list-row__actions">
                  <AdminStatusBadge
                    tone={al.severity === 'High' ? 'danger' : al.severity === 'Medium' ? 'warn' : 'info'}
                    label={al.severity}
                  />
                  <AdminStatusBadge tone="info" label={al.status} />
                </div>
              </div>
            ))}
          </div>
        </AdminGlassPanel>
      )}

      {activeModule === 'reports_analytics' && (
        <AdminGlassPanel
          title={`Platform Growth & Moderation Trends (${analyticsRange} Demo)`}
          actions={
            <div className="adm-tabs">
              {(['7D', '30D', '90D'] as const).map((range) => (
                <button
                  key={range}
                  type="button"
                  className={`adm-tab ${analyticsRange === range ? 'adm-tab--active' : ''}`}
                  onClick={() => setAnalyticsRange(range)}
                >
                  {range}
                </button>
              ))}
            </div>
          }
        >
          <div className="adm-chart" role="img" aria-label="Demo analytics velocity chart">
            {ADMIN_WEEKLY_ACTIVITY.map((point) => {
              const scale = analyticsRange === '90D' ? 0.95 : analyticsRange === '30D' ? 0.85 : 1;
              return (
                <div key={point.day} className="adm-chart__col">
                  <div className="adm-chart__bars">
                    <span
                      className="adm-chart__bar adm-chart__bar--primary"
                      style={{ height: `${Math.round(point.reviews * scale)}%` }}
                    />
                    <span
                      className="adm-chart__bar adm-chart__bar--cyan"
                      style={{ height: `${Math.round(point.approvals * scale)}%` }}
                    />
                  </div>
                  <span className="adm-chart__label">{point.day}</span>
                </div>
              );
            })}
          </div>
          <p className="adm-note">
            Placeholder visualization only. Live aggregated D1 analytics connect in Phase 5B.
          </p>
        </AdminGlassPanel>
      )}

      {activeModule === 'audit_logs' && (
        <AdminGlassPanel
          title="Tamper-Resistant Audit History (Demo)"
          badge="READ-ONLY LOGS"
          actions={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onPreviewAction('Export sanitized audit CSV')}
            >
              Export (Preview)
            </button>
          }
        >
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search actor, action, or target ID..."
              aria-label="Filter audit logs"
            />
          </div>

          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Target</th>
                  <th>Redacted Notes</th>
                </tr>
              </thead>
              <tbody>
                {filteredAudit.map((log) => (
                  <tr key={log.id}>
                    <td>{log.timestamp}</td>
                    <td>{log.actor}</td>
                    <td>
                      <AdminStatusBadge tone="info" label={log.action} />
                    </td>
                    <td>
                      {log.targetType}:{log.targetId}
                    </td>
                    <td>{log.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AdminGlassPanel>
      )}

      {activeModule === 'admin_settings' && (
        <AdminGlassPanel
          title="Platform Configuration Preview"
          actions={
            <div className="adm-tabs">
              {(
                [
                  ['general', 'General'],
                  ['security', 'Security'],
                  ['uploads', 'Upload Caps'],
                  ['ai', 'AI Controls'],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  className={`adm-tab ${settingsTab === tabKey ? 'adm-tab--active' : ''}`}
                  onClick={() => setSettingsTab(tabKey)}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          {settingsTab === 'general' && (
            <div className="adm-list">
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Public Guest Browsing</strong>
                  <p className="adm-list-row__sub">Enabled for approved listings and reviews.</p>
                </div>
                <AdminStatusBadge tone="ok" label="ENABLED" />
              </div>
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Free-Only Infrastructure Policy</strong>
                  <p className="adm-list-row__sub">Zero paid fallback services allowed.</p>
                </div>
                <AdminStatusBadge tone="ok" label="STRICT $0" />
              </div>
            </div>
          )}
          {settingsTab === 'security' && (
            <div className="adm-list">
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Failed Login Lockout</strong>
                  <p className="adm-list-row__sub">5 attempts → 15 minutes atomic backend lock.</p>
                </div>
                <AdminStatusBadge tone="ok" label="ENFORCED" />
              </div>
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Admin Step-Up Authentication</strong>
                  <p className="adm-list-row__sub">Required for sensitive actions (Phase 2/4).</p>
                </div>
                <AdminStatusBadge tone="warn" label="PLANNED" />
              </div>
            </div>
          )}
          {settingsTab === 'uploads' && (
            <div className="adm-list">
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Listing Media Limits</strong>
                  <p className="adm-list-row__sub">10 MB max per image • 5 images max • 50 MB max total.</p>
                </div>
                <AdminStatusBadge tone="info" label="POLICY LOCKED" />
              </div>
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Magic-Byte Validation &amp; R2 Cap</strong>
                  <p className="adm-list-row__sub">Software hard cap planned before R2 activation.</p>
                </div>
                <AdminStatusBadge tone="warn" label="LATER PHASE" />
              </div>
            </div>
          )}
          {settingsTab === 'ai' && (
            <div className="adm-list">
              <div className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>Separate Worker Secret Keys</strong>
                  <p className="adm-list-row__sub">
                    NEXORA_AI_API_KEY and XELVOR_AI_API_KEY isolated in separate AI Studio projects.
                  </p>
                </div>
                <AdminStatusBadge tone="info" label="BACKEND ONLY" />
              </div>
            </div>
          )}
        </AdminGlassPanel>
      )}

      {activeModule === 'support_center' && (
        <AdminGlassPanel title="Support Tickets & Escalations (Demo)">
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search tickets or requester..."
              aria-label="Filter support tickets"
            />
            <div className="adm-tabs">
              {['All', 'Open', 'InProgress', 'Resolved'].map((st) => (
                <button
                  key={st}
                  type="button"
                  className={`adm-tab ${supportStatusFilter === st ? 'adm-tab--active' : ''}`}
                  onClick={() => setSupportStatusFilter(st)}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="adm-list">
            {filteredTickets.map((t) => (
              <div key={t.id} className="adm-list-row">
                <div className="adm-list-row__main">
                  <strong>
                    {t.id} — {t.subject}
                  </strong>
                  <p className="adm-list-row__sub">
                    {t.requester} • {t.source} • Updated {t.updatedAt}
                  </p>
                </div>
                <div className="adm-list-row__actions">
                  <AdminStatusBadge
                    tone={t.priority === 'High' || t.priority === 'Urgent' ? 'warn' : 'info'}
                    label={t.priority}
                  />
                  <AdminStatusBadge
                    tone={t.status === 'Resolved' ? 'ok' : 'warn'}
                    label={t.status}
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => onPreviewAction(`Open ticket ${t.id}`)}
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>
        </AdminGlassPanel>
      )}

      {activeModule === 'content_categories' && (
        <AdminGlassPanel
          title="Categories Taxonomy (Demo)"
          actions={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onPreviewAction('Create Category (UI Preview)')}
            >
              Add Category (UI)
            </button>
          }
        >
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Scope</th>
                  <th>Demo Count</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {ADMIN_CATEGORIES.map((cat) => (
                  <tr key={cat.id}>
                    <td>{cat.code}</td>
                    <td>
                      <strong>{cat.name}</strong>
                    </td>
                    <td>{cat.scope}</td>
                    <td>{cat.itemCount}</td>
                    <td>
                      <AdminStatusBadge
                        tone={cat.active ? 'ok' : 'warn'}
                        label={cat.active ? 'Active' : 'Inactive'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AdminGlassPanel>
      )}

      {activeModule === 'notification_center' && (
        <div className="adm-grid-2">
          <AdminGlassPanel title="Draft Platform Notice (UI Only)" badge="NOT DISPATCHED">
            <form
              className="adm-form"
              onSubmit={(e) => {
                e.preventDefault();
                onPreviewAction(`Preview draft notification "${draftNotifTitle}"`);
              }}
            >
              <label className="adm-field">
                <span>Title</span>
                <input
                  type="text"
                  className="adm-input"
                  value={draftNotifTitle}
                  onChange={(e) => setDraftNotifTitle(e.target.value)}
                />
              </label>
              <label className="adm-field">
                <span>Audience</span>
                <select
                  className="adm-select"
                  value={draftNotifAudience}
                  onChange={(e) => setDraftNotifAudience(e.target.value)}
                >
                  <option value="All Users">All Users</option>
                  <option value="Verified Publishers">Verified Publishers</option>
                  <option value="Admins">Admins</option>
                </select>
              </label>
              <button type="submit" className="btn btn-primary">
                Preview Notification (No Send)
              </button>
            </form>
          </AdminGlassPanel>

          <AdminGlassPanel title="Recent Notification Templates (Demo)">
            <div className="adm-list">
              {ADMIN_NOTIFICATIONS.map((n) => (
                <div key={n.id} className="adm-list-row">
                  <div className="adm-list-row__main">
                    <strong>{n.title}</strong>
                    <p className="adm-list-row__sub">
                      {n.audience} • {n.channel} • {n.updatedAt}
                    </p>
                  </div>
                  <AdminStatusBadge tone="info" label={n.status} />
                </div>
              ))}
            </div>
          </AdminGlassPanel>
        </div>
      )}

      {activeModule === 'system_maintenance' && (
        <div className="adm-grid-2">
          <AdminGlassPanel title="Maintenance Mode Control (UI Preview)" badge="LOCAL STATE ONLY">
            <p className="adm-note" style={{ marginBottom: '0.75rem' }}>
              Toggling this preview switch only updates local browser state. Real maintenance mode
              persists in D1 during Phase 5A.
            </p>
            <div className="adm-list-row">
              <div className="adm-list-row__main">
                <strong>Public Maintenance Banner</strong>
                <p className="adm-list-row__sub">
                  Current preview state: {maintenancePreview ? 'Simulated Maintenance' : 'Normal'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setMaintenancePreview((prev) => !prev);
                  onPreviewAction('Toggled local maintenance UI preview');
                }}
              >
                {maintenancePreview ? 'Disable Preview' : 'Enable Preview'}
              </button>
            </div>
          </AdminGlassPanel>

          <AdminGlassPanel title="Subsystem Readiness Summary (Demo)">
            <div className="adm-list">
              <div className="adm-list-row">
                <span>Cloudflare Pages Functions API</span>
                <AdminStatusBadge tone="info" label="FOUNDATION" />
              </div>
              <div className="adm-list-row">
                <span>Cloudflare D1 Database</span>
                <AdminStatusBadge tone="warn" label="VERIFY IN PHASE 1/2" />
              </div>
              <div className="adm-list-row">
                <span>Brevo Email Adapter</span>
                <AdminStatusBadge tone="warn" label="PENDING PHASE 2" />
              </div>
              <div className="adm-list-row">
                <span>NEXORA &amp; XELVOR AI</span>
                <AdminStatusBadge tone="warn" label="PENDING PHASE 10" />
              </div>
            </div>
          </AdminGlassPanel>
        </div>
      )}

      {activeModule === 'backup_recovery' && (
        <AdminGlassPanel
          title="Database Backup & Recovery Checkpoints (Demo)"
          badge="STEP-UP PROTECTED"
          actions={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onPreviewAction('Manual backup checkpoint (UI preview)')}
            >
              Verify Integrity (UI)
            </button>
          }
        >
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Checkpoint</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Notes</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {ADMIN_BACKUPS.map((b) => (
                  <tr key={b.id}>
                    <td>
                      <strong>{b.checkpointName}</strong>
                    </td>
                    <td>{b.backupType}</td>
                    <td>
                      <AdminStatusBadge tone="ok" label={b.status} />
                    </td>
                    <td>{b.sizeSummary}</td>
                    <td>{b.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="adm-note" style={{ marginTop: '0.7rem' }}>
            Restore operations require Step-Up Authentication, a pre-restore backup, and explicit
            Owner confirmation.
          </p>
        </AdminGlassPanel>
      )}

      {activeModule === 'role_permission_management' && (
        <div className="adm-grid-2">
          <AdminGlassPanel title="Role Hierarchy (Seeded + Planned)">
            <div className="adm-list">
              {ADMIN_ROLES.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  className={`adm-role-btn ${
                    selectedRole.id === role.id ? 'adm-role-btn--active' : ''
                  }`}
                  onClick={() => setSelectedRoleId(role.id)}
                >
                  <div>
                    <strong>{role.name}</strong>
                    <p className="adm-list-row__sub">{role.summary}</p>
                  </div>
                  <AdminStatusBadge tone="info" label={role.tier} />
                </button>
              ))}
            </div>
          </AdminGlassPanel>

          <AdminGlassPanel
            title={`Permissions: ${selectedRole.name}`}
            badge={selectedRole.stepUpRequired ? 'STEP-UP ENABLED' : 'STANDARD'}
          >
            <div className="adm-perm-grid">
              {selectedRole.permissions.map((perm) => (
                <span key={perm} className="adm-perm-chip">
                  {perm}
                </span>
              ))}
            </div>
          </AdminGlassPanel>
        </div>
      )}

      {activeModule === 'admin_profile' && (
        <div className="adm-grid-2">
          <AdminGlassPanel title="Operator Identity (UI Preview)" badge="UNAUTHENTICATED PREVIEW">
            <div className="adm-list">
              <div className="adm-list-row">
                <span>Display Name</span>
                <strong>ReviewHub Operator (Demo)</strong>
              </div>
              <div className="adm-list-row">
                <span>Role Scope</span>
                <AdminStatusBadge tone="warn" label="PREVIEW SHELL ONLY" />
              </div>
              <div className="adm-list-row">
                <span>Layout Density (Local)</span>
                <div className="adm-tabs">
                  <button
                    type="button"
                    className={`adm-tab ${densityMode === 'comfortable' ? 'adm-tab--active' : ''}`}
                    onClick={() => setDensityMode('comfortable')}
                  >
                    Comfortable
                  </button>
                  <button
                    type="button"
                    className={`adm-tab ${densityMode === 'compact' ? 'adm-tab--active' : ''}`}
                    onClick={() => setDensityMode('compact')}
                  >
                    Compact
                  </button>
                </div>
              </div>
            </div>
          </AdminGlassPanel>

          <AdminGlassPanel title="Personal Session Controls">
            <p className="adm-note">
              Real session revocation, active device listing, and password re-verification connect
              with backend authentication in Phase 2/3.
            </p>
          </AdminGlassPanel>
        </div>
      )}

      {activeModule === 'email_domain_management' && (
        <AdminGlassPanel title="Allowed Email Domains & Disposable Policy (Demo)">
          <div className="adm-toolbar">
            <input
              type="search"
              className="adm-input"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filter email domains..."
              aria-label="Filter email domains"
            />
            <div className="adm-tabs">
              {(['All', 'Allowed', 'Blocked'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`adm-tab ${domainFilter === tab ? 'adm-tab--active' : ''}`}
                  onClick={() => setDomainFilter(tab)}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Domain</th>
                  <th>Policy</th>
                  <th>State</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {filteredDomains.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.domain}</strong>
                    </td>
                    <td>
                      <AdminStatusBadge
                        tone={d.policy === 'Allowed' ? 'ok' : 'danger'}
                        label={d.policy}
                      />
                    </td>
                    <td>{d.active ? 'Active' : 'Blocked'}</td>
                    <td>{d.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </AdminGlassPanel>
      )}
    </>
  );
}
