import type { LocalCompare, LocalRepository, LocalTarget } from '@shared/local';
import { GitBranch, HardDrive } from 'lucide-react';
import { useId } from 'react';
import { StatusMessage } from '../../components/StatusMessage';
import { useLocalDiff } from '../diff/queries';
import { useT } from '../language/LanguageProvider';
import styles from './LocalHeader.module.css';
import { useLocalHistory } from './queries';

interface LocalHeaderProps {
  repository?: LocalRepository;
  target: LocalTarget;
  onTargetChange(target: LocalTarget): void;
}
const COMPARES: readonly { id: LocalCompare; label: string }[] = [
  { id: 'uncommitted', label: 'Uncommitted only' },
  { id: 'commits', label: 'Selected commits' },
];
export function LocalHeader({ repository, target, onTargetChange }: LocalHeaderProps) {
  const t = useT();
  const diff = useLocalDiff(target);
  const history = useLocalHistory(target.repositoryId, target.headRef);
  const groupName = useId();
  const branches = history.data?.branches ?? [];
  const missing = history.data
    ? (target.commits ?? []).filter(
        (sha) => !history.data.commits.some((commit) => commit.sha === sha),
      )
    : [];
  function change(values: Partial<LocalTarget>) {
    onTargetChange({ ...target, ...values });
  }
  return (
    <header className={styles.header}>
      <div className={styles.meta}>
        <span className={styles.badge}>
          <HardDrive size={12} />
          {t(' Local')}
        </span>
        <span className={styles.path} title={repository?.path}>
          {repository?.path}
        </span>
      </div>
      <h1 className={styles.title}>{repository?.name ?? t('Local repository')}</h1>
      <div className={styles.details}>
        {diff.data && (
          <span className={styles.branch}>
            <GitBranch size={13} />
            {diff.data.branch ?? t('Detached HEAD')}
          </span>
        )}
        {diff.data && target.compare === 'uncommitted' && (
          <span>
            {diff.data.base
              ? t('Compared with the last commit, {commit}.', {
                  commit: diff.data.base.commit.slice(0, 7),
                })
              : t('No commits yet, so every file is new.')}
          </span>
        )}
        <fieldset className={styles.compare}>
          <legend className={styles.hidden}>{t('Changes to show')}</legend>
          {COMPARES.map((option) => (
            <label key={option.id} className={styles.option}>
              <input
                type="radio"
                name={groupName}
                checked={target.compare === option.id}
                onChange={() =>
                  onTargetChange({ repositoryId: target.repositoryId, compare: option.id })
                }
              />
              {t(option.label)}
            </label>
          ))}
        </fieldset>
      </div>
      {target.compare !== 'uncommitted' && history.isPending && (
        <p role="status">{t('Loading local history…')}</p>
      )}
      {target.compare !== 'uncommitted' && history.isError && (
        <StatusMessage
          title={t('Could not load local history')}
          tone="error"
          onRetry={() => void history.refetch()}
        >
          {history.error.message}
        </StatusMessage>
      )}
      {target.compare === 'commits' && (
        <>
          <div className={styles.selectors}>
            <label>
              {t('Commit history branch')}
              <select
                aria-label={t('Commit history branch')}
                value={target.headRef ?? ''}
                disabled={!history.data}
                onChange={(event) =>
                  change({ headRef: event.target.value || undefined, commits: [] })
                }
              >
                <option value="">{t('Current checkout')}</option>
                {branches.map((branch) => (
                  <option key={branch.name} value={branch.name}>
                    {branch.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className={styles.history}>
            <legend>{t('Select commits')}</legend>
            {history.isSuccess && history.data.commits.length === 0 && (
              <p>{t('No commits on this branch.')}</p>
            )}
            {(history.data?.commits ?? []).map((commit) => (
              <label key={commit.sha} className={styles.commit}>
                <input
                  type="checkbox"
                  checked={target.commits?.includes(commit.sha) ?? false}
                  onChange={(event) =>
                    change({
                      commits: event.target.checked
                        ? [...(target.commits ?? []), commit.sha]
                        : target.commits?.filter((sha) => sha !== commit.sha),
                    })
                  }
                />
                <span>
                  <strong>{commit.subject}</strong> <code>{commit.sha.slice(0, 7)}</code>
                  <small>
                    {commit.author} · {commit.date}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
          {missing.length > 0 && (
            <fieldset className={styles.history}>
              <legend>{t('Selected commits outside the loaded history')}</legend>
              {missing.map((sha) => (
                <label key={sha} className={styles.commit}>
                  <input
                    type="checkbox"
                    checked
                    onChange={() =>
                      change({ commits: target.commits?.filter((commit) => commit !== sha) })
                    }
                  />
                  <code>{sha}</code>
                </label>
              ))}
            </fieldset>
          )}
          {history.data?.hasMore && <p>{t('Showing the latest 100 commits.')}</p>}
        </>
      )}
    </header>
  );
}
