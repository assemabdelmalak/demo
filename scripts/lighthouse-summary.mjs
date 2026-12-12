#!/usr/bin/env node
// Prints what decided each Lighthouse run's numbers (P3-T08): the scores (and the accessibility
// audits that failed), the metrics, the element counted
// as the largest paint with its phases, and the requests before it. The CI log is often the only
// place these can be read, since the reports themselves stay in the job's artifact.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? '.lighthouseci';
const files = readdirSync(dir).filter((name) => /^lhr-.*\.json$/.test(name));
if (files.length === 0) {
  console.log(`No Lighthouse reports in ${dir}`);
  process.exit(0);
}

const METRICS = [
  'first-contentful-paint',
  'largest-contentful-paint',
  'speed-index',
  'total-blocking-time',
  'cumulative-layout-shift',
  'interactive',
];

for (const file of files) {
  const report = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
  const { audits } = report;
  console.log(`\n== ${report.finalDisplayedUrl ?? report.finalUrl} (${file})`);
  console.log(`performance ${String(report.categories.performance?.score)}`);
  // P3-T08.b: the accessibility score fails below 0.95; name every audit that cost points.
  const accessibility = report.categories.accessibility;
  if (accessibility) {
    console.log(`accessibility ${String(accessibility.score)}`);
    for (const ref of accessibility.auditRefs ?? []) {
      const audit = audits[ref.id];
      if (ref.weight > 0 && audit && audit.score !== null && audit.score < 1) {
        console.log(`  failed: ${ref.id} (${audit.title})`);
      }
    }
  }
  for (const id of METRICS) console.log(`${id}: ${audits[id]?.displayValue ?? '-'}`);

  const element = audits['largest-contentful-paint-element']?.details?.items ?? [];
  for (const item of element) {
    for (const row of item.items ?? []) {
      if (row.node) console.log(`LCP element: ${row.node.snippet} (${row.node.selector})`);
      if (row.phase) console.log(`  ${row.phase}: ${String(Math.round(row.timing))} ms`);
    }
  }

  const requests = audits['network-requests']?.details?.items ?? [];
  const lcp = audits['largest-contentful-paint']?.numericValue ?? Infinity;
  console.log('requests (start-end ms, bytes, priority, url):');
  for (const request of requests) {
    if (request.startTime > lcp) continue;
    console.log(
      `  ${String(Math.round(request.startTime))}-${String(Math.round(request.endTime))} ` +
        `${String(request.transferSize)} ${String(request.priority)} ${request.url.slice(0, 100)}`,
    );
  }
  const scripts = audits['resource-summary']?.details?.items?.find(
    (row) => row.resourceType === 'script',
  );
  if (scripts)
    console.log(`scripts: ${String(scripts.requestCount)}, ${String(scripts.transferSize)} bytes`);
}
