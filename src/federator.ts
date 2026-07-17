import type {
  FederatedOffer,
  FederatedSearchResult,
  FlightProvider,
  FlightSearchRequest,
  OfferAlternative,
  ProviderFailure,
  ProviderSearchResult,
  ProviderStatus,
} from "./types.js";
import { errorMessage, itineraryKey } from "./utils.js";

export class FlightFederator {
  constructor(
    private readonly providers: FlightProvider[],
    private readonly maxProviderTimeoutMs = Number.POSITIVE_INFINITY,
  ) {}

  listProviders(): ProviderStatus[] {
    return this.providers.map((provider) => ({
      id: provider.id,
      name: provider.displayName,
      configured: provider.isConfigured(),
    }));
  }

  async search(request: FlightSearchRequest): Promise<FederatedSearchResult> {
    const selected = this.selectProviders(request.providers);
    if (selected.length === 0) {
      throw new Error(
        request.providers?.length
          ? "None of the requested providers is configured"
          : "No flight providers are configured",
      );
    }

    const settled = await Promise.all(
      selected.map(async (provider): Promise<ProviderSearchResult | ProviderFailure> => {
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(new Error(`${provider.id} timed out`)),
          Math.min(request.timeoutMs, this.maxProviderTimeoutMs),
        );
        try {
          const result = await provider.search(request, controller.signal);
          return {
            ...result,
            offers: result.offers.filter(
              (offer) =>
                request.maxStops === undefined ||
                offer.slices.every((slice) => slice.stops <= request.maxStops!),
            ),
          };
        } catch (error) {
          return {
            provider: provider.id,
            error: errorMessage(error),
            durationMs: Date.now() - started,
          };
        } finally {
          clearTimeout(timer);
        }
      }),
    );

    const successes = settled.filter(
      (result): result is ProviderSearchResult => "offers" in result,
    );
    const failures = settled.filter(
      (result): result is ProviderFailure => "error" in result,
    );
    const offers = this.deduplicate(
      successes.flatMap((result) => result.offers),
      request,
    ).slice(0, request.maxResults);

    return {
      request,
      offers,
      providers: successes,
      failures,
      searchedAt: new Date().toISOString(),
    };
  }

  private selectProviders(requested?: string[]): FlightProvider[] {
    if (!requested || requested.length === 0) {
      return this.providers.filter((provider) => provider.isConfigured());
    }
    const requestedSet = new Set(requested.map((id) => id.toLowerCase()));
    const known = new Set(this.providers.map((provider) => provider.id.toLowerCase()));
    const unknown = [...requestedSet].filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new Error(`Unknown providers: ${unknown.join(", ")}`);
    }
    return this.providers.filter(
      (provider) =>
        requestedSet.has(provider.id.toLowerCase()) && provider.isConfigured(),
    );
  }

  private deduplicate(
    offers: ProviderSearchResult["offers"],
    request: FlightSearchRequest,
  ): FederatedOffer[] {
    const groups = new Map<string, ProviderSearchResult["offers"]>();
    for (const offer of offers) {
      const key = itineraryKey(offer.slices) || offer.id;
      const group = groups.get(key) ?? [];
      group.push(offer);
      groups.set(key, group);
    }

    return [...groups.values()]
      .map((group): FederatedOffer => {
        const sorted = [...group].sort((left, right) =>
          this.compareOffers(left, right, request.currency),
        );
        const primary = sorted[0]!;
        const alternatives: OfferAlternative[] = sorted.map((offer) => ({
          id: offer.id,
          provider: offer.provider,
          providerOfferId: offer.providerOfferId,
          totalAmount: offer.totalAmount,
          totalCurrency: offer.totalCurrency,
          ...(offer.bookingUrl ? { bookingUrl: offer.bookingUrl } : {}),
          ...(offer.expiresAt ? { expiresAt: offer.expiresAt } : {}),
        }));
        return { ...primary, alternatives };
      })
      .sort((left, right) => this.compareOffers(left, right, request.currency));
  }

  private compareOffers(
    left: { totalAmount: number; totalCurrency: string },
    right: { totalAmount: number; totalCurrency: string },
    requestedCurrency?: string,
  ): number {
    const currency = requestedCurrency?.toUpperCase();
    const leftMatches = !currency || left.totalCurrency === currency;
    const rightMatches = !currency || right.totalCurrency === currency;
    if (leftMatches !== rightMatches) {
      return leftMatches ? -1 : 1;
    }
    if (left.totalCurrency !== right.totalCurrency) {
      return left.totalCurrency.localeCompare(right.totalCurrency);
    }
    return left.totalAmount - right.totalAmount;
  }
}
