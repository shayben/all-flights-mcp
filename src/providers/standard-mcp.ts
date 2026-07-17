import type {
  FlightProvider,
  FlightSearchRequest,
  ProviderOffer,
  ProviderSearchResult,
} from "../types.js";
import { asArray, asRecord, stableId } from "../utils.js";
import { callMcpTool } from "./mcp-client.js";

export interface StandardMcpConfig {
  id: string;
  name?: string;
  url: string;
  tokenEnv?: string;
  toolName?: string;
  enabled?: boolean;
}

export class StandardMcpProvider implements FlightProvider {
  readonly id: string;
  readonly displayName: string;
  private readonly bearerToken?: string;

  constructor(
    private readonly config: StandardMcpConfig,
    env: NodeJS.ProcessEnv,
    private readonly defaultTimeoutMs: number,
  ) {
    this.id = config.id;
    this.displayName = config.name ?? config.id;
    this.bearerToken = config.tokenEnv ? env[config.tokenEnv] : undefined;
  }

  isConfigured(): boolean {
    return this.config.enabled !== false && Boolean(this.config.id && this.config.url);
  }

  async search(
    request: FlightSearchRequest,
    signal: AbortSignal,
  ): Promise<ProviderSearchResult> {
    const started = Date.now();
    const result = await callMcpTool(
      {
        url: this.config.url,
        ...(this.bearerToken ? { bearerToken: this.bearerToken } : {}),
      },
      this.config.toolName ?? "search_flights",
      {
        origin: request.origin,
        destination: request.destination,
        departureDate: request.departureDate,
        ...(request.returnDate ? { returnDate: request.returnDate } : {}),
        adults: request.adults,
        cabin: request.cabin,
        ...(request.currency ? { currency: request.currency } : {}),
        ...(request.maxStops !== undefined ? { maxStops: request.maxStops } : {}),
        maxResults: request.maxResults,
        timeoutMs: Math.min(request.timeoutMs, this.defaultTimeoutMs),
      },
      signal,
    );
    const offers = asArray(result.offers).map((value) => this.normalize(value));
    return {
      provider: this.id,
      offers,
      durationMs: Date.now() - started,
      complete: true,
    };
  }

  private normalize(value: unknown): ProviderOffer {
    const offer = asRecord(value) as ProviderOffer;
    const providerOfferId = String(offer.providerOfferId ?? offer.id);
    return {
      ...offer,
      id: stableId(this.id, providerOfferId),
      provider: this.id,
      providerOfferId,
    };
  }
}
