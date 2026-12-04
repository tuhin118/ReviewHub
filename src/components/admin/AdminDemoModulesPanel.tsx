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
