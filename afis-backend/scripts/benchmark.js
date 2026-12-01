/**
 * AFIS reproducible micro-benchmark.
 *
 * Measures the actual compiled routing/simulation code
 * (dist/services/*.js) with no DB/Redis/HTTP dependency.
 *
 * Run with: node scripts/benchmark.js
 */
const path = require('path');
const os = require('os');

const routeSvc = require(path.join(__dirname, '..', 'dist', 'services', 'routeOptimizationService.js'));
const twinSvc = require(path.join(__dirname, '..', 'dist', 'services', 'digitalTwinService.js'));
const { REAL_STATION_DISTANCES } = require(path.join(__dirname, '..', 'dist', 'services', 'realRailwayData.js'));

function stats(samplesMs) {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const n = sorted.length;
  const mean = sorted.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const variance = sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  const p95 = sorted[Math.min(n - 1, Math.floor(0.95 * n))];
  const max = sorted[n - 1];
  const min = sorted[0];
  return { n, mean, median, std, p95, max, min };
}

function fmt(s, unit = 'ms') {
  return `mean=${s.mean.toFixed(4)}${unit} median=${s.median.toFixed(4)}${unit} std=${s.std.toFixed(4)}${unit} p95=${s.p95.toFixed(4)}${unit} max=${s.max.toFixed(4)}${unit} min=${s.min.toFixed(4)}${unit} n=${s.n}`;
}

const nodes = Object.keys(REAL_STATION_DISTANCES);
console.log(`Routing graph nodes (from REAL_STATION_DISTANCES): ${nodes.length}`);
console.log(nodes.join(', '));

// ---- Build ordered pairs ----
const pairs = [];
for (const a of nodes) {
  for (const b of nodes) {
    if (a !== b) pairs.push([a, b]);
  }
}
console.log(`\nOrdered distinct pairs: ${pairs.length} (expected ${nodes.length}*(${nodes.length}-1)=${nodes.length * (nodes.length - 1)})`);

// ---- Dijkstra over every ordered pair ----
let reachable = 0;
let unreachable = [];
const dijkstraSamples = [];

for (const [s, d] of pairs) {
  const t0 = process.hrtime.bigint();
  const result = routeSvc.dijkstra(s, d);
  const t1 = process.hrtime.bigint();
  const ms = Number(t1 - t0) / 1e6;
  dijkstraSamples.push(ms);
  if (result.found) reachable++;
  else unreachable.push([s, d]);
}

console.log(`\n=== DIJKSTRA (all ${pairs.length} ordered pairs) ===`);
console.log(`Reachable: ${reachable}/${pairs.length}`);
if (unreachable.length) {
  console.log('Unreachable pairs:', JSON.stringify(unreachable));
}
console.log(fmt(stats(dijkstraSamples)));

// ---- Yen K=3 for Mumbai -> Delhi, 100 calls ----
async function runYenBenchmark() {
  const yenSamples = [];
  let lastResult = null;
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    const result = await routeSvc.getKShortestPaths('Mumbai', 'Delhi', 3);
    const t1 = process.hrtime.bigint();
    yenSamples.push(Number(t1 - t0) / 1e6);
    lastResult = result;
  }
  console.log(`\n=== YEN K=3 (Mumbai -> Delhi, 100 calls) ===`);
  console.log(fmt(stats(yenSamples)));
  console.log('Routes returned (count):', lastResult.length);
  for (const r of lastResult) {
    console.log(`  ${r.path.map(p => p.station).join(' -> ')} : ${r.totalDistance} km`);
  }

  // ---- Digital twin, 100 calls, 3 wagons, using the Mumbai-Delhi Dijkstra path ----
  const dRes = routeSvc.dijkstra('Mumbai', 'Delhi');
  const twinSamples = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    twinSvc.runSimulation('Mumbai', 'Delhi', 3, 1.0, undefined, dRes.totalDistance, dRes.path);
    const t1 = process.hrtime.bigint();
    twinSamples.push(Number(t1 - t0) / 1e6);
  }
  console.log(`\n=== DIGITAL TWIN SIMULATION (Mumbai -> Delhi, 100 calls, 3 wagons) ===`);
  console.log(fmt(stats(twinSamples)));

  console.log(`\n=== ENVIRONMENT ===`);
  console.log(`Node.js: ${process.version}`);
  console.log(`Platform: ${os.platform()} ${os.release()} (${os.arch()})`);
  console.log(`CPUs: ${os.cpus().length}x ${os.cpus()[0]?.model || 'unknown'}`);
  console.log(`Total memory: ${(os.totalmem() / 1e9).toFixed(1)} GB`);
}

runYenBenchmark();
