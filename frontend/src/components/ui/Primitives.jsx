export function StatusBadge({ tone = "neutral", dot = false, children }) {
  return (
    <span className={`hd-badge hd-badge--${tone}`}>
      {dot && <span className="hd-badge-dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function FeedbackBanner({ tone = "info", children }) {
  if (!children) return null;
  const resolvedTone = tone === "error" ? "danger" : tone;
  const role = resolvedTone === "danger" ? "alert" : "status";
  return (
    <p className={`hd-feedback hd-feedback--${resolvedTone}`} role={role}>
      {children}
    </p>
  );
}

export function StatCard({ label, value, caption, icon: Icon }) {
  return (
    <article className="hd-stat-card">
      <div className="hd-stat-header">
        <span className="hd-stat-label">{label}</span>
        {Icon && (
          <span className="hd-stat-icon" aria-hidden="true">
            <Icon size={17} />
          </span>
        )}
      </div>
      <strong className="hd-stat-value">{value ?? "—"}</strong>
      {caption && <span className="hd-stat-caption">{caption}</span>}
    </article>
  );
}

export function EmptyState({ children, live = false }) {
  return (
    <p className="hd-empty-state" role={live ? "status" : undefined}>
      {children}
    </p>
  );
}
