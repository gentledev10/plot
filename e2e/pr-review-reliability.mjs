// Reuse the isolated native fixture and exercise process-lifetime reliability.
process.env.PLOT_REVIEW_RELIABILITY = '1';
await import('./pr-review.mjs');
