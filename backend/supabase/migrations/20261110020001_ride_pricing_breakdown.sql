-- LinQ Ride Pricing Breakdown Enhancements
-- Additional RPCs and triggers for fair cost-sharing pricing.

-- --------------------------------------------------------

-- 4. RPC: Calculate fair contribution for a ride
-- Returns the total journey cost, fair share per person, and driver's share.
CREATE OR REPLACE FUNCTION public.calculate_fair_contribution(
  p_ride_id uuid
)
RETURNS TABLE (
  ride_id uuid,
  total_journey_cost numeric(12, 2),
  fair_share_per_person numeric(12, 2),
  driver_share numeric(12, 2),
  passenger_contribution numeric(12, 2),
  pricing_percentage integer,
  occupancy_count integer,
  cost_per_km numeric(10, 2),
  distance_km numeric(10, 2),
  vehicle_kind text,
  breakdown jsonb,
  calculation_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_ride public.rides%ROWTYPE;
  v_vehicle_config public.vehicle_operating_costs%ROWTYPE;
  v_occupancy_count integer;
  v_distance_km numeric(10, 2);
  v_cost_per_km numeric(10, 2);
  v_total_cost numeric(12, 2);
  v_fair_share numeric(12, 2);
  v_driver_share numeric(12, 2);
  v_pricing_percentage integer;
  v_passenger_contribution numeric(12, 2);
  v_breakdown jsonb;
  v_calculation_status text;
BEGIN
  -- Load the ride
  SELECT * INTO v_ride
  FROM public.rides
  WHERE id = p_ride_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      p_ride_id::uuid,
      NULL::numeric(12, 2),
      NULL::numeric(12, 2),
      NULL::numeric(12, 2),
      NULL::numeric(12, 2),
      NULL::integer,
      NULL::integer,
      NULL::numeric(10, 2),
      NULL::numeric(10, 2),
      NULL::text,
      NULL::jsonb,
      'ride_not_found'::text;
  END IF;

  -- Default values
  v_distance_km := COALESCE(v_ride.total_distance_meters, 0) / 1000.0;
  v_cost_per_km := 2.0; -- fallback default
  v_vehicle_kind := v_ride.vehicle_kind;
  v_breakdown := '{}'::jsonb;
  v_calculation_status := 'success';

  -- Look up vehicle operating cost configuration
  SELECT * INTO v_vehicle_config
  FROM public.vehicle_operating_costs
  WHERE vehicle_kind = v_ride.vehicle_kind
    AND is_active = true;

  IF FOUND THEN
    v_cost_per_km := v_vehicle_config.total_cost_per_km;
  ELSE
    -- Fallback: try the ride's stored cost_per_km, then default ₹2/km
    v_cost_per_km := COALESCE(v_ride.cost_per_km, 2.0);
  END IF;

  -- Calculate total journey cost = distance (km) × cost per km
  v_total_cost := ROUND(v_distance_km * v_cost_per_km * 100) / 100;

  -- Count total occupants: driver + passengers
  -- occupied_seats includes the driver (1) + any pre-booked passengers
  v_occupancy_count := COALESCE(v_ride.occupied_seats, 1);

  -- Ensure at least 1 occupant (the driver)
  IF v_occupancy_count < 1 THEN
    v_occupancy_count := 1;
  END IF;

  -- Calculate fair share per person = total cost / total occupants
  v_fair_share := ROUND(v_total_cost / v_occupancy_count * 100) / 100;

  -- Driver's share is the same as fair share (driver is also a participant)
  v_driver_share := v_fair_share;

  -- Get pricing percentage from ride, default to 100
  v_pricing_percentage := COALESCE(v_ride.pricing_percentage, 100);
  v_passenger_contribution := ROUND(v_fair_share * v_pricing_percentage / 100 * 100) / 100;

  -- Build breakdown JSON
  v_breakdown := jsonb_build_object(
    'ride_id', v_ride.id,
    'vehicle_kind', v_ride.vehicle_kind,
    'distance_km', ROUND(v_distance_km * 100) / 100,
    'cost_per_km', v_cost_per_km,
    'total_journey_cost', v_total_cost,
    'total_occupants', v_occupancy_count,
    'fair_share_per_person', v_fair_share,
    'driver_share', v_driver_share,
    'passenger_contribution', v_passenger_contribution,
    'pricing_percentage', v_pricing_percentage,
    'configuration_used', COALESCE(
      jsonb_build_object(
        'vehicle_kind', v_vehicle_config.vehicle_kind,
        'fuel_cost_per_km', v_vehicle_config.fuel_cost_per_km,
        'maintenance_cost_per_km', v_vehicle_config.maintenance_cost_per_km,
        'total_cost_per_km', v_vehicle_config.total_cost_per_km
      ),
      jsonb_build_object('note', 'using_fallback_default')
    ),
    'calculation_timestamp', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS'),
    'breakdown_version', '1.0'
  );

  RETURN QUERY SELECT
    v_ride.id,
    v_total_cost,
    v_fair_share,
    v_driver_share,
    v_passenger_contribution,
    v_pricing_percentage,
    v_occupancy_count,
    v_cost_per_km,
    v_distance_km,
    v_ride.vehicle_kind,
    v_breakdown,
    v_calculation_status;
END
$$;

-- --------------------------------------------------------

-- 5. RPC: Validate passenger contribution against calculated fair share
-- Returns ok=true if contribution is within allowed limit, ok=false otherwise.
CREATE OR REPLACE FUNCTION public.validate_passenger_contribution(
  p_ride_id uuid,
  p_passenger_contribution numeric(12, 2),
  p_pricing_percentage integer
)
RETURNS TABLE (
  ok boolean,
  calculated_fair_share numeric(12, 2),
  maximum_allowed numeric(12, 2),
  message text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_result public.calculate_fair_contribution%ROWTYPE;
  v_fair_share numeric(12, 2);
  v_max_allowed numeric(12, 2);
BEGIN
  -- Load the ride and get fair contribution calculation
  SELECT * INTO v_result
  FROM public.calculate_fair_contribution(p_ride_id);

  IF v_result.calculation_status != 'success' THEN
    RETURN QUERY SELECT
      false::boolean,
      NULL::numeric(12, 2),
      NULL::numeric(12, 2),
      COALESCE(v_result.breakdown->>'message', 'ride_not_found_or_calculation_failed')::text;
  END IF;

  v_fair_share := v_result.fair_share_per_person;

  -- Maximum allowed is the fair share at the given pricing percentage
  -- If p_pricing_percentage is provided, use it; otherwise use the ride's stored percentage
  IF p_pricing_percentage IS NOT NULL AND p_pricing_percentage BETWEEN 0 AND 100 THEN
    v_max_allowed := v_fair_share * p_pricing_percentage / 100;
  ELSE
    v_max_allowed := v_fair_share; -- 100% of fair share is max
  END IF;

  -- Validate: passenger contribution must not exceed the fair share limit
  -- and must not be negative
  IF p_passenger_contribution < 0 THEN
    RETURN QUERY SELECT
      false::boolean,
      v_fair_share,
      v_max_allowed,
      'contribution_cannot_be_negative'::text;
  ELSIF p_passenger_contribution > v_max_allowed THEN
    RETURN QUERY SELECT
      false::boolean,
      v_fair_share,
      v_max_allowed,
      'contribution_exceeds_fair_share'::text;
  ELSE
    RETURN QUERY SELECT
      true::boolean,
      v_fair_share,
      v_max_allowed,
      'valid'::text;
  END IF;
END
$$;

-- --------------------------------------------------------

-- 5. Update rides table to store pricing breakdown fields
-- These fields store the calculation state so the backend can validate
-- and reproduce the pricing without trusting client-supplied values.

DO $$
BEGIN
  -- total_estimated_journey_expense: Total cost of the journey in ₹
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'total_estimated_journey_expense'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN total_estimated_journey_expense numeric(12, 2);
  END IF;

  -- cost_per_km: The operating cost per km used for this ride
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'cost_per_km'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN cost_per_km numeric(10, 2);
  END IF;

  -- vehicle_config_version: Which vehicle operating cost config version was used
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'vehicle_config_version'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN vehicle_config_version text;
  END IF;

  -- driver_contribution: The driver's proportional share in ₹
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'driver_contribution'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN driver_contribution numeric(12, 2);
  END IF;

  -- passenger_contribution_per_seat: The calculated fair share per passenger in ₹
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'passenger_contribution_per_seat'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN passenger_contribution_per_seat numeric(12, 2);
  END IF;

  -- pricing_percentage: The slider percentage (0-100) that was applied
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'pricing_percentage'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN pricing_percentage integer CHECK (pricing_percentage BETWEEN 0 AND 100);
  END IF;

  -- breakdown_json: JSON store of full pricing breakdown for auditing
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'breakdown_json'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN breakdown_json jsonb DEFAULT '{}'::jsonb;
  END IF;

  -- toll_amount: Toll expenses in ₹, separately itemized from vehicle operating costs
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'toll_amount'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN toll_amount numeric(12, 2) DEFAULT 0;
  END IF;

  -- parking_amount: Parking expenses in ₹, separately itemized from vehicle operating costs
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'parking_amount'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN parking_amount numeric(12, 2) DEFAULT 0;
  END IF;

  -- toll_beneficiaries: JSON array of passenger subscriptions who benefit from toll road usage
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'toll_beneficiaries'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN toll_beneficiaries jsonb DEFAULT '[]'::jsonb;
  END IF;

  -- parking_beneficiaries: JSON array of passenger subscriptions who benefit from parking location
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'rides' AND column_name = 'parking_beneficiaries'
  ) THEN
    ALTER TABLE public.rides ADD COLUMN parking_beneficiaries jsonb DEFAULT '[]'::jsonb;
  END IF;
END
$$;