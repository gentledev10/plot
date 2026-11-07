import type { ReviewMap } from '@shared/review';
import { shippingSimulation } from '@shared/simulation.fixture';
import { describe, expect, it } from 'vitest';
import { verifyLocations } from './review-locations';
import { parseReviewMap } from './review-schema';

const review: ReviewMap = {
  summary: 's',
  changes: [{ title: 'c', before: 'b', after: 'a', location: { path: 'src/a.ts', line: 3 } }],
  flows: [
    {
      title: 'f',
      before: [{ from: 'x', to: 'y', label: 'old' }],
      after: [{ from: 'x', to: 'y', label: 'new', location: { path: 'src/a.ts', line: 10 } }],
    },
  ],
  architecture: {
    nodes: [{ id: 'n', label: 'N', status: 'changed', location: { path: 'src/gone.ts', line: 1 } }],
    edges: [],
  },
  impacts: [{ area: 'i', detail: 'd', location: { path: 'src/a.ts', line: 4 } }],
  readingOrder: [],
};

const lines = (path: string) => (path === 'src/a.ts' ? 5 : undefined);

describe('verifyLocations', () => {
  it('does not reinterpret a normalized baseline citation as another rename during cache reuse', () => {
    const files = [
      {
        path: 'middle.ts',
        previousPath: 'old.ts',
        status: 'renamed' as const,
        kind: 'file' as const,
        oldBlob: 'old',
        newBlob: 'middle',
        additions: 1,
        deletions: 1,
      },
      {
        path: 'new.ts',
        previousPath: 'middle.ts',
        status: 'renamed' as const,
        kind: 'file' as const,
        oldBlob: 'middle',
        newBlob: 'new',
        additions: 1,
        deletions: 1,
      },
    ];
    const source = {
      ...review,
      changes: [
        {
          title: 'Moved',
          before: 'Old',
          after: 'New',
          beforeLocation: { path: 'old.ts', line: 1, endLine: 2 },
        },
      ],
    };
    const first = verifyLocations(source, () => 10, { files, beforeLineCount: () => 10 });
    const reopened = verifyLocations(parseReviewMap(first), () => 10, {
      files,
      beforeLineCount: () => 10,
    });
    expect(reopened.changes[0]?.beforeLocation).toMatchObject({
      path: 'middle.ts',
      verified: true,
    });
  });
  it('resolves a renamed baseline even when its former path is newly added', () => {
    const files = [
      {
        path: 'old.ts',
        status: 'added' as const,
        kind: 'file' as const,
        oldBlob: null,
        newBlob: 'added',
        additions: 1,
        deletions: 0,
      },
      {
        path: 'new.ts',
        previousPath: 'old.ts',
        status: 'renamed' as const,
        kind: 'file' as const,
        oldBlob: 'old',
        newBlob: 'new',
        additions: 1,
        deletions: 1,
      },
    ];
    const result = verifyLocations(
      {
        ...review,
        changes: [
          {
            title: 'Renamed',
            before: 'Old',
            after: 'New',
            beforeLocation: { path: 'old.ts', line: 1, endLine: 2 },
          },
        ],
      },
      () => 10,
      { files, beforeLineCount: (path) => (path === 'new.ts' ? 2 : undefined) },
    );
    expect(result.changes[0]?.beforeLocation).toMatchObject({
      path: 'new.ts',
      side: 'original',
      verified: true,
    });
  });
  it('opens deleted reading-order entries on the original side', () => {
    const result = verifyLocations(
      { ...review, readingOrder: [{ path: 'deleted.ts', reason: 'Removal' }] },
      () => undefined,
      {
        changedPaths: new Set(['deleted.ts']),
        files: [
          {
            path: 'deleted.ts',
            status: 'deleted',
            kind: 'file',
            oldBlob: 'old',
            newBlob: null,
            additions: 0,
            deletions: 2,
          },
        ],
      },
    );
    expect(result.readingOrder[0]?.side).toBe('original');
  });
  it('drops nonexistent baseline ranges while retaining deletion-only ranges', () => {
    const unit = {
      id: 'delete',
      title: 'Delete',
      summary: 'Removal',
      rationale: '',
      rationaleEvidence: 'code' as const,
      changeTitles: [],
      visualTitles: [],
      simulationIds: [],
      reviewPointTitles: [],
      files: [
        {
          path: 'deleted.ts',
          role: 'implementation' as const,
          reason: '',
          ranges: [{ startLine: 1, endLine: 2 }],
          beforeRanges: [
            { startLine: 1, endLine: 2 },
            { startLine: 3, endLine: 99 },
          ],
        },
      ],
    };
    const result = verifyLocations({ ...review, units: [unit] }, () => undefined, {
      beforeLineCount: () => 3,
    });
    expect(result.units?.[0]?.files[0]?.ranges).toEqual([]);
    expect(result.units?.[0]?.files[0]?.beforeRanges).toEqual([{ startLine: 1, endLine: 2 }]);
    expect(verifyLocations(result, () => 4).units?.[0]?.files[0]?.beforeRanges).toEqual([]);
  });
  it('verifies ranges on their own snapshot and resolves renamed baseline paths', () => {
    const files = [
      {
        path: 'new.ts',
        previousPath: 'old.ts',
        status: 'renamed' as const,
        kind: 'file' as const,
        oldBlob: 'old',
        newBlob: 'new',
        additions: 1,
        deletions: 1,
      },
    ];
    const result = verifyLocations(
      {
        ...review,
        changes: [
          {
            title: 'Rename',
            before: 'Old',
            after: 'New',
            beforeLocation: {
              path: 'old.ts',
              line: 2,
              endLine: 4,
              side: 'original',
              verified: true,
            },
            afterLocation: {
              path: 'new.ts',
              line: 2,
              endLine: 6,
              side: 'modified',
              verified: true,
            },
          },
        ],
      },
      () => 5,
      { files, beforeLineCount: () => 4 },
    );
    expect(result.changes[0]?.beforeLocation).toEqual({
      path: 'new.ts',
      sourcePath: 'old.ts',
      line: 2,
      endLine: 4,
      side: 'original',
      verified: true,
    });
    expect(result.changes[0]?.afterLocation?.verified).toBe(false);
    expect(verifyLocations(result, () => 99).changes[0]?.beforeLocation?.verified).toBe(false);
  });
  it('filters reading order to actual changed paths, including deleted paths', () => {
    const result = verifyLocations(
      {
        ...review,
        readingOrder: [
          { path: 'src/a.ts', reason: 'Changed' },
          { path: 'invented.ts', reason: 'Invented' },
          { path: 'deleted.ts', reason: 'Removed' },
        ],
      },
      lines,
      { changedPaths: new Set(['src/a.ts', 'deleted.ts']) },
    );
    expect(result.readingOrder.map((step) => step.path)).toEqual(['src/a.ts', 'deleted.ts']);
  });
  it('checks current simulation nodes and removes old-code navigation', () => {
    const result = verifyLocations({ ...review, simulations: [shippingSimulation()] }, () => 2);
    expect(result.simulations?.[0]?.before.nodes[0]).not.toHaveProperty('location');
    expect(result.simulations?.[0]?.after.nodes[0]?.location?.verified).toBe(false);
  });
  it('verifies only the current side of a visual comparison', () => {
    const graph = {
      nodes: [
        {
          id: 'n',
          label: 'Service',
          status: 'changed' as const,
          location: { path: 'src/a.ts', line: 3 },
        },
      ],
      edges: [],
    };
    const checked = verifyLocations(
      {
        ...review,
        visuals: [
          {
            kind: 'components',
            title: 'Architecture',
            takeaway: 'New boundary.',
            scope: '',
            before: graph,
            after: graph,
          },
        ],
      },
      lines,
    );
    expect(checked.visuals?.[0]?.before?.nodes[0]).not.toHaveProperty('location');
    expect(checked.visuals?.[0]?.after?.nodes[0]?.location?.verified).toBe(true);
  });
  it('marks locations that point at real lines', () => {
    const verified = verifyLocations(review, lines);
    expect(verified.changes[0]?.location?.verified).toBe(true);
    expect(verified.impacts[0]?.location?.verified).toBe(true);
  });

  it('flags lines past the end of the file and files that do not exist', () => {
    const verified = verifyLocations(review, lines);
    expect(verified.flows[0]?.after[0]?.location?.verified).toBe(false);
    expect(verified.architecture.nodes[0]?.location?.verified).toBe(false);
  });

  it('leaves items without a location alone', () => {
    expect(verifyLocations(review, lines).flows[0]?.before[0]).toEqual({
      from: 'x',
      to: 'y',
      label: 'old',
    });
  });
});
