-- Candidate retrieval for road-aware route matching.
-- The pickup point is searched inside an expanded requester-route envelope;
-- final compatibility remains the responsibility of the client road matcher.
-- SECURITY INVOKER deliberately preserves rides RLS visibility.
CREATE OR REPLACE FUNCTION public.find_route_bbox_candidate_rides(
  p_min_latitude double precision,
  p_max_latitude double precision,
  p_min_longitude double precision,
  p_max_longitude double precision,
  p_travel_date date DEFAULT NULL,
  p_selected_days integer[] DEFAULT NULL,
  p_seats_needed integer DEFAULT 1,
  p_women_only boolean DEFAULT false,
  p_exclude_user_id text DEFAULT NULL,
  p_ride_type text DEFAULT NULL
)
RETURNS SETOF public.rides
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
DECLARE
  route_envelope geography;
BEGIN
  IF p_min_latitude IS NULL OR p_max_latitude IS NULL
    OR p_min_longitude IS NULL OR p_max_longitude IS NULL
    OR p_min_latitude < -90 OR p_max_latitude > 90
    OR p_min_longitude < -180 OR p_max_longitude > 180
    OR p_min_latitude > p_max_latitude
    OR p_min_longitude > p_max_longitude THEN
    RAISE EXCEPTION 'Invalid route candidate bounds';
  END IF;

  route_envelope := ST_MakeEnvelope(
    p_min_longitude, p_min_latitude, p_max_longitude, p_max_latitude, 4326
  )::geography;

  RETURN QUERY
  SELECT r.*
  FROM public.rides AS r
  WHERE r.status IN ('active', 'confirmed')
    AND r.available_seats >= COALESCE(p_seats_needed, 1)
    AND (p_exclude_user_id IS NULL OR r.user_id <> p_exclude_user_id)
    AND (p_ride_type IS NULL OR r.ride_type = p_ride_type)
    AND (
      (COALESCE(p_women_only, false) = false AND COALESCE(r.women_only, false) = false)
      OR EXISTS (
        SELECT 1
        FROM public.user_profiles AS profile
        WHERE profile.id = r.user_id AND profile.gender = 'female'
      )
    )
    AND (
      p_selected_days IS NULL
      OR r.ride_type <> 'daily'
      OR r.selected_days IS NULL
      OR r.selected_days && p_selected_days::smallint[]
    )
    AND (
      p_travel_date IS NULL
      OR r.ride_type = 'daily'
      OR r.travel_date IS NULL
      OR r.travel_date = p_travel_date
    )
    -- Uses the existing rides_pickup_geom_idx GiST index.
    AND ST_Intersects(r.pickup_location, route_envelope)
  ORDER BY r.created_at DESC, r.id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.find_route_bbox_candidate_rides(
  double precision, double precision, double precision, double precision,
  date, integer[], integer, boolean, text, text
) TO anon, authenticated;
