import { TimedEventParams, AllDayEventParams } from "../calendar.js";

// --- Customizable Constants ---
// Forkers: modify these to change how lodging events appear on your calendar.

const STAY_TITLE = (city: string) => `Stay: ${city}`;
const CHECKIN_TITLE = (city: string) => `Check-in: ${city}`;
const CHECKOUT_TITLE = (city: string) => `Check-out: ${city}`;
const COLOR_ID = "2"; // Sage (green)
const CHECKIN_DURATION_HOURS = 1; // Duration of the check-in/check-out calendar block
const CHECKOUT_DURATION_HOURS = 1;

// --- Types ---

export interface LodgingParams {
  propertyName: string;
  propertyType: string;
  city: string;
  address: string;
  confirmationNumber: string;
  checkInDate: string; // YYYY-MM-DD
  checkInTime: string; // HH:MM (24h)
  checkOutDate: string; // YYYY-MM-DD
  checkOutTime: string; // HH:MM (24h)
  timeZone: string;
}

export interface LodgingEvents {
  allDay: AllDayEventParams;
  checkIn: TimedEventParams;
  checkOut: TimedEventParams;
}

// --- Helpers ---

function formatTime12h(time24: string): string {
  const [hours, minutes] = time24.split(":").map(Number);
  const period = hours >= 12 ? "PM" : "AM";
  const h = hours % 12 || 12;
  return `${h}:${minutes.toString().padStart(2, "0")} ${period}`;
}

/**
 * Add hours to a date+time string, returning an ISO datetime string.
 */
function addHours(date: string, time: string, hours: number): string {
  const dt = new Date(`${date}T${time}:00`);
  dt.setHours(dt.getHours() + hours);
  // Return as local ISO string without timezone (timezone is passed separately)
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00`;
}

/**
 * Add one day to a YYYY-MM-DD date string.
 * Used because Google Calendar all-day event end dates are exclusive.
 */
function nextDay(dateStr: string): string {
  const date = new Date(dateStr + "T00:00:00");
  date.setDate(date.getDate() + 1);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// --- Builder ---

export function buildLodgingEvents(params: LodgingParams): LodgingEvents {
  const description = [
    `Property: ${params.propertyName}`,
    `Type: ${params.propertyType}`,
    `Confirmation: ${params.confirmationNumber}`,
    `Address: ${params.address}`,
    `Check-in: ${formatTime12h(params.checkInTime)} / Check-out: ${formatTime12h(params.checkOutTime)}`,
  ].join("\n");

  // All-day event: spans check-in date through check-out date.
  // End date is EXCLUSIVE, so we add one day to the check-out date.
  const allDay: AllDayEventParams = {
    summary: STAY_TITLE(params.city),
    description,
    location: params.address,
    startDate: params.checkInDate,
    endDate: nextDay(params.checkOutDate),
    colorId: COLOR_ID,
  };

  // Timed check-in event
  const checkIn: TimedEventParams = {
    summary: CHECKIN_TITLE(params.city),
    description: `Check in at ${params.propertyName}\n${params.address}`,
    location: params.address,
    startDateTime: `${params.checkInDate}T${params.checkInTime}:00`,
    startTimeZone: params.timeZone,
    endDateTime: addHours(params.checkInDate, params.checkInTime, CHECKIN_DURATION_HOURS),
    endTimeZone: params.timeZone,
    colorId: COLOR_ID,
  };

  // Timed check-out event
  const checkOut: TimedEventParams = {
    summary: CHECKOUT_TITLE(params.city),
    description: `Check out of ${params.propertyName}\n${params.address}`,
    location: params.address,
    startDateTime: `${params.checkOutDate}T${params.checkOutTime}:00`,
    startTimeZone: params.timeZone,
    endDateTime: addHours(params.checkOutDate, params.checkOutTime, CHECKOUT_DURATION_HOURS),
    endTimeZone: params.timeZone,
    colorId: COLOR_ID,
  };

  return { allDay, checkIn, checkOut };
}
