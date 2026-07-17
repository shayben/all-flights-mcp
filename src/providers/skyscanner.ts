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
  cabinForSkyscanner,
  dateTime,
  fallbackOfferId,
  fetchJson,
  parseAmount,
  stableId,
} from "../utils.js";

interface SkyscannerOptions {
  apiKey?: string;
  baseUrl?: string;
  market: string;
  locale: string;
  pollIntervalMs: number;
  maxPolls: number;
}

interface SkyEntities {
  places: Record<string, any>;
  carriers: Record<string, any>;
  agents: Record<string, any>;
  segments: Record<string, any>;
  legs: Record<string, any>;
}

export class SkyscannerProvider implements FlightProvider {
  readonly id = "skyscanner";
  readonly displayName = "Skyscanner";
  private readonly baseUrl: string;

  constructor(private readonly options: SkyscannerOptions) {
    this.baseUrl = (options.baseUrl ?? "https://partners.api.skyscanner.net").replace(
      /\/+$/,
      "",
    );
  }

  isConfigured(): boolean {
    return Boolean(this.options.apiKey);
  }

  async search(
    request: FlightSearchRequest,
    signal: AbortSignal,
  ): Promise<ProviderSearchResult> {
    if (!this.options.apiKey) {
      throw new Error("SKYSCANNER_API_KEY is not configured");
    }
    const started = Date.now();
    const create = await this.post(
      "/apiservices/v3/flights/live/search/create",
      {
        query: {
          market: this.options.market,
          locale: this.options.locale,
          currency: request.currency ?? "USD",
          queryLegs: this.queryLegs(request),
          adults: request.adults,
          cabinClass: cabinForSkyscanner(request.cabin),
        },
      },
      signal,
    );

    let latest = create;
    const sessionToken = String(create.sessionToken ?? "");
    let polls = 0;
    while (
      sessionToken &&
      this.status(latest) !== "RESULT_STATUS_COMPLETE" &&
      polls < this.options.maxPolls
    ) {
      await this.sleep(signal);
      latest = await this.post(
        `/apiservices/v3/flights/live/search/poll/${encodeURIComponent(sessionToken)}`,
        {},
        signal,
      );
      polls++;
    }

    return {
      provider: this.id,
      offers: this.normalize(latest, request).slice(0, request.maxResults),
      durationMs: Date.now() - started,
      complete: this.status(latest) === "RESULT_STATUS_COMPLETE",
      ...(this.status(latest) === "RESULT_STATUS_COMPLETE"
        ? {}
        : { warning: `Skyscanner search remained incomplete after ${polls} polls` }),
    };
  }

  private queryLegs(request: FlightSearchRequest): Record<string, unknown>[] {
    const legs = [
      {
        originPlaceId: { iata: request.origin },
        destinationPlaceId: { iata: request.destination },
        date: this.dateParts(request.departureDate),
      },
    ];
    if (request.returnDate) {
      legs.push({
        originPlaceId: { iata: request.destination },
        destinationPlaceId: { iata: request.origin },
        date: this.dateParts(request.returnDate),
      });
    }
    return legs;
  }

  private dateParts(value: string): { year: number; month: number; day: number } {
    const [year, month, day] = value.split("-").map(Number);
    return { year: year ?? 0, month: month ?? 0, day: day ?? 0 };
  }

  private async post(
    path: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Record<string, any>> {
    return fetchJson(
      `${this.baseUrl}${path}`,
      {
        method: "POST",
        headers: {
          "x-api-key": this.options.apiKey ?? "",
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
      signal,
    );
  }

  private status(response: Record<string, any>): string {
    return String(asRecord(asRecord(response.content).results).status ?? "");
  }

  private async sleep(signal: AbortSignal): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, this.options.pollIntervalMs);
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      signal.addEventListener("abort", abort, { once: true });
    });
  }

  private normalize(
    response: Record<string, any>,
    request: FlightSearchRequest,
  ): ProviderOffer[] {
    const results = asRecord(asRecord(response.content).results);
    const entitiesRecord = asRecord(results.entities);
    const entities: SkyEntities = {
      places: asRecord(entitiesRecord.places),
      carriers: asRecord(entitiesRecord.carriers),
      agents: asRecord(entitiesRecord.agents),
      segments: asRecord(entitiesRecord.segments),
      legs: asRecord(entitiesRecord.legs),
    };
    const itineraries = Object.values(asRecord(results.itineraries));
    return itineraries
      .flatMap((value) => this.normalizeItinerary(value, entities, request))
      .filter((offer): offer is ProviderOffer => offer !== undefined);
  }

  private normalizeItinerary(
    value: unknown,
    entities: SkyEntities,
    request: FlightSearchRequest,
  ): Array<ProviderOffer | undefined> {
    const itinerary = asRecord(value);
    const slices = asArray(itinerary.legIds)
      .map((legId) => this.normalizeLeg(entities.legs[String(legId)], entities))
      .filter((slice): slice is FlightSlice => slice !== undefined);
    const itineraryId =
      typeof itinerary.id === "string"
        ? itinerary.id
        : fallbackOfferId(this.id, slices, 0);

    return asArray(itinerary.pricingOptions).map((optionValue, index) => {
      const option = asRecord(optionValue);
      const price = asRecord(option.price);
      const rawAmount = parseAmount(price.amount);
      const amount =
        rawAmount === undefined ? undefined : rawAmount / this.priceDivisor(price.unit);
      const currency = (request.currency ?? "USD").toUpperCase();
      if (amount === undefined || !currency) {
        return undefined;
      }
      const items = asArray(option.items).map(asRecord);
      const item = items[0] ?? {};
      const agentId = String(item.agentId ?? asArray(option.agentIds)[0] ?? "");
      const agent = asRecord(entities.agents[agentId]);
      const providerOfferId = `${itineraryId}:${agentId || index}`;
      const bookingItems = items
        .filter((bookingItem) => typeof bookingItem.deepLink === "string")
        .map((bookingItem) => {
          const bookingAgentId = String(bookingItem.agentId ?? "");
          return {
            agentId: bookingAgentId,
            agentName: asRecord(entities.agents[bookingAgentId]).name,
            deepLink: bookingItem.deepLink,
          };
        });
      const carriers = [
        ...new Set(
          slices.flatMap((slice) =>
            slice.segments
              .map((segment) => segment.marketingCarrier)
              .filter((carrier): carrier is string => Boolean(carrier)),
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
        ...(bookingItems.length === 1
          ? { bookingUrl: String(bookingItems[0]?.deepLink) }
          : {}),
        metadata: {
          agentId,
          agentName: agent.name,
          score: option.score,
          bookingItems,
          requiresSeparateBookings: bookingItems.length > 1,
        },
      };
    });
  }

  private priceDivisor(unit: unknown): number {
    return {
      PRICE_UNIT_WHOLE: 1,
      PRICE_UNIT_CENTI: 100,
      PRICE_UNIT_MILLI: 1_000,
      PRICE_UNIT_MICRO: 1_000_000,
    }[String(unit)] ?? 1;
  }

  private normalizeLeg(value: unknown, entities: SkyEntities): FlightSlice | undefined {
    const leg = asRecord(value);
    if (Object.keys(leg).length === 0) {
      return undefined;
    }
    const segments = asArray(leg.segmentIds)
      .map((id) => this.normalizeSegment(entities.segments[String(id)], entities))
      .filter((segment): segment is FlightSegment => segment !== undefined);
    const first = segments[0];
    const last = segments.at(-1);
    return {
      origin: first?.origin ?? this.placeCode(entities.places[String(leg.originPlaceId)]),
      destination:
        last?.destination ?? this.placeCode(entities.places[String(leg.destinationPlaceId)]),
      departingAt: dateTime(leg.departureDateTime) || first?.departingAt || "",
      arrivingAt: dateTime(leg.arrivalDateTime) || last?.arrivingAt || "",
      ...(typeof leg.durationInMinutes === "number"
        ? { durationMinutes: leg.durationInMinutes }
        : {}),
      stops:
        typeof leg.stopCount === "number"
          ? leg.stopCount
          : Math.max(0, segments.length - 1),
      segments,
    };
  }

  private normalizeSegment(
    value: unknown,
    entities: SkyEntities,
  ): FlightSegment | undefined {
    const segment = asRecord(value);
    if (Object.keys(segment).length === 0) {
      return undefined;
    }
    const marketing = asRecord(entities.carriers[String(segment.marketingCarrierId)]);
    const operating = asRecord(entities.carriers[String(segment.operatingCarrierId)]);
    const marketingCode = String(marketing.iata ?? marketing.iataCode ?? "");
    return {
      origin: this.placeCode(entities.places[String(segment.originPlaceId)]),
      destination: this.placeCode(entities.places[String(segment.destinationPlaceId)]),
      departingAt: dateTime(segment.departureDateTime),
      arrivingAt: dateTime(segment.arrivalDateTime),
      ...(marketingCode ? { marketingCarrier: marketingCode } : {}),
      ...(operating.iata || operating.iataCode
        ? { operatingCarrier: String(operating.iata ?? operating.iataCode) }
        : {}),
      ...(segment.flightNumber
        ? { flightNumber: `${marketingCode}${segment.flightNumber}` }
        : {}),
      ...(typeof segment.durationInMinutes === "number"
        ? { durationMinutes: segment.durationInMinutes }
        : {}),
    };
  }

  private placeCode(value: unknown): string {
    const place = asRecord(value);
    return String(place.iata ?? place.iataCode ?? place.name ?? "");
  }
}
