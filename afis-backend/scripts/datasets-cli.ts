/**
 * Dataset registry commands. Run through the local launcher, which connects to the local replica
 * set only and never reads .env:
 *
 *   node scripts/dev-local.js --datasets status
 *   node scripts/dev-local.js --datasets import [<dataset id>|all]
 *   node scripts/dev-local.js --datasets publish <dataset id>|all [--reviewed]
 *   node scripts/dev-local.js --datasets verify-api <dataset id>      (needs DATA_GOV_IN_API_KEY in the shell)
 *   node scripts/dev-local.js --datasets rollback <dataset id> --confirm
 *
 * LOCAL_DB_NAME selects the database (default afis_local).
 */
import { importAll, importDataset, listDatasets, publishAllValid, publishDataset, PublishRefused, rollbackDataset, runCrossChecks, scanDataDir, ensureRegistry, ImportResult } from '../src/services/datasets/importer';
import { findDataset } from '../src/services/datasets/registry';
import { verifyDatasetAgainstApi } from '../src/services/datasets/dataGovApi';

const line = (s = '') => console.log(s);

function printImport(r: ImportResult) {
  const c = r.counts;
  line(`- ${r.datasetId}: ${r.status}${r.validation ? ` (validation: ${r.validation})` : ''}`);
  if (c) line(`    rows read ${c.rowsRead}, records ${c.recordsParsed}, inserted ${c.inserted}, updated ${c.updated}, unchanged ${c.unchanged}, duplicate keys ${c.duplicateKeys}`);
  r.errors.forEach((x) => line(`    error: ${x}`));
  r.warnings.forEach((x) => line(`    warning: ${x}`));
}

async function status() {
  await ensureRegistry();
  const scan = scanDataDir();
  line(`Data folder: ${scan.dir} (${scan.files.length} files)`);
  for (const [name, copies] of Object.entries(scan.duplicates)) line(`  duplicate copies of ${name}: ${copies.join(', ')}`);
  if (scan.unregistered.length) line(`  not registered (not imported): ${scan.unregistered.join(', ')}`);
  line();
  for (const { meta, state } of await listDatasets()) {
    const v = state?.validation;
    line(`${meta.id} [${meta.kind}, ${meta.classification}]`);
    line(`    ${meta.title}`);
    line(`    status: ${state?.status || 'not registered'}; validation: ${v?.status || 'not-validated'}; access: ${meta.access.status}`);
    if (state?.lastImport) line(`    last import: ${state.lastImport.rows} records at ${new Date(state.lastImport.at).toISOString()}`);
    (v?.crossChecks || []).forEach((c) => line(`    cross-check with ${c.with} (${c.result}): ${c.detail}`));
  }
}

export async function runDatasetsCli(args: string[]): Promise<number> {
  const [command, target, ...flags] = args;
  try {
    switch (command) {
      case 'status':
        await status();
        return 0;
      case 'import': {
        const results = !target || target === 'all'
          ? await importAll({ trigger: 'cli' })
          : [await importDataset(target, { trigger: 'cli' })];
        if (target && target !== 'all') await runCrossChecks();
        results.forEach(printImport);
        return results.some((r) => r.status === 'unusable') ? 2 : 0;
      }
      case 'publish': {
        const by = `cli:${process.env.USERNAME || process.env.USER || 'local'}`;
        if (!target) { line('publish needs a dataset id or "all".'); return 1; }
        if (target === 'all') {
          const r = await publishAllValid(by);
          r.published.forEach((id) => line(`- published ${id}`));
          r.skipped.forEach((s) => line(`- not published ${s.id}: ${s.reason}`));
          return 0;
        }
        const r = await publishDataset(target, { by, reviewed: flags.includes('--reviewed') });
        line(`Published ${target}: ${r.published} rows moved from staged to published.`);
        return 0;
      }
      case 'verify-api': {
        if (!target || !findDataset(target)) { line('verify-api needs a registered dataset id.'); return 1; }
        const r = await verifyDatasetAgainstApi(target);
        line(`${target}: ${r.result}. ${r.detail}`);
        return r.result === 'match' ? 0 : 2;
      }
      case 'rollback': {
        if (!target) { line('rollback needs a dataset id.'); return 1; }
        if (!flags.includes('--confirm')) {
          line(`This removes every row of ${target} from historical_freight_stats (nothing else). Re-run with --confirm.`);
          return 1;
        }
        const r = await rollbackDataset(target);
        line(`Rolled back ${target}: ${r.removed} rows removed from historical_freight_stats.`);
        return 0;
      }
      default:
        line('Commands: status | import [id|all] | publish <id|all> [--reviewed] | verify-api <id> | rollback <id> --confirm');
        return 1;
    }
  } catch (e: any) {
    if (e instanceof PublishRefused) { line(`Not published: ${e.message}`); return 2; }
    throw e;
  }
}
