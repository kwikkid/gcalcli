import { calendar_v3 } from "googleapis";

export interface TimedEventParams {
  summary: string;
  description?: string;
  location?: string;
  startDateTime: string;
  startTimeZone: string;
  endDateTime: string;
  endTimeZone: string;
  colorId?: string;
}

export interface AllDayEventParams {
  summary: string;
  description?: string;
  location?: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD, exclusive (day AFTER the last day)
  colorId?: string;
}

/**
 * Create a timed calendar event (e.g., flights, check-in/check-out).
 * Start and end can have different timezones.
 */
export async function createTimedEvent(
  calendar: calendar_v3.Calendar,
  params: TimedEventParams
): Promise<calendar_v3.Schema$Event> {
  const event: calendar_v3.Schema$Event = {
    summary: params.summary,
    description: params.description,
    location: params.location,
    start: {
      dateTime: params.startDateTime,
      timeZone: params.startTimeZone,
    },
    end: {
      dateTime: params.endDateTime,
      timeZone: params.endTimeZone,
    },
    colorId: params.colorId,
  };

  const response = await calendar.events.insert({
    calendarId: "primary",
    requestBody: event,
  });

  return response.data;
}

/**
 * Create an all-day calendar event (e.g., lodging stay span).
 * Note: endDate is EXCLUSIVE — a stay on March 20-23 needs endDate "2026-03-24".
 */
export async function createAllDayEvent(
  calendar: calendar_v3.Calendar,
  params: AllDayEventParams
): Promise<calendar_v3.Schema$Event> {
  const event: calendar_v3.Schema$Event = {
    summary: params.summary,
    description: params.description,
    location: params.location,
    start: {
      date: params.startDate,
    },
    end: {
      date: params.endDate,
    },
    colorId: params.colorId,
  };

  const response = await calendar.events.insert({
    calendarId: "primary",
    requestBody: event,
  });

  return response.data;
}

/**
 * Update an existing calendar event. Only provided fields are changed.
 */
export async function updateEvent(
  calendar: calendar_v3.Calendar,
  eventId: string,
  updates: Partial<calendar_v3.Schema$Event>
): Promise<calendar_v3.Schema$Event> {
  const response = await calendar.events.patch({
    calendarId: "primary",
    eventId,
    requestBody: updates,
  });
  return response.data;
}

/**
 * Fetch a single calendar event by ID.
 */
export async function getEvent(
  calendar: calendar_v3.Calendar,
  eventId: string
): Promise<calendar_v3.Schema$Event> {
  const response = await calendar.events.get({
    calendarId: "primary",
    eventId,
  });
  return response.data;
}

/**
 * Low-level event delete. Silently ignores 404/410 (already deleted).
 *
 * NOTE: Do NOT call this directly for task-owned events. Use
 * safeDeleteTaskEvent() in index.ts, which verifies the ownership tag
 * before deleting to ensure we never touch events we didn't create.
 */
export async function deleteEvent(
  calendar: calendar_v3.Calendar,
  eventId: string
): Promise<void> {
  try {
    await calendar.events.delete({ calendarId: "primary", eventId });
  } catch (e: unknown) {
    const status = (e as { code?: number })?.code;
    if (status !== 404 && status !== 410) throw e;
    // 404/410 means already gone — treat as success
  }
}

/**
 * List events in a time range. Used for conflict checking (Phase 2).
 * Returns expanded recurring events sorted by start time.
 */
export async function listEventsInRange(
  calendar: calendar_v3.Calendar,
  timeMin: string,
  timeMax: string
): Promise<calendar_v3.Schema$Event[]> {
  const events: calendar_v3.Schema$Event[] = [];
  let pageToken: string | undefined;

  do {
    const response = await calendar.events.list({
      calendarId: "primary",
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: 250,
      pageToken,
    });

    if (response.data.items) {
      events.push(...response.data.items);
    }

    pageToken = response.data.nextPageToken ?? undefined;
  } while (pageToken);

  return events;
}
