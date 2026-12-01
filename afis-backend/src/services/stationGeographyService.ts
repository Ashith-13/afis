/**
 * Geographic layers for the Wagon Allocation map (GET /api/operations/allocation/map-layers):
 * the shared geography (geoService) plus the planning network label. Kept for the allocation page
 * and its tests; other maps use /api/geo.
 */
import { loadGeoNetwork, readNetworkSnapshot, SNAPSHOT_FILE } from './geoService';
import { loadPlanningNetwork } from './planningNetwork';

export { readNetworkSnapshot, SNAPSHOT_FILE };
export type { CoordinateSource, StationGeo, CorridorGeo } from './geoService';

export async function getStationGeography(now: Date = new Date(), snapshotFile = SNAPSHOT_FILE) {
  const network = await loadGeoNetwork(snapshotFile);
  const planning = (await loadPlanningNetwork()).summary;
  const { trackSource: _trackSource, ...sources } = network.sources;
  return {
    computedAt: now.toISOString(),
    stations: network.stations.map(({ aliases: _aliases, ...s }) => s),
    corridors: network.corridors,
    sources: { ...sources, planningNetwork: planning.label },
    recordedPositionsNote: 'Wagons are shown at the recorded station of their AFIS record, not at a live position.',
  };
}
