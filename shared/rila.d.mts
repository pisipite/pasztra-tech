export type RilaTown = { id: string; name: string; latitude: number; longitude: number };
export const RILA_BOUNDS: { south: number; north: number; west: number; east: number };
export const RILA_TOWNS: readonly RilaTown[];
export function nearestRilaTown(latitude: number, longitude: number): RilaTown;
export function decodeRilaSnapshot<T>(snapshot: unknown): Promise<T>;
export function validRilaValue(key: "pm25" | "pm10" | "temperature" | "humidity" | "pressure", value: unknown): value is number;
