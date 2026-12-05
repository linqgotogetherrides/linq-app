-- LinQ Vehicle Operating Cost Configuration
-- Configurable fuel cost, maintenance cost and total cost per km per vehicle type.
--
-- Usage: SELECT * FROM public.vehicle_operating_costs;
--
-- Drivers' vehicle kind is stored in rides.vehicle_kind.
-- The pricing engine looks up the cost per KM for the driver's vehicle.
-- If a ride's vehicle_kind has no config row, a fallback is used.

-- --------------------------------------------------------

-- 1. Vehicle operating cost configuration table
CREATE TABLE IF NOT EXISTS public.vehicle_operating_costs (
  vehicle_kind text PRIMARY KEY CHECK (vehicle_kind IN ('bike', 'scooter', 'petrol_car', 'diesel_car', 'ev_car')),

  -- Cost components (₹ per km)
  fuel_cost_per_km numeric(10, 2) NOT NULL DEFAULT 0,
  maintenance_cost_per_km numeric(10, 2) NOT NULL DEFAULT 0,
  total_cost_per_km numeric(10, 2) NOT NULL GENERATED ALWAYS AS (fuel_cost_per_km + maintenance_cost_per_km) STORED,

  -- Config metadata
  fuel_price_inr_per_liter numeric(10, 2),     -- Optional: for transparency
  mileage_km_per_liter numeric(10, 2),          -- Optional: for transparency
  maintenance_interval_km integer,              -- Optional: for transparency
  config_version text NOT NULL DEFAULT '1.0',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Comment on table
COMMENT ON TABLE public.vehicle_operating_costs IS
  'Configurable vehicle operating costs for fair ride cost-sharing pricing.
   Stores fuel cost, maintenance cost and total cost per km per vehicle type.
   Used by the pricing engine to calculate fair passenger contributions.
   Drivers must ONLY recover proportional travel expenses - never make a profit.';

-- Comments on columns
COMMENT ON COLUMN public.vehicle_operating_costs.vehicle_kind IS
  'Vehicle type: bike, scooter, petrol_car, diesel_car, ev_car';
COMMENT ON COLUMN public.vehicle_operating_costs.fuel_cost_per_km IS
  'Fuel cost in Indian Rupees per kilometer';
COMMENT ON COLUMN public.vehicle_operating_costs.maintenance_cost_per_km IS
  'Maintenance cost in Indian Rupees per kilometer';
COMMENT ON COLUMN public.vehicle_operating_costs.total_cost_per_km IS
  'Total operating cost = fuel + maintenance, in ₹ per km';
COMMENT ON COLUMN public.vehicle_operating_costs.config_version IS
  'Configuration version for tracking changes and auditing';
COMMENT ON COLUMN public.vehicle_operating_costs.is_active IS
  'Whether this configuration is active and used for pricing';

-- 2. Default vehicle operating costs (insert after table creation)
-- Illustrative default values from the specification:
--   Bike: ₹2.33 fuel + ₹0.75 maintenance = ₹3.08 total/km
--   Scooter: ₹2.63 fuel + ₹0.65 maintenance = ₹3.28 total/km
--   Petrol Car: ₹7.00 fuel + ₹2.00 maintenance = ₹9.00 total/km
--   Diesel Car: ₹4.50 fuel + ₹2.00 maintenance = ₹6.50 total/km
--   EV Car: ₹1.50 fuel + ₹1.00 maintenance = ₹2.50 total/km
INSERT INTO public.vehicle_operating_costs (vehicle_kind, fuel_cost_per_km, maintenance_cost_per_km, total_cost_per_km, config_version, is_active)
VALUES
  ('bike', 2.33, 0.75, 3.08, '1.0', true),
  ('scooter', 2.63, 0.65, 3.28, '1.0', true),
  ('petrol_car', 7.00, 2.00, 9.00, '1.0', true),
  ('diesel_car', 4.50, 2.00, 6.50, '1.0', true),
  ('ev_car', 1.50, 1.00, 2.50, '1.0', true);

-- 3. Update rides table to store pricing breakdown fields
-- These fields store the calculation state so the backend can validate
-- and reproduce the pricing without trusting client-supplied values.

-- Add columns for pricing breakdown (added ALTER TABLE for idempotency)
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
END
$$;