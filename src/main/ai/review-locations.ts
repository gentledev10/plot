import type { ChangedFile } from '@shared/diff';
import type { CodeLocation, ReviewMap } from '@shared/review';

export type LineCounter = (path: string) => number | undefined;

export function verifyLocations(
  review: ReviewMap,
  lineCount: LineCounter,
  options: {
    changedPaths?: ReadonlySet<string>;
    files?: readonly ChangedFile[];
    beforeLineCount?: LineCounter;
  } = {},
): ReviewMap {
  const checkRange = (location: CodeLocation | undefined, side: 'original' | 'modified') => {
    if (!location) return undefined;
    const file =
      side === 'original'
        ? location.sourcePath
          ? options.files?.find(
              (file) =>
                file.oldBlob &&
                file.path === location.path &&
                (file.previousPath ?? file.path) === location.sourcePath,
            )
          : (options.files?.find((file) => file.oldBlob && file.previousPath === location.path) ??
            options.files?.find((file) => file.oldBlob && file.path === location.path))
        : options.files?.find((file) => file.path === location.path);
    const path = file?.path ?? location.path;
    const lines = side === 'original' ? options.beforeLineCount?.(path) : lineCount(path);
    const exists =
      !options.files ||
      Boolean(file && (side === 'original' ? file.oldBlob : file.status !== 'deleted'));
    const end = location.endLine ?? location.line;
    const verified =
      exists &&
      lines !== undefined &&
      Number.isInteger(location.line) &&
      location.line >= 1 &&
      Number.isInteger(end) &&
      end >= location.line &&
      end <= lines;
    return {
      ...location,
      path,
      ...(side === 'original' && file?.previousPath ? { sourcePath: file.previousPath } : {}),
      side,
      verified,
    };
  };
  const check = <T extends { location?: CodeLocation }>(item: T): T => {
    if (!item.location) {
      return item;
    }
    const lines = lineCount(item.location.path);
    const verified = lines !== undefined && item.location.line <= lines;
    return { ...item, location: { ...item.location, verified } };
  };
  return {
    ...review,
    readingOrder: review.readingOrder
      .filter((step) => options.changedPaths?.has(step.path) ?? lineCount(step.path) !== undefined)
      .map(({ side: _, ...step }) =>
        options.files?.some((file) => file.path === step.path && file.status === 'deleted')
          ? { ...step, side: 'original' as const }
          : step,
      ),
    changes: review.changes.map((change) => ({
      ...check(change),
      ...(change.beforeLocation
        ? { beforeLocation: checkRange(change.beforeLocation, 'original') }
        : {}),
      ...(change.afterLocation
        ? { afterLocation: checkRange(change.afterLocation, 'modified') }
        : {}),
    })),
    ...(review.units
      ? {
          units: review.units.map((unit) => ({
            ...unit,
            files: unit.files.map((file) => ({
              ...file,
              ranges: file.ranges.filter(
                (range) =>
                  range.startLine >= 1 &&
                  range.endLine >= range.startLine &&
                  range.endLine <= (lineCount(file.path) ?? 0),
              ),
              beforeRanges: file.beforeRanges.filter(
                (range) =>
                  range.startLine >= 1 &&
                  range.endLine >= range.startLine &&
                  range.endLine <= (options.beforeLineCount?.(file.path) ?? 0),
              ),
            })),
          })),
        }
      : {}),
    ...(review.simulations
      ? {
          simulations: review.simulations.map((simulation) => ({
            ...simulation,
            before: {
              ...simulation.before,
              nodes: simulation.before.nodes.map(({ location: _, ...node }) => node),
            },
            after: { ...simulation.after, nodes: simulation.after.nodes.map(check) },
          })),
        }
      : {}),
    flows: review.flows.map((flow) => ({ ...flow, after: flow.after.map(check) })),
    architecture: { ...review.architecture, nodes: review.architecture.nodes.map(check) },
    ...(review.visuals
      ? {
          visuals: review.visuals.map((visual) => ({
            ...visual,
            ...(visual.before
              ? {
                  before: {
                    ...visual.before,
                    nodes: visual.before.nodes.map(({ location: _, ...node }) => node),
                  },
                }
              : {}),
            ...(visual.after
              ? { after: { ...visual.after, nodes: visual.after.nodes.map(check) } }
              : {}),
          })),
        }
      : {}),
    impacts: review.impacts.map(check),
    ...(review.reviewPoints ? { reviewPoints: review.reviewPoints.map(check) } : {}),
    ...(review.customSections
      ? {
          customSections: review.customSections.map((section) => ({
            ...section,
            items: section.items.map(check),
            ...(section.diagram
              ? { diagram: { ...section.diagram, nodes: section.diagram.nodes.map(check) } }
              : {}),
          })),
        }
      : {}),
  };
}
