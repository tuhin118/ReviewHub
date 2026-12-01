import type { ReactNode } from 'react';

interface AdminGlassPanelProps {
  title?: string;
  subtitle?: string;
  badge?: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function AdminGlassPanel({
  title,
  subtitle,
  badge,
  actions,
  children,
}: AdminGlassPanelProps) {
  return (
    <section className="adm-card">
      {(title || badge || actions) && (
        <header className="adm-card__header">
          <div className="adm-card__heading">
            {title && <h2 className="adm-card__title">{title}</h2>}
            {subtitle && <p className="adm-card__subtitle">{subtitle}</p>}
          </div>
          <div className="adm-card__tools">
            {badge && <AdminStatusBadge tone="info" label={badge} />}
            {actions}
          </div>
        </header>
      )}
      <div className="adm-card__body">{children}</div>
    </section>
  );
}

interface AdminStatTileProps {
  label: string;
  value: string | number;
  delta?: string;
  tone?: 'ok' | 'info' | 'warn' | 'danger';
  hint?: string;
}

export function AdminStatTile({
  label,
  value,
  delta,
  tone = 'ok',
  hint,
}: AdminStatTileProps) {
  return (
    <article className="adm-stat-tile">
      <div className="adm-stat-tile__top">
        <span className="adm-stat-tile__label">{label}</span>
        {delta && <AdminStatusBadge tone={tone} label={delta} />}
      </div>
      <div className="adm-stat-tile__value">{value}</div>
      {hint && <p className="adm-stat-tile__hint">{hint}</p>}
    </article>
  );
}

interface AdminStatusBadgeProps {
  tone: 'ok' | 'info' | 'warn' | 'danger';
  label: string;
}

export function AdminStatusBadge({ tone, label }: AdminStatusBadgeProps) {
  return <span className={`adm-badge adm-badge--${tone}`}>{label}</span>;
}

interface AdminSectionHeaderProps {
  moduleCode: string;
  title: string;
  description: string;
  permission: string;
}

export function AdminSectionHeader({
  moduleCode,
  title,
  description,
  permission,
}: AdminSectionHeaderProps) {
  return (
    <header className="adm-module-hero">
      <div className="adm-module-hero__meta">
        <AdminStatusBadge tone="info" label={`MODULE ${moduleCode}`} />
        <AdminStatusBadge tone="warn" label="DEMO UI PREVIEW" />
        <span className="adm-perm-tag">{permission}</span>
      </div>
      <h1 className="adm-module-hero__title">{title}</h1>
      <p className="adm-module-hero__desc">{description}</p>
    </header>
  );
}

interface AdminEmptyStateProps {
  title: string;
  message: string;
  onReset?: () => void;
}

export function AdminEmptyState({ title, message, onReset }: AdminEmptyStateProps) {
  return (
    <div className="adm-empty">
      <p className="adm-empty__title">{title}</p>
      <p className="adm-empty__desc">{message}</p>
      {onReset && (
        <button type="button" className="btn btn-secondary" onClick={onReset}>
          Reset Filters
        </button>
      )}
    </div>
  );
}
