import type { Coordinates, OSRMRouteResponse, RouteGeometry } from './osrm';

type Point = { latitude: number; longitude: number };
type RouteFetcher = (points: Coordinates[]) => Promise<OSRMRouteResponse>;

export interface RoadAwareJourney {
  id?: string;
  pickup: Coordinates;
  drop: Coordinates;
}

export interface RoadAwareMatch {
  status: 'FULL_MATCH' | 'PARTIAL_MATCH' | 'NO_MATCH';
  reason: string[];
  algorithmVersion: 'road-aware-v2';
  journeyA: { roadDistanceMeters: number; roadDurationSeconds: number };
  journeyB: { roadDistanceMeters: number; roadDurationSeconds: number };
  compatibility: {
    overlapThresholdMeters: number;
    journeyASharedRatio: number;
    journeyBSharedRatio: number;
    mutualOverlapRatio: number;
    sameTravelDirection: boolean;
  };
  eligibility: {
    pickupConnected: boolean;
    destinationServed: boolean;
    partialSharedDistanceKm: number;
  };
  detour: {
    selectedStopOrder: 'A_DRIVES_B' | 'B_DRIVES_A';
    driverId: string;
    extraRoadDistanceMeters: number;
    rawExtraRoadDistanceMeters: number;
    extraDrivingTimeSeconds: number;
    rawExtraDrivingTimeSeconds: number;
    extraRoadDistancePercent: number | null;
  };
  sharedJourney: { roadDistanceMeters: number; estimatedDrivingSeconds: number; geometry: RouteGeometry };
  thresholds: {
    fullMatchMinMutualOverlap: number;
    fullMatchMaxDetourPercent: number;
    fullMatchMaxExtraSeconds: number;
    partialMatchMinMutualOverlap: number;
    partialMatchMaxDetourPercent: number;
    partialMatchMaxExtraSeconds: number;
  };
}

const rad = (n: number) => n * Math.PI / 180;

function validatePoint(point: Coordinates, label: string): Coordinates {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) ||
    Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) {
    throw new Error(`${label} must contain valid numeric latitude/longitude coordinates`);
  }
  return point;
}

function distanceMeters(a: Point, b: Point): number {
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function geometryPoints(geometry: RouteGeometry): Point[] {
  if (geometry?.type !== 'LineString' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2 ||
    geometry.coordinates.some(([lng, lat]) => !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)) {
    throw new Error('Route geometry must be a valid GeoJSON LineString with at least two coordinates');
  }
  return geometry.coordinates.map(([longitude, latitude]) => ({ latitude, longitude }));
}

function pointToSegmentMeters(point: Point, a: Point, b: Point): number {
  const scaleX = 111_320 * Math.cos(rad(point.latitude));
  const scaleY = 111_320;
  const ax = (a.longitude - point.longitude) * scaleX;
  const ay = (a.latitude - point.latitude) * scaleY;
  const bx = (b.longitude - point.longitude) * scaleX;
  const by = (b.latitude - point.latitude) * scaleY;
  const dx = bx - ax, dy = by - ay;
  const denom = dx * dx + dy * dy;
  const t = denom ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy);
}

function minDistanceToRoute(point: Point, route: Point[]): number {
  if (route.length === 1) return distanceMeters(point, route[0]);
  let best = Infinity;
  for (let i = 1; i < route.length; i++) best = Math.min(best, pointToSegmentMeters(point, route[i - 1], route[i]));
  return best;
}

function partialSharedDistanceKm(lineA: Point[], lineB: Point[]): number {
  const sharedIndices = lineA.map((point, index) => minDistanceToRoute(point, lineB) <= 1000 ? index : -1).filter((index) => index >= 0);
  if (!sharedIndices.length) return 0;
  const shared = lineA.slice(sharedIndices[0], sharedIndices[sharedIndices.length - 1] + 1);
  let meters = 0;
  for (let i = 1; i < shared.length; i++) meters += distanceMeters(shared[i - 1], shared[i]);
  return Math.round(meters / 100) / 10;
}

function resampleRoute(points: Point[], maxSamples = 120): Point[] {
  if (points.length < 2) return points;
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + distanceMeters(points[i - 1], points[i]));
  const total = cumulative[cumulative.length - 1];
  if (!total) return [points[0]];
  const count = Math.min(maxSamples, Math.max(2, Math.ceil(total / 200) + 1));
  const out: Point[] = [];
  let segment = 1;
  for (let i = 0; i < count; i++) {
    const target = total * i / (count - 1);
    while (segment < cumulative.length - 1 && cumulative[segment] < target) segment++;
    const start = points[segment - 1], end = points[segment];
    const span = cumulative[segment] - cumulative[segment - 1];
    const t = span ? (target - cumulative[segment - 1]) / span : 0;
    out.push({ latitude: start.latitude + (end.latitude - start.latitude) * t, longitude: start.longitude + (end.longitude - start.longitude) * t });
  }
  return out;
}

function routeOverlap(a: Point[], b: Point[], thresholdMeters = 250) {
  const sampledA = resampleRoute(a), sampledB = resampleRoute(b);
  const shareA = sampledA.filter((p) => minDistanceToRoute(p, b) <= thresholdMeters).length / sampledA.length;
  const shareB = sampledB.filter((p) => minDistanceToRoute(p, a) <= thresholdMeters).length / sampledB.length;
  return { shareA, shareB, mutual: Math.min(shareA, shareB), thresholdMeters };
}

function sameTravelDirection(a: Point[], b: Point[]): boolean {
  const sameCost = distanceMeters(a[0], b[0]) + distanceMeters(a[a.length - 1], b[b.length - 1]);
  const reverseCost = distanceMeters(a[0], b[b.length - 1]) + distanceMeters(a[a.length - 1], b[0]);
  return sameCost <= reverseCost;
}

/** Port of the reference MVP road-aware-v2 pair matcher; route fetching is injected for tests. */
export async function matchRoadAwareJourneys(
  journeyA: RoadAwareJourney,
  journeyB: RoadAwareJourney,
  getRoadRouteThrough: RouteFetcher,
  overlapThresholdMeters = 250,
): Promise<RoadAwareMatch> {
  if (!journeyA || !journeyB) throw new Error('journeyA and journeyB are required');
  const aPickup = validatePoint(journeyA.pickup, 'journeyA.pickup');
  const aDrop = validatePoint(journeyA.drop, 'journeyA.drop');
  const bPickup = validatePoint(journeyB.pickup, 'journeyB.pickup');
  const bDrop = validatePoint(journeyB.drop, 'journeyB.drop');
  const [routeA, routeB] = await Promise.all([
    getRoadRouteThrough([aPickup, aDrop]), getRoadRouteThrough([bPickup, bDrop]),
  ]);
  if (routeA.source !== 'road' || routeB.source !== 'road') throw new Error('A road route is required for matching');
  const pointsA = geometryPoints(routeA.geometry), pointsB = geometryPoints(routeB.geometry);
  const orders = [
    { name: 'A_DRIVES_B' as const, driverId: journeyA.id ?? 'journeyA', baseline: routeA, points: [aPickup, bPickup, bDrop, aDrop] },
    { name: 'B_DRIVES_A' as const, driverId: journeyB.id ?? 'journeyB', baseline: routeB, points: [bPickup, aPickup, aDrop, bDrop] },
  ];
  const evaluations: { order: typeof orders[number]['name']; driverId: string; route: OSRMRouteResponse; rawDistance: number; rawSeconds: number; distance: number; seconds: number; percent: number | null }[] = [];
  for (const order of orders) {
    try {
      const shared = await getRoadRouteThrough(order.points);
      if (shared.source !== 'road') continue;
      const rawDistance = Math.round(shared.distance - order.baseline.distance);
      const rawSeconds = Math.round(shared.duration - order.baseline.duration);
      evaluations.push({ order: order.name, driverId: order.driverId, route: shared, rawDistance, rawSeconds,
        distance: Math.max(0, rawDistance), seconds: Math.max(0, rawSeconds),
        percent: order.baseline.distance > 0 ? Math.max(0, (shared.distance - order.baseline.distance) / order.baseline.distance * 100) : null });
    } catch { /* The other stop order may still have a valid road route. */ }
  }
  if (!evaluations.length) throw new Error('ROUTE_UNAVAILABLE: could not calculate a road route through shared pickup/drop sequence');
  evaluations.sort((a, b) => a.distance - b.distance || a.seconds - b.seconds);
  const best = evaluations[0];
  const overlap = routeOverlap(pointsA, pointsB, overlapThresholdMeters);
  const sameDirection = sameTravelDirection(pointsA, pointsB);
  const engineFull = sameDirection && overlap.mutual >= 0.55 && best.percent !== null && best.percent <= 10 && best.seconds <= 300;
  const enginePartial = sameDirection && overlap.mutual >= 0.25 && best.percent !== null && best.percent <= 25 && best.seconds <= 900;
  // Production match-search additionally gates the engine's result on endpoint
  // connectivity and requires a 1 km shared segment for partial matches.
  const pickupConnected = minDistanceToRoute(aPickup, pointsB) <= 1000 && minDistanceToRoute(bPickup, pointsA) <= 1000;
  const destinationServed = minDistanceToRoute(aDrop, pointsB) <= 1000 && minDistanceToRoute(bDrop, pointsA) <= 1000;
  const sharedKm = partialSharedDistanceKm(pointsA, pointsB);
  const full = engineFull && pickupConnected && destinationServed;
  const partial = (engineFull || enginePartial) && (pickupConnected || destinationServed) && sharedKm >= 1;
  const status = full ? 'FULL_MATCH' : partial ? 'PARTIAL_MATCH' : 'NO_MATCH';
  const reason: string[] = [];
  if (!sameDirection) reason.push('Routes appear to travel in opposite directions');
  if (overlap.mutual < 0.25) reason.push('Insufficient shared route corridor');
  if (best.percent !== null && best.percent > 25) reason.push('Driver road-distance detour exceeds the configured limit');
  if (best.seconds > 900) reason.push('Additional driving time exceeds the configured limit');
  if (!reason.length) reason.push(full ? 'Strong route overlap with a low road detour' : 'Some route overlap; review the detour and shared journey');
  return {
    status, reason, algorithmVersion: 'road-aware-v2',
    journeyA: { roadDistanceMeters: Math.round(routeA.distance), roadDurationSeconds: Math.round(routeA.duration) },
    journeyB: { roadDistanceMeters: Math.round(routeB.distance), roadDurationSeconds: Math.round(routeB.duration) },
    compatibility: { overlapThresholdMeters, journeyASharedRatio: Number(overlap.shareA.toFixed(3)), journeyBSharedRatio: Number(overlap.shareB.toFixed(3)), mutualOverlapRatio: Number(overlap.mutual.toFixed(3)), sameTravelDirection: sameDirection },
    eligibility: { pickupConnected, destinationServed, partialSharedDistanceKm: sharedKm },
    detour: { selectedStopOrder: best.order, driverId: best.driverId, extraRoadDistanceMeters: best.distance, rawExtraRoadDistanceMeters: best.rawDistance, extraDrivingTimeSeconds: best.seconds, rawExtraDrivingTimeSeconds: best.rawSeconds, extraRoadDistancePercent: best.percent === null ? null : Number(best.percent.toFixed(2)) },
    sharedJourney: { roadDistanceMeters: Math.round(best.route.distance), estimatedDrivingSeconds: Math.round(best.route.duration), geometry: best.route.geometry },
    thresholds: { fullMatchMinMutualOverlap: 0.55, fullMatchMaxDetourPercent: 10, fullMatchMaxExtraSeconds: 300, partialMatchMinMutualOverlap: 0.25, partialMatchMaxDetourPercent: 25, partialMatchMaxExtraSeconds: 900 },
  };
}
