/**
 * Create-ride draft store.
 *
 * Picking pickup/destination pushes a location flow and comes back. If the
 * Create screen ever remounts, plain useState initialisers re-run and silently
 * reset everything the rider had already entered (most visibly the travel time,
 * which jumped back to the 08:00 AM default and then got published).
 *
 * Keeping the draft at module scope means it survives a remount for the life of
 * the app session, and is cleared explicitly once the ride is saved.
 *
 * Pricing now supports vehicle-based operating costs so drivers only recover
 * proportional travel expenses - never make a profit.
 */

export type RideDraft = {
  travelTime: string;
  returnTime: string;
  travelDate: string;
  price: number;          // Passenger contribution in ₹ (at current slider percentage)
  pricingPercentage: number; // 0-100 slider percentage
  vehicleKind: string;     // bike, scooter, petrol_car, diesel_car, ev_car
  distanceKm?: number;     // Route distance in km
  costPerKm?: number;      // Operating cost per km for the vehicle
  totalJourneyCost?: number; // Total journey expense in ₹
  fairSharePerPerson?: number; // Fair share per occupant in ₹
  driverShare?: number;    // Driver's proportional share
  breakdown?: {
    vehicle_kind: string;
    distance_km: number;
    cost_per_km: number;
    total_journey_cost: number;
    total_occupants: number;
    fair_share_per_person: number;
    driver_share: number;
    passenger_contribution: number;
    pricing_percentage: number;
    configuration_used: object;
  };
};

let draft: RideDraft | null = null;

export function getRideDraft(): RideDraft | null {
  return draft;
}

export function updateRideDraft(patch: Partial<RideDraft>): RideDraft {
  draft = { ...(draft ?? DEFAULT_DRAFT), ...patch };
  return draft;
}

export function clearRideDraft(): void {
  draft = null;
}

const DEFAULT_DRAFT: RideDraft = {
  travelTime: '',
  returnTime: '',
  travelDate: '',
  price: 0,
  pricingPercentage: 100,
  vehicleKind: 'car',
  breakdown: {
    vehicle_kind: 'car',
    distance_km: 0,
    cost_per_km: 2.0,
    total_journey_cost: 0,
    total_occupants: 1,
    fair_share_per_person: 0,
    driver_share: 0,
    passenger_contribution: 0,
    pricing_percentage: 100,
    configuration_used: { note: 'using_defaults' },
  },
};

/**
 * Vehicle operating costs in ₹ per km - configurable via backend/admin.
 * These are the illustrative default values from the specification:
 *   Bike: ₹2.33 fuel + ₹0.75 maintenance = ₹3.08 total/km
 *   Scooter: ₹2.63 fuel + ₹0.65 maintenance = ₹3.28 total/km
 *   Petrol Car: ₹7.00 fuel + ₹2.00 maintenance = ₹9.00 total/km
 *   Diesel Car: ₹4.50 fuel + ₹2.00 maintenance = ₹6.50 total/km
 *   EV Car: ₹1.50 fuel + ₹1.00 maintenance = ₹2.50 total/km
 */
export const VEHICLE_OPERATING_COSTS: Record<string, number> = {
  bike: 3.08,
  scooter: 3.28,
  petrol_car: 9.00,
  diesel_car: 6.50,
  ev_car: 2.50,
};

/**
 * Get the operating cost per km for a given vehicle kind.
 * Falls back to ₹2.00/km if the vehicle type is unknown.
 */
export function getCostPerKm(vehicleKind: string): number {
  return VEHICLE_OPERATING_COSTS[vehicleKind] ?? 2.0;
}

/**
 * Get the total operating cost for a journey.
 * 
 * Formula: Total Journey Cost = Route Distance (km) × Vehicle Operating Cost Per KM
 * 
 * @param distanceMeters - Route distance in meters (from OSRM or routing system)
 * @param vehicleKind - Vehicle type (bike, scooter, petrol_car, diesel_car, ev_car)
 * @returns Total journey cost in ₹ (rounded to nearest ₹0.01)
 */
export function calculateTotalJourneyCost(
  distanceMeters: number | null,
  vehicleKind: string = 'car'
): { totalCost: number; costPerKm: number; distanceKm: number } {
  const costPerKm = getCostPerKm(vehicleKind);
  let distanceKm = 0;

  if (distanceMeters && distanceMeters > 0) {
    distanceKm = Math.round((distanceMeters / 1000) * 100) / 100; // round to 2 decimal places
  }

  const totalCost = Math.round(distanceKm * costPerKm * 100) / 100; // round to ₹0.01

  return { totalCost, costPerKm, distanceKm };
}

/**
 * Calculate fair share per person for a ride.
 * 
 * Formula: Fair Share Per Person = Total Journey Cost / Total Number of Occupants
 * 
 * The driver is also a participant and pays their proportional share.
 * 
 * @param totalCost - Total journey cost in ₹
 * @param totalOccupants - Number of occupants (driver + passengers)
 * @returns Fair share per person in ₹ (rounded to nearest ₹0.01)
 */
export function calculateFairShare(
  totalCost: number,
  totalOccupants: number
): { fairSharePerPerson: number; driverShare: number; passengerContributionAt100: number } {
  if (totalCost <= 0 || totalOccupants < 1) {
    return { fairSharePerPerson: 0, driverShare: 0, passengerContributionAt100: 0 };
  }

  const fairSharePerPerson = Math.round((totalCost / totalOccupants) * 100) / 100;
  const driverShare = fairSharePerPerson; // Driver pays same as passengers
  const passengerContributionAt100 = fairSharePerPerson; // At 100% slider

  return { fairSharePerPerson, driverShare, passengerContributionAt100 };
}

/**
 * Calculate passenger contribution at a given slider percentage.
 * 
 * Formula: Passenger Contribution = Fair Share × Selected Percentage / 100
 * 
 * @param fairSharePerPerson - Fair share per person in ₹
 * @param percentage - Slider percentage (0-100)
 * @returns Passenger contribution in ₹ (rounded to nearest ₹0.01)
 */
export function calculatePassengerContribution(
  fairSharePerPerson: number,
  percentage: number
): number {
  if (percentage < 0) percentage = 0;
  if (percentage > 100) percentage = 100;
  return Math.round((fairSharePerPerson * percentage) / 100 * 100) / 100;
}

/**
 * Update the draft with route metrics and vehicle information.
 * Recalculates the total journey cost, fair share, and contributions.
 * 
 * This is called when the rider selects pickup/destination (providing distance)
 * or changes vehicle type or number of occupants.
 * 
 * @param distanceMeters - Route distance in meters from OSRM
 * @param vehicleKind - Vehicle type (bike, scooter, petrol_car, diesel_car, ev_car)
 * @param totalOccupants - Total number of occupants (driver + passengers)
 */
export function updateRouteAndPricing(
  distanceMeters: number | null,
  vehicleKind: string,
  totalOccupants: number
): RideDraft {
  // 1. Calculate total journey cost
  const { totalCost, costPerKm, distanceKm } = calculateTotalJourneyCost(distanceMeters, vehicleKind);

  // 2. Calculate fair share
  const { fairSharePerPerson, driverShare, passengerContributionAt100 } = calculateFairShare(
    totalCost, totalOccupants
  );

  // 3. Update draft with new pricing state
  const newDraft: RideDraft = {
    ...draft,
    travelTime: draft?.travelTime ?? '',
    returnTime: draft?.returnTime ?? '',
    travelDate: draft?.travelDate ?? '',
    price: passengerContributionAt100, // Set default to 100% contribution
    pricingPercentage: 100,
    vehicleKind,
    distanceKm,
    costPerKm,
    totalJourneyCost: totalCost,
    fairSharePerPerson,
    driverShare,
    breakdown: {
      vehicle_kind: vehicleKind,
      distance_km: distanceKm,
      cost_per_km: costPerKm,
      total_journey_cost: totalCost,
      total_occupants: totalOccupants,
      fair_share_per_person: fairSharePerPerson,
      driver_share: driverShare,
      passenger_contribution: passengerContributionAt100,
      pricing_percentage: 100,
      configuration_used: {
        vehicle_kind: vehicleKind,
        fuel_cost_per_km: getCostPerKm(vehicleKind),
        maintenance_cost_per_km: (getCostPerKm(vehicleKind) - (vehicleKind === 'bike' ? 2.33 :
          vehicleKind === 'scooter' ? 2.63 :
          vehicleKind === 'petrol_car' ? 7.00 :
          vehicleKind === 'diesel_car' ? 4.50 :
          vehicleKind === 'ev_car' ? 1.50 : 0)),
        config_version: '1.0',
      },
    },
  };

  draft = newDraft;
  return newDraft;
}

/**
 * Update the passenger contribution based on slider change.
 * Recalculates the price and updates the draft.
 * 
 * @param percentage - Slider percentage (0-100)
 * @returns Updated draft with new passenger contribution
 */
export function updateSliderPercentage(percentage: number): RideDraft {
  if (!draft) {
    // Create a minimal draft if none exists
    draft = { ...DEFAULT_DRAFT, pricingPercentage: percentage, price: 0 };
  }

  // Clamp percentage to 0-100
  const clampedPercentage = Math.max(0, Math.min(100, percentage));

  // Calculate passenger contribution
  const fairShare = draft.fairSharePerPerson ?? 0;
  const passengerContribution = calculatePassengerContribution(fairShare, clampedPercentage);

  const newDraft: RideDraft = {
    ...draft,
    pricingPercentage: clampedPercentage,
    price: passengerContribution,
    breakdown: {
      ...draft.breakdown,
      passenger_contribution: passengerContribution,
      pricing_percentage: clampedPercentage,
    },
  };

  draft = newDraft;
  return newDraft;
}

/**
 * Get the display text for the contribution slider.
 * Shows the range and current value.
 */
export function getSliderDisplay(draft: RideDraft): {
  estimatedTotal: string;
  recommendedContribution: string;
  minContribution: string;
  maxContribution: string;
  yourContribution: string;
  showMessage: boolean;
} {
  const fairShare = draft.fairSharePerPerson ?? 0;
  const totalCost = draft.totalJourneyCost ?? 0;
  const percentage = draft.pricingPercentage ?? 100;
  const passengerContribution = draft.price ?? 0;
  const vehicleKind = draft.vehicleKind ?? 'car';

  // Determine min/max based on vehicle type
  const costPerKm = getCostPerKm(vehicleKind);
  const minPassengerContribution = 0; // 0% slider
  const maxPassengerContribution = fairShare; // 100% slider

  const showMessage = totalCost > 0 && fairShare > 0;

  return {
    estimatedTotal: `₹${totalCost.toFixed(2)}`,
    recommendedContribution: `₹${fairShare.toFixed(2)} per passenger`,
    minContribution: `₹${minPassengerContribution.toFixed(2)}`,
    maxContribution: `₹${maxPassengerContribution.toFixed(2)}`,
    yourContribution: `₹${passengerContribution.toFixed(2)}`,
    showMessage,
  };
}

/**
 * Get the breakdown explanation text for UI display.
 */
export function getBreakdownText(draft: RideDraft): string {
  const { distanceKm, costPerKm, totalJourneyCost, fairSharePerPerson,
    driverShare, passengerContribution, pricingPercentage, totalOccupants } =
    draft.breakdown ?? {};

  if (!distanceKm || !totalJourneyCost) {
    return 'Calculating journey expenses...';
  }

  const occupantsText = totalOccupants <= 1 ? 'Driver only' : `Driver + ${totalOccupants - 1} passenger${totalOccupants - 1 > 1 ? 's' : ''}`;

  return `
Estimated journey expense: ₹${totalJourneyCost.toFixed(2)}
  Route distance: ${distanceKm.toFixed(1)} km
  Vehicle operating cost: ₹${costPerKm.toFixed(2)}/km
  Total occupants: ${occupantsText}
  Fair share per person: ₹${fairSharePerPerson.toFixed(2)}
  Driver's share: ₹${driverShare.toFixed(2)}
  Your contribution (${pricingPercentage}%): ₹${passengerContribution.toFixed(2)}
  ${showAntiProfitMessage()}
  `.trim();
}

/**
 * Show the anti-profit business rule message.
 */
function showAntiProfitMessage(): string {
  return (
    'You\'re sharing your journey, not running a taxi service. '
    + 'Your contribution is calculated fairly based on shared travel expenses.'
  );
}