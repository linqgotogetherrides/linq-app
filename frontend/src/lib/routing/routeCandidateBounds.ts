import type { RouteGeometry } from './osrm';

export interface RouteCandidateBounds {
  minLatitude: number;
  maxLatitude: number;
  minLongitude: number;
  maxLongitude: number;
}

/** Expand the road-route bounding box by the candidate pickup search radius. */
export function expandedRouteCandidateBounds(
  route: RouteGeometry,
  radiusMeters: number,
): RouteCandidateBounds {
  if (!route || route.type !== 'LineString' || !Array.isArray(route.coordinates) || route.coordinates.length < 2) {
    throw new Error('A valid road route is required to retrieve route candidates');
  }
  if (!Number.isFinite(radiusMeters) || radiusMeters < 0) {
    throw new Error('Candidate search radius must be a non-negative number');
  }

  const points = route.coordinates;
  if (points.some(([longitude, latitude]) => !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180)) {
    throw new Error('Road route contains invalid coordinates');
  }

  let minLatitude = 90, maxLatitude = -90, minLongitude = 180, maxLongitude = -180;
  for (const [longitude, latitude] of points) {
    minLatitude = Math.min(minLatitude, latitude);
    maxLatitude = Math.max(maxLatitude, latitude);
    minLongitude = Math.min(minLongitude, longitude);
    maxLongitude = Math.max(maxLongitude, longitude);
  }
  const latitudePadding = radiusMeters / 111_000;
  const centerLatitude = (minLatitude + maxLatitude) / 2;
  const longitudePadding = radiusMeters /
    (111_000 * Math.max(0.1, Math.cos(centerLatitude * Math.PI / 180)));

  return {
    minLatitude: Math.max(-90, minLatitude - latitudePadding),
    maxLatitude: Math.min(90, maxLatitude + latitudePadding),
    minLongitude: Math.max(-180, minLongitude - longitudePadding),
    maxLongitude: Math.min(180, maxLongitude + longitudePadding),
  };
}
