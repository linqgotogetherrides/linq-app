import assert from 'node:assert/strict';
import test from 'node:test';
import { canAddBookingPassenger, MAX_BOOKING_PASSENGERS } from '../bookingLimit.ts';

test('booking passenger count is capped at two and available seats', () => {
  assert.equal(MAX_BOOKING_PASSENGERS, 2);
  assert.equal(canAddBookingPassenger(1), true);
  assert.equal(canAddBookingPassenger(2), false);
});
