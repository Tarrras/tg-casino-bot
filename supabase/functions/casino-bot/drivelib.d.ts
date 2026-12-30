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
export interface Run { map: string; car: string; parts: Record<string, string>; seed: number; tape: [number, number, number][]; part?: number; stage?: string | null }
export function replay(run: Run, from?: string | null, most?: number): { state: string; ticks: number } | {
  place: number; ticks: number; time: number; smash: number; health: number; broke: number; fly: number; boss: boolean; print: string; prize: number; bonus: number; total: number;
} | null;
export interface Spec { [k: string]: unknown }
export function specOf(car: CarDef, parts?: Record<string, string>): Spec;
export interface Stage { id: string; map: string; kind: "place" | "boss" | "smash" | "fly" | "time" | "care"; goal: number[]; laps: number; league: number }
export interface League { id: string; name: string; cls: string; star: number; boss: { name: string; car: string; color: number; parts: Record<string, string> }; stages: Stage[] }
export const CHAPTERS: League[];
export const SPARE: number;
export function stageById(id: unknown): Stage | null;
export function isBoss(s: Stage): boolean;
export function stageOpen(s: Stage, stars: Record<string, number>): boolean;
export function starsFor(s: Stage, out: { place: number; time: number; broke: number; fly: number; health: number; boss: boolean }): number;
export function fits(s: Stage, spec: Spec): boolean;
