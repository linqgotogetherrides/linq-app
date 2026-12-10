export type CoordinatePair = { latitude: number; longitude: number };

export function coordinateFromLatLon(latitude: number, longitude: number): CoordinatePair {
  return { latitude, longitude };
}

export function isValidCoordinate(value: unknown): value is CoordinatePair {
  if (!value || typeof value !== 'object') return false;
  const coordinate = value as Partial<CoordinatePair>;
  return Number.isFinite(coordinate.latitude) &&
    Number.isFinite(coordinate.longitude) &&
    (coordinate.latitude as number) >= -90 &&
    (coordinate.latitude as number) <= 90 &&
    (coordinate.longitude as number) >= -180 &&
    (coordinate.longitude as number) <= 180;
}
