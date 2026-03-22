import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { authorize } from "./auth.js";
import { createTimedEvent, createAllDayEvent, listEventsInRange, getEvent, deleteEvent } from "./calendar.js";
import { buildFlightEvent } from "./templates/flight.js";
import { buildLodgingEvents } from "./templates/lodging.js";
import { buildReadingEvent } from "./templates/reading.js";
import { buildTaskBlock, OWNERSHIP_TAG_PATTERN } from "./templates/task.js";
import { addArticle, listQueue, removeArticle } from "./reading-queue.js";
import { loadConfig } from "./config.js";
import {
  getOrCreateTaskList,
  createTask,
  listTasks,
  updateTask,
  completeTask,
} from "./tasks.js";
import {
  loadMeta,
  setMeta,
  getMeta,
  updateMeta,
  loadProfile,
  saveProfile,
  DEFAULT_PROFILE,
  type TaskMeta,
  type EnergyLevel,
  type Quadrant,
  type EnergyProfile,
} from "./tasks-meta.js";
import { google } from "googleapis";

/** Zero-pad a number to 2 digits. */
const pad = (n: number) => n.toString().padStart(2, "0");

const server = new McpServer({
  name: "gcal-mcp",
  version: "1.0.0",
});

// Load configuration
const config = loadConfig();
const READING_WINDOWS = config.readingWindows;

// Authorize and create API clients once at startup
let auth;
try {
  auth = await authorize();
} catch (e) {
  console.error(
    "Failed to authorize with Google. Run `npm run auth` to set up credentials.\n" +
    (e instanceof Error ? e.message : String(e))
  );
  process.exit(1);
}
const calendar = google.calendar({ version: "v3", auth });
const tasksClient = google.tasks({ version: "v1", auth });

// Lazy-init: defer Tasks API call so the MCP server can still start even if
// Google Tasks API is not yet enabled or propagating.
let _taskListId: string | null = null;
async function getTaskListId(): Promise<string> {
  if (!_taskListId) {
    _taskListId = await getOrCreateTaskList(tasksClient);
  }
  return _taskListId;
}

// --- Flight Tool ---

server.tool(
  "create_flight_event",
  "Create a Google Calendar event for a flight. Provide extracted flight details from a confirmation email. The event spans from departure to arrival with timezone-aware times.",
  {
    airline: z.string().describe("Airline name (e.g., American Airlines)"),
    flightNumber: z.string().describe("Flight number (e.g., 1234)"),
    confirmationNumber: z.string().describe("Booking confirmation number"),
    departureAirport: z
      .string()
      .describe("Departure airport code (e.g., SFO)"),
    departureTerminal: z
      .string()
      .optional()
      .describe("Departure terminal (e.g., T3)"),
    departureDateTime: z
      .string()
      .describe("Departure date and time in ISO 8601 (e.g., 2026-03-15T14:00:00)"),
    departureTimeZone: z
      .string()
      .describe("IANA timezone for departure (e.g., America/Los_Angeles)"),
    arrivalAirport: z.string().describe("Arrival airport code (e.g., JFK)"),
    arrivalTerminal: z
      .string()
      .optional()
      .describe("Arrival terminal (e.g., T4)"),
    arrivalDateTime: z
      .string()
      .describe("Arrival date and time in ISO 8601 (e.g., 2026-03-15T22:30:00)"),
    arrivalTimeZone: z
      .string()
      .describe("IANA timezone for arrival (e.g., America/New_York)"),
  },
  async (params) => {
    const event = buildFlightEvent(params);
    const created = await createTimedEvent(calendar, event);
    return {
      content: [
        {
          type: "text" as const,
          text: `Flight event created!\nID: ${created.id}\nLink: ${created.htmlLink}`,
        },
      ],
    };
  }
);

// --- Lodging Tool ---

server.tool(
  "create_lodging_event",
  "Create Google Calendar events for a hotel or Airbnb stay. Creates 3 events: a multi-day all-day event, a timed check-in event, and a timed check-out event. Provide extracted details from a booking confirmation.",
  {
    propertyName: z.string().describe("Name of the property (e.g., Downtown Loft)"),
    propertyType: z
      .string()
      .describe("Type of lodging (e.g., Airbnb, Hotel, Hostel)"),
    city: z.string().describe("City name (e.g., Austin)"),
    address: z.string().describe("Full street address"),
    confirmationNumber: z.string().describe("Booking confirmation number"),
    checkInDate: z.string().describe("Check-in date (YYYY-MM-DD)"),
    checkInTime: z
      .string()
      .describe("Check-in time in HH:MM 24h format (e.g., 15:00)"),
    checkOutDate: z.string().describe("Check-out date (YYYY-MM-DD)"),
    checkOutTime: z
      .string()
      .describe("Check-out time in HH:MM 24h format (e.g., 11:00)"),
    timeZone: z
      .string()
      .describe("IANA timezone for the property (e.g., America/Chicago)"),
  },
  async (params) => {
    const events = buildLodgingEvents(params);
    const results: { type: string; id?: string; link?: string; error?: string }[] = [];

    // Create all-day span event
    try {
      const allDay = await createAllDayEvent(calendar, events.allDay);
      results.push({ type: "stay", id: allDay.id!, link: allDay.htmlLink! });
    } catch (e) {
      results.push({
        type: "stay",
        error: e instanceof Error ? e.message : String(e),
      });
    }

    // Create check-in event
    try {
      const checkIn = await createTimedEvent(calendar, events.checkIn);
      results.push({
        type: "check-in",
        id: checkIn.id!,
        link: checkIn.htmlLink!,
      });
    } catch (e) {
      results.push({
        type: "check-in",
        error: e instanceof Error ? e.message : String(e),
      });
    }

    // Create check-out event
    try {
      const checkOut = await createTimedEvent(calendar, events.checkOut);
      results.push({
        type: "check-out",
        id: checkOut.id!,
        link: checkOut.htmlLink!,
      });
    } catch (e) {
      results.push({
        type: "check-out",
        error: e instanceof Error ? e.message : String(e),
      });
    }

    const summary = results
      .map((r) =>
        r.error
          ? `${r.type}: FAILED — ${r.error}`
          : `${r.type}: created (ID: ${r.id})`
      )
      .join("\n");

    const links = results
      .filter((r) => r.link)
      .map((r) => r.link)
      .join("\n");

    return {
      content: [
        {
          type: "text" as const,
          text: `Lodging events:\n${summary}${links ? `\n\nLinks:\n${links}` : ""}`,
        },
      ],
    };
  }
);

// --- List Events Tool ---

server.tool(
  "list_events",
  "List calendar events for a given date range. Returns all events (timed and all-day) sorted by start time.",
  {
    date: z.string().describe("Date to list events for (YYYY-MM-DD)"),
    timeZone: z.string().describe("IANA timezone (e.g. Pacific/Honolulu)"),
  },
  async (params) => {
    const dayStart = toRFC3339(`${params.date}T00:00:00`, params.timeZone);
    const dayEnd = toRFC3339(`${params.date}T23:59:59`, params.timeZone);
    const events = await listEventsInRange(calendar, dayStart, dayEnd);

    if (events.length === 0) {
      return {
        content: [{ type: "text" as const, text: `No events on ${params.date}.` }],
      };
    }


    const lines = events.map((e) => {
      if (e.start?.date) {
        // All-day event
        return `All day: ${e.summary ?? "(untitled)"}${e.location ? ` — ${e.location}` : ""}`;
      }
      // Timed event — show local time
      const start = e.start?.dateTime ? new Date(e.start.dateTime) : null;
      const end = e.end?.dateTime ? new Date(e.end.dateTime) : null;
      const fmt = (d: Date) => {
        const parts = new Intl.DateTimeFormat("en-US", {
          timeZone: params.timeZone,
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).formatToParts(d);
        const h = parts.find((p) => p.type === "hour")?.value ?? "00";
        const m = parts.find((p) => p.type === "minute")?.value ?? "00";
        return `${h}:${m}`;
      };
      const timeStr = start && end ? `${fmt(start)} – ${fmt(end)}` : "??:??";
      return `${timeStr}  ${e.summary ?? "(untitled)"}${e.location ? ` — ${e.location}` : ""}`;
    });

    return {
      content: [
        {
          type: "text" as const,
          text: `Events on ${params.date} (${events.length}):\n\n${lines.join("\n")}`,
        },
      ],
    };
  }
);

// --- Reading Queue Tools ---

server.tool(
  "queue_reading",
  "Add an article or URL to the reading queue. Articles are saved locally and can be batch-scheduled into reading time slots later with schedule_readings.",
  {
    url: z.string().describe("URL of the article"),
    title: z.string().optional().describe("Title of the article (defaults to URL if not provided)"),
    notes: z.string().optional().describe("Optional notes about why to read this"),
  },
  async (params) => {
    const article = addArticle(params.url, params.title ?? "", params.notes ?? "");
    const queue = listQueue();
    return {
      content: [
        {
          type: "text" as const,
          text: `Article queued! (${queue.length} total in queue)\nTitle: ${article.title}\nURL: ${article.url}`,
        },
      ],
    };
  }
);

server.tool(
  "list_reading_queue",
  "List all articles currently in the reading queue. Useful to see what's pending before scheduling.",
  {},
  async () => {
    const queue = listQueue();
    if (queue.length === 0) {
      return {
        content: [
          { type: "text" as const, text: "Reading queue is empty." },
        ],
      };
    }
    const lines = queue.map(
      (a, i) =>
        `${i + 1}. ${a.title}\n   ${a.url}${a.notes ? `\n   Notes: ${a.notes}` : ""}\n   Added: ${a.addedAt}`
    );
    return {
      content: [
        {
          type: "text" as const,
          text: `Reading queue (${queue.length} articles):\n\n${lines.join("\n\n")}`,
        },
      ],
    };
  }
);

server.tool(
  "remove_reading",
  "Remove an article from the reading queue by its URL.",
  {
    url: z.string().describe("URL of the article to remove"),
  },
  async ({ url }) => {
    const removed = removeArticle(url);
    return {
      content: [
        {
          type: "text" as const,
          text: removed
            ? `Removed article from reading queue: ${url}`
            : `Article not found in reading queue: ${url}`,
        },
      ],
    };
  }
);

// Build a human-readable description of configured reading slots
const readingSlotsDesc = READING_WINDOWS.map((w) => {
  const sh = w.hour % 12 || 12;
  const sm = w.minute.toString().padStart(2, "0");
  const sa = w.hour < 12 ? "AM" : "PM";
  const endTotal = w.hour * 60 + w.minute + w.durationMinutes;
  const eh = Math.floor(endTotal / 60) % 12 || 12;
  const em = (endTotal % 60).toString().padStart(2, "0");
  const ea = Math.floor(endTotal / 60) < 12 ? "AM" : "PM";
  return `${sh}:${sm} ${sa}–${eh}:${em} ${ea}`;
}).join(" and ");

server.tool(
  "schedule_readings",
  `Batch-schedule all queued reading articles into available reading time slots on your calendar. Slots: ${readingSlotsDesc}. Checks for conflicts and skips occupied slots.`,
  {
    startDate: z
      .string()
      .optional()
      .describe("Start date for scheduling (YYYY-MM-DD). Defaults to tomorrow."),
    timeZone: z
      .string()
      .describe("IANA timezone for reading slots (e.g., Pacific/Honolulu)"),
  },
  async (params) => {
    const queue = listQueue();
    if (queue.length === 0) {
      return {
        content: [
          { type: "text" as const, text: "Reading queue is empty. Nothing to schedule." },
        ],
      };
    }

    // Default to tomorrow
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);

    const defaultStart = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
    let currentDate = params.startDate || defaultStart;

    const scheduled: { title: string; url: string; date: string; time: string }[] = [];
    const failed: { title: string; error: string }[] = [];

    for (const article of queue) {
      let placed = false;

      // Try up to 30 days out to find an open slot
      for (let dayOffset = 0; dayOffset < 30 && !placed; dayOffset++) {
        const tryDate = offsetDate(currentDate, dayOffset);

        for (let wi = 0; wi < READING_WINDOWS.length && !placed; wi++) {
          const window = READING_WINDOWS[wi];
          const slotStart = `${tryDate}T${pad(window.hour)}:${pad(window.minute)}:00`;
          const endMinutes = window.minute + window.durationMinutes;
          const endHour = window.hour + Math.floor(endMinutes / 60);
          const endMinute = endMinutes % 60;
          const slotEnd = `${tryDate}T${pad(endHour)}:${pad(endMinute)}:00`;

          // Check for conflicts
          const timeMin = toRFC3339(slotStart, params.timeZone);
          const timeMax = toRFC3339(slotEnd, params.timeZone);
          const existing = await listEventsInRange(calendar, timeMin, timeMax);

          if (existing.length === 0) {
            // Slot is free — create the event
            try {
              const event = buildReadingEvent(article, tryDate, window, params.timeZone);
              await createTimedEvent(calendar, event);
              const timeStr = `${pad(window.hour)}:${pad(window.minute)}`;
              scheduled.push({ title: article.title, url: article.url, date: tryDate, time: timeStr });
              placed = true;
            } catch (e) {
              failed.push({
                title: article.title,
                error: e instanceof Error ? e.message : String(e),
              });
              placed = true; // Don't retry on API error
            }
          }
        }
      }

      if (!placed) {
        failed.push({ title: article.title, error: "No open slot found within 30 days" });
      }
    }

    // Remove only the successfully scheduled articles from queue
    for (const s of scheduled) {
      removeArticle(s.url);
    }

    const lines: string[] = [];
    if (scheduled.length > 0) {
      lines.push(`Scheduled ${scheduled.length} reading(s):`);
      for (const s of scheduled) {
        lines.push(`  ${s.date} @ ${s.time} — ${s.title}`);
      }
    }
    if (failed.length > 0) {
      lines.push(`\nFailed to schedule ${failed.length}:`);
      for (const f of failed) {
        lines.push(`  ${f.title}: ${f.error}`);
      }
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

// --- Task Manager Tools ---

const QUADRANT_ORDER: Record<string, number> = {
  "urgent-important": 1,
  "not-urgent-important": 2,
  "urgent-not-important": 3,
  "not-urgent-not-important": 4,
};

const QUADRANT_LABELS: Record<string, string> = {
  "urgent-important":         "🔴 Q1 Urgent+Important",
  "not-urgent-important":     "🟡 Q2 Important (schedule)",
  "urgent-not-important":     "🟠 Q3 Urgent (delegate/do soon)",
  "not-urgent-not-important": "⚪ Q4 Low priority",
};

const ENERGY_LABELS: Record<string, string> = {
  high:   "⚡ High",
  medium: "🔋 Medium",
  low:    "💤 Low",
};

server.tool(
  "add_task",
  "Create a new task. Stores it in Google Tasks (visible on web/mobile) and saves metadata (quadrant, energy level, estimated duration) locally.",
  {
    title: z.string().describe("Task title"),
    notes: z.string().optional().describe("Optional description or context"),
    quadrant: z
      .enum([
        "urgent-important",
        "not-urgent-important",
        "urgent-not-important",
        "not-urgent-not-important",
      ])
      .describe(
        "Eisenhower priority: urgent-important (do now), not-urgent-important (schedule), urgent-not-important (delegate/do soon), not-urgent-not-important (low priority)"
      ),
    energyLevel: z
      .enum(["high", "medium", "low"])
      .describe("Energy required: high (deep focus), medium (regular work), low (easy admin)"),
    estimatedMinutes: z.number().describe("Estimated duration in minutes"),
    dueDate: z.string().optional().describe("Optional due date (YYYY-MM-DD)"),
  },
  async (params) => {
    // 1. Create Google Task first — if this fails, we don't write local meta
    const task = await createTask(
      tasksClient,
      await getTaskListId(),
      params.title,
      params.notes,
      params.dueDate
    );
    if (!task.id) throw new Error("Google Tasks API did not return a task ID");

    // 2. Store local metadata
    const meta: TaskMeta = {
      quadrant: params.quadrant as Quadrant,
      energyLevel: params.energyLevel as EnergyLevel,
      estimatedMinutes: params.estimatedMinutes,
      createdAt: new Date().toISOString(),
    };
    setMeta(task.id, meta);

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `Task created!`,
            `ID: ${task.id}`,
            `Title: ${task.title}`,
            `Quadrant: ${QUADRANT_LABELS[params.quadrant]}`,
            `Energy: ${ENERGY_LABELS[params.energyLevel]}`,
            `Duration: ${params.estimatedMinutes} min`,
            params.dueDate ? `Due: ${params.dueDate}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      ],
    };
  }
);

server.tool(
  "list_tasks",
  "List tasks with optional filters. Returns a merged view of Google Tasks data + local metadata. Sort order: Q1 → Q2 → Q3 → Q4.",
  {
    quadrant: z
      .enum([
        "urgent-important",
        "not-urgent-important",
        "urgent-not-important",
        "not-urgent-not-important",
      ])
      .optional()
      .describe("Filter by priority quadrant"),
    energyLevel: z
      .enum(["high", "medium", "low"])
      .optional()
      .describe("Filter by required energy level"),
    status: z
      .enum(["pending", "completed", "all"])
      .optional()
      .describe("pending (default) | completed | all"),
    scheduledDate: z
      .string()
      .optional()
      .describe("YYYY-MM-DD — show only tasks scheduled for this date"),
  },
  async (params) => {
    const status = params.status ?? "pending";
    const showCompleted = status === "completed" || status === "all";

    // Fetch from Google Tasks
    const googleTasks = await listTasks(tasksClient, await getTaskListId(), showCompleted);

    // Load local metadata
    const allMeta = loadMeta();

    // Build merged list
    type MergedTask = {
      id: string;
      title: string;
      notes?: string;
      status: string;
      due?: string;
      completed?: string;
      quadrant: string;
      energyLevel: string;
      estimatedMinutes: number;
      calendarEventId?: string;
      scheduledFor?: string;
      createdAt: string;
    };

    const merged: MergedTask[] = googleTasks
      .filter((t) => {
        if (!t.id) return false;
        // Status filter
        if (status === "pending" && t.status !== "needsAction") return false;
        if (status === "completed" && t.status !== "completed") return false;
        return true;
      })
      .map((t) => {
        const meta = allMeta[t.id!];
        return {
          id: t.id!,
          title: t.title ?? "(untitled)",
          notes: t.notes ?? undefined,
          status: t.status ?? "needsAction",
          due: t.due ? t.due.substring(0, 10) : undefined, // date only
          completed: t.completed ?? undefined,
          quadrant: meta?.quadrant ?? "not-urgent-not-important",
          energyLevel: meta?.energyLevel ?? "medium",
          estimatedMinutes: meta?.estimatedMinutes ?? 30,
          calendarEventId: meta?.calendarEventId,
          scheduledFor: meta?.scheduledFor,
          createdAt: meta?.createdAt ?? "",
        };
      })
      .filter((t) => {
        // Quadrant filter
        if (params.quadrant && t.quadrant !== params.quadrant) return false;
        // Energy filter
        if (params.energyLevel && t.energyLevel !== params.energyLevel) return false;
        // Scheduled date filter
        if (params.scheduledDate && t.scheduledFor) {
          if (!t.scheduledFor.startsWith(params.scheduledDate)) return false;
        } else if (params.scheduledDate && !t.scheduledFor) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const qDiff =
          (QUADRANT_ORDER[a.quadrant] ?? 4) - (QUADRANT_ORDER[b.quadrant] ?? 4);
        if (qDiff !== 0) return qDiff;
        // Secondary: due date (earliest first)
        if (a.due && b.due) return a.due.localeCompare(b.due);
        if (a.due) return -1;
        if (b.due) return 1;
        return 0;
      });

    if (merged.length === 0) {
      return {
        content: [{ type: "text" as const, text: "No tasks found matching the filters." }],
      };
    }

    const lines = merged.map((t, i) => {
      const parts = [
        `${i + 1}. ${t.title}`,
        `   ID: ${t.id}`,
        `   ${QUADRANT_LABELS[t.quadrant]} | ${ENERGY_LABELS[t.energyLevel]} | ${t.estimatedMinutes} min`,
      ];
      if (t.due) parts.push(`   Due: ${t.due}`);
      if (t.scheduledFor) parts.push(`   Scheduled: ${t.scheduledFor}`);
      if (t.notes) parts.push(`   Notes: ${t.notes}`);
      if (t.completed) parts.push(`   Completed: ${t.completed.substring(0, 10)}`);
      return parts.join("\n");
    });

    return {
      content: [
        {
          type: "text" as const,
          text: `Tasks (${merged.length}):\n\n${lines.join("\n\n")}`,
        },
      ],
    };
  }
);

server.tool(
  "update_task",
  "Update fields on an existing task. Provide the task ID and any fields to change.",
  {
    taskId: z.string().describe("Google Task ID"),
    title: z.string().optional().describe("New title"),
    notes: z.string().optional().describe("New description/notes"),
    quadrant: z
      .enum([
        "urgent-important",
        "not-urgent-important",
        "urgent-not-important",
        "not-urgent-not-important",
      ])
      .optional(),
    energyLevel: z.enum(["high", "medium", "low"]).optional(),
    estimatedMinutes: z.number().optional(),
    dueDate: z.string().optional().describe("New due date (YYYY-MM-DD), or empty string to clear"),
  },
  async (params) => {
    const { taskId, title, notes, quadrant, energyLevel, estimatedMinutes, dueDate } = params;

    // Update Google Task fields if provided
    const googleUpdates: Record<string, string | null> = {};
    if (title !== undefined) googleUpdates.title = title;
    if (notes !== undefined) googleUpdates.notes = notes;
    if (dueDate !== undefined) {
      googleUpdates.due = dueDate ? `${dueDate}T00:00:00.000Z` : null;
    }

    if (Object.keys(googleUpdates).length > 0) {
      await updateTask(tasksClient, await getTaskListId(), taskId, googleUpdates);
    }

    // Update local metadata fields if provided
    const metaUpdates: Partial<TaskMeta> = {};
    if (quadrant !== undefined) metaUpdates.quadrant = quadrant as Quadrant;
    if (energyLevel !== undefined) metaUpdates.energyLevel = energyLevel as EnergyLevel;
    if (estimatedMinutes !== undefined) metaUpdates.estimatedMinutes = estimatedMinutes;

    if (Object.keys(metaUpdates).length > 0) {
      updateMeta(taskId, metaUpdates);
    }

    return {
      content: [
        {
          type: "text" as const,
          text: `Task ${taskId} updated.`,
        },
      ],
    };
  }
);

server.tool(
  "complete_task",
  "Mark a task as done in Google Tasks. The associated calendar time block is kept as history.",
  {
    taskId: z.string().describe("Google Task ID to mark complete"),
  },
  async (params) => {
    const task = await completeTask(tasksClient, await getTaskListId(), params.taskId);
    return {
      content: [
        {
          type: "text" as const,
          text: `Task completed!\nTitle: ${task.title}\nCompleted: ${task.completed?.substring(0, 10)}`,
        },
      ],
    };
  }
);

server.tool(
  "schedule_task",
  "Schedule a task into a free calendar slot. Creates a time block event. Respects your energy profile — high-energy tasks go into high-energy windows, etc. Provide preferredTime (HH:MM) to override auto-selection.",
  {
    taskId: z.string().describe("Google Task ID to schedule"),
    preferredDate: z
      .string()
      .optional()
      .describe("Date to schedule on (YYYY-MM-DD). Defaults to today."),
    preferredTime: z
      .string()
      .optional()
      .describe("Force a specific start time (HH:MM). If omitted, auto-selects by energy profile."),
    timeZone: z.string().describe("IANA timezone (e.g. America/Los_Angeles)"),
  },
  async (params) => {
    const meta = getMeta(params.taskId);
    if (!meta) {
      return {
        content: [{ type: "text" as const, text: `Task ${params.taskId} not found in local metadata.` }],
      };
    }

    // Fetch task title from Google Tasks
    const allTasks = await listTasks(tasksClient, await getTaskListId(), false);
    const task = allTasks.find((t) => t.id === params.taskId);
    if (!task) {
      return {
        content: [{ type: "text" as const, text: `Task ${params.taskId} not found in Google Tasks.` }],
      };
    }

    const date = params.preferredDate ?? todayDateString();
    const profile = loadProfile();

    // Fetch all calendar events for the day to check conflicts
    const dayStart = toRFC3339(`${date}T00:00:00`, params.timeZone);
    const dayEnd = toRFC3339(`${date}T23:59:59`, params.timeZone);
    const existingEvents = await listEventsInRange(calendar, dayStart, dayEnd);

    const slot = findFreeSlot(
      date,
      meta.energyLevel,
      meta.estimatedMinutes,
      profile,
      existingEvents,
      params.timeZone,
      params.preferredTime
    );

    if (!slot) {
      return {
        content: [
          {
            type: "text" as const,
            text: `No free slot found for this task on ${date}.\nEnergy: ${meta.energyLevel} | Duration: ${meta.estimatedMinutes} min\nTry a different date, specify a preferredTime, or update the task's energy level.`,
          },
        ],
      };
    }

    // Create calendar event
    const block = buildTaskBlock({
      taskId: params.taskId,
      title: task.title ?? "(untitled)",
      startDateTime: slot.startTime,
      endDateTime: slot.endTime,
      timeZone: params.timeZone,
      notes: task.notes ?? undefined,
      quadrant: meta.quadrant,
      energyLevel: meta.energyLevel,
    });

    const created = await createTimedEvent(calendar, block);
    if (!created.id) throw new Error("Calendar API did not return an event ID");

    // Store calendar event ID + scheduled time in metadata
    updateMeta(params.taskId, {
      calendarEventId: created.id,
      scheduledFor: slot.startTime,
    });

    const [startH, startM] = slot.startTime.split("T")[1].split(":").map(Number);
    const [endH, endM] = slot.endTime.split("T")[1].split(":").map(Number);


    return {
      content: [
        {
          type: "text" as const,
          text: [
            `Scheduled!`,
            `Task: ${task.title}`,
            `Date: ${date}`,
            `Time: ${pad(startH)}:${pad(startM)} – ${pad(endH)}:${pad(endM)}`,
            `Calendar link: ${created.htmlLink}`,
          ].join("\n"),
        },
      ],
    };
  }
);

server.tool(
  "quick_add_task",
  "Create a task and schedule it in one call. Combines add_task + schedule_task. Provide task details plus a date/time/timezone for the calendar block.",
  {
    title: z.string().describe("Task title"),
    notes: z.string().optional().describe("Optional description or context"),
    quadrant: z
      .enum([
        "urgent-important",
        "not-urgent-important",
        "urgent-not-important",
        "not-urgent-not-important",
      ])
      .describe(
        "Eisenhower priority: urgent-important (do now), not-urgent-important (schedule), urgent-not-important (delegate/do soon), not-urgent-not-important (low priority)"
      ),
    energyLevel: z
      .enum(["high", "medium", "low"])
      .describe("Energy required: high (deep focus), medium (regular work), low (easy admin)"),
    estimatedMinutes: z.number().describe("Estimated duration in minutes"),
    date: z.string().describe("Date to schedule on (YYYY-MM-DD)"),
    time: z.string().describe("Preferred start time (HH:MM)"),
    timeZone: z.string().describe("IANA timezone (e.g. America/Los_Angeles)"),
    dueDate: z.string().optional().describe("Optional due date (YYYY-MM-DD)"),
  },
  async (params) => {
    // 1. Create Google Task
    const task = await createTask(
      tasksClient,
      await getTaskListId(),
      params.title,
      params.notes,
      params.dueDate
    );
    if (!task.id) throw new Error("Google Tasks API did not return a task ID");

    // 2. Store local metadata
    const meta: TaskMeta = {
      quadrant: params.quadrant as Quadrant,
      energyLevel: params.energyLevel as EnergyLevel,
      estimatedMinutes: params.estimatedMinutes,
      createdAt: new Date().toISOString(),
    };
    setMeta(task.id, meta);

    // 3. Try to schedule into the requested slot
    const profile = loadProfile();
    const dayStart = toRFC3339(`${params.date}T00:00:00`, params.timeZone);
    const dayEnd = toRFC3339(`${params.date}T23:59:59`, params.timeZone);
    const existingEvents = await listEventsInRange(calendar, dayStart, dayEnd);

    const slot = findFreeSlot(
      params.date,
      params.energyLevel as EnergyLevel,
      params.estimatedMinutes,
      profile,
      existingEvents,
      params.timeZone,
      params.time
    );

    if (!slot) {
      // Partial success: task created but not scheduled
      return {
        content: [
          {
            type: "text" as const,
            text: [
              `Task created but could not schedule — time slot ${params.time} on ${params.date} is occupied.`,
              `ID: ${task.id}`,
              `Title: ${task.title}`,
              `Quadrant: ${QUADRANT_LABELS[params.quadrant]}`,
              `Energy: ${ENERGY_LABELS[params.energyLevel]}`,
              `Duration: ${params.estimatedMinutes} min`,
              `\nUse schedule_task with a different time or date to book it.`,
            ].join("\n"),
          },
        ],
      };
    }

    // 4. Create calendar block
    const block = buildTaskBlock({
      taskId: task.id,
      title: task.title ?? "(untitled)",
      startDateTime: slot.startTime,
      endDateTime: slot.endTime,
      timeZone: params.timeZone,
      notes: params.notes,
      quadrant: params.quadrant as Quadrant,
      energyLevel: params.energyLevel as EnergyLevel,
    });

    const created = await createTimedEvent(calendar, block);
    if (!created.id) throw new Error("Calendar API did not return an event ID");

    // 5. Update metadata with calendar link
    updateMeta(task.id, {
      calendarEventId: created.id,
      scheduledFor: slot.startTime,
    });


    const [startH, startM] = slot.startTime.split("T")[1].split(":").map(Number);
    const [endH, endM] = slot.endTime.split("T")[1].split(":").map(Number);

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `Task created and scheduled!`,
            `ID: ${task.id}`,
            `Title: ${task.title}`,
            `Quadrant: ${QUADRANT_LABELS[params.quadrant]}`,
            `Energy: ${ENERGY_LABELS[params.energyLevel]}`,
            `Duration: ${params.estimatedMinutes} min`,
            `Date: ${params.date}`,
            `Time: ${pad(startH)}:${pad(startM)} – ${pad(endH)}:${pad(endM)}`,
            `Calendar link: ${created.htmlLink}`,
          ].join("\n"),
        },
      ],
    };
  }
);

server.tool(
  "create_tickler",
  "Set a reminder to revisit a task on a future date. Creates a 15-minute calendar event titled 'Revisit: [task]' at 9:00 AM and sets the task's due date.",
  {
    taskId: z.string().describe("Google Task ID"),
    reminderDate: z.string().describe("Date to be reminded (YYYY-MM-DD)"),
    timeZone: z.string().describe("IANA timezone (e.g. America/Los_Angeles)"),
  },
  async (params) => {
    // Fetch task title
    const allTasks = await listTasks(tasksClient, await getTaskListId(), false);
    const task = allTasks.find((t) => t.id === params.taskId);
    if (!task) {
      return {
        content: [{ type: "text" as const, text: `Task ${params.taskId} not found.` }],
      };
    }

    // Create 15-min calendar reminder at 9:00 AM
    const startDateTime = `${params.reminderDate}T09:00:00`;
    const endDateTime = `${params.reminderDate}T09:15:00`;

    const reminderEvent = await createTimedEvent(calendar, {
      summary: `Revisit: ${task.title}`,
      description: `Tickler reminder for task: ${task.title}\n\n${`[gcal-mcp:task:${params.taskId}]`}`,
      startDateTime,
      startTimeZone: params.timeZone,
      endDateTime,
      endTimeZone: params.timeZone,
      colorId: "3", // Sage/muted green for reminders
    });

    // Set due date on Google Task
    await updateTask(tasksClient, await getTaskListId(), params.taskId, {
      due: `${params.reminderDate}T00:00:00.000Z`,
    });

    // Store tickler event ID in metadata
    if (reminderEvent.id) {
      updateMeta(params.taskId, { ticklerEventId: reminderEvent.id });
    }

    return {
      content: [
        {
          type: "text" as const,
          text: [
            `Tickler set!`,
            `Task: ${task.title}`,
            `Reminder date: ${params.reminderDate} at 9:00 AM`,
            `Calendar link: ${reminderEvent.htmlLink}`,
          ].join("\n"),
        },
      ],
    };
  }
);

server.tool(
  "suggest_schedule",
  "Propose an optimized schedule for a given date based on task priorities, energy levels, and free calendar slots. Does NOT book anything — returns a proposal for you to review and approve.",
  {
    date: z.string().describe("Date to plan (YYYY-MM-DD)"),
    timeZone: z.string().describe("IANA timezone"),
    energyOverride: z
      .enum(["high", "medium", "low"])
      .optional()
      .describe("Override your energy profile for this day (e.g. 'low' if tired)"),
  },
  async (params) => {
    const profile = buildEffectiveProfile(params.energyOverride, loadProfile());

    // Get all pending tasks
    const googleTasks = await listTasks(tasksClient, await getTaskListId(), false);
    const allMeta = loadMeta();

    type PendingTask = {
      id: string;
      title: string;
      notes?: string;
      quadrant: string;
      energyLevel: EnergyLevel;
      estimatedMinutes: number;
    };

    const pending: PendingTask[] = googleTasks
      .filter((t) => t.status === "needsAction" && t.id)
      .map((t) => ({
        id: t.id!,
        title: t.title ?? "(untitled)",
        notes: t.notes ?? undefined,
        quadrant: allMeta[t.id!]?.quadrant ?? "not-urgent-not-important",
        energyLevel: (allMeta[t.id!]?.energyLevel ?? "medium") as EnergyLevel,
        estimatedMinutes: allMeta[t.id!]?.estimatedMinutes ?? 30,
      }))
      .sort(
        (a, b) =>
          (QUADRANT_ORDER[a.quadrant] ?? 4) - (QUADRANT_ORDER[b.quadrant] ?? 4)
      );

    if (pending.length === 0) {
      return {
        content: [{ type: "text" as const, text: "No pending tasks to schedule." }],
      };
    }

    // Fetch existing calendar events for the day
    const dayStart = toRFC3339(`${params.date}T00:00:00`, params.timeZone);
    const dayEnd = toRFC3339(`${params.date}T23:59:59`, params.timeZone);
    const existingEvents = await listEventsInRange(calendar, dayStart, dayEnd);

    // Greedily assign tasks to slots, tracking virtual bookings
    const virtualBusy: Array<{ start: string; end: string }> = [];
    const scheduled: Array<{ task: PendingTask; slot: { startTime: string; endTime: string } }> = [];
    const unscheduled: PendingTask[] = [];

    for (const task of pending) {
      const slot = findFreeSlot(
        params.date,
        task.energyLevel,
        task.estimatedMinutes,
        profile,
        [...existingEvents],
        params.timeZone,
        undefined,
        virtualBusy
      );

      if (slot) {
        scheduled.push({ task, slot });
        virtualBusy.push({ start: slot.startTime, end: slot.endTime });
      } else {
        unscheduled.push(task);
      }
    }

    // Format the proposal
    const dayName = new Date(params.date + "T12:00:00").toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });


    const lines: string[] = [`Proposed schedule for ${dayName}:\n`];

    if (scheduled.length > 0) {
      for (const { task, slot } of scheduled) {
        const [sH, sM] = slot.startTime.split("T")[1].split(":").map(Number);
        const [eH, eM] = slot.endTime.split("T")[1].split(":").map(Number);
        lines.push(
          `${pad(sH)}:${pad(sM)} – ${pad(eH)}:${pad(eM)}  ${QUADRANT_LABELS[task.quadrant]} | ${ENERGY_LABELS[task.energyLevel]}`
        );
        lines.push(`  ${task.title} (${task.estimatedMinutes} min)`);
        lines.push(`  ID: ${task.id}`);
        lines.push("");
      }
    }

    if (unscheduled.length > 0) {
      lines.push(`\nNo suitable slot found (${unscheduled.length}):`);
      for (const task of unscheduled) {
        lines.push(
          `  • ${task.title} — ${ENERGY_LABELS[task.energyLevel]}, ${task.estimatedMinutes} min`
        );
      }
    }

    lines.push(
      `\nTo book: call schedule_task for each task ID above, or use /tasks:schedule.`
    );

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

server.tool(
  "rearrange_schedule",
  "Re-optimize today's task calendar blocks. Deletes existing task-owned events (only events this system created) and proposes a new arrangement. Does NOT auto-book — returns a proposal for your approval.",
  {
    date: z
      .string()
      .optional()
      .describe("Date to rearrange (YYYY-MM-DD). Defaults to today."),
    timeZone: z.string().describe("IANA timezone"),
    energyOverride: z
      .enum(["high", "medium", "low"])
      .optional()
      .describe("Override your energy profile for the new arrangement"),
  },
  async (params) => {
    const date = params.date ?? todayDateString();

    // Fetch all events for the day
    const dayStart = toRFC3339(`${date}T00:00:00`, params.timeZone);
    const dayEnd = toRFC3339(`${date}T23:59:59`, params.timeZone);
    const allEvents = await listEventsInRange(calendar, dayStart, dayEnd);

    // Find task-owned events
    const taskEvents = allEvents.filter((e) => {
      const desc = e.description ?? "";
      return OWNERSHIP_TAG_PATTERN.test(desc);
    });

    if (taskEvents.length === 0) {
      return {
        content: [
          {
            type: "text" as const,
            text: `No task-owned events found on ${date}. Use suggest_schedule to plan the day.`,
          },
        ],
      };
    }

    // Delete task-owned events and clear their metadata
    const deleteErrors: string[] = [];
    for (const event of taskEvents) {
      if (!event.id) continue;
      try {
        await safeDeleteTaskEvent(event.id);

        // Find and clear the taskId from metadata
        const match = (event.description ?? "").match(OWNERSHIP_TAG_PATTERN);
        if (match?.[1]) {
          updateMeta(match[1], { calendarEventId: undefined, scheduledFor: undefined });
        }
      } catch (e) {
        deleteErrors.push(`${event.summary}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const deletedCount = taskEvents.length - deleteErrors.length;

    // Now propose a new schedule using remaining (non-task) events as constraints
    const profile = buildEffectiveProfile(params.energyOverride, loadProfile());
    const googleTasks = await listTasks(tasksClient, await getTaskListId(), false);
    const allMeta = loadMeta();

    const pending = googleTasks
      .filter((t) => t.status === "needsAction" && t.id)
      .map((t) => ({
        id: t.id!,
        title: t.title ?? "(untitled)",
        quadrant: allMeta[t.id!]?.quadrant ?? "not-urgent-not-important",
        energyLevel: (allMeta[t.id!]?.energyLevel ?? "medium") as EnergyLevel,
        estimatedMinutes: allMeta[t.id!]?.estimatedMinutes ?? 30,
      }))
      .sort(
        (a, b) =>
          (QUADRANT_ORDER[a.quadrant] ?? 4) - (QUADRANT_ORDER[b.quadrant] ?? 4)
      );

    // Re-fetch events after deletions (non-task events remain)
    const remainingEvents = await listEventsInRange(calendar, dayStart, dayEnd);

    const virtualBusy: Array<{ start: string; end: string }> = [];
    const scheduled: Array<{ task: typeof pending[0]; slot: { startTime: string; endTime: string } }> = [];
    const unscheduled: typeof pending = [];

    for (const task of pending) {
      const slot = findFreeSlot(
        date,
        task.energyLevel,
        task.estimatedMinutes,
        profile,
        remainingEvents,
        params.timeZone,
        undefined,
        virtualBusy
      );
      if (slot) {
        scheduled.push({ task, slot });
        virtualBusy.push({ start: slot.startTime, end: slot.endTime });
      } else {
        unscheduled.push(task);
      }
    }


    const lines: string[] = [
      `Cleared ${deletedCount} task event(s) from ${date}.`,
      deleteErrors.length > 0 ? `\nWarning — failed to delete:\n${deleteErrors.map((e) => `  • ${e}`).join("\n")}` : "",
      `\nProposed new schedule:\n`,
    ].filter(Boolean);

    for (const { task, slot } of scheduled) {
      const [sH, sM] = slot.startTime.split("T")[1].split(":").map(Number);
      const [eH, eM] = slot.endTime.split("T")[1].split(":").map(Number);
      lines.push(
        `${pad(sH)}:${pad(sM)} – ${pad(eH)}:${pad(eM)}  ${QUADRANT_LABELS[task.quadrant]} | ${ENERGY_LABELS[task.energyLevel]}`
      );
      lines.push(`  ${task.title} (${task.estimatedMinutes} min)`);
      lines.push(`  ID: ${task.id}`);
      lines.push("");
    }

    if (unscheduled.length > 0) {
      lines.push(`No slot found for:`);
      for (const task of unscheduled) {
        lines.push(`  • ${task.title}`);
      }
    }

    lines.push(`\nTo book: call schedule_task for each task ID, or use /tasks:rearrange.`);

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  }
);

server.tool(
  "set_energy_profile",
  "Save your typical daily energy windows. Claude uses this to match high-energy tasks to your peak hours. Example: high energy 9-11 AM, medium 11 AM-1 PM, low 2-4 PM.",
  {
    windows: z
      .array(
        z.object({
          energyLevel: z.enum(["high", "medium", "low"]),
          startHour: z.number().min(0).max(23).describe("Start hour (0-23)"),
          startMinute: z.number().min(0).max(59).describe("Start minute (0-59)"),
          endHour: z.number().min(0).max(23).describe("End hour (0-23)"),
          endMinute: z.number().min(0).max(59).describe("End minute (0-59)"),
        })
      )
      .describe("List of energy windows covering your working hours"),
  },
  async (params) => {
    const profile: EnergyProfile = { windows: params.windows };
    saveProfile(profile);

    const summary = params.windows
      .map((w) => {
    
        return `  ${ENERGY_LABELS[w.energyLevel]}: ${pad(w.startHour)}:${pad(w.startMinute)} – ${pad(w.endHour)}:${pad(w.endMinute)}`;
      })
      .join("\n");

    return {
      content: [
        {
          type: "text" as const,
          text: `Energy profile saved!\n\n${summary}`,
        },
      ],
    };
  }
);

// --- Helpers ---

function offsetDate(baseDate: string, days: number): string {
  const d = new Date(baseDate + "T00:00:00");
  d.setDate(d.getDate() + days);

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Convert a local datetime + timezone to an RFC 3339 string for the Calendar API.
 * Uses Intl to get the UTC offset for the given timezone at the given time.
 */
function toRFC3339(localDateTime: string, timeZone: string): string {
  // Parse the local datetime components
  const [datePart, timePart] = localDateTime.split("T");
  const [year, month, day] = datePart.split("-").map(Number);
  const [hour, minute] = timePart.split(":").map(Number);

  // Create a date object and use the timezone formatter to find the offset
  const dt = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));
  // Get UTC offset by comparing local representation in target TZ
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(dt);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const tzDate = new Date(
    Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
  );
  const offsetMs = tzDate.getTime() - dt.getTime();

  // Apply the inverse offset to get the actual UTC time
  const utc = new Date(dt.getTime() - offsetMs);
  return utc.toISOString();
}

/**
 * Safe task-event delete. Fetches the event first and verifies it contains
 * the gcal-mcp ownership tag before deleting. Throws if the tag is absent —
 * this is a hard guard so the system can never delete events it didn't create,
 * even if a bug bypasses the caller-side filter.
 */
async function safeDeleteTaskEvent(eventId: string): Promise<void> {
  let event;
  try {
    event = await getEvent(calendar, eventId);
  } catch (e: unknown) {
    const status = (e as { code?: number })?.code;
    if (status === 404 || status === 410) return; // already gone
    throw e;
  }

  const description = event.description ?? "";
  if (!OWNERSHIP_TAG_PATTERN.test(description)) {
    throw new Error(
      `Refused to delete event "${event.summary}" (${eventId}): ownership tag [gcal-mcp:task:…] not found. This event was not created by the task manager.`
    );
  }

  await deleteEvent(calendar, eventId);
}

/** Return today's date as YYYY-MM-DD in local system time. */
function todayDateString(): string {
  const d = new Date();

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Build an effective energy profile by scaling all windows to a single
 * energy override level. When energyOverride is set, all windows become
 * that level — meaning any time slot is treated as that energy tier.
 */
function buildEffectiveProfile(
  override: EnergyLevel | undefined,
  base: EnergyProfile
): EnergyProfile {
  if (!override) return base;
  return {
    windows: base.windows.map((w) => ({ ...w, energyLevel: override })),
  };
}

/**
 * Check whether a proposed time slot (local datetime strings) is free,
 * given a list of existing calendar events and optional virtual bookings.
 */
function isSlotFree(
  startLocal: string, // e.g. "2026-03-03T09:00:00"
  endLocal: string,
  existingEvents: Array<{ start?: { dateTime?: string | null } | null; end?: { dateTime?: string | null } | null }>,
  timeZone: string,
  virtualBusy: Array<{ start: string; end: string }> = []
): boolean {
  const slotStartMs = new Date(toRFC3339(startLocal, timeZone)).getTime();
  const slotEndMs = new Date(toRFC3339(endLocal, timeZone)).getTime();

  for (const event of existingEvents) {
    if (!event.start?.dateTime || !event.end?.dateTime) continue; // skip all-day
    const evStartMs = new Date(event.start.dateTime).getTime();
    const evEndMs = new Date(event.end.dateTime).getTime();
    if (!(slotEndMs <= evStartMs || slotStartMs >= evEndMs)) return false;
  }

  for (const vb of virtualBusy) {
    const vbStartMs = new Date(toRFC3339(vb.start, timeZone)).getTime();
    const vbEndMs = new Date(toRFC3339(vb.end, timeZone)).getTime();
    if (!(slotEndMs <= vbStartMs || slotStartMs >= vbEndMs)) return false;
  }

  return true;
}

/**
 * Find the first free time slot matching a task's energy level and duration.
 * Tries energy windows from the profile in 30-minute increments.
 * Returns null if no slot is available.
 */
function findFreeSlot(
  date: string,
  energyLevel: EnergyLevel,
  estimatedMinutes: number,
  profile: EnergyProfile,
  existingEvents: Array<{ start?: { dateTime?: string | null } | null; end?: { dateTime?: string | null } | null }>,
  timeZone: string,
  preferredTime?: string,
  virtualBusy: Array<{ start: string; end: string }> = []
): { startTime: string; endTime: string } | null {


  if (preferredTime) {
    const [h, m] = preferredTime.split(":").map(Number);
    const endTotal = h * 60 + m + estimatedMinutes;
    const startTime = `${date}T${pad(h)}:${pad(m)}:00`;
    const endTime = `${date}T${pad(Math.floor(endTotal / 60))}:${pad(endTotal % 60)}:00`;
    return isSlotFree(startTime, endTime, existingEvents, timeZone, virtualBusy)
      ? { startTime, endTime }
      : null;
  }

  const windows = profile.windows.filter((w) => w.energyLevel === energyLevel);

  for (const window of windows) {
    let slotStartMinutes = window.startHour * 60 + window.startMinute;
    const windowEndMinutes = window.endHour * 60 + window.endMinute;

    while (slotStartMinutes + estimatedMinutes <= windowEndMinutes) {
      const sH = Math.floor(slotStartMinutes / 60);
      const sM = slotStartMinutes % 60;
      const endTotal = slotStartMinutes + estimatedMinutes;
      const eH = Math.floor(endTotal / 60);
      const eM = endTotal % 60;

      const startTime = `${date}T${pad(sH)}:${pad(sM)}:00`;
      const endTime = `${date}T${pad(eH)}:${pad(eM)}:00`;

      if (isSlotFree(startTime, endTime, existingEvents, timeZone, virtualBusy)) {
        return { startTime, endTime };
      }

      slotStartMinutes += 30;
    }
  }

  return null;
}

// --- Start Server ---

const transport = new StdioServerTransport();
await server.connect(transport);
