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
 * Fair ride cost-sharing pricing: drivers only recover proportional travel expenses.
 * Passengers pay for the route sections they actually share with the driver.
 * No driver profit is possible - backend RPC enforcement is the source of truth.
 */

export type RideDraft = {
  travelTime: string;
  returnTime: string;
  travelDate: string;
  price: number; // Passenger contribution in ₹ (at current slider percentage)
  pricingPercentage: number; // 0-100 slider percentage
  vehicleKind: string; // bike, scooter, petrol_car, diesel_car, ev_car
  distanceKm?: number; // Total route distance in km
  costPerKm?: number; // Operating cost per km for the vehicle
  totalJourneyCost?: number; // Total journey expense in ₹
  fairSharePerPerson?: number; // Fair share per occupant in ₹ (total model)
  driverShare?: number; // Driver's proportional share
  // Segment-based breakdown: each passenger's share per route segment
  segmentBreakdown?: Array<{
    segmentIndex: number;
    startKm: number;
    endKm: number;
    segmentDistanceKm: number;
    occupants: number; // driver + passengers sharing this segment
    costPerKm: number;
    segmentCost: number; // = segmentDistanceKm * costPerKm
    perPersonShare: number; // = segmentCost / occupants
    passengerShare: number; // perPersonShare if passenger is on board, 0 otherwise
  }>;
  // Per-passenger accumulated contributions
  passengerContributions?: Record<string, number>; // passengerSub -> ₹ contribution
  // Total accumulated per passenger (after slider percentage applied)
  accumulatedContributions?: Record<string, number>; // passengerSub -> ₹ contribution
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
  distanceKm: 0,
  costPerKm: 3.08, // default: bike, but car is common fallback
  totalJourneyCost: 0,
  fairSharePerPerson: 0,
  driverShare: 0,
  segmentBreakdown: [],
  passengerContributions: {},
  accumulatedContributions: {},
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
 * Calculate fair share per person for a ride (total-pool model).
 * 
 * Formula: Fair Share Per Person = Total Journey Cost / Total Number of Occupants
 * 
 * The driver is also a participant and pays their proportional share.
 * 
 * @param totalCost - Total journey cost in ₹
 * @param totalOccupants - Number of occupants (driver + passengers)
 * @returns { fairSharePerPerson, driverShare, passengerContributionAt100 }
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
 * Sample a route at fixed distance intervals.
 * Uses the existing sampleRoutePoints function from the routing system.
 * 
 * @param route - OSRM route geometry
 * @param intervalKm - Sampling interval in km (default: 0.15 km = 150m)
 * @returns Sampled coordinates along the route
 */
export function sampleRoutePoints(
  route: RouteGeometry,
  intervalKm: number = 0.15
): Coordinates[] {
  const coords = route.coordinates;
  if (coords.length === 0) return [];

  const sampled: Coordinates[] = [];
  sampled.push({ latitude: coords[0][1], longitude: coords[0][0] });

  let accumulatedDist = 0;

  for (let i = 0; i < coords.length - 1; i++) {
    const p1 = { latitude: coords[i][1], longitude: coords[i][0] };
    const p2 = { latitude: coords[i + 1][1], longitude: coords[i + 1][0] };
    const segmentDist = haversineDistanceKm(p1, p2);

    if (segmentDist === 0) continue;

    accumulatedDist += segmentDist;

    if (accumulatedDist >= intervalKm) {
      sampled.push(p2);
      accumulatedDist = 0;
    }
  }

  // Always ensure destination point is included
  const lastCoord = coords[coords.length - 1];
  const lastPoint = { latitude: lastCoord[1], longitude: lastCoord[0] };
  const prevPoint = sampled[sampled.length - 1];
  if (!prevPoint || haversineDistanceKm(prevPoint, lastPoint) > 0.05) {
    sampled.push(lastPoint);
  }

  return sampled;
}

/**
 * Calculate segment-based contributions for a ride.
 * 
 * This is the core pricing engine that determines how much each passenger
 * should pay based on the portions of the route they actually share with the driver.
 * 
 * @param routeGeometry - OSRM route geometry (LineString [lon, lat])
 * @param driverPickup - Driver's pickup coordinates
 * @param driverDrop - Driver's drop-off coordinates
 * @param passengers - Array of passenger objects with pickup/drop coordinates and sub/id
 * @param vehicleKind - Vehicle type for cost per km calculation
 * @returns Object with total cost, fair share, driver share, and per-passenger contributions
 */
export function calculateSegmentBasedContributions(
  routeGeometry: RouteGeometry,
  driverPickup: Coordinates,
  driverDrop: Coordinates,
  passengers: Array<{
    sub: string;
    pickup: Coordinates;
    drop: Coordinates;
    name?: string;
  }>,
  vehicleKind: string
): {
  totalCost: number;
  costPerKm: number;
  distanceKm: number;
  fairSharePerPerson: number; // total-pool model
  driverShare: number;
  passengerBaseContributions: Record<string, number>; // passenger sub -> ₹ (at 100%)
  passengerAccumulatedContributions: Record<string, number>; // after slider percentage
  segmentBreakdown: Array<{
    segmentIndex: number;
    startKm: number;
    endKm: number;
    segmentDistanceKm: number;
    occupants: number;
    costPerKm: number;
    segmentCost: number;
    perPersonShare: number;
    passengersOnBoard: string[]; // passenger subs sharing this segment
  }>;
} {
  // 1. Calculate total journey cost
  const { totalCost, costPerKm, distanceKm } = calculateTotalJourneyCost(
    undefined, // distance will be calculated from route geometry
    vehicleKind
  );

  // Recalculate distance from route geometry
  const routeLengthKm = calculateRouteLengthKm(routeGeometry);
  const finalCostKm = Math.round(routeLengthKm * 100) / 100;
  const finalTotalCost = Math.round(finalCostKm * costPerKm * 100) / 100;

  // 2. Calculate total-pool fair share
  const totalOccupants = 1 + passengers.length; // driver + passengers
  const { fairSharePerPerson, driverShare } = calculateFairShare(
    finalTotalCost, totalOccupants
  );

  // 3. Sample the route at regular intervals
  const samples = sampleRoutePoints(routeGeometry, 0.15); // 150m intervals

  // 4. For each segment between consecutive samples, determine occupants
  const segmentBreakdown: Array<{
    segmentIndex: number;
    startKm: number;
    endKm: number;
    segmentDistanceKm: number;
    occupants: number;
    costPerKm: number;
    segmentCost: number;
    perPersonShare: number;
    passengersOnBoard: string[];
  }> = [];

  let accumulatedDist = 0;
  let lastSampleKm = 0;

  for (let i = 0; i < samples.length - 1; i++) {
    const sampleA = samples[i];
    const sampleB = samples[i + 1];

    // Distance of this segment
    const segDistKm = haversineDistanceKm(sampleA, sampleB);
    if (segDistKm <= 0) continue;

    accumulatedDist += segDistKm;
    const endKm = Math.round(accumulatedDist * 100) / 100;
    const startKm = Math.round((accumulatedDist - segDistKm) * 100) / 100;

    // Determine which passengers are on board this segment
    // A passenger is on board if they are in the car at this point along the route
    const passengersOnBoard: string[] = [];

    for (const passenger of passengers) {
      // Check if passenger is on board at this segment
      // A passenger is on board if their pickup is before this segment
      // and their drop is after this segment, along the route direction
      const pickupBeforeSegment = haversineDistanceKm(
        sampleA,
        passenger.pickup
      ) <= haversineDistanceKm(sampleB, passenger.pickup) + 0.5; // allow 0.5km tolerance

      const dropAfterSegment = haversineDistanceKm(
        sampleA,
        passenger.drop
      ) >= haversineDistanceKm(sampleB, passenger.drop) - 0.5; // allow 0.5km tolerance

      // Passenger is on board if pickup is before OR at this segment
      // AND drop is after this segment (i.e., they haven't been dropped yet)
      // AND the route direction is consistent
      if (pickupBeforeSegment && dropAfterSegment) {
        passengersOnBoard.push(passenger.sub);
      }
    }

    const onboardCount = 1 + passengersOnBoard.length; // +1 for driver
    const segmentCost = Math.round(segDistKm * costPerKm * 100) / 100;
    const perPersonShare = Math.round(segmentCost / onboardCount * 100) / 100;

    segmentBreakdown.push({
      segmentIndex: i,
      startKm: startKm,
      endKm: endKm,
      segmentDistanceKm: segDistKm,
      occupants: onboardCount,
      costPerKm: costPerKm,
      segmentCost: segmentCost,
      perPersonShare: perPersonShare,
      passengersOnBoard: passengersOnBoard,
    });
  }

  // 5. Calculate each passenger's base contribution (at 100% slider)
  //    = sum of per-person shares for all segments they are on board
  const passengerBaseContributions: Record<string, number> = {};
  const passengerSegmentCounts: Record<string, number> = {}; // track how many segments each passenger is on

  for (const segment of segmentBreakdown) {
    for (const passengerSub of segment.passengersOnBoard) {
      if (!passengerBaseContributions[passengerSub]) {
        passengerBaseContributions[passengerSub] = 0;
      }
      passengerBaseContributions[passengerSub] = Math.round(
        (passengerBaseContributions[passengerSub] + segment.perPersonShare) * 100
      ) / 100;
      passengerSegmentCounts[passengerSub] = (passengerSegmentCounts[passengerSub] || 0) + 1;
    }
  }

  // 6. Driver's base contribution = total cost - sum of passenger base contributions
  const sumPassengerBase = Object.values(passengerBaseContributions).reduce(
    (sum, val) => sum + val, 0
  );
  const driverBaseContribution = Math.round(
    (finalTotalCost - sumPassengerBase) * 100
  ) / 100;

  // 7. Apply slider percentage to get actual contributions
  const percentage = 100; // default; will be updated by UI slider
  const passengerAccumulatedContributions: Record<string, number> = {};

  for (const [sub, baseContribution] of Object.entries(passengerBaseContributions)) {
    passengerAccumulatedContributions[sub] = calculatePassengerContribution(
      baseContribution, percentage
    );
  }

  // Ensure driver's share makes the total add up
  const sumAccumulatedPassengers = Object.values(passengerAccumulatedContributions).reduce(
    (sum, val) => sum + val, 0
  );
  const driverActualContribution = Math.round(
    (finalTotalCost - sumAccumulatedPassengers) * 100
  ) / 100;

  return {
    totalCost: finalTotalCost,
    costPerKm: costPerKm,
    distanceKm: finalCostKm,
    fairSharePerPerson: fairSharePerPerson, // total-pool model: total_cost / occupants
    driverShare: driverActualContribution, // driver's actual contribution at current percentage
    passengerBaseContributions,
    passengerAccumulatedContributions,
    segmentBreakdown,
  };
}

/**
 * Update the draft with route metrics and segment-based pricing.
 * Recalculates all pricing state including total cost, fair share,
 * driver share, per-passenger contributions, and segment breakdown.
 * 
 * This is called when the rider selects pickup/destination (providing route geometry),
 * changes vehicle type, or changes the number of occupants.
 * 
 * @param routeGeometry - OSRM route geometry (LineString [lon, lat])
 * @param driverPickup - Driver's pickup coordinates { latitude, longitude }
 * @param driverDrop - Driver's drop-off coordinates { latitude, longitude }
 * @param passengers - Array of passenger objects with pickup/drop coordinates and sub/id
 * @param totalOccupants - Total number of occupants (1 driver + passengers)
 * @param vehicleKind - Vehicle type (bike, scooter, petrol_car, diesel_car, ev_car)
 */
export function updateRouteAndSegmentPricing(
  routeGeometry: RouteGeometry,
  driverPickup: Coordinates,
  driverDrop: Coordinates,
  passengers: Array<{
    sub: string;
    pickup: Coordinates;
    drop: Coordinates;
    name?: string;
  }>,
  totalOccupants: number,
  vehicleKind: string
): RideDraft {
  // 1. Calculate segment-based contributions
  const contributions = calculateSegmentBasedContributions(
    routeGeometry,
    driverPickup,
    driverDrop,
    passengers,
    vehicleKind
  );

  // 2. Determine pricing percentage (default 100)
  const pricingPercentage = 100;

  // 3. Build the draft with all pricing state
  const passengerContributionsObj: Record<string, number> = {};
  const accumulatedContributionsObj: Record<string, number> = {};

  for (const [sub, baseContribution] of Object.entries(
    contributions.passengerBaseContributions
  )) {
    passengerContributionsObj[sub] = baseContribution; // at 100%
    accumulatedContributionsObj[sub] = contributions.passengerAccumulatedContributions[sub];
  }

  // 4. Build segment breakdown for UI display
  const breakdownForDraft = contributions.segmentBreakdown.map((seg, idx) => ({
    segmentIndex: idx,
    startKm: seg.startKm,
    endKm: seg.endKm,
    segmentDistanceKm: seg.segmentDistanceKm,
    occupants: seg.occupants,
    costPerKm: seg.costPerKm,
    segmentCost: seg.segmentCost,
    perPersonShare: seg.perPersonShare,
    passengersOnBoard: seg.passengersOnBoard,
  }));

  // 5. Calculate driver's total share at current percentage
  const driverShareAtPercentage = calculatePassengerContribution(
    contributions.driverShare, pricingPercentage
  );

  // 6. Build the new draft
  const newDraft: RideDraft = {
    ...DEFAULT_DRAFT,
    travelTime: '',
    returnTime: '',
    travelDate: '',
    vehicleKind,
    distanceKm: contributions.distanceKm,
    costPerKm: contributions.costPerKm,
    totalJourneyCost: contributions.totalCost,
    fairSharePerPerson: contributions.fairSharePerPerson,
    pricingPercentage,
    price: contributions.passengerAccumulatedContributions['passenger_1'] || 0, // default passenger
    driverShare: contributions.driverShare,
    segmentBreakdown: breakdownForDraft,
    passengerContributions: contributions.passengerBaseContributions,
    accumulatedContributions: contributions.passengerAccumulatedContributions,
  };

  // Store per-passenger contributions in a more accessible way
  // (the draft's accumulatedContributions is a Record keyed by passenger sub)
  // For backward compatibility with existing code that uses 'price', set price to
  // the first passenger's contribution as a default display value
  newDraft.price = contributions.passengerAccumulatedContributions['passenger_1'] || 0;

  draft = newDraft;
  return newDraft;
}

/**
 * Update the passenger contribution based on slider change.
 * Recalculates the price and updates the draft with new slider percentage.
 * 
 * @param percentage - Slider percentage (0-100)
 * @returns Updated draft with new passenger contribution
 */
export function updateSliderPercentage(percentage: number): RideDraft {
  if (!draft) {
    // Create a minimal draft if none exists
    draft = { ...DEFAULT_DRAFT, pricingPercentage: percentage, price: 0 };
    return draft;
  }

  // Clamp percentage to 0-100
  const clampedPercentage = Math.max(0, Math.min(100, percentage));

  // Recalculate all contributions at the new percentage
  // We need the route data and passengers to recalculate, but since we don't have
  // it here, we'll update what we can based on existing draft state
  const percentageStr = clampedPercentage.toString();

  // Update pricing percentage
  draft.pricingPercentage = clampedPercentage;

  // Recalculate passenger contributions using the stored base contributions
  // If we have accumulated contributions, re-apply the new percentage
  if (draft.accumulatedContributions) {
    for (const [sub, baseContribution] of Object.entries(
      draft.accumulatedContributions
    )) {
      // The stored value is already at some percentage; we need to recompute.
      // For simplicity, recalculate from the base contribution if available,
      // otherwise keep the existing value.
      if (draft.passengerBaseContributions && draft.passengerBaseContributions[sub]) {
        draft.accumulatedContributions[sub] = calculatePassengerContribution(
          draft.passengerBaseContributions[sub],
          clampedPercentage
        );
      }
    }
  }

  // Update the displayed price (use first passenger's contribution as default)
  if (draft.accumulatedContributions && Object.keys(draft.accumulatedContributions).length > 0) {
    const firstSub = Object.keys(draft.accumulatedContributions)[0];
    draft.price = draft.accumulatedContributions[firstSub];
  } else {
    draft.price = 0;
  }

  // Recalculate driver share to ensure total adds up
  // driver = total_cost - sum(passengers at current percentage)
  let sumPassengers = 0;
  if (draft.accumulatedContributions) {
    sumPassengers = Object.values(draft.accumulatedContributions).reduce(
      (sum, val) => sum + val,
      0
    );
  }
  // We need totalJourneyCost for this - if available, recalculate driver share
  if (draft.totalJourneyCost) {
    draft.driverShare = Math.round(
      (draft.totalJourneyCost - sumPassengers) * 100
    ) / 100;
  }

  return draft;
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
  segmentInfo?: string;
} {
  const fairShare = draft.fairSharePerPerson ?? 0;
  const totalCost = draft.totalJourneyCost ?? 0;
  const percentage = draft.pricingPercentage ?? 100;
  const passengerContribution = draft.price ?? 0;
  const vehicleKind = draft.vehicleKind ?? 'car';

  // Determine min/max based on vehicle type
  const costPerKm = getCostPerKm(vehicleKind);
  const minPassengerContribution = 0; // 0% slider
  const maxPassengerContribution = fairShare; // 100% slider (total-pool model)

  const showMessage = totalCost > 0 && fairShare > 0;

  // Build segment info if available
  let segmentInfo = '';
  if (draft.segmentBreakdown && draft.segmentBreakdown.length > 0) {
    const firstSeg = draft.segmentBreakdown[0];
    segmentInfo = `
Segments: ${draft.segmentBreakdown.length} route segments.
Driver shares cost per segment based on onboard passengers.
Each passenger pays for segments they share with driver.
`;
  }

  return {
    estimatedTotal: `₹${totalCost.toFixed(2)}`,
    recommendedContribution: `₹${fairShare.toFixed(2)} per passenger (total-pool model)`,
    minContribution: `₹${minPassengerContribution.toFixed(2)}`,
    maxContribution: `₹${maxPassengerContribution.toFixed(2)}`,
    yourContribution: `₹${passengerContribution.toFixed(2)}`,
    showMessage,
    segmentInfo,
  };
}

/**
 * Get the breakdown explanation text for UI display.
 */
export function getBreakdownText(draft: RideDraft): string {
  const { distanceKm, costPerKm, totalJourneyCost, fairSharePerPerson,
    driverShare, passengerContribution, pricingPercentage, totalOccupants }
    = draft.segmentBreakdown?.[0] ?? {};

  if (!distanceKm || !totalJourneyCost) {
    return 'Calculating journey expenses...';
  }

  const occupantsText = totalOccupants <= 1 ? 'Driver only' : `Driver + ${totalOccupants - 1} passenger${totalOccupants - 1 > 1 ? 's' : ''}`;

  // Try to show segment-based info if available
  let segmentDetails = '';
  if (draft.segmentBreakdown && draft.segmentBreakdown.length > 0) {
    segmentDetails = `
Segment-based allocation:
`;
    for (const seg of draft.segmentBreakdown.slice(0, 3)) { // Show first 3 segments
      segmentDetails += `
  Segment ${seg.segmentIndex + 1}: ${seg.startKm}-${seg.endKm}km,
  ${seg.occupants} occupants, ₹${seg.perPersonShare}/person share.
`;
    }
    if (draft.segmentBreakdown.length > 3) {
      segmentDetails += `  ... and ${draft.segmentBreakdown.length - 3} more segments.`;
    }
  }

  return `
Estimated journey expense: ₹${totalJourneyCost.toFixed(2)}
  Route distance: ${distanceKm.toFixed(1)} km
  Vehicle operating cost: ₹${costPerKm.toFixed(2)}/km
  Total occupants: ${occupantsText}
  Fair share per person (total-pool): ₹${fairSharePerPerson.toFixed(2)}
  Driver's share: ₹${driverShare.toFixed(2)}
  Your contribution (${pricingPercentage}%): ₹${passengerContribution.toFixed(2)}
${segmentDetails}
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

/**
 * Calculate a passenger's occupancy of a route segment.
 * Determines if a passenger is sharing a particular portion of the driver's route.
 * 
 * @param sampleA - Start of segment coordinates
 * @param sampleB - End of segment coordinates
 * @param passengerPickup - Passenger's pickup coordinates
 * @param passengerDrop - Passenger's drop coordinates
 * @returns true if passenger is on board this segment
 */
export function isPassengerOnSegment(
  sampleA: Coordinates,
  sampleB: Coordinates,
  passengerPickup: Coordinates,
  passengerDrop: Coordinates
): boolean {
  // Check if the sample segment overlaps with the passenger's trip
  // A passenger is on board if their pickup is before this segment
  // and their drop is after this segment
  const pickupAtStart = haversineDistanceKm(sampleA, passengerPickup) < 
    haversineDistanceKm(sampleB, passengerPickup) + 1; // 1km tolerance
  const dropAtEnd = haversineDistanceKm(sampleA, passengerDrop) > 
    haversineDistanceKm(sampleB, passengerDrop) - 1; // 1km tolerance
  
  return pickupAtStart && dropAtEnd;
}