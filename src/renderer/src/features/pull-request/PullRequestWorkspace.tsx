import type { PullRequestRef } from '@shared/github';
import { pullRequestKey } from '@shared/pull-request-ref';
import { reviewUnitCoverage } from '@shared/review-unit';
import { useQueryClient } from '@tanstack/react-query';
import { DiffWorkspace, type WorkspaceSelection } from '../diff/DiffWorkspace';
import { usePullRequestDiff } from '../diff/queries';
import { useReviewStatus } from '../review/queries';
import { useReviewPlan } from '../review/ReviewPlanProvider';
import { useReviewReading } from '../review/ReviewReadingProvider';
import { PullRequestHeader } from './PullRequestHeader';
import { pullRequestKeys } from './queries';

interface PullRequestWorkspaceProps extends WorkspaceSelection {
  target: PullRequestRef;
  reviewVisible?: boolean;
}

export function PullRequestWorkspace({
  target,
  reviewVisible = true,
  ...selection
}: PullRequestWorkspaceProps) {
  const queryClient = useQueryClient();
  const status = useReviewStatus(target);
  const diff = usePullRequestDiff(target);
  const { plan } = useReviewPlan();
  const { focus, select, ask } = useReviewReading();
  const key = pullRequestKey(target);
  const done = status.data?.state === 'done' ? status.data : undefined;
  const matchesRevision =
    !!done &&
    !!diff.data &&
    done.head === diff.data.head &&
    (!done.mergeBase || done.mergeBase === diff.data.mergeBase);
  const units =
    matchesRevision && plan.steps.some((step) => step.kind === 'changes' && step.visible)
      ? (done?.review.units ?? [])
      : [];
  const active =
    units.length && focus?.target === key && focus.head === done?.head ? focus : undefined;
  const coverage = reviewUnitCoverage(units, diff.data?.files.map((file) => file.path) ?? []);
  const unit =
    active?.mode === 'unit' ? units.find((unit) => unit.id === active.unitId) : undefined;
  const remaining = active?.mode === 'remaining' && coverage.remaining.length > 0;
  const pendingScope = focus?.target === key && focus.head === done?.head && focus.mode !== 'all';
  const unavailableScope = pendingScope && !unit && !remaining;
  const focusedFiles =
    unit?.files ??
    (remaining
      ? coverage.remaining.map((path) => ({
          path,
          role: 'other' as const,
          reason: '',
          ranges: [],
          beforeRanges: [],
        }))
      : undefined);
  const exit = () =>
    select({ target: key, head: diff.data?.head ?? done?.head ?? '', mode: 'all' });
  return (
    <DiffWorkspace
      target={{ kind: 'pull-request', ref: target }}
      header={<PullRequestHeader target={target} />}
      scopeTitle={unit?.title}
      showScopeExit={!reviewVisible}
      onExitScope={unit || remaining ? exit : undefined}
      focusFiles={focusedFiles}
      scopeKey={`${diff.data?.mergeBase}:${diff.data?.head}:${unit ? `unit:${unit.id}` : remaining ? 'remaining' : 'all'}`}
      onAskCode={
        diff.data && !remaining && !unavailableScope && (!done || matchesRevision)
          ? (selection) => ask({ target: key, head: diff.data.head, unitId: unit?.id, selection })
          : undefined
      }
      onRefresh={() => {
        void queryClient.invalidateQueries({ queryKey: pullRequestKeys.detail(target) });
      }}
      {...selection}
    />
  );
}
