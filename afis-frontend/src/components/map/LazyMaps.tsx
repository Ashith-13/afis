/**
 * Lazily loaded map views: Leaflet and the map code load only on pages that show a map.
 * While a view loads, a placeholder of the same height is shown (never a schematic substitute).
 */
import { ComponentType, lazy, Suspense } from "react";

function MapLoading({ heightClass }: { heightClass: string }) {
  return <div className={`${heightClass} rounded-lg border border-border/50 bg-muted/30 animate-pulse`} role="status" aria-label="Loading map" />;
}

function lazyView<P extends object>(load: () => Promise<ComponentType<P>>, heightClass: string) {
  const View = lazy(() => load().then((C) => ({ default: C }))) as unknown as ComponentType<P>;
  return function LazyView(props: P) {
    return <Suspense fallback={<MapLoading heightClass={heightClass} />}><View {...props} /></Suspense>;
  };
}

export const LazyIndustryOverviewMap = lazyView(() => import("./views/IndustryOverviewMap").then((m) => m.IndustryOverviewMap), "h-[420px]");
export const LazyStationPickerMap = lazyView(() => import("./views/StationPickerMap").then((m) => m.StationPickerMap), "h-[360px]");
export const LazyShipmentMap = lazyView(() => import("./views/ShipmentMap").then((m) => m.ShipmentMap), "h-[480px]");
export const LazyOperationsOverviewMap = lazyView(() => import("./views/OperationsOverviewMap").then((m) => m.OperationsOverviewMap), "h-[480px]");
export const LazyRoutesMap = lazyView(() => import("./views/RoutesMap").then((m) => m.RoutesMap), "h-[480px]");
export const LazyScenarioMap = lazyView(() => import("./views/ScenarioMap").then((m) => m.ScenarioMap), "h-[430px]");
export const LazyPositioningMap = lazyView(() => import("./views/PositioningMap").then((m) => m.PositioningMap), "h-64");
export const LazyRakeFormationMap = lazyView(() => import("./views/RakeFormationMap").then((m) => m.RakeFormationMap), "h-[420px]");
export const LazyWagonStockMap = lazyView(() => import("./views/WagonStockMap").then((m) => m.WagonStockMap), "h-[520px]");
export const LazyWagonGeoMap = lazyView(() => import("@/components/operations/allocation/WagonGeoMap").then((m) => m.WagonGeoMap), "h-[520px]");
