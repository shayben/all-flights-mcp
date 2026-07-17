export type CabinClass = "economy" | "premium_economy" | "business" | "first";

export interface FlightSearchRequest {
  origin: string;
  destination: string;
  departureDate: string;
  returnDate?: string;
  adults: number;
  cabin: CabinClass;
  currency?: string;
  maxStops?: number;
  providers?: string[];
  maxResults: number;
  timeoutMs: number;
}

export interface FlightSegment {
  origin: string;
  destination: string;
  departingAt: string;
  arrivingAt: string;
  marketingCarrier?: string;
  operatingCarrier?: string;
  flightNumber?: string;
  durationMinutes?: number;
}

export interface FlightSlice {
  origin: string;
  destination: string;
  departingAt: string;
  arrivingAt: string;
  durationMinutes?: number;
  stops: number;
  segments: FlightSegment[];
}

export interface ProviderOffer {
  id: string;
  provider: string;
  providerOfferId: string;
  totalAmount: number;
  totalCurrency: string;
  slices: FlightSlice[];
  cabin?: CabinClass;
  carriers: string[];
  bookingUrl?: string;
  expiresAt?: string;
  metadata?: Record<string, unknown>;
}

export interface OfferAlternative {
  id: string;
  provider: string;
  providerOfferId: string;
  totalAmount: number;
  totalCurrency: string;
  bookingUrl?: string;
  expiresAt?: string;
}

export interface FederatedOffer extends ProviderOffer {
  alternatives: OfferAlternative[];
}

export interface ProviderSearchResult {
  provider: string;
  offers: ProviderOffer[];
  durationMs: number;
  complete: boolean;
  warning?: string;
}

export interface ProviderFailure {
  provider: string;
  error: string;
  durationMs: number;
}

export interface FederatedSearchResult {
  request: FlightSearchRequest;
  offers: FederatedOffer[];
  providers: ProviderSearchResult[];
  failures: ProviderFailure[];
  searchedAt: string;
}

export interface FlightProvider {
  readonly id: string;
  readonly displayName: string;
  isConfigured(): boolean;
  search(request: FlightSearchRequest, signal: AbortSignal): Promise<ProviderSearchResult>;
}

export interface ProviderStatus {
  id: string;
  name: string;
  configured: boolean;
}
