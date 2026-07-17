import assert from "node:assert/strict";
import test from "node:test";
import { normalizeGoogleFlight } from "../src/providers/google-flights.js";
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

test("normalizes flattened Google round-trip legs into slices", () => {
  const offer = normalizeGoogleFlight(
    {
      price: 1153,
      currency: "USD",
      booking_url: "https://www.google.com/travel/flights/search?tfs=test",
      self_transfer: false,
      legs: [
        {
          departure_airport: "Seattle-Tacoma International Airport",
          arrival_airport: "Los Angeles International Airport",
          departure_time: "2026-10-24 14:30",
          arrival_time: "2026-10-24 17:15",
          duration: "2 hr 45 min",
          airline_code: "Airline.DL",
          flight_number: "123",
        },
        {
          departure_airport: "Los Angeles International Airport",
          arrival_airport: "Ben Gurion International Airport",
          departure_time: "2026-10-24 20:35",
          arrival_time: "2026-10-25 21:40",
          duration: "15 hr 5 min",
          airline_code: "SK",
          flight_number: "SK900",
        },
        {
          departure_airport: "Ben Gurion International Airport",
          arrival_airport: "Seattle-Tacoma International Airport",
          departure_time: "2026-10-29 08:00",
          arrival_time: "2026-10-29 18:00",
          duration: "20 hr",
          airline_code: "SK",
          flight_number: "901",
        },
      ],
    },
    request,
  );

  assert.equal(offer?.totalAmount, 1153);
  assert.equal(offer?.slices.length, 2);
  assert.equal(offer?.slices[0]?.stops, 1);
  assert.equal(offer?.slices[1]?.origin, "TLV");
  assert.equal(offer?.slices[0]?.segments[0]?.flightNumber, "DL123");
  assert.equal(offer?.slices[0]?.segments[1]?.flightNumber, "SK900");
  assert.equal(offer?.bookingUrl?.startsWith("https://www.google.com/"), true);
});
