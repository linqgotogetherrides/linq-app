export const MAX_BOOKING_PASSENGERS = 2;

export function canAddBookingPassenger(currentCount: number): boolean {
  return currentCount < MAX_BOOKING_PASSENGERS;
}
