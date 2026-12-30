// Types of the parts of miniapp/drive/*.js that the server uses. The files themselves are plain JS, shared with the page.
export interface CarDef { id: string; name: string; price: number; paint?: number; finish?: number; kit?: Record<string, string> }
export interface PartDef { id: string; slot: string; name: string; price: number }
export const CARS: CarDef[];
export const PARTS: Map<string, PartDef>;
export const PAINTS: number[];
export const PAINT_PRICE: number;
export const FINISHES: [string, number][];
export const FULL_RACES: number;
export const LATER: number;
export const GIFT: string;
export const PRIZES: number[];
export const CLASSES: { name: string; from: number; x: number }[];
export const MAPS: { id: string; name: string }[];
export function mapById(id: string): { id: string; name: string } | undefined;
export function tapeTicks(tape: unknown): number;
export interface Run { map: string; car: string; parts: Record<string, string>; seed: number; tape: [number, number, number][]; part?: number }
export function replay(run: Run, from?: string | null, most?: number): { state: string; ticks: number } | {
  place: number; ticks: number; time: number; smash: number; health: number; print: string; prize: number; bonus: number; total: number;
} | null;
