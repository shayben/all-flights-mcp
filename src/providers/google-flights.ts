import type {
  FlightProvider,
  FlightSearchRequest,
  FlightSegment,
  FlightSlice,
  ProviderOffer,
  ProviderSearchResult,
} from "../types.js";
import {
  asArray,
  asRecord,
  fallbackOfferId,
  humanDurationToMinutes,
  normalizeDateTime,
  parseAmount,
  stableId,
} from "../utils.js";
import type { McpEndpoint } from "./mcp-client.js";
import { callMcpTool } from "./mcp-client.js";

interface GoogleFlightsOptions {
  url?: string;
  bearerToken?: string;
  command?: string;
  argsJson?: string;
}

export class GoogleFlightsProvider implements FlightProvider {
  readonly id = "google";
  readonly displayName = "Google Flights (Fli)";

  constructor(private readonly options: GoogleFlightsOptions) {}

  isConfigured(): boolean {
    return Boolean(this.options.url || this.options.command);
  }

  async search(
    request: FlightSearchRequest,
    signal: AbortSignal,
  ): Promise<ProviderSearchResult> {
    const started = Date.now();
    const result = await callMcpTool(
      this.endpoint(),
      "search_flights",
      {
        origin: request.origin,
        destination: request.destination,
        departure_date: request.departureDate,
        return_date: request.returnDate ?? null,
        cabin_class: request.cabin.toUpperCase(),
        max_stops: this.maxStops(request.maxStops),
        sort_by: "CHEAPEST",
        passengers: request.adults,
        currency: request.currency ?? "USD",
        language: "en",
        country: "US",
        show_all_results: true,
      },
      signal,
    );
    if (result.success === false) {
      throw new Error(String(result.error ?? "Google Flights search failed"));
    }
    return {
      provider: this.id,
      offers: asArray(result.flights)
        .map((flight) => normalizeGoogleFlight(flight, request))
        .filter((offer): offer is ProviderOffer => offer !== undefined)
        .slice(0, request.maxResults),
      durationMs: Date.now() - started,
      complete: true,
    };
  }

  private endpoint(): McpEndpoint {
    if (this.options.url) {
      return {
        url: this.options.url,
        ...(this.options.bearerToken
          ? { bearerToken: this.options.bearerToken }
          : {}),
      };
    }
    if (this.options.command) {
      return {
        command: this.options.command,
        args: this.parseArgs(),
      };
    }
    throw new Error(
      "GOOGLE_FLIGHTS_MCP_URL or GOOGLE_FLIGHTS_MCP_COMMAND is not configured",
    );
  }

  private parseArgs(): string[] {
    if (!this.options.argsJson) {
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.options.argsJson);
    } catch (error) {
      throw new Error("GOOGLE_FLIGHTS_MCP_ARGS_JSON is invalid JSON", {
        cause: error,
      });
    }
    if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === "string")) {
      throw new Error(
        "GOOGLE_FLIGHTS_MCP_ARGS_JSON must be a JSON array of strings",
      );
    }
    return parsed;
  }

  private maxStops(value: number | undefined): string {
    if (value === 0) return "NON_STOP";
    if (value === 1) return "ONE_STOP";
    return "ANY";
  }
}

export function normalizeGoogleFlight(
  value: unknown,
  request: FlightSearchRequest,
): ProviderOffer | undefined {
  const raw = asRecord(value);
  const amount = parseAmount(raw.price);
  const currency =
    typeof raw.currency === "string"
      ? raw.currency.toUpperCase()
      : request.currency?.toUpperCase();
  if (amount === undefined || !currency) {
    return undefined;
  }

  const segments = asArray(raw.legs)
    .map((legValue): FlightSegment | undefined => {
      const leg = asRecord(legValue);
      const carrier = enumCode(leg.airline_code);
      const flightNumber = String(leg.flight_number ?? "");
      const origin = enumCode(leg.departure_airport);
      const destination = enumCode(leg.arrival_airport);
      if (!origin || !destination) {
        return undefined;
      }
      return {
        origin,
        destination,
        departingAt: normalizeDateTime(leg.departure_time),
        arrivingAt: normalizeDateTime(leg.arrival_time),
        ...(carrier ? { marketingCarrier: carrier } : {}),
        ...(leg.operating_airline
          ? { operatingCarrier: enumCode(leg.operating_airline) }
          : {}),
        ...(flightNumber
          ? {
              flightNumber: flightNumber.startsWith(carrier)
                ? flightNumber
                : `${carrier}${flightNumber}`,
            }
          : {}),
        ...(humanDurationToMinutes(leg.duration) !== undefined
          ? { durationMinutes: humanDurationToMinutes(leg.duration) }
          : {}),
      };
    })
    .filter((segment): segment is FlightSegment => segment !== undefined);
  if (segments.length === 0) {
    return undefined;
  }

  const slices = splitSlices(segments, request);
  const providerOfferId = fallbackOfferId("google", slices, amount);
  const carriers = [
    ...new Set(
      segments.flatMap((segment) =>
        [segment.marketingCarrier, segment.operatingCarrier].filter(
          (carrier): carrier is string => Boolean(carrier),
        ),
      ),
    ),
  ];

  return {
    id: stableId("google", providerOfferId),
    provider: "google",
    providerOfferId,
    totalAmount: amount,
    totalCurrency: currency,
    slices,
    cabin: request.cabin,
    carriers,
    ...(typeof raw.booking_url === "string" ? { bookingUrl: raw.booking_url } : {}),
    metadata: {
      primaryAirline: raw.primary_airline_name ?? raw.primary_airline,
      selfTransfer: raw.self_transfer ?? false,
      mixedCabin: raw.mixed_cabin ?? false,
      layovers: raw.layovers ?? [],
      unofficialSource: true,
    },
  };
}

function enumCode(value: unknown): string {
  const text = String(value ?? "");
  return (text.includes(".") ? text.slice(text.lastIndexOf(".") + 1) : text).replace(
    /^_/,
    "",
  );
}

function splitSlices(
  segments: FlightSegment[],
  request: FlightSearchRequest,
): FlightSlice[] {
  if (request.returnDate) {
    const returnIndex = segments.findIndex(
      (segment, index) =>
        index > 0 && segment.departingAt.slice(0, 10) >= request.returnDate!,
    );
    if (returnIndex > 0) {
      return [
        toSlice(
          segments.slice(0, returnIndex),
          request.origin,
          request.destination,
        ),
        toSlice(segments.slice(returnIndex), request.destination, request.origin),
      ];
    }
  }

  const slices: FlightSlice[] = [];
  let current: FlightSegment[] = [];
  let target = request.destination;

  for (const segment of segments) {
    current.push(segment);
    if (segment.destination.toUpperCase() === target.toUpperCase()) {
      slices.push(toSlice(current));
      current = [];
      target = request.origin;
    }
  }
  if (current.length > 0) {
    slices.push(toSlice(current));
  }
  return slices;
}

function toSlice(
  segments: FlightSegment[],
  originOverride?: string,
  destinationOverride?: string,
): FlightSlice {
  const first = segments[0]!;
  const last = segments.at(-1)!;
  const durations = segments
    .map((segment) => segment.durationMinutes)
    .filter((duration): duration is number => duration !== undefined);
  return {
    origin: originOverride ?? first.origin,
    destination: destinationOverride ?? last.destination,
    departingAt: first.departingAt,
    arrivingAt: last.arrivingAt,
    ...(durations.length === segments.length
      ? { durationMinutes: durations.reduce((sum, duration) => sum + duration, 0) }
      : {}),
    stops: Math.max(0, segments.length - 1),
    segments,
  };
}
