import assert from "node:assert/strict";
import test from "node:test";
import { SkyscannerProvider } from "../src/providers/skyscanner.js";
import type { FlightSearchRequest } from "../src/types.js";

const request: FlightSearchRequest = {
  origin: "SEA",
  destination: "TLV",
  departureDate: "2026-10-24",
  returnDate: "2026-10-29",
  adults: 1,
  cabin: "economy",
  currency: "USD",
  maxResults: 10,
  timeoutMs: 1000,
};

test("scales Skyscanner prices and preserves multi-booking links", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        sessionToken: "session",
        content: {
          results: {
            status: "RESULT_STATUS_COMPLETE",
            entities: {
              places: {
                sea: { iata: "SEA" },
                tlv: { iata: "TLV" },
              },
              carriers: {
                ba: { iata: "BA" },
              },
              agents: {
                first: { name: "First agent" },
                second: { name: "Second agent" },
              },
              segments: {
                segment: {
                  originPlaceId: "sea",
                  destinationPlaceId: "tlv",
                  departureDateTime: {
                    year: 2026,
                    month: 10,
                    day: 24,
                    hour: 19,
                    minute: 45,
                  },
                  arrivalDateTime: {
                    year: 2026,
                    month: 10,
                    day: 26,
                    hour: 3,
                    minute: 25,
                  },
                  marketingCarrierId: "ba",
                  flightNumber: "48",
                },
              },
              legs: {
                leg: {
                  originPlaceId: "sea",
                  destinationPlaceId: "tlv",
                  departureDateTime: {
                    year: 2026,
                    month: 10,
                    day: 24,
                    hour: 19,
                    minute: 45,
                  },
                  arrivalDateTime: {
                    year: 2026,
                    month: 10,
                    day: 26,
                    hour: 3,
                    minute: 25,
                  },
                  segmentIds: ["segment"],
                  stopCount: 0,
                },
              },
            },
            itineraries: {
              itinerary: {
                id: "itinerary",
                legIds: ["leg"],
                pricingOptions: [
                  {
                    price: {
                      amount: "123450",
                      unit: "PRICE_UNIT_CENTI",
                    },
                    items: [
                      {
                        agentId: "first",
                        deepLink: "https://first.example/book",
                      },
                      {
                        agentId: "second",
                        deepLink: "https://second.example/book",
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );

  try {
    const provider = new SkyscannerProvider({
      apiKey: "test",
      market: "US",
      locale: "en-US",
      pollIntervalMs: 1,
      maxPolls: 1,
    });
    const result = await provider.search(request, new AbortController().signal);
    const offer = result.offers[0];

    assert.equal(offer?.totalAmount, 1234.5);
    assert.equal(offer?.totalCurrency, "USD");
    assert.equal(offer?.bookingUrl, undefined);
    assert.equal(offer?.metadata?.requiresSeparateBookings, true);
    assert.equal(
      (offer?.metadata?.bookingItems as unknown[])?.length,
      2,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
