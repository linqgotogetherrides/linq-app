import assert from 'node:assert/strict';
import test from 'node:test';
import { greetingForLocalTime } from '../localGreeting.ts';

test('greeting follows local device hours', () => {
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 4)), 'Good night');
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 5)), 'Good morning');
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 11)), 'Good morning');
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 12)), 'Good afternoon');
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 17)), 'Good evening');
  assert.equal(greetingForLocalTime(new Date(2026, 0, 1, 21)), 'Good night');
});
