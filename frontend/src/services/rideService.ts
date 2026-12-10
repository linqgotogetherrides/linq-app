import { supabase } from '@/src/lib/supabase';
import { ensureUserProfile } from '@/src/services/userProfile';
import { formatTravelDate, toIsoDate } from '@/src/lib/rideSchedule';
import { fetchOSRMRoute, fetchOSRMRouteThrough, Coordinates, OSRMRouteResponse } from '@/src/lib/routing/osrm';
import { haversineDistanceKm } from '@/src/lib/routing/routeGeometry';
import { matchRoadAwareJourneys } from '@/src/lib/routing/roadAwareMatcher';
import { expandedRouteCandidateBounds } from '@/src/lib/routing/routeCandidateBounds';
import { LocationCoordinates } from '@/src/services/locationService';
import { Ride, RideHistoryEntry, RideStatus, RideType, User, VehicleKind } from '@/src/types';

type DbRow = Record<string, unknown>;

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const createdRides: Ride[] = [];

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizePhone(value: unknown): string | undefined {
  const phone = asString(value).replace(/\D/g, '');
  if (!phone) return undefined;
  return phone.length > 10 ? phone.slice(-10) : phone;
}

function normalizeAvatar(value: unknown): string | undefined {
  const url = asString(value).trim();
  if (!url || url.includes('pravatar.cc')) return undefined;
  return url;
}

function asObject(value: unknown): DbRow | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) return asObject(value[0]);
  return value as DbRow;
}

export function mapUserRow(row: DbRow | null | undefined): User {
  const source = row ?? {};
  const gender = asString(source.gender);
  const verification = asString(source.verification_status, 'not_verified');
  return {
    id: asString(source.id),
    name: asString(source.name, 'Rider'),
    age: source.age == null ? undefined : asNumber(source.age),
    gender: gender === 'female' || gender === 'male' || gender === 'other' ? gender : undefined,
    womenOnlyMode: Boolean(source.women_only_mode),
    bio: asString(source.bio) || undefined,
    phone: normalizePhone(source.phone_number),
    email: asString(source.email) || undefined,
    avatarUrl: normalizeAvatar(source.avatar_url),
    rating: source.rating == null ? undefined : asNumber(source.rating),
    trips: source.total_trips == null ? undefined : asNumber(source.total_trips),
    co2Saved: source.co2_saved_kg == null ? undefined : asNumber(source.co2_saved_kg),
    verification:
      verification === 'verified' || verification === 'pending' ? verification : 'not_verified',
  };
}

function pointFromValue(value: unknown): { latitude: number; longitude: number } | null {
  if (typeof value === 'string') {
    const match = value.match(/POINT\s*\(([-\d.]+)\s+([-\d.]+)\)/i);
    if (!match) return null;
    const longitude = Number(match[1]);
    const latitude = Number(match[2]);
    return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
  }

  const point = asObject(value);
  const coordinates = point?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const longitude = Number(coordinates[0]);
  const latitude = Number(coordinates[1]);
  return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null;
}

/**
 * Turns a raw PostgREST failure into something a rider can act on. Without this
 * the UI only ever showed the HTTP status.
 */
function describeRideRequestError(message: string, code?: string): string {
  const text = (message || '').toLowerCase();
  if (text.includes('foreign key') || code === '23503') {
    return 'Your rider profile could not be loaded, so the request was not sent. Please try again.';
  }
  if (text.includes('cannot request your own ride')) {
    return 'You cannot request your own ride.';
  }
  if (text.includes('not accepting requests')) {
    return 'This ride is no longer accepting requests.';
  }
  if (text.includes('already have')) {
    return 'You have already sent a request for this ride.';
  }
  if (text.includes('ride not found')) {
    return 'This ride is no longer available.';
  }
  return message || 'The ride request could not be sent.';
}

function displayTime(value: unknown): string | undefined {
  const time = asString(value);
  if (!time) return undefined;
  const [hourText, minuteText] = time.split(':');
  const hour = Number(hourText);
  if (!Number.isFinite(hour)) return time;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${minuteText ?? '00'} ${suffix}`;
}

function toSupabaseTime(value?: string): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  const suffix = match[3]?.toUpperCase();
  if (suffix === 'PM' && hour < 12) hour += 12;
  if (suffix === 'AM' && hour === 12) hour = 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`;
}

function dayLabelsToIndexes(days?: string[]): number[] | null {
  if (!days?.length) return null;
  return days
    .map((day) => DAY_NAMES.findIndex((name) => name.toLowerCase() === day.slice(0, 3).toLowerCase()))
    .filter((index) => index >= 0);
}

function indexesToDayLabels(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const days = value.map(Number).filter((index) => index >= 0 && index <= 6).map((index) => DAY_NAMES[index]);
  return days.length ? days : undefined;
}

export function mapRideRow(row: DbRow, creatorRow?: DbRow | null): Ride {
  const creator = mapUserRow(asObject(row.creator) ?? creatorRow ?? null);
  // No invented place names: an absent address stays empty and the UI says so.
  const pickupAddress = asString(row.pickup_address) || '';
  const destinationAddress = asString(row.dropoff_address) || '';
  const pickupPoint = pointFromValue(row.pickup_location);
  const destinationPoint = pointFromValue(row.dropoff_location);
  const rideType = asString(row.ride_type, 'daily');
  const status = asString(row.status, 'active') as RideStatus;
  const availableSeats = Math.max(0, asNumber(row.available_seats));
  const occupiedSeats = Math.max(0, asNumber(row.occupied_seats, 1));
  const vehicleKind = asString(row.vehicle_kind) as VehicleKind | '';
  const totalDistanceMeters = row.total_distance_meters == null
    ? undefined
    : asNumber(row.total_distance_meters);

  return {
    id: asString(row.id),
    creator,
    type: (rideType === 'instant' || rideType === 'planned' ? rideType : 'daily') as RideType,
    pickup: {
      label: pickupAddress,
      address: pickupAddress,
      latitude: pickupPoint?.latitude,
      longitude: pickupPoint?.longitude,
    },
    destination: {
      label: destinationAddress,
      address: destinationAddress,
      latitude: destinationPoint?.latitude,
      longitude: destinationPoint?.longitude,
    },
    // The label is for display; the ISO value is what the schedule logic uses.
    date: formatTravelDate(asString(row.travel_date)) || undefined,
    dateISO: toIsoDate(asString(row.travel_date)),
    time: displayTime(row.travel_time),
    returnTime: displayTime(row.return_time),
    days: indexesToDayLabels(row.selected_days),
    pricePerSeat: asNumber(row.price_per_seat),
    seatsTotal: availableSeats + occupiedSeats,
    seatsAvailable: availableSeats,
    vehicle: vehicleKind
      ? {
          id: asString(row.id),
          kind: vehicleKind,
          model: asString(row.vehicle_model) || undefined,
          numberPlate: asString(row.vehicle_plate),
          seats: availableSeats + occupiedSeats,
        }
      : undefined,
    womenOnly: Boolean(row.women_only),
    status,
    co2Saved: row.co2_saved_kg == null ? undefined : asNumber(row.co2_saved_kg),
    distanceKm: totalDistanceMeters == null ? undefined : totalDistanceMeters / 1000,
  };
}

function getCoordsForRidePlace(place: {
  lat?: number;
  lng?: number;
  latitude?: number;
  longitude?: number;
}): Coordinates | null {
  const latitude = place.lat ?? place.latitude;
  const longitude = place.lng ?? place.longitude;
  if (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 && latitude <= 90 &&
    longitude >= -180 && longitude <= 180
  ) {
    return { latitude, longitude };
  }
  return null;
}

async function applyRoadAwareMatching(
  rides: Ride[],
  userPickup: Coordinates,
  userDrop: Coordinates,
  knownUserRoute?: OSRMRouteResponse,
): Promise<Ride[]> {
  const userRoute = knownUserRoute ?? await fetchOSRMRoute(userPickup, userDrop);
  if (userRoute.source !== 'road') throw new Error('Road routing is unavailable for this search. Please retry.');

  const results: { ride: Ride; detourPercent: number; detourSeconds: number }[] = [];
  let nextRideIndex = 0;
  const matchCandidates = async () => {
    while (nextRideIndex < rides.length) {
      const ride = rides[nextRideIndex++];
      const candidatePickup = getCoordsForRidePlace(ride.pickup);
      const candidateDrop = getCoordsForRidePlace(ride.destination);
      if (!candidatePickup || !candidateDrop) continue;
      try {
        const match = await matchRoadAwareJourneys(
          { id: 'requester', pickup: userPickup, drop: userDrop },
          { id: ride.id, pickup: candidatePickup, drop: candidateDrop },
          fetchOSRMRouteThrough,
        );
        if (match.status === 'NO_MATCH') continue;
        const overlapPercent = Math.round(match.compatibility.mutualOverlapRatio * 100);
        const sharedDistanceKm = Math.round(
          Math.min(match.journeyA.roadDistanceMeters, match.journeyB.roadDistanceMeters) *
            match.compatibility.mutualOverlapRatio / 100,
        ) / 10;
        results.push({
          ride: {
            ...ride,
            matchScore: overlapPercent,
            matchType: match.status === 'FULL_MATCH' ? 'exact' : 'nearby',
            sharedDistanceKm,
            matchExplanation: match.reason[0],
            userRouteGeometry: userRoute.geometry,
            driverRouteGeometry: match.sharedJourney.geometry,
          },
          detourPercent: match.detour.extraRoadDistancePercent ?? Number.POSITIVE_INFINITY,
          detourSeconds: match.detour.extraDrivingTimeSeconds,
        });
      } catch (error) {
        console.warn(`Road-aware matching failed for ride ${ride.id}:`, error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, rides.length) }, () => matchCandidates()));

  return results
    .filter((result): result is NonNullable<typeof result> => result !== null)
    .sort((a, b) => a.detourPercent - b.detourPercent || a.detourSeconds - b.detourSeconds)
    .map((result) => result.ride);
}

async function retrieveRouteCandidateRows(args: Record<string, unknown>): Promise<DbRow[]> {
  const pageSize = 500;
  const rows: DbRow[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .rpc('find_route_bbox_candidate_rides', args)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as DbRow[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

function routeCandidateMatchesFilters(ride: Ride, query: SearchQuery, verifyWomenEligibility = true): boolean {
  if (ride.status !== 'active' && ride.status !== 'confirmed') return false;
  if (query.excludeUserId && ride.creator.id === query.excludeUserId) return false;
  if (query.type && ride.type !== query.type) return false;
  if ((query.seatsNeeded ?? 1) > ride.seatsAvailable) return false;
  if (verifyWomenEligibility && (query.womenOnly || ride.womenOnly) && ride.creator.gender !== 'female') return false;

  const requestedDate = toNullableDate(query.date);
  if (requestedDate && ride.type !== 'daily' && ride.dateISO && ride.dateISO !== requestedDate) return false;
  const requestedDays = dayLabelsToIndexes(query.days);
  if (requestedDays && ride.type === 'daily' && ride.days?.length &&
    !ride.days.some((day) => requestedDays.includes(DAY_NAMES.findIndex((name) => name === day)))) return false;
  return true;
}

function mapRouteCandidateRow(row: DbRow): Ride {
  const ride = mapRideRow(row);
  return {
    ...ride,
    creator: {
      ...ride.creator,
      id: asString(row.user_id),
    },
  };
}

/**
 * Rides created in this session live in `createdRides` until the next fetch
 * returns them from the database, so they are merged in to avoid the rider's
 * own fresh post briefly disappearing from their list. Anything already
 * returned by the query wins, so a ride is never listed twice.
 */
function mergeRides(primary: Ride[], extra: Ride[]): Ride[] {
  const seen = new Set(primary.map((ride) => ride.id));
  return [...primary, ...extra.filter((ride) => !seen.has(ride.id))];
}

async function loadDbRides(includeAllStatuses = false): Promise<Ride[]> {
  let query = supabase
    .from('rides')
    .select('*, creator:user_profiles!rides_user_id_fkey(*)')
    .order('created_at', { ascending: false })
    .limit(100);

  if (!includeAllStatuses) query = query.in('status', ['active', 'confirmed', 'in_progress']);
  const { data, error } = await query;
  if (error) {
    console.warn('Supabase rides query failed:', error.message);
    return [];
  }
  return ((data ?? []) as DbRow[]).map((row) => mapRideRow(row));
}

export type SearchQuery = {
  pickup?: string;
  destination?: string;
  time?: string;
  date?: string;
  days?: string[];
  type?: RideType;
  seatsNeeded?: number;
  womenOnly?: boolean;
  pickupCoordinates?: LocationCoordinates;
  destinationCoordinates?: LocationCoordinates;
  radiusMeters?: number;
  /**
   * The signed-in rider. Their own posts are never offered back to them as a
   * "ride twin" — you cannot share a seat with yourself.
   */
  excludeUserId?: string;
};

/** `data.date` is often an empty string; Postgres rejects "" for a date column. */
function toNullableDate(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // Reject anything that is not ISO-ish so a bad value cannot 400 the insert.
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return null;
  return trimmed.slice(0, 10);
}

export const rideService = {
  async getRides(query: SearchQuery = {}): Promise<Ride[]> {
    if (query.pickupCoordinates && query.destinationCoordinates) {
      const userPickup: Coordinates = {
        latitude: query.pickupCoordinates.latitude,
        longitude: query.pickupCoordinates.longitude,
      };
      const userDrop: Coordinates = {
        latitude: query.destinationCoordinates.latitude,
        longitude: query.destinationCoordinates.longitude,
      };
      const userRoute = await fetchOSRMRoute(userPickup, userDrop);
      if (userRoute.source !== 'road') throw new Error('Road routing is unavailable for this search. Please retry.');

      const bounds = expandedRouteCandidateBounds(userRoute.geometry, query.radiusMeters ?? 5000);
      let databaseCandidates: Ride[];
      try {
        const rows = await retrieveRouteCandidateRows({
          p_min_latitude: bounds.minLatitude,
          p_max_latitude: bounds.maxLatitude,
          p_min_longitude: bounds.minLongitude,
          p_max_longitude: bounds.maxLongitude,
          p_travel_date: toNullableDate(query.date),
          p_selected_days: dayLabelsToIndexes(query.days),
          p_seats_needed: query.seatsNeeded ?? 1,
          p_women_only: Boolean(query.womenOnly),
          p_exclude_user_id: query.excludeUserId ?? null,
          p_ride_type: query.type ?? null,
        });
        if (rows.length) {
          databaseCandidates = rows.map(mapRouteCandidateRow);
        } else {
          // Keep the previous local candidate fallback when the spatial search is empty.
          databaseCandidates = await loadDbRides(false);
        }
      } catch (error) {
        console.warn('Route bounding-box candidate retrieval failed; using the existing ride-list fallback:', error);
        databaseCandidates = await loadDbRides(false);
      }

      const candidates = mergeRides(
        databaseCandidates.filter((ride) => routeCandidateMatchesFilters(ride, query, false)),
        createdRides.filter((ride) => routeCandidateMatchesFilters(ride, query)),
      );
      return applyRoadAwareMatching(candidates, userPickup, userDrop, userRoute);
    }

    const databaseRides = await loadDbRides(false);
    let rides = mergeRides(databaseRides, createdRides);

    if (query.excludeUserId) {
      const selfId = query.excludeUserId;
      rides = rides.filter((ride) => ride.creator.id !== selfId);
    }

    if (query.type) {
      rides = rides.filter((ride) => ride.type === query.type);
    }

    if (query.pickupCoordinates && !query.destinationCoordinates) {
      const origin = query.pickupCoordinates;
      rides = rides
        .map((ride) => {
          const pickup = getCoordsForRidePlace(ride.pickup);
          if (!pickup) return ride;
          return {
            ...ride,
            distanceKm: haversineDistanceKm(origin, pickup),
          };
        })
        .sort((a, b) => (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY));
      const radiusKm = (query.radiusMeters ?? 25_000) / 1000;
      return rides.filter((ride) => ride.distanceKm == null || ride.distanceKm <= radiusKm);
    }

    if (query.destinationCoordinates && !query.pickupCoordinates) {
      const destination = query.destinationCoordinates;
      rides = rides
        .map((ride) => {
          const drop = getCoordsForRidePlace(ride.destination);
          if (!drop) return ride;
          return {
            ...ride,
            distanceKm: haversineDistanceKm(destination, drop),
          };
        })
        .sort((a, b) => (a.distanceKm ?? Number.POSITIVE_INFINITY) - (b.distanceKm ?? Number.POSITIVE_INFINITY));
      return rides;
    }

    return rides;
  },

  async getRideById(id: string): Promise<Ride | undefined> {
    const local = createdRides.find((ride) => ride.id === id);
    if (local) return local;

    const { data, error } = await supabase
      .from('rides')
      .select('*, creator:user_profiles!rides_user_id_fkey(*)')
      .eq('id', id)
      .maybeSingle();
    if (error) {
      console.warn('Supabase ride lookup failed:', error.message);
      return undefined;
    }
    return data ? mapRideRow(data as DbRow) : undefined;
  },

  async requestRide(rideId: string, requesterId: string): Promise<{ ok: boolean; status: 'pending' }> {
    let { data, error } = await supabase.rpc('request_ride', {
      p_ride_id: rideId,
      p_requester_id: requesterId,
    });

    // request_ride inserts a row whose requester_id is a foreign key onto
    // user_profiles. A rider with no profile row gets a bare 409 from
    // PostgREST with nothing actionable on screen, so create the row and retry
    // once rather than leaving them unable to request a seat.
    if (error) {
      const healed = await ensureUserProfile({ userId: requesterId });
      if (healed.ok) {
        ({ data, error } = await supabase.rpc('request_ride', {
          p_ride_id: rideId,
          p_requester_id: requesterId,
        }));
      }
    }

    if (error) throw new Error(describeRideRequestError(error.message, error.code));
    const request = data as { status?: string } | null;
    return { ok: request?.status === 'pending', status: 'pending' };
  },

  async cancelRequest(
    targetId: string,
    requesterId?: string,
  ): Promise<{ ok: boolean }> {
    if (requesterId) {
      const { data, error } = await supabase.rpc('cancel_ride_request_atomic', {
        p_request_id: targetId,
        p_requester_id: requesterId,
      });
      if (!error && data?.ok) return { ok: true };
    }

    // Fallback: match by request id or ride_id
    const { error: reqErr } = await supabase
      .from('ride_requests')
      .update({ status: 'cancelled' })
      .or(`id.eq.${targetId},ride_id.eq.${targetId}`)
      .eq('status', 'pending');
    return { ok: !reqErr };
  },

  async createRide(data: Partial<Ride>): Promise<{ ok: boolean; id: string }> {
    const pickupLatitude = data.pickup?.lat ?? data.pickup?.latitude;
    const pickupLongitude = data.pickup?.lng ?? data.pickup?.longitude;
    const destinationLatitude = data.destination?.lat ?? data.destination?.latitude;
    const destinationLongitude = data.destination?.lng ?? data.destination?.longitude;
    if (
      !data.pickup ||
      !data.destination ||
      !data.creator?.id ||
      typeof pickupLatitude !== 'number' ||
      typeof pickupLongitude !== 'number' ||
      typeof destinationLatitude !== 'number' ||
      typeof destinationLongitude !== 'number'
    ) {
      throw new Error('Pickup, destination, and a signed-in creator are required');
    }

    let totalDistMeters = 0;
    let totalDurSeconds = 0;
    let routeGeoJson: string | null = null;
    try {
      const osrmRes = await fetchOSRMRoute(
        { latitude: pickupLatitude, longitude: pickupLongitude },
        { latitude: destinationLatitude, longitude: destinationLongitude }
      );
      if (osrmRes && osrmRes.geometry) {
        totalDistMeters = Math.round(osrmRes.distance);
        totalDurSeconds = Math.round(osrmRes.duration);
        routeGeoJson = JSON.stringify(osrmRes.geometry);
      }
    } catch (e) {
      console.warn('Pre-fetching route geometry failed, continuing with direct coordinates:', e);
    }

    const { data: inserted, error } = await supabase
      .from('rides')
      .insert({
        user_id: data.creator.id,
        ride_type: data.type ?? 'daily',
        pickup_location: `POINT(${pickupLongitude} ${pickupLatitude})`,
        dropoff_location: `POINT(${destinationLongitude} ${destinationLatitude})`,
        pickup_address: data.pickup.address || data.pickup.label,
        dropoff_address: data.destination.address || data.destination.label,
        travel_time: toSupabaseTime(data.time),
        return_time: toSupabaseTime(data.returnTime),
        travel_date: toNullableDate(data.date),
        selected_days: dayLabelsToIndexes(data.days),
        available_seats: Math.max(0, data.seatsAvailable ?? 1),
        // A rider occupies their own seat; a seeker is the one being collected
        // and occupies nothing. Hardcoding 1 made every solo seeker look full.
        occupied_seats: data.vehicle?.kind ? 1 : 0,
        price_per_seat: data.pricePerSeat ?? 0,
        women_only: Boolean(data.womenOnly),
        vehicle_kind: data.vehicle?.kind ?? null,
        vehicle_model: data.vehicle?.model ?? null,
        vehicle_plate: data.vehicle?.numberPlate ?? null,
        status: data.status ?? 'active',
        co2_saved_kg: data.co2Saved ?? null,
        total_distance_meters: totalDistMeters > 0 ? totalDistMeters : null,
        total_duration_seconds: totalDurSeconds > 0 ? totalDurSeconds : null,
      })
      .select('id')
      .single();

    if (error) throw new Error(error.message);
    const id = asString((inserted as DbRow | null)?.id);
    if (!id) throw new Error('The ride was created without an id');

    if (id && routeGeoJson) {
      try {
        await supabase.rpc('set_ride_route_geometry', {
          p_ride_id: id,
          p_polyline: null,
          p_geojson: routeGeoJson,
          p_distance_meters: totalDistMeters,
          p_duration_seconds: totalDurSeconds,
        });
      } catch (err) {
        console.warn('set_ride_route_geometry non-fatal error:', err);
      }
    }

    const ride: Ride = {
      id,
      creator: data.creator,
      type: data.type || 'daily',
      pickup: data.pickup,
      destination: data.destination,
      date: formatTravelDate(toIsoDate(data.date)) || data.date,
      // A freshly created ride lives in memory until the next fetch, so it needs
      // its own ISO value or the expiry check would treat it as open-ended.
      dateISO: toIsoDate(data.date),
      time: data.time,
      returnTime: data.returnTime,
      days: data.days,
      pricePerSeat: data.pricePerSeat ?? 0,
      seatsTotal: data.seatsTotal ?? 1,
      seatsAvailable: data.seatsAvailable ?? 1,
      vehicle: data.vehicle,
      womenOnly: data.womenOnly,
      status: data.status || 'active',
      co2Saved: data.co2Saved,
      tags: data.tags,
    };
    createdRides.unshift(ride);
    return { ok: true, id };
  },

  async getMyRides(userId?: string): Promise<Ride[]> {
    if (!userId) return [];
    const databaseRides = await loadDbRides(true);
    return mergeRides(
      databaseRides.filter((ride) => ride.creator.id === userId),
      createdRides.filter((ride) => ride.creator.id === userId)
    );
  },

  /**
   * Every ride that has already finished from this rider's point of view, as
   * either the driver or a passenger. Only terminal rows are returned, so the
   * history never duplicates a ride that is still active on the Rides tab.
   */
  async getRideHistory(userId?: string): Promise<RideHistoryEntry[]> {
    if (!userId) return [];

    const [ownedRes, requestedRes] = await Promise.all([
      supabase
        .from('rides')
        .select('*, creator:user_profiles!rides_user_id_fkey(*)')
        .eq('user_id', userId)
        .in('status', ['completed', 'cancelled'])
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('ride_requests')
        .select(
          'id, status, responded_at, created_at, ride:rides!ride_requests_ride_id_fkey(*, creator:user_profiles!rides_user_id_fkey(*))'
        )
        .eq('requester_id', userId)
        .in('status', ['accepted', 'declined', 'cancelled'])
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    if (ownedRes.error) console.warn('Supabase ride history (owned) failed:', ownedRes.error.message);
    if (requestedRes.error) console.warn('Supabase ride history (requested) failed:', requestedRes.error.message);

    const entries: RideHistoryEntry[] = [];

    for (const row of (ownedRes.data ?? []) as DbRow[]) {
      const ride = mapRideRow(row);
      entries.push({
        id: `driver-${ride.id}`,
        ride,
        role: 'driver',
        outcome: ride.status === 'completed' ? 'completed' : 'cancelled',
        at: asString(row.updated_at) || asString(row.created_at),
      });
    }

    for (const row of (requestedRes.data ?? []) as DbRow[]) {
      const rideRow = asObject(row.ride);
      // A request with no readable ride row carries no history.
      if (!rideRow) continue;
      const requestStatus = asString(row.status);
      const ride = mapRideRow(rideRow);
      let outcome: RideHistoryEntry['outcome'];
      if (requestStatus === 'declined') {
        outcome = 'declined';
      } else if (requestStatus === 'accepted' && (ride.status === 'completed' || ride.status === 'cancelled')) {
        outcome = ride.status;
      } else {
        // Accepted but the ride is still live, or a cancelled pending request:
        // not history yet.
        continue;
      }
      entries.push({
        id: `passenger-${asString(row.id)}`,
        ride,
        role: 'passenger',
        outcome,
        at: asString(row.responded_at) || asString(row.created_at),
      });
    }

    return entries.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
  },

  /**
   * Promotes a draft to a published ride (or republishes a cancelled one).
   * Drafts are excluded from search and matching, so this single status change
   * is what makes a draft discoverable.
   */
  async publishDraft(rideId: string, userId: string): Promise<{ ok: boolean }> {
    const { error } = await supabase
      .from('rides')
      .update({ status: 'active' })
      .eq('id', rideId)
      .eq('user_id', userId)
      .in('status', ['draft', 'cancelled']);
    return { ok: !error };
  },

  /** Deletes a draft. */
  async deleteRide(
    rideId: string,
    userId: string,
  ): Promise<{ ok: boolean; error?: string }> {
    const { error } = await supabase
      .from('rides')
      .delete()
      .eq('id', rideId)
      .eq('user_id', userId)
      .eq('status', 'draft');
    return { ok: !error, error: error?.message };
  },

  /**
   * Deletes any ride the caller owns, not just drafts.
   * The `.eq('user_id', userId)` guard is the important part: a client can only
   * ever remove its own post.
   */
  async deleteOwnRide(rideId: string, userId: string): Promise<{ ok: boolean; error?: string }> {
    const { error } = await supabase
      .from('rides')
      .delete()
      .eq('id', rideId)
      .eq('user_id', userId);
    return { ok: !error, error: error?.message };
  },

  /** Updates a ride the caller owns. */
  async updateOwnRide(
    rideId: string,
    userId: string,
    patch: Partial<Ride>,
  ): Promise<{ ok: boolean; error?: string }> {
    const body: Record<string, unknown> = {};
    if (patch.time !== undefined) body.travel_time = toSupabaseTime(patch.time);
    if (patch.returnTime !== undefined) body.return_time = toSupabaseTime(patch.returnTime);
    if (patch.date !== undefined) body.travel_date = toNullableDate(patch.date);
    if (patch.days !== undefined) body.selected_days = dayLabelsToIndexes(patch.days);
    if (patch.pricePerSeat !== undefined) body.price_per_seat = patch.pricePerSeat;
    if (patch.seatsAvailable !== undefined) body.available_seats = Math.max(0, patch.seatsAvailable);
    if (patch.womenOnly !== undefined) body.women_only = patch.womenOnly;
    if (patch.status !== undefined) body.status = patch.status;
    if (patch.pickup?.address || patch.pickup?.label) {
      body.pickup_address = patch.pickup.address || patch.pickup.label;
    }
    if (patch.destination?.address || patch.destination?.label) {
      body.dropoff_address = patch.destination.address || patch.destination.label;
    }

    if (Object.keys(body).length === 0) return { ok: true };

    const { error } = await supabase
      .from('rides')
      .update(body)
      .eq('id', rideId)
      .eq('user_id', userId);
    return { ok: !error, error: error?.message };
  },

  /** Starts the trip, setting status to in_progress and notifying passengers. */
  async startRide(rideId: string, driverId: string): Promise<{ ok: boolean; error?: string }> {
    const { data, error } = await supabase.rpc('start_ride', {
      p_ride_id: rideId,
      p_driver_id: driverId,
    });
    if (error) {
      console.warn('start_ride RPC failed:', error.message);
      const { error: updErr } = await supabase
        .from('rides')
        .update({ status: 'in_progress', updated_at: new Date().toISOString() })
        .eq('id', rideId)
        .eq('user_id', driverId);
      return { ok: !updErr, error: updErr?.message };
    }
    return { ok: Boolean(data?.ok), error: undefined };
  },

  /** Completes the trip, computing CO2 savings and crediting wallet bonuses. */
  async completeRideTrip(
    rideId: string,
    driverId: string,
  ): Promise<{ ok: boolean; co2SavedKg?: number; error?: string }> {
    const { data, error } = await supabase.rpc('complete_ride_trip', {
      p_ride_id: rideId,
      p_driver_id: driverId,
    });
    if (error) {
      console.warn('complete_ride_trip RPC failed:', error.message);
      // Fallback update
      const { error: updErr } = await supabase
        .from('rides')
        .update({ status: 'completed', updated_at: new Date().toISOString() })
        .eq('id', rideId)
        .eq('user_id', driverId);
      return { ok: !updErr, error: updErr?.message };
    }
    return {
      ok: Boolean(data?.ok),
      co2SavedKg: typeof data?.co2_saved_kg === 'number' ? data.co2_saved_kg : undefined,
      error: undefined,
    };
  },

  /** Submits a 1-5 star review and feedback, updating profile rating. */
  async submitReview(input: {
    rideId: string;
    reviewerId: string;
    revieweeId: string;
    rating: number;
    feedback?: string;
  }): Promise<{ ok: boolean; newAverage?: number; error?: string }> {
    const { data, error } = await supabase.rpc('submit_ride_review', {
      p_ride_id: input.rideId,
      p_reviewer_id: input.reviewerId,
      p_reviewee_id: input.revieweeId,
      p_rating: input.rating,
      p_feedback: input.feedback?.trim() || null,
    });
    if (error) {
      console.warn('submit_ride_review RPC failed:', error.message);
      return { ok: false, error: error.message };
    }
    return {
      ok: Boolean(data?.ok),
      newAverage: typeof data?.new_average_rating === 'number' ? data.new_average_rating : undefined,
    };
  },
};
