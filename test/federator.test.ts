import assert from "node:assert/strict";
import test from "node:test";
import { FlightFederator } from "../src/federator.js";
import type {
  FlightProvider,
  FlightSearchRequest,
  ProviderOffer,
  ProviderSearchResult,
} from "../src/types.js";

const request: FlightSearchRequest = {
  origin: "SEA",
  destination: "TLV",
  departureDate: "2026-10-24",
  returnDate: "2026-10-29",
  adults: 1,
  cabin: "economy",
  currency: "USD",
  maxResults: 20,
  timeoutMs: 1000,
};

function offer(
  provider: string,
  amount: number,
  departure = "2026-10-24T19:45:00",
): ProviderOffer {
  return {
    id: `${provider}:offer`,
    provider,
    providerOfferId: "offer",
    totalAmount: amount,
    totalCurrency: "USD",
    carriers: ["BA"],
    slices: [
      {
        origin: "SEA",
        destination: "TLV",
        departingAt: departure,
        arrivingAt: "2026-10-26T03:25:00",
        stops: 1,
        segments: [
          {
            origin: "SEA",
            destination: "LHR",
            departingAt: departure,
            arrivingAt: "2026-10-25T13:00:00",
            marketingCarrier: "BA",
            flightNumber: "BA48",
          },
        ],
      },
    ],
  };
}

class FakeProvider implements FlightProvider {
  constructor(
    readonly id: string,
    readonly displayName: string,
    private readonly result: ProviderOffer[] | Error,
  ) {}

  isConfigured(): boolean {
    return true;
  }

  async search(): Promise<ProviderSearchResult> {
    if (this.result instanceof Error) {
      throw this.result;
    }
    return {
      provider: this.id,
      offers: this.result,
      durationMs: 1,
      complete: true,
    };
  }
}

test("deduplicates identical itineraries and keeps provider alternatives", async () => {
  const federator = new FlightFederator([
    new FakeProvider("ita", "ITA", [offer("ita", 1200)]),
    new FakeProvider("duffel", "Duffel", [offer("duffel", 1100)]),
  ]);

  const result = await federator.search(request);

  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0]?.provider, "duffel");
  assert.deepEqual(
    result.offers[0]?.alternatives.map((alternative) => alternative.provider),
    ["duffel", "ita"],
  );
});

test("returns successful providers when another provider fails", async () => {
  const federator = new FlightFederator([
    new FakeProvider("ita", "ITA", [offer("ita", 1200)]),
    new FakeProvider("duffel", "Duffel", new Error("supplier unavailable")),
  ]);

  const result = await federator.search(request);

  assert.equal(result.offers.length, 1);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0]?.provider, "duffel");
});

test("does not deduplicate different departures", async () => {
  const federator = new FlightFederator([
    new FakeProvider("ita", "ITA", [offer("ita", 1200)]),
    new FakeProvider("duffel", "Duffel", [
      offer("duffel", 1100, "2026-10-24T20:45:00"),
    ]),
  ]);

  const result = await federator.search(request);

  assert.equal(result.offers.length, 2);
});
