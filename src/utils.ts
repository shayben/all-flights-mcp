import { createHash } from "node:crypto";
import type { CabinClass, FlightSegment, FlightSlice } from "./types.js";

export function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value.trim();
}

export function asRecord(value: unknown): Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

export function asArray(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

export function parseAmount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const cleaned = value.replace(/[^0-9.-]/g, "");
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseCurrency(value: unknown, fallback?: string): string | undefined {
  if (typeof value === "string") {
    const match = value.toUpperCase().match(/[A-Z]{3}/);
    if (match?.[0]) {
      return match[0];
    }
  }
  return fallback?.toUpperCase();
}

export function durationToMinutes(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?$/i.exec(value);
  if (!match) {
    return undefined;
  }
  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
}

export function dateTime(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  const record = asRecord(value);
  const year = Number(record.year);
  const month = Number(record.month);
  const day = Number(record.day);
  if (!year || !month || !day) {
    return "";
  }
  const hour = Number(record.hour ?? 0);
  const minute = Number(record.minute ?? 0);
  const second = Number(record.second ?? 0);
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day
    .toString()
    .padStart(2, "0")}T${hour.toString().padStart(2, "0")}:${minute
    .toString()
    .padStart(2, "0")}:${second.toString().padStart(2, "0")}`;
}

export function normalizeDateTime(value: unknown): string {
  if (typeof value !== "string") {
    return dateTime(value);
  }
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value)
    ? value.replace(" ", "T")
    : value;
}

export function humanDurationToMinutes(value: unknown): number | undefined {
  const iso = durationToMinutes(value);
  if (iso !== undefined || typeof value !== "string") {
    return iso;
  }
  const hours = value.match(/(\d+)\s*(?:hr|hour)/i);
  const minutes = value.match(/(\d+)\s*(?:min|minute)/i);
  if (!hours && !minutes) {
    return undefined;
  }
  return Number(hours?.[1] ?? 0) * 60 + Number(minutes?.[1] ?? 0);
}

export function cabinForDuffel(cabin: CabinClass): string {
  return cabin;
}

export function cabinForIta(cabin: CabinClass): string {
  return {
    economy: "COACH",
    premium_economy: "PREMIUM_COACH",
    business: "BUSINESS",
    first: "FIRST",
  }[cabin];
}

export function cabinForSkyscanner(cabin: CabinClass): string {
  return {
    economy: "CABIN_CLASS_ECONOMY",
    premium_economy: "CABIN_CLASS_PREMIUM_ECONOMY",
    business: "CABIN_CLASS_BUSINESS",
    first: "CABIN_CLASS_FIRST",
  }[cabin];
}

export function stableId(provider: string, providerOfferId: string): string {
  return `${provider}:${providerOfferId}`;
}

export function fallbackOfferId(provider: string, slices: FlightSlice[], amount: number): string {
  const hash = createHash("sha256")
    .update(JSON.stringify({ provider, slices, amount }))
    .digest("hex")
    .slice(0, 20);
  return `${provider}-${hash}`;
}

export function segmentKey(segment: FlightSegment): string {
  return [
    segment.origin,
    segment.destination,
    segment.departingAt,
    segment.arrivingAt,
    segment.marketingCarrier ?? "",
    segment.flightNumber ?? "",
  ].join("|");
}

export function itineraryKey(slices: FlightSlice[]): string {
  return slices
    .map((slice) =>
      slice.segments.length > 0
        ? slice.segments.map(segmentKey).join(">")
        : [slice.origin, slice.destination, slice.departingAt, slice.arrivingAt].join("|"),
    )
    .join("||");
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Record<string, any>> {
  const response = await fetch(url, { ...init, signal });
  const text = await response.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`HTTP ${response.status} returned non-JSON content`);
  }
  if (!response.ok) {
    const record = asRecord(body);
    const message =
      record.errors?.[0]?.message ??
      record.error?.message ??
      record.message ??
      `HTTP ${response.status}`;
    throw new Error(String(message));
  }
  return asRecord(body);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
