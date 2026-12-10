import test from 'node:test';
import assert from 'node:assert/strict';
import type { Coordinates, OSRMRouteResponse } from '../osrm.ts';
import { matchRoadAwareJourneys } from '../roadAwareMatcher.ts';
import { expandedRouteCandidateBounds } from '../routeCandidateBounds.ts';

const nagole = { latitude: 17.3775, longitude: 78.5601 };
const uppal = { latitude: 17.4025, longitude: 78.5612 };
const boduppal = { latitude: 17.414, longitude: 78.583 };
const ghatkesar = { latitude: 17.451, longitude: 78.6843 };
const gachibowli = { latitude: 17.4436, longitude: 78.3519 };
const hitec = { latitude: 17.4696, longitude: 78.3851 };

function meters(a: Coordinates, b: Coordinates): number {
  const rad = (n: number) => n * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const roadProvider = async (points: Coordinates[]): Promise<OSRMRouteResponse> => {
  // The mock road for Nagole to Ghatkesar follows Uppal, matching the MVP fixture.
  let roadPoints = points;
  if (points.length === 2 && points[0].latitude === nagole.latitude && points[1].latitude === ghatkesar.latitude) {
    roadPoints = [nagole, uppal, boduppal, ghatkesar];
  } else if (points.length === 2 && points[0].latitude === uppal.latitude && points[1].latitude === ghatkesar.latitude) {
    roadPoints = [uppal, boduppal, ghatkesar];
  }
  const distance = roadPoints.slice(1).reduce((sum, point, i) => sum + meters(roadPoints[i], point), 0) * 1.05;
  return {
    distance,
    duration: distance / 10,
    source: 'road',
    geometry: { type: 'LineString', coordinates: roadPoints.map(({ latitude, longitude }) => [longitude, latitude]) },
  };
};

test('matches two different users travelling compatible routes toward Ghatkesar', async () => {
  const match = await matchRoadAwareJourneys(
    { id: 'user-a', pickup: nagole, drop: ghatkesar },
    { id: 'user-b', pickup: uppal, drop: ghatkesar },
    roadProvider,
  );
  assert.equal(match.status, 'PARTIAL_MATCH');
  assert.equal(match.algorithmVersion, 'road-aware-v2');
  assert.equal(match.compatibility.sameTravelDirection, true);
  assert.equal(match.detour.selectedStopOrder, 'A_DRIVES_B');
  assert.equal(match.eligibility.pickupConnected, false);
  assert.equal(match.eligibility.destinationServed, true);
  assert.ok(match.eligibility.partialSharedDistanceKm >= 1);

  const fullMatch = await matchRoadAwareJourneys(
    { id: 'user-c', pickup: uppal, drop: ghatkesar },
    { id: 'user-d', pickup: uppal, drop: ghatkesar },
    roadProvider,
  );
  assert.equal(fullMatch.status, 'FULL_MATCH');
});

test('expanded route bounds retrieve the Uppal/Boduppal pickups and both accounts match in either search direction', async () => {
  const route = await roadProvider([uppal, ghatkesar]);
  const bounds = expandedRouteCandidateBounds(route.geometry, 5000);
  const insideBounds = (point: Coordinates) => point.latitude >= bounds.minLatitude && point.latitude <= bounds.maxLatitude &&
    point.longitude >= bounds.minLongitude && point.longitude <= bounds.maxLongitude;
  assert.equal(insideBounds(uppal), true);
  assert.equal(insideBounds(boduppal), true);
  assert.equal(insideBounds(gachibowli), false);

  const uppalSearch = await matchRoadAwareJourneys(
    { id: 'account-uppal', pickup: uppal, drop: ghatkesar },
    { id: 'account-boduppal', pickup: boduppal, drop: ghatkesar },
    roadProvider,
  );
  assert.equal(uppalSearch.status, 'PARTIAL_MATCH');
  assert.equal(uppalSearch.detour.selectedStopOrder, 'A_DRIVES_B');

  const boduppalSearch = await matchRoadAwareJourneys(
    { id: 'account-boduppal', pickup: boduppal, drop: ghatkesar },
    { id: 'account-uppal', pickup: uppal, drop: ghatkesar },
    roadProvider,
  );
  assert.equal(boduppalSearch.status, 'PARTIAL_MATCH');
});

test('rejects reverse direction and unrelated routes', async () => {
  const reverse = await matchRoadAwareJourneys(
    { id: 'user-a', pickup: nagole, drop: ghatkesar },
    { id: 'user-reverse', pickup: ghatkesar, drop: nagole },
    roadProvider,
  );
  assert.equal(reverse.status, 'NO_MATCH');
  assert.equal(reverse.compatibility.sameTravelDirection, false);

  const unrelated = await matchRoadAwareJourneys(
    { id: 'user-a', pickup: nagole, drop: ghatkesar },
    { id: 'user-c', pickup: gachibowli, drop: hitec },
    roadProvider,
  );
  assert.equal(unrelated.status, 'NO_MATCH');
  assert.ok(unrelated.compatibility.mutualOverlapRatio < 0.25);
});

test('rejects missing coordinates before route lookup', async () => {
  let calls = 0;
  await assert.rejects(() => matchRoadAwareJourneys(
    { id: 'user-a', pickup: { latitude: Number.NaN, longitude: 78.5 }, drop: ghatkesar },
    { id: 'user-b', pickup: uppal, drop: ghatkesar },
    async (points) => { calls++; return roadProvider(points); },
  ), /valid numeric latitude\/longitude/);
  assert.equal(calls, 0);
});

test('does not match from fallback geometry and surfaces road-provider failures', async () => {
  await assert.rejects(() => matchRoadAwareJourneys(
    { id: 'user-a', pickup: nagole, drop: ghatkesar },
    { id: 'user-b', pickup: uppal, drop: ghatkesar },
    async (points) => ({ ...(await roadProvider(points)), source: 'fallback' }),
  ), /A road route is required/);

  await assert.rejects(() => matchRoadAwareJourneys(
    { id: 'user-a', pickup: nagole, drop: ghatkesar },
    { id: 'user-b', pickup: uppal, drop: ghatkesar },
    async (points) => {
      if (points.length > 2) throw new Error('provider down');
      return roadProvider(points);
    },
  ), /could not calculate a road route/);
});
