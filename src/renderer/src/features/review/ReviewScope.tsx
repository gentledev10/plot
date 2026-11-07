import type { PullRequestRef } from '@shared/github';
import { pullRequestKey } from '@shared/pull-request-ref';
import type { ReviewUnit } from '@shared/review-unit';
import { useT } from '../language/LanguageProvider';
import { useReviewReading } from './ReviewReadingProvider';
import styles from './ReviewScope.module.css';

export function ReviewScope({
  target,
  head,
  units,
  remaining = [],
}: {
  target: PullRequestRef;
  head: string;
  units: readonly ReviewUnit[];
  remaining?: readonly string[];
}) {
  const t = useT();
  const reading = useReviewReading();
  const key = pullRequestKey(target);
  const focus =
    reading.focus?.target === key && reading.focus.head === head ? reading.focus : undefined;
  const unit =
    focus?.mode === 'unit' ? units.find((entry) => entry.id === focus.unitId) : undefined;
  const selected = unit
    ? `unit:${unit.id}`
    : focus?.mode === 'remaining' && remaining.length
      ? 'remaining'
      : 'all';
  function select(mode: 'all' | 'unit' | 'remaining', unit?: ReviewUnit) {
    reading.select({
      target: key,
      head,
      mode,
      unitId: unit?.id,
      paths:
        unit?.files.map((file) => file.path) ?? (mode === 'remaining' ? [...remaining] : undefined),
    });
  }
  return (
    <nav className={styles.scope} aria-label={t('Reading scope')}>
      <button
        type="button"
        aria-label={t('View all')}
        aria-pressed={selected === 'all'}
        onClick={() => select('all')}
      >
        <span>{t('View all')}</span>
        <small>{t('All files and review steps')}</small>
      </button>
      {units.map((entry, index) => (
        <button
          key={entry.id}
          type="button"
          aria-label={`${index + 1}. ${entry.title}`}
          aria-pressed={selected === `unit:${entry.id}`}
          onClick={() => select('unit', entry)}
        >
          <span>
            {index + 1}. {entry.title}
          </span>
          <small>{entry.summary}</small>
        </button>
      ))}
      {remaining.length > 0 && (
        <button
          type="button"
          aria-label={t('Other changed files ({count})', { count: remaining.length })}
          aria-pressed={selected === 'remaining'}
          onClick={() => select('remaining')}
        >
          <span>{t('Other changed files ({count})', { count: remaining.length })}</span>
          <small>{t('Changed files not assigned to a reading unit.')}</small>
        </button>
      )}
    </nav>
  );
}
