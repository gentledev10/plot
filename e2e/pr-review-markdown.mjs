// Reuse the isolated native fixture for local Markdown acceptance.
process.env.PLOT_REVIEW_MARKDOWN = '1';
await import('./pr-review.mjs');
