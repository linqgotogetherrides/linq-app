export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface RouteGeometry {
  type: 'LineString';
  coordinates: [number, number][]; // [lon, lat] format GeoJSON
}

export type OSRMRouteSource = 'road' | 'fallback';

export interface OSRMRouteResponse {
  distance: number; // in meters
  duration: number; // in seconds
  geometry: RouteGeometry;
  source: OSRMRouteSource;
}

function validateRoute(points: Coordinates[]): void {
  if (points.length < 2 || points.some((point) =>
    !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
    Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180
  )) throw new Error('A road route requires at least two valid coordinates');
}

/** Fetches an actual OSRM road route through an ordered list of stops. */
export async function fetchOSRMRouteThrough(points: Coordinates[]): Promise<OSRMRouteResponse> {
  validateRoute(points);
  const cacheKey = points.map((point) => `${point.latitude.toFixed(4)},${point.longitude.toFixed(4)}`).join(';');
  const cached = routeCache.get(cacheKey);
  if (cached?.source === 'road') return cached;

  const coordinates = points.map((point) => `${point.longitude},${point.latitude}`).join(';');
  const url = `https://router.project-osrm.org/route/v1/driving/${coordinates}?overview=full&geometries=geojson&steps=false`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`OSRM API error: ${response.status}`);
    const data = await response.json();
    const route = data?.code === 'Ok' && data.routes?.[0];
    if (!route || !Number.isFinite(route.distance) || !Number.isFinite(route.duration) ||
      route.geometry?.type !== 'LineString' || !Array.isArray(route.geometry.coordinates) || route.geometry.coordinates.length < 2) {
      throw new Error('OSRM did not return valid road route geometry');
    }
    const result: OSRMRouteResponse = {
      distance: route.distance,
      duration: route.duration,
      geometry: route.geometry,
      source: 'road',
    };
    routeCache.set(cacheKey, result);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

// In-memory cache for OSRM routes to avoid repeated network calls
const routeCache = new Map<string, OSRMRouteResponse>();

/**
 * Generates a lightweight fallback for legacy matching callers when OSRM is unavailable.
 * UI map consumers must check `source === 'road'` before drawing this geometry.
 */
function generateFallbackRoute(origin: Coordinates, destination: Coordinates): OSRMRouteResponse {
  const steps = 25;
  const coords: [number, number][] = [];
  const dx = destination.longitude - origin.longitude;
  const dy = destination.latitude - origin.latitude;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Add small realistic road curve/perturbation
    const curveOffset = Math.sin(t * Math.PI) * 0.003;
    const lon = origin.longitude + dx * t + (i % 2 === 0 ? curveOffset : -curveOffset * 0.5);
    const lat = origin.latitude + dy * t + Math.cos(t * Math.PI * 0.5) * 0.001;
    coords.push([lon, lat]);
  }

  // Rough distance estimation (Haversine approximation * 1.3 for road curvature)
  const dLat = (destination.latitude - origin.latitude) * (Math.PI / 180);
  const dLon = (destination.longitude - origin.longitude) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(origin.latitude * (Math.PI / 180)) *
      Math.cos(destination.latitude * (Math.PI / 180)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const directDistanceKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const roadDistanceMeters = directDistanceKm * 1.3 * 1000;

  return {
    distance: Math.round(roadDistanceMeters),
    duration: Math.round(roadDistanceMeters / 12), // ~40km/h average speed
    geometry: {
      type: 'LineString',
      coordinates: coords,
    },
    source: 'fallback',
  };
}

/**
 * Fetches actual road-following route from OSRM.
 */
export async function fetchOSRMRoute(
  origin: Coordinates,
  destination: Coordinates
): Promise<OSRMRouteResponse> {
  try {
    return await fetchOSRMRouteThrough([origin, destination]);
  } catch (err) {
    console.warn('OSRM request failed or timed out, using fallback route geometry:', err);
  }

  return generateFallbackRoute(origin, destination);
}
