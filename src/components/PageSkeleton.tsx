export function PageSkeleton({
  variant = 'dashboard',
  label = '正在加载…',
}: {
  variant?: 'dashboard' | 'exams' | 'detail' | 'trash'
  label?: string
}) {
  return (
    <div className={`page page-skeleton page-skeleton--${variant}`} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
      <div className="skeleton-header">
        <div className="skeleton-line skeleton-line--xs" />
        <div className="skeleton-line skeleton-line--lg" />
        <div className="skeleton-line skeleton-line--md" />
      </div>

      {variant === 'dashboard' && (
        <>
          <div className="skeleton-strip">
            <div className="skeleton-card" />
            <div className="skeleton-card" />
            <div className="skeleton-card" />
            <div className="skeleton-card" />
          </div>
          <div className="skeleton-workspace">
            <div className="skeleton-chart" />
            <div className="skeleton-list">
              <div className="skeleton-row" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
              <div className="skeleton-row" />
            </div>
          </div>
        </>
      )}

      {variant === 'exams' && (
        <>
          <div className="skeleton-filters">
            <div className="skeleton-pill" />
            <div className="skeleton-pill" />
          </div>
          <div className="skeleton-list">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        </>
      )}

      {(variant === 'detail' || variant === 'trash') && (
        <>
          <div className="skeleton-strip">
            <div className="skeleton-card" />
            <div className="skeleton-card" />
            <div className="skeleton-card" />
          </div>
          <div className="skeleton-list">
            <div className="skeleton-row" />
            <div className="skeleton-row" />
            <div className="skeleton-row" />
          </div>
        </>
      )}
    </div>
  )
}
