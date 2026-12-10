import {
  chicagoTodayIso,
  clampDateRangeToRelease,
  clearedDateRange,
  dateRangeIsActive,
  dateRangeLabel,
  normalizeDateRange,
  ytdDateRange,
  type DateRangeFilter,
} from '../../../app/src/numbers/lib/date-range';

type Props = {
  value: DateRangeFilter;
  onChange: (next: DateRangeFilter) => void;
  /** When set (delayed report access), end cannot pass this Friday. */
  releaseThrough?: string | null;
  /** Extra controls rendered on the right (e.g. sync). */
  trailing?: React.ReactNode;
  className?: string;
};

export function DateRangeFilterBar({
  value,
  onChange,
  releaseThrough = null,
  trailing,
  className,
}: Props) {
  const today = chicagoTodayIso();
  const maxEnd = releaseThrough && releaseThrough < today ? releaseThrough : undefined;
  const active = dateRangeIsActive(value);

  function emit(next: DateRangeFilter) {
    onChange(clampDateRangeToRelease(normalizeDateRange(next), releaseThrough));
  }

  return (
    <div className={['date-filter-bar', 'print-hide', className].filter(Boolean).join(' ')}>
      <span className="date-filter-label">From</span>
      <input
        aria-label="Start date"
        className="date-filter-input"
        type="date"
        value={value.start ?? ''}
        max={value.end ?? maxEnd}
        onChange={(event) => emit({ ...value, start: event.target.value || null })}
      />
      <span className="date-filter-label">To</span>
      <input
        aria-label="End date"
        className="date-filter-input"
        type="date"
        value={value.end ?? ''}
        min={value.start ?? undefined}
        max={maxEnd}
        onChange={(event) => emit({ ...value, end: event.target.value || null })}
      />
      <button
        className="btn btn-ghost btn-sm"
        type="button"
        onClick={() => emit(clampDateRangeToRelease(ytdDateRange(maxEnd ?? today), releaseThrough))}
      >
        YTD
      </button>
      <button
        className="btn btn-ghost btn-sm"
        type="button"
        disabled={!active}
        onClick={() => emit(clearedDateRange())}
      >
        Reset
      </button>
      {active ? <span className="date-filter-label">{dateRangeLabel(value)}</span> : null}
      {trailing}
    </div>
  );
}
