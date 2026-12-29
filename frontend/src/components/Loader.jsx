const Loader = ({ statusMessage, progress = null }) => {
  const hasProgress = typeof progress === 'number' && !Number.isNaN(progress);
  const pct = hasProgress ? Math.max(0, Math.min(100, Math.round(progress))) : 0;

  return (
    <div className="loader-container" style={{ width: '100%' }}>
      <div className="spinner animate-spin"></div>
      <h3 className="status-message">{statusMessage}</h3>
      {hasProgress && (
        <div
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          style={{
            width: '100%',
            maxWidth: '420px',
            margin: '1.1rem auto 0.85rem',
            textAlign: 'left'
          }}
        >
          <div style={{ position: 'relative', height: '26px', marginBottom: '6px' }}>
            <span
              style={{
                position: 'absolute',
                left: `${pct}%`,
                transform: `translateX(-${pct}%)`,
                transition: 'left 0.35s ease, transform 0.35s ease',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '2px 9px',
                borderRadius: '999px',
                fontSize: '0.82rem',
                fontWeight: 700,
                lineHeight: 1.3,
                color: '#ffffff',
                background: 'linear-gradient(135deg, #0284c7, #0ea5e9)',
                boxShadow: '0 2px 8px rgba(14, 165, 233, 0.35)',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              {pct}%
            </span>
          </div>
          <div
            style={{
              width: '100%',
              height: '12px',
              borderRadius: '999px',
              background: 'rgba(148, 163, 184, 0.24)',
              overflow: 'hidden',
              boxShadow: 'inset 0 1px 2px rgba(15, 23, 42, 0.14)'
            }}
          >
            <div
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: '999px',
                background: 'linear-gradient(90deg, #0284c7 0%, #0ea5e9 55%, #38bdf8 100%)',
                boxShadow: '0 0 10px rgba(14, 165, 233, 0.45)',
                transition: 'width 0.35s ease'
              }}
            />
          </div>
        </div>
      )}
      <p className="status-subtext">This might take a few moments...</p>
    </div>
  );
};

export default Loader;
