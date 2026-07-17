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
  cabinForIta,
  fallbackOfferId,
  parseAmount,
  parseCurrency,
  stableId,
} from "../utils.js";
import { callMcpTool } from "./mcp-client.js";

interface ItaMcpOptions {
  url?: string;
  bearerToken?: string;
  defaultTimeoutMs: number;
}

export class ItaMcpProvider implements FlightProvider {
  readonly id = "ita";
  readonly displayName = "ITA Matrix";

  constructor(private readonly options: ItaMcpOptions) {}

  isConfigured(): boolean {
    return Boolean(this.options.url);
  }

  async search(
    request: FlightSearchRequest,
    signal: AbortSignal,
  ): Promise<ProviderSearchResult> {
    if (!this.options.url) {
      throw new Error("ITA_MCP_URL is not configured");
    }
    const started = Date.now();
    const result = await callMcpTool(
      {
        url: this.options.url,
        ...(this.options.bearerToken
          ? { bearerToken: this.options.bearerToken }
          : {}),
      },
      "search_flights",
      {
        source: request.origin,
        destination: request.destination,
        depart_date: request.departureDate,
        return_date: request.returnDate ?? null,
        cabin: cabinForIta(request.cabin),
        max_stops: request.maxStops ?? null,
        adults: request.adults,
        currency: request.currency ?? null,
        sort: "price",
        limit: request.maxResults,
      },
      signal,
    );
    if (result.success === false) {
      throw new Error(String(result.error ?? "ITA Matrix search failed"));
    }

    return {
      provider: this.id,
      offers: asArray(result.solutions)
        .map((value) => this.normalize(value, request))
        .filter((value): value is ProviderOffer => value !== undefined),
      durationMs: Date.now() - started,
      complete: true,
    };
  }

  private normalize(value: unknown, request: FlightSearchRequest): ProviderOffer | undefined {
    const raw = asRecord(value);
    const amount = parseAmount(raw.price_value ?? raw.price);
    const currency = parseCurrency(raw.price, request.currency);
    if (amount === undefined || !currency) {
      return undefined;
    }

    const slices: FlightSlice[] = asArray(raw.slices).map((sliceValue) => {
      const slice = asRecord(sliceValue);
      const flights = asArray(slice.flights).map(String);
      const segments: FlightSegment[] = flights.map((flight) => ({
        origin: String(slice.source ?? ""),
        destination: String(slice.destination ?? ""),
        departingAt: String(slice.departure ?? ""),
        arrivingAt: String(slice.arrival ?? ""),
        ...(flight ? { flightNumber: flight } : {}),
        ...(flight.match(/^[A-Z0-9]{2}/)?.[0]
          ? { marketingCarrier: flight.match(/^[A-Z0-9]{2}/)?.[0] }
          : {}),
      }));
      return {
        origin: String(slice.source ?? ""),
        destination: String(slice.destination ?? ""),
        departingAt: String(slice.departure ?? ""),
        arrivingAt: String(slice.arrival ?? ""),
        ...(typeof slice.duration_minutes === "number"
          ? { durationMinutes: slice.duration_minutes }
          : {}),
        stops:
          typeof slice.stops === "number"
            ? slice.stops
            : Math.max(0, flights.length - 1),
        segments,
      };
    });
    const providerOfferId =
      typeof raw.id === "string"
        ? raw.id
        : fallbackOfferId(this.id, slices, amount);
    const carriers = asArray(raw.carriers).map(String);

    return {
      id: stableId(this.id, providerOfferId),
      provider: this.id,
      providerOfferId,
      totalAmount: amount,
      totalCurrency: currency,
      slices,
      cabin: request.cabin,
      carriers,
      metadata: {
        bookable: false,
        note: "ITA Matrix is a research source and does not return durable booking URLs.",
      },
    };
  }
}
