import { TimedEventParams } from "../calendar.js";
import { Article } from "../reading-queue.js";
import { ReadingWindow } from "../config.js";

// --- Customizable Constants ---
// Forkers: modify the color or title format here.
// Reading window times are configured in config.default.json (override via config.json).

const TITLE_FORMAT = (title: string) => `Read: ${title}`;
const COLOR_ID = "1"; // Lavender (light purple)

// --- Builder ---

/**
 * Build a reading event for a specific reading window.
 * @param article The queued article
 * @param date YYYY-MM-DD of the slot
 * @param window The reading window to schedule into
 * @param timeZone IANA timezone
 */
export function buildReadingEvent(
  article: Article,
  date: string,
  window: ReadingWindow,
  timeZone: string
): TimedEventParams {
  const pad = (n: number) => n.toString().padStart(2, "0");

  const startDateTime = `${date}T${pad(window.hour)}:${pad(window.minute)}:00`;

  const endMinutes = window.minute + window.durationMinutes;
  const endHour = window.hour + Math.floor(endMinutes / 60);
  const endMinute = endMinutes % 60;
  const endDateTime = `${date}T${pad(endHour)}:${pad(endMinute)}:00`;

  const description = [
    article.url,
    article.notes ? `\nNotes: ${article.notes}` : "",
  ]
    .filter(Boolean)
    .join("");

  return {
    summary: TITLE_FORMAT(article.title),
    description,
    startDateTime,
    startTimeZone: timeZone,
    endDateTime,
    endTimeZone: timeZone,
    colorId: COLOR_ID,
  };
}
