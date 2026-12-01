import { useCallback, useEffect, useState } from "react";
import { fetchFreightHistory, fetchProviders, type FreightHistory, type NationalCoverage, type ProviderStatus } from "./api";

interface Loadable<T> { data: T | null; loading: boolean; error: string | null; reload: () => void }

function useLoad<T>(load: () => Promise<T>): Loadable<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    load()
      .then((d) => { if (!cancelled) setData(d); })
      .catch((e) => { if (!cancelled) setError(e?.response?.data?.message || e?.message || "Request failed"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload };
}

/** Published historical freight statistics (GET /api/datasets/history/freight). */
export const useFreightHistory = () => useLoad<FreightHistory>(fetchFreightHistory);

/** Provider availability and the measured national coverage (GET /api/datasets/providers). */
export const useProviders = () =>
  useLoad<{ providers: ProviderStatus[]; nationalCoverage: NationalCoverage | null; checkedAt: string }>(fetchProviders);
