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
  cabinForDuffel,
  durationToMinutes,
  fallbackOfferId,
  fetchJson,
  parseAmount,
  stableId,
} from "../utils.js";

interface DuffelOptions {
  accessToken?: string;
  baseUrl?: string;
}

export class DuffelProvider implements FlightProvider {
  readonly id = "duffel";
  readonly displayName = "Duffel";
  private readonly baseUrl: string;

  constructor(private readonly options: DuffelOptions) {
    this.baseUrl = (options.baseUrl ?? "https://api.duffel.com").replace(/\/+$/, "");
  }

  isConfigured(): boolean {
    return Boolean(this.options.accessToken);
  }

  async search(
    request: FlightSearchRequest,
    signal: AbortSignal,
  ): Promise<ProviderSearchResult> {
    if (!this.options.accessToken) {
      throw new Error("DUFFEL_ACCESS_TOKEN is not configured");
    }
    const started = Date.now();
    const slices = [
      {
        origin: request.origin,
        destination: request.destination,
        departure_date: request.departureDate,
      },
    ];
    if (request.returnDate) {
      slices.push({
        origin: request.destination,
        destination: request.origin,
        departure_date: request.returnDate,
      });
    }
    const body = await fetchJson(
      `${this.baseUrl}/air/offer_requests?return_offers=true&supplier_timeout=20000`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.accessToken}`,
          "Content-Type": "application/json",
          "Duffel-Version": "v2",
          Accept: "application/json",
        },
        body: JSON.stringify({
          data: {
            slices,
            passengers: Array.from({ length: request.adults }, () => ({ type: "adult" })),
            cabin_class: cabinForDuffel(request.cabin),
            ...(request.maxStops === 0 ? { max_connections: 0 } : {}),
          },
        }),
      },
      signal,
    );
    const data = asRecord(body.data);
    const offers = asArray(data.offers)
      .map((value) => this.normalize(value, request))
      .filter((value): value is ProviderOffer => value !== undefined)
      .slice(0, request.maxResults);

    return {
      provider: this.id,
      offers,
      durationMs: Date.now() - started,
      complete: true,
    };
  }

  private normalize(value: unknown, request: FlightSearchRequest): ProviderOffer | undefined {
    const raw = asRecord(value);
    const amount = parseAmount(raw.total_amount);
    const currency =
      typeof raw.total_currency === "string"
        ? raw.total_currency.toUpperCase()
        : request.currency;
    if (amount === undefined || !currency) {
      return undefined;
    }
    const slices = asArray(raw.slices).map((sliceValue): FlightSlice => {
      const slice = asRecord(sliceValue);
      const segments = asArray(slice.segments).map((segmentValue): FlightSegment => {
        const segment = asRecord(segmentValue);
        const origin = asRecord(segment.origin);
        const destination = asRecord(segment.destination);
        const marketingCarrier = asRecord(segment.marketing_carrier);
        const operatingCarrier = asRecord(segment.operating_carrier);
        return {
          origin: String(origin.iata_code ?? origin.iata_city_code ?? ""),
          destination: String(destination.iata_code ?? destination.iata_city_code ?? ""),
          departingAt: String(segment.departing_at ?? ""),
          arrivingAt: String(segment.arriving_at ?? ""),
          ...(marketingCarrier.iata_code
            ? { marketingCarrier: String(marketingCarrier.iata_code) }
            : {}),
          ...(operatingCarrier.iata_code
            ? { operatingCarrier: String(operatingCarrier.iata_code) }
            : {}),
          ...(segment.marketing_carrier_flight_number
            ? {
                flightNumber: `${marketingCarrier.iata_code ?? ""}${segment.marketing_carrier_flight_number}`,
              }
            : {}),
          ...(durationToMinutes(segment.duration) !== undefined
            ? { durationMinutes: durationToMinutes(segment.duration) }
            : {}),
        };
      });
      const first = segments[0];
      const last = segments.at(-1);
      return {
        origin: first?.origin ?? String(asRecord(slice.origin).iata_code ?? ""),
        destination:
          last?.destination ?? String(asRecord(slice.destination).iata_code ?? ""),
        departingAt: first?.departingAt ?? "",
        arrivingAt: last?.arrivingAt ?? "",
        ...(durationToMinutes(slice.duration) !== undefined
          ? { durationMinutes: durationToMinutes(slice.duration) }
          : {}),
        stops: Math.max(0, segments.length - 1),
        segments,
      };
    });
    const providerOfferId =
      typeof raw.id === "string"
        ? raw.id
        : fallbackOfferId(this.id, slices, amount);
    const carriers = [
      ...new Set(
        slices.flatMap((slice) =>
          slice.segments.flatMap((segment) =>
            [segment.marketingCarrier, segment.operatingCarrier].filter(
              (carrier): carrier is string => Boolean(carrier),
            ),
          ),
        ),
      ),
    ];

    return {
      id: stableId(this.id, providerOfferId),
      provider: this.id,
      providerOfferId,
      totalAmount: amount,
      totalCurrency: currency,
      slices,
      cabin: request.cabin,
      carriers,
      ...(typeof raw.expires_at === "string" ? { expiresAt: raw.expires_at } : {}),
      metadata: {
        liveMode: raw.live_mode,
        owner: asRecord(raw.owner).name,
      },
    };
  }
}
