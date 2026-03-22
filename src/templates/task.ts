import { TimedEventParams } from "../calendar.js";

// --- Customizable Constants ---

const COLOR_ID = "5"; // Banana (yellow) — distinct from flights (blue), lodging (green), reading (lavender)
const TITLE_FORMAT = (title: string) => `🗂 ${title}`;

// Ownership tag embedded in event description so rearrange/delete only touch our events
export const OWNERSHIP_TAG = (taskId: string) => `[gcal-mcp:task:${taskId}]`;

// Regex to extract taskId from an event description
export const OWNERSHIP_TAG_PATTERN = /\[gcal-mcp:task:([^\]]+)\]/;

// --- Types ---

export interface TaskBlockParams {
  taskId: string;
  title: string;
  startDateTime: string; // ISO 8601 local, e.g. "2026-03-03T09:00:00"
  endDateTime: string;   // ISO 8601 local
  timeZone: string;      // IANA
  notes?: string;
  quadrant: string;
  energyLevel: string;
}

// --- Builder ---

const QUADRANT_LABELS: Record<string, string> = {
  "urgent-important":         "🔴 Urgent + Important",
  "not-urgent-important":     "🟡 Not Urgent + Important",
  "urgent-not-important":     "🟠 Urgent + Not Important",
  "not-urgent-not-important": "⚪ Low Priority",
};

const ENERGY_LABELS: Record<string, string> = {
  high:   "⚡ High energy",
  medium: "🔋 Medium energy",
  low:    "💤 Low energy",
};

/**
 * Build a timed calendar event representing a task time block.
 * The ownership tag at the end of the description lets rearrange/delete
 * identify events created by this system.
 */
export function buildTaskBlock(params: TaskBlockParams): TimedEventParams {
  const quadrantLabel = QUADRANT_LABELS[params.quadrant] ?? params.quadrant;
  const energyLabel = ENERGY_LABELS[params.energyLevel] ?? params.energyLevel;

  const descriptionParts = [
    `${quadrantLabel} | ${energyLabel}`,
    params.notes ? `\n${params.notes}` : "",
    `\n\n${OWNERSHIP_TAG(params.taskId)}`,
  ];

  return {
    summary: TITLE_FORMAT(params.title),
    description: descriptionParts.filter(Boolean).join(""),
    startDateTime: params.startDateTime,
    startTimeZone: params.timeZone,
    endDateTime: params.endDateTime,
    endTimeZone: params.timeZone,
    colorId: COLOR_ID,
  };
}
