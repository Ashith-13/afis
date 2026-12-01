import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import API from "@/api/axiosConfig";

interface StationCoordinate {
  name: string;
  coordinates: [number, number];
}

interface RouteGeoJSON {
  type: "LineString";
  coordinates: number[][];
}

interface NetworkMapProps {
  dark?: boolean;
  className?: string;
  showLabels?: boolean;
  animated?: boolean;
  routeGeoJSON?: RouteGeoJSON;
  /** Draws a route through these stations (by name) when no routeGeoJSON is given. */
  routeStations?: string[];
  highlightedStations?: string[];
  onStationClick?: (station: string) => void;
}

const DEFAULT_STATIONS: StationCoordinate[] = [
  { name: "Delhi", coordinates: [77.2090, 28.6139] },
  { name: "Mumbai", coordinates: [72.8777, 19.0760] },
  { name: "Chennai", coordinates: [80.2707, 13.0827] },
  { name: "Kolkata", coordinates: [88.3639, 22.5726] },
  { name: "Bengaluru", coordinates: [77.5946, 12.9716] },
  { name: "Hyderabad", coordinates: [78.4867, 17.3850] },
  { name: "Ahmedabad", coordinates: [72.5714, 23.0225] },
  { name: "Pune", coordinates: [73.8567, 18.5204] },
  { name: "Jaipur", coordinates: [75.7873, 26.9124] },
  { name: "Nagpur", coordinates: [79.0882, 21.1458] },
];

export function NetworkMap({
  dark = true,
  className = "",
  showLabels = true,
  animated = true,
  routeGeoJSON: routeGeoJSONProp,
  routeStations,
  highlightedStations = [],
  onStationClick
}: NetworkMapProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const timeRef = useRef(0);
  const [stations, setStations] = useState<StationCoordinate[]>(DEFAULT_STATIONS);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  // A route given as station names is drawn through the same station coordinates as the map.
  const routeKey = routeStations?.join("|") ?? "";
  const routeGeoJSON = useMemo<RouteGeoJSON | undefined>(() => {
    if (routeGeoJSONProp || !routeKey) return routeGeoJSONProp;
    const byName = new Map(stations.map((s) => [s.name, s.coordinates]));
    const coordinates = routeKey.split("|").map((n) => byName.get(n)).filter((c): c is [number, number] => Boolean(c));
    return coordinates.length > 1 ? { type: "LineString", coordinates } : undefined;
  }, [routeGeoJSONProp, routeKey, stations]);

  // Fetch full station coordinates when authenticated
  useEffect(() => {
    const token = localStorage.getItem("afis_token");
    if (!token) {
      // Unauthenticated view (e.g. login/register pages): use default stations without protected API call
      return;
    }

    const loadStations = async () => {
      try {
        const response = await API.get("/routes/stations/coordinates");
        const coords = response.data?.data?.coordinates;
        if (coords) {
          const stationList = Object.entries(coords).map(([name, coordinates]) => ({
            name,
            coordinates: coordinates as [number, number]
          }));
          setStations(stationList);
        }
      } catch (error) {
        console.warn("Failed to load full station coordinates, using default stations:", error);
      }
    };
    loadStations();
  }, []);

  // Handle canvas resize
  const handleResize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = canvas.offsetWidth;
    const height = canvas.offsetHeight;
    setCanvasSize({ width, height });
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.scale(2, 2);
  }, []);

  useEffect(() => {
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [handleResize]);

  // Convert geo coordinates to canvas coordinates
  const geoToCanvas = useCallback((lon: number, lat: number) => {
    // India bounding box approximately: lon 68-97, lat 8-37
    const minLon = 68, maxLon = 97;
    const minLat = 8, maxLat = 37;

    const x = ((lon - minLon) / (maxLon - minLon)) * canvasSize.width;
    const y = canvasSize.height - ((lat - minLat) / (maxLat - minLat)) * canvasSize.height;

    return { x, y };
  }, [canvasSize]);

  // Draw function
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || canvasSize.width === 0 || canvasSize.height === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    timeRef.current += 0.005;
    ctx.clearRect(0, 0, canvasSize.width, canvasSize.height);

    const w = canvasSize.width;
    const h = canvasSize.height;

    // Draw route GeoJSON if provided
    if (routeGeoJSON && routeGeoJSON.coordinates.length > 1) {
      ctx.beginPath();
      routeGeoJSON.coordinates.forEach((coord, i) => {
        const { x, y } = geoToCanvas(coord[0], coord[1]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = dark ? "rgba(56, 189, 248, 0.4)" : "rgba(37, 99, 235, 0.4)";
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Animated train dot along route
      if (animated && routeGeoJSON.coordinates.length > 1) {
        const totalSegments = routeGeoJSON.coordinates.length - 1;
        const t = timeRef.current % 1;
        const segmentIndex = Math.floor(t * totalSegments);
        const segmentProgress = (t * totalSegments) % 1;

        if (segmentIndex < totalSegments) {
          const start = routeGeoJSON.coordinates[segmentIndex];
          const end = routeGeoJSON.coordinates[segmentIndex + 1];
          const startPos = geoToCanvas(start[0], start[1]);
          const endPos = geoToCanvas(end[0], end[1]);
          const dx = startPos.x + (endPos.x - startPos.x) * segmentProgress;
          const dy = startPos.y + (endPos.y - startPos.y) * segmentProgress;

          ctx.beginPath();
          ctx.arc(dx, dy, 3, 0, Math.PI * 2);
          ctx.fillStyle = dark ? "rgba(56, 189, 248, 0.9)" : "rgba(37, 99, 235, 0.9)";
          ctx.fill();
          // Glow
          ctx.beginPath();
          ctx.arc(dx, dy, 8, 0, Math.PI * 2);
          ctx.fillStyle = dark ? "rgba(56, 189, 248, 0.2)" : "rgba(37, 99, 235, 0.2)";
          ctx.fill();
        }
      }
    }

    // Draw all stations
    stations.forEach((station) => {
      const { x, y } = geoToCanvas(station.coordinates[0], station.coordinates[1]);
      const isHighlighted = highlightedStations.includes(station.name);

      // Station circle
      ctx.beginPath();
      ctx.arc(x, y, isHighlighted ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isHighlighted
        ? (dark ? "rgba(251, 191, 36, 0.8)" : "rgba(217, 119, 6, 0.8)")
        : (dark ? "rgba(56, 189, 248, 0.6)" : "rgba(37, 99, 235, 0.6)");
      ctx.fill();

      // Station center dot
      ctx.beginPath();
      ctx.arc(x, y, isHighlighted ? 3 : 2, 0, Math.PI * 2);
      ctx.fillStyle = isHighlighted
        ? (dark ? "#fbbf24" : "#d97706")
        : (dark ? "#38bdf8" : "#2563eb");
      ctx.fill();

      // Highlight ring
      if (isHighlighted) {
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, Math.PI * 2);
        ctx.strokeStyle = dark ? "rgba(251, 191, 36, 0.4)" : "rgba(217, 119, 6, 0.4)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (showLabels) {
        ctx.font = "10px Inter, system-ui";
        ctx.fillStyle = dark ? "rgba(148, 163, 184, 0.9)" : "rgba(100, 116, 139, 0.9)";
        ctx.textAlign = "center";
        ctx.fillText(station.name, x, y - 12);
      }
    });

    if (animated) {
      animRef.current = requestAnimationFrame(draw);
    }
  }, [dark, showLabels, animated, routeGeoJSON, stations, highlightedStations, canvasSize, geoToCanvas]);

  // Animation loop
  useEffect(() => {
    if (stations.length > 0) {
      draw();
    }
    return () => cancelAnimationFrame(animRef.current);
  }, [draw, stations.length]);

  // Handle click on stations
  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onStationClick || stations.length === 0) return;

    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;

    const clickX = (e.clientX - rect.left) * 2;
    const clickY = (e.clientY - rect.top) * 2;

    for (const station of stations) {
      const { x, y } = geoToCanvas(station.coordinates[0], station.coordinates[1]);
      const distance = Math.sqrt((clickX - x) ** 2 + (clickY - y) ** 2);
      if (distance < 15) {
        onStationClick(station.name);
        break;
      }
    }
  }, [stations, geoToCanvas, onStationClick]);

  return (
    <canvas
      ref={canvasRef}
      className={`w-full h-full ${className}`}
      onClick={handleClick}
      style={{ cursor: onStationClick ? "pointer" : "default" }}
    />
  );
}
