// CLI: node src/metrics-cli.js [--write]
// Runs the benchmark on the configured context adapter (local by default)
// and prints the markdown table; --write also saves results/metrics.{json,md}.

import { writeFile, mkdir } from 'node:fs/promises';
import { createContextAdapter } from './context/meko-adapter.js';
import { runBenchmark, metricsMarkdown } from './metrics.js';

const context = await createContextAdapter();
const metrics = await runBenchmark(context);
const md = metricsMarkdown(metrics);
console.log(md);

if (process.argv.includes('--write')) {
  await mkdir(new URL('../results/', import.meta.url), { recursive: true });
  await writeFile(new URL('../results/metrics.json', import.meta.url), JSON.stringify(metrics, null, 2));
  await writeFile(new URL('../results/metrics.md', import.meta.url), md);
  console.log('Wrote results/metrics.json and results/metrics.md');
  // Persist the report as a datapack artifact too (artifact_put in Meko).
  const art = await context.artifactPut({ filename: 'fixonce-metrics.md', content: md });
  console.log(`Artifact stored: ${art.content_hash}`);
}
