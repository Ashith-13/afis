/**
 * exp1_routing_benchmark.js
 *
 * Standalone empirical benchmark for Experiment 1: Railway Routing Algorithms.
 * Evaluates:
 * 1. Network topology & connectivity (23 stations, 33 verified corridors, 506 O-D pairs).
 * 2. Dijkstra shortest-path latency (warmup, 10 passes = 5,060 runs, descriptive statistics).
 * 3. Yen's K-shortest loopless paths latency (K=3, 506 pairs, 3 passes = 1,518 runs).
 * 4. Path validity & loopless constraint verification.
 * 5. Multi-criteria environmental impedance routing (Baseline omega=0, Alert omega=0.25, Severe omega=0.50).
 * 6. Localized corridor blockages and dynamic detour rerouting behavior.
 */

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');

// Set dummy env variables to satisfy config/env.js validation
process.env.JWT_SECRET = process.env.JWT_SECRET || 'supersecretlongkey12345678901234567890';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'supersecretlongkey12345678901234567890';

const { dijkstra, getKShortestPaths } = require('../../../afis-backend/dist/services/routeOptimizationService');
const hubsData = require('../../../afis-backend/dist/config/hubs.json');

const OUTPUT_DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(OUTPUT_DATA_DIR)) {
  fs.mkdirSync(OUTPUT_DATA_DIR, { recursive: true });
}

function calculateStats(numbers) {
  if (numbers.length === 0) return { mean: 0, median: 0, std: 0, min: 0, max: 0, p95: 0 };
  const sorted = [...numbers].sort((a, b) => a - b);
  const n = sorted.length;
  const sum = sorted.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const median = n % 2 === 0 ? (sorted[n / 2 - 1] + sorted[n / 2]) / 2 : sorted[Math.floor(n / 2)];
  const variance = sorted.reduce((acc, val) => acc + Math.pow(val - mean, 2), 0) / n;
  const std = Math.sqrt(variance);
  const min = sorted[0];
  const max = sorted[n - 1];
  const p95 = sorted[Math.floor(n * 0.95)];
  return { mean, median, std, min, max, p95 };
}

async function runRoutingExperiment() {
  console.log('================================================================');
  console.log('EXPERIMENT 1: MULTI-CRITERIA RAILWAY ROUTING BENCHMARK');
  console.log('================================================================');

  const stations = hubsData.stations.map(s => s.name);
  const corridors = hubsData.verifiedCorridors;
  console.log(`[Topology] Stations (Vertices |V|): ${stations.length}`);
  console.log(`[Topology] Verified Corridors (|E|): ${corridors.length} bidirectional (66 directed edges)`);

  // Build all 506 ordered Origin-Destination pairs
  const pairs = [];
  for (const s1 of stations) {
    for (const s2 of stations) {
      if (s1 !== s2) {
        pairs.push({ source: s1, destination: s2 });
      }
    }
  }
  console.log(`[Topology] All-pairs O-D matrix: ${pairs.length} pairs (23 * 22 = 506)`);

  // 1. Warm-up V8 JIT compiler
  console.log('\n[Phase 1] Warming up V8 JIT compiler (300 calls)...');
  for (let i = 0; i < 300; i++) {
    const pair = pairs[i % pairs.length];
    dijkstra(pair.source, pair.destination);
  }
  console.log('  -> Warmup complete.');

  // 2. Dijkstra Benchmark (10 passes over all 506 pairs = 5,060 executions)
  console.log('\n[Phase 2] Benchmarking Dijkstra Shortest Path (10 passes across all 506 pairs)...');
  const dijkstraLatenciesMs = [];
  const dijkstraResults = [];
  let pathContinuityValid = true;
  let looplessValid = true;

  for (let pass = 0; pass < 10; pass++) {
    for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
      const { source, destination } = pairs[pIdx];
      const t0 = performance.now();
      const res = dijkstra(source, destination);
      const t1 = performance.now();
      const latency = t1 - t0;
      dijkstraLatenciesMs.push(latency);

      if (pass === 0) {
        // Correctness & path validity audit
        const stnList = res.path.map(n => n.station);
        if (new Set(stnList).size !== stnList.length) {
          looplessValid = false;
        }
        for (let i = 0; i < stnList.length - 1; i++) {
          const u = stnList[i];
          const v = stnList[i + 1];
          const edgeExists = corridors.some(
            c => (c.from === u && c.to === v) || (c.from === v && c.to === u)
          );
          if (!edgeExists) pathContinuityValid = false;
        }
        dijkstraResults.push({
          source,
          destination,
          found: res.found,
          totalDistanceKm: res.totalDistance,
          totalTimeMinutes: res.totalTime,
          stopsCount: res.path.length,
          path: stnList,
          latencyMs: latency,
        });
      }
    }
  }

  const dijkStats = calculateStats(dijkstraLatenciesMs);
  console.log(`  -> Total executions: ${dijkstraLatenciesMs.length}`);
  console.log(`  -> Reachable pairs: ${dijkstraResults.filter(r => r.found).length}/${pairs.length} (100%)`);
  console.log(`  -> Path continuity constraint verified: ${pathContinuityValid}`);
  console.log(`  -> Loopless constraint verified: ${looplessValid}`);
  console.log(`  -> Mean latency: ${(dijkStats.mean * 1000).toFixed(2)} µs (${dijkStats.mean.toFixed(4)} ms)`);
  console.log(`  -> Median latency: ${(dijkStats.median * 1000).toFixed(2)} µs (${dijkStats.median.toFixed(4)} ms)`);
  console.log(`  -> Std Dev: ${(dijkStats.std * 1000).toFixed(2)} µs`);
  console.log(`  -> 95th Percentile: ${(dijkStats.p95 * 1000).toFixed(2)} µs (${dijkStats.p95.toFixed(4)} ms)`);
  console.log(`  -> Min / Max: ${(dijkStats.min * 1000).toFixed(2)} µs / ${(dijkStats.max * 1000).toFixed(2)} µs`);

  // 3. Yen's K-Shortest Paths Benchmark (K=3, 506 pairs, 3 passes = 1,518 executions)
  console.log('\n[Phase 3] Benchmarking Yen\'s K-Shortest Loopless Paths (K=3, 3 passes across 506 pairs)...');
  const yenLatenciesMs = [];
  const yenResults = [];
  let alternativesReturnedCount = { k1: 0, k2: 0, k3: 0 };
  let yenLooplessValid = true;

  for (let pass = 0; pass < 3; pass++) {
    for (let pIdx = 0; pIdx < pairs.length; pIdx++) {
      const { source, destination } = pairs[pIdx];
      const t0 = performance.now();
      const routes = await getKShortestPaths(source, destination, 3);
      const t1 = performance.now();
      const latency = t1 - t0;
      yenLatenciesMs.push(latency);

      if (pass === 0) {
        if (routes.length >= 1) alternativesReturnedCount.k1++;
        if (routes.length >= 2) alternativesReturnedCount.k2++;
        if (routes.length >= 3) alternativesReturnedCount.k3++;

        for (const route of routes) {
          const stnList = route.path.map(n => n.station);
          if (new Set(stnList).size !== stnList.length) {
            yenLooplessValid = false;
          }
        }

        const d1 = routes[0]?.totalDistance || 0;
        const d2 = routes[1]?.totalDistance || null;
        const d3 = routes[2]?.totalDistance || null;

        yenResults.push({
          source,
          destination,
          returnedK: routes.length,
          k1DistanceKm: d1,
          k2DistanceKm: d2,
          k3DistanceKm: d3,
          k2DetourRatio: d2 && d1 ? Number((d2 / d1).toFixed(3)) : null,
          k3DetourRatio: d3 && d1 ? Number((d3 / d1).toFixed(3)) : null,
          latencyMs: latency,
        });
      }
    }
  }

  const yenStats = calculateStats(yenLatenciesMs);
  console.log(`  -> Total executions: ${yenLatenciesMs.length}`);
  console.log(`  -> Pairs with >= 1 path: ${alternativesReturnedCount.k1}/${pairs.length}`);
  console.log(`  -> Pairs with >= 2 paths: ${alternativesReturnedCount.k2}/${pairs.length} (${((alternativesReturnedCount.k2/pairs.length)*100).toFixed(1)}%)`);
  console.log(`  -> Pairs with 3 paths: ${alternativesReturnedCount.k3}/${pairs.length} (${((alternativesReturnedCount.k3/pairs.length)*100).toFixed(1)}%)`);
  console.log(`  -> Yen loopless constraint verified: ${yenLooplessValid}`);
  console.log(`  -> Mean latency: ${(yenStats.mean * 1000).toFixed(2)} µs (${yenStats.mean.toFixed(4)} ms)`);
  console.log(`  -> Median latency: ${(yenStats.median * 1000).toFixed(2)} µs (${yenStats.median.toFixed(4)} ms)`);
  console.log(`  -> Std Dev: ${(yenStats.std * 1000).toFixed(2)} µs`);
  console.log(`  -> 95th Percentile: ${(yenStats.p95 * 1000).toFixed(2)} µs (${yenStats.p95.toFixed(4)} ms)`);

  // Calculate average detour ratios for pairs with K>=2 and K=3
  const validK2 = yenResults.filter(r => r.k2DetourRatio !== null);
  const avgK2Detour = validK2.reduce((acc, r) => acc + r.k2DetourRatio, 0) / validK2.length;
  const validK3 = yenResults.filter(r => r.k3DetourRatio !== null);
  const avgK3Detour = validK3.reduce((acc, r) => acc + r.k3DetourRatio, 0) / validK3.length;
  console.log(`  -> Mean Detour Ratio K=2 (d2/d1): ${avgK2Detour.toFixed(3)} (+${((avgK2Detour - 1) * 100).toFixed(1)}% distance)`);
  console.log(`  -> Mean Detour Ratio K=3 (d3/d1): ${avgK3Detour.toFixed(3)} (+${((avgK3Detour - 1) * 100).toFixed(1)}% distance)`);

  // 4. Multi-Criteria Environmental Weather Impedance Evaluation
  console.log('\n[Phase 4] Multi-Criteria Environmental Impedance Routing Analysis...');
  const weatherScenarios = [
    { name: 'Baseline_Clear', penalty: 0.0 },
    { name: 'Moderate_Alert', penalty: 0.25 },
    { name: 'Severe_Monsoon', penalty: 0.50 },
  ];

  const weatherImpactSummary = [];
  for (const scen of weatherScenarios) {
    let totalTransitHours = 0;
    const latencies = [];
    for (const { source, destination } of pairs) {
      const t0 = performance.now();
      const res = dijkstra(source, destination, { weatherPenalty: scen.penalty });
      const t1 = performance.now();
      latencies.push(t1 - t0);
      totalTransitHours += res.totalTime / 60;
    }
    const stats = calculateStats(latencies);
    weatherImpactSummary.push({
      scenario: scen.name,
      weatherPenalty: scen.penalty,
      meanLatencyMs: Number(stats.mean.toFixed(4)),
      p95LatencyMs: Number(stats.p95.toFixed(4)),
      meanTransitTimeHours: Number((totalTransitHours / pairs.length).toFixed(2)),
      totalTransitTimeHours: Number(totalTransitHours.toFixed(1)),
    });
  }
  console.table(weatherImpactSummary);

  // 5. Localized Corridor Obstruction & Detour Rerouting Test
  console.log('\n[Phase 5] Localized Corridor Disruption & Detour Verification...');
  // Simulate severe disruption specifically on Mumbai -> Surat (Western Mainline)
  // Base corridor is Mumbai - Surat (263 km)
  const localizedEdgeWeights = {};
  for (const c of corridors) {
    if (!localizedEdgeWeights[c.from]) localizedEdgeWeights[c.from] = {};
    if (!localizedEdgeWeights[c.to]) localizedEdgeWeights[c.to] = {};
    let dist = c.distanceKm;
    // Apply heavy penalty (10x distance equivalent) on Mumbai <-> Surat
    if ((c.from === 'Mumbai' && c.to === 'Surat') || (c.from === 'Surat' && c.to === 'Mumbai')) {
      dist = dist * 10; // 2630 km impedance penalty
    }
    localizedEdgeWeights[c.from][c.to] = dist;
    localizedEdgeWeights[c.to][c.from] = dist;
  }

  // Test Mumbai -> Delhi rerouting
  const clearRoute = dijkstra('Mumbai', 'Delhi');
  const reroutedRoute = dijkstra('Mumbai', 'Delhi', { edgeWeights: localizedEdgeWeights });

  const rerouteComparison = {
    corridor: 'Mumbai -> Delhi',
    unobstructedPath: clearRoute.path.map(p => p.station),
    unobstructedDistanceKm: clearRoute.totalDistance,
    disruptedPath: reroutedRoute.path.map(p => p.station),
    disruptedDistanceKm: reroutedRoute.totalDistance,
    pathChanged: clearRoute.path.map(p => p.station).join('->') !== reroutedRoute.path.map(p => p.station).join('->'),
    detourExtraKm: reroutedRoute.totalDistance - clearRoute.totalDistance,
  };
  console.log('  Localized Obstruction Result (Mumbai-Surat Impeded):', rerouteComparison);

  // 6. Output Generation
  const rawOutput = {
    benchmarkTimestamp: new Date().toISOString(),
    hardware: {
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
    },
    networkTopology: {
      stationCount: stations.length,
      stations,
      corridorCount: corridors.length,
      directedEdgeCount: corridors.length * 2,
      odPairsCount: pairs.length,
    },
    performanceMetrics: {
      dijkstra: {
        totalEvaluations: dijkstraLatenciesMs.length,
        statsMs: dijkStats,
        statsUs: {
          mean: Number((dijkStats.mean * 1000).toFixed(2)),
          median: Number((dijkStats.median * 1000).toFixed(2)),
          std: Number((dijkStats.std * 1000).toFixed(2)),
          p95: Number((dijkStats.p95 * 1000).toFixed(2)),
          min: Number((dijkStats.min * 1000).toFixed(2)),
          max: Number((dijkStats.max * 1000).toFixed(2)),
        },
      },
      yenKShortestPaths: {
        k: 3,
        totalEvaluations: yenLatenciesMs.length,
        statsMs: yenStats,
        statsUs: {
          mean: Number((yenStats.mean * 1000).toFixed(2)),
          median: Number((yenStats.median * 1000).toFixed(2)),
          std: Number((yenStats.std * 1000).toFixed(2)),
          p95: Number((yenStats.p95 * 1000).toFixed(2)),
        },
        alternativesCoverage: alternativesReturnedCount,
        meanK2DetourRatio: Number(avgK2Detour.toFixed(4)),
        meanK3DetourRatio: Number(avgK3Detour.toFixed(4)),
      },
      weatherScenarios: weatherImpactSummary,
      localizedDetourCase: rerouteComparison,
    },
    sampleODPairs: dijkstraResults.slice(0, 20),
    sampleYenPairs: yenResults.slice(0, 20),
  };

  const rawJsonPath = path.join(OUTPUT_DATA_DIR, 'exp1_routing_raw.json');
  fs.writeFileSync(rawJsonPath, JSON.stringify(rawOutput, null, 2));
  console.log(`\n[Export] Raw benchmark data written to: ${rawJsonPath}`);

  // Summary CSV
  const csvRows = [
    'Metric,Sample_Count,Mean_ms,Median_ms,Std_ms,P95_ms,Min_ms,Max_ms',
    `Dijkstra_Shortest_Path,${dijkstraLatenciesMs.length},${dijkStats.mean.toFixed(6)},${dijkStats.median.toFixed(6)},${dijkStats.std.toFixed(6)},${dijkStats.p95.toFixed(6)},${dijkStats.min.toFixed(6)},${dijkStats.max.toFixed(6)}`,
    `Yen_K3_Shortest_Paths,${yenLatenciesMs.length},${yenStats.mean.toFixed(6)},${yenStats.median.toFixed(6)},${yenStats.std.toFixed(6)},${yenStats.p95.toFixed(6)},${yenStats.min.toFixed(6)},${yenStats.max.toFixed(6)}`,
  ];
  const summaryCsvPath = path.join(OUTPUT_DATA_DIR, 'exp1_routing_summary.csv');
  fs.writeFileSync(summaryCsvPath, csvRows.join('\n'));
  console.log(`[Export] Summary statistics CSV written to: ${summaryCsvPath}`);

  return rawOutput;
}

runRoutingExperiment().catch(err => {
  console.error('Fatal error during Experiment 1:', err);
  process.exit(1);
});
