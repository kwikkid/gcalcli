import { TimedEventParams } from "../calendar.js";

// --- Customizable Constants ---
// Forkers: modify these to change how flight events appear on your calendar.

const TITLE_FORMAT = (from: string, to: string, airline: string, flightNum: string) =>
  `${from} → ${to} | ${airline} ${flightNum}`;

const COLOR_ID = "9"; // Blueberry (blue)

// --- Types ---

export interface FlightParams {
  airline: string;
  flightNumber: string;
  confirmationNumber: string;
  departureAirport: string;
  departureTerminal?: string;
  departureDateTime: string;
  departureTimeZone: string;
  arrivalAirport: string;
  arrivalTerminal?: string;
  arrivalDateTime: string;
  arrivalTimeZone: string;
}

// --- Helpers ---

function formatTimeWithTZ(dateTime: string, timeZone: string): string {
  const date = new Date(dateTime);
  return date.toLocaleString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
    timeZoneName: "short",
  });
}

function formatDepartureArrival(
  airport: string,
  terminal: string | undefined,
  dateTime: string,
  timeZone: string
): string {
  const time = formatTimeWithTZ(dateTime, timeZone);
  const parts = [airport];
  if (terminal) parts.push(`Terminal ${terminal}`);
  return `${time} (${parts.join(", ")})`;
}

// --- Builder ---

export function buildFlightEvent(params: FlightParams): TimedEventParams {
  const description = [
    `Confirmation: ${params.confirmationNumber}`,
    `Departs: ${formatDepartureArrival(params.departureAirport, params.departureTerminal, params.departureDateTime, params.departureTimeZone)}`,
    `Arrives: ${formatDepartureArrival(params.arrivalAirport, params.arrivalTerminal, params.arrivalDateTime, params.arrivalTimeZone)}`,
  ].join("\n");

  return {
    summary: TITLE_FORMAT(
      params.departureAirport,
      params.arrivalAirport,
      params.airline,
      params.flightNumber
    ),
    description,
    location: `${params.departureAirport}`,
    startDateTime: params.departureDateTime,
    startTimeZone: params.departureTimeZone,
    endDateTime: params.arrivalDateTime,
    endTimeZone: params.arrivalTimeZone,
    colorId: COLOR_ID,
  };
}
