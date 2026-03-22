import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const META_PATH = resolve(__dirname, "..", "data", "tasks-meta.json");
const PROFILE_PATH = resolve(__dirname, "..", "data", "profile.json");

// --- Task Metadata Types ---

export type Quadrant =
  | "urgent-important"
  | "not-urgent-important"
  | "urgent-not-important"
  | "not-urgent-not-important";

export type EnergyLevel = "high" | "medium" | "low";

export interface TaskMeta {
  quadrant: Quadrant;
  energyLevel: EnergyLevel;
  estimatedMinutes: number;
  calendarEventId?: string;   // ID of the time block calendar event we created
  scheduledFor?: string;      // ISO 8601 datetime of scheduled slot
  ticklerEventId?: string;    // ID of the tickler calendar reminder event
  createdAt: string;          // ISO 8601
}

// --- Energy Profile Types ---

export interface EnergyWindow {
  energyLevel: EnergyLevel;
  startHour: number;    // 0-23
  startMinute: number;  // 0 or 30
  endHour: number;
  endMinute: number;
}

export interface EnergyProfile {
  windows: EnergyWindow[];
}

export const DEFAULT_PROFILE: EnergyProfile = {
  windows: [
    { energyLevel: "high",   startHour: 9,  startMinute: 0, endHour: 11, endMinute: 0 },
    { energyLevel: "medium", startHour: 11, startMinute: 0, endHour: 13, endMinute: 0 },
    { energyLevel: "low",    startHour: 13, startMinute: 0, endHour: 15, endMinute: 0 },
    { energyLevel: "medium", startHour: 15, startMinute: 0, endHour: 17, endMinute: 0 },
    { energyLevel: "low",    startHour: 17, startMinute: 0, endHour: 18, endMinute: 0 },
  ],
};

// --- Task Metadata Store ---

function ensureDir(filePath: string): void {
  const dir = dirname(filePath);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

export function loadMeta(): Record<string, TaskMeta> {
  if (!existsSync(META_PATH)) return {};
  const raw = readFileSync(META_PATH, "utf-8");
  return JSON.parse(raw) as Record<string, TaskMeta>;
}

export function saveMeta(data: Record<string, TaskMeta>): void {
  ensureDir(META_PATH);
  writeFileSync(META_PATH, JSON.stringify(data, null, 2), "utf-8");
}

export function setMeta(taskId: string, meta: TaskMeta): void {
  const data = loadMeta();
  data[taskId] = meta;
  saveMeta(data);
}

export function getMeta(taskId: string): TaskMeta | undefined {
  return loadMeta()[taskId];
}

export function updateMeta(taskId: string, updates: Partial<TaskMeta>): void {
  const data = loadMeta();
  if (data[taskId]) {
    data[taskId] = { ...data[taskId], ...updates };
    saveMeta(data);
  }
}

export function deleteMeta(taskId: string): void {
  const data = loadMeta();
  delete data[taskId];
  saveMeta(data);
}

export function listMetaByFilter(
  filter: Partial<TaskMeta>
): Array<{ taskId: string } & TaskMeta> {
  const data = loadMeta();
  return Object.entries(data)
    .filter(([, meta]) =>
      Object.entries(filter).every(
        ([k, v]) => meta[k as keyof TaskMeta] === v
      )
    )
    .map(([taskId, meta]) => ({ taskId, ...meta }));
}

// --- Energy Profile Store ---

export function loadProfile(): EnergyProfile {
  if (!existsSync(PROFILE_PATH)) return DEFAULT_PROFILE;
  const raw = readFileSync(PROFILE_PATH, "utf-8");
  return JSON.parse(raw) as EnergyProfile;
}

export function saveProfile(profile: EnergyProfile): void {
  ensureDir(PROFILE_PATH);
  writeFileSync(PROFILE_PATH, JSON.stringify(profile, null, 2), "utf-8");
}
