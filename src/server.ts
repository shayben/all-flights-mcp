import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import * as z from "zod/v4";
import type { RuntimeConfig } from "./config.js";
import { OfferCache } from "./cache.js";
import { FlightFederator } from "./federator.js";
import type { CabinClass, FlightSearchRequest } from "./types.js";

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const cabinSchema = z
  .enum(["economy", "premium_economy", "business", "first"])
  .default("economy");
const searchShape = {
  origin: z.string().length(3).describe("Origin IATA airport or city code"),
  destination: z.string().length(3).describe("Destination IATA airport or city code"),
  departureDate: z.string().regex(datePattern).describe("Departure date, YYYY-MM-DD"),
  returnDate: z
    .string()
    .regex(datePattern)
    .optional()
    .describe("Optional return date, YYYY-MM-DD"),
  adults: z.number().int().min(1).max(9).default(1),
  cabin: cabinSchema,
  currency: z.string().length(3).optional().describe("ISO 4217 currency"),
  maxStops: z.number().int().min(0).max(4).optional(),
  providers: z.array(z.string()).optional().describe("Provider IDs to query"),
  maxResults: z.number().int().min(1).max(100).default(20),
  timeoutMs: z.number().int().min(1000).max(120000).default(45000),
};

function textResult(value: unknown) {
  const structuredContent =
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>)
      : { value };
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
    structuredContent,
  };
}

function requestFrom(input: {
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
}): FlightSearchRequest {
  if (input.returnDate && input.returnDate < input.departureDate) {
    throw new Error("returnDate must not be before departureDate");
  }
  return {
    origin: input.origin.toUpperCase(),
    destination: input.destination.toUpperCase(),
    departureDate: input.departureDate,
    ...(input.returnDate ? { returnDate: input.returnDate } : {}),
    adults: input.adults,
    cabin: input.cabin,
    ...(input.currency ? { currency: input.currency.toUpperCase() } : {}),
    ...(input.maxStops !== undefined ? { maxStops: input.maxStops } : {}),
    ...(input.providers ? { providers: input.providers } : {}),
    maxResults: input.maxResults,
    timeoutMs: input.timeoutMs,
  };
}

interface ServerServices {
  federator: FlightFederator;
  cache: OfferCache;
}

function createServices(config: RuntimeConfig): ServerServices {
  return {
    federator: new FlightFederator(config.providers, config.providerTimeoutMs),
    cache: new OfferCache(config.cacheTtlMs),
  };
}

export function createServer(
  config: RuntimeConfig,
  services: ServerServices = createServices(config),
): McpServer {
  const { federator, cache } = services;
  const server = new McpServer({
    name: "all-flights-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "list_providers",
    {
      description:
        "List flight inventory providers and whether each one is configured.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => textResult({ providers: federator.listProviders() }),
  );

  server.registerTool(
    "search_flights",
    {
      description:
        "Search all configured flight providers concurrently, normalize their offers, and deduplicate equivalent itineraries.",
      inputSchema: searchShape,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      const result = await federator.search(requestFrom(input));
      cache.put(result.offers);
      return textResult(result);
    },
  );

  server.registerTool(
    "get_offer",
    {
      description:
        "Retrieve a previously returned normalized offer and all provider alternatives from the in-memory result cache.",
      inputSchema: {
        offerId: z.string().min(1),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ offerId }) => {
      const offer = cache.get(offerId);
      if (!offer) {
        return {
          ...textResult({
            success: false,
            error: "Offer not found or expired; run search_flights again.",
          }),
          isError: true,
        };
      }
      return textResult({ success: true, offer });
    },
  );

  server.registerTool(
    "search_date_range",
    {
      description:
        "Search multiple outbound dates and stay lengths, returning the cheapest normalized offer for each date pair.",
      inputSchema: {
        origin: searchShape.origin,
        destination: searchShape.destination,
        startDate: z.string().regex(datePattern),
        endDate: z.string().regex(datePattern),
        minNights: z.number().int().min(0).max(60).default(0),
        maxNights: z.number().int().min(0).max(60).default(0),
        adults: searchShape.adults,
        cabin: cabinSchema,
        currency: searchShape.currency,
        maxStops: searchShape.maxStops,
        providers: searchShape.providers,
        maxResults: z.number().int().min(1).max(100).default(30),
        timeoutMs: searchShape.timeoutMs,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      if (input.endDate < input.startDate) {
        throw new Error("endDate must not be before startDate");
      }
      if (input.maxNights < input.minNights) {
        throw new Error("maxNights must not be less than minNights");
      }
      const searchCount =
        inclusiveDayCount(input.startDate, input.endDate) *
        (input.maxNights === 0 ? 1 : input.maxNights - input.minNights + 1);
      if (searchCount > 60) {
        throw new Error("Date-range search is limited to 60 date pairs");
      }
      const searches = datePairs(
        input.startDate,
        input.endDate,
        input.minNights,
        input.maxNights,
      );
      const results = await mapConcurrent(searches, 3, async (pair) => {
        const result = await federator.search(
          requestFrom({
            origin: input.origin,
            destination: input.destination,
            departureDate: pair.departureDate,
            ...(pair.returnDate ? { returnDate: pair.returnDate } : {}),
            adults: input.adults,
            cabin: input.cabin,
            ...(input.currency ? { currency: input.currency } : {}),
            ...(input.maxStops !== undefined ? { maxStops: input.maxStops } : {}),
            ...(input.providers ? { providers: input.providers } : {}),
            maxResults: 1,
            timeoutMs: input.timeoutMs,
          }),
        );
        cache.put(result.offers);
        return {
          ...pair,
          offer: result.offers[0] ?? null,
          failures: result.failures,
        };
      });
      results.sort((left, right) => {
        if (!left.offer) return 1;
        if (!right.offer) return -1;
        if (left.offer.totalCurrency !== right.offer.totalCurrency) {
          return left.offer.totalCurrency.localeCompare(right.offer.totalCurrency);
        }
        return left.offer.totalAmount - right.offer.totalAmount;
      });
      return textResult({
        count: results.length,
        results: results.slice(0, input.maxResults),
      });
    },
  );

  return server;
}

function inclusiveDayCount(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start.toISOString().slice(0, 10) !== startDate ||
    end.toISOString().slice(0, 10) !== endDate
  ) {
    throw new Error("Dates must be valid calendar dates");
  }
  return Math.floor((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

function datePairs(
  startDate: string,
  endDate: string,
  minNights: number,
  maxNights: number,
): Array<{ departureDate: string; returnDate?: string }> {
  const pairs: Array<{ departureDate: string; returnDate?: string }> = [];
  const cursor = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (cursor <= end) {
    const departureDate = cursor.toISOString().slice(0, 10);
    if (maxNights === 0) {
      pairs.push({ departureDate });
    } else {
      for (let nights = minNights; nights <= maxNights; nights++) {
        const returning = new Date(cursor);
        returning.setUTCDate(returning.getUTCDate() + nights);
        pairs.push({
          departureDate,
          returnDate: returning.toISOString().slice(0, 10),
        });
      }
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return pairs;
}

async function mapConcurrent<T, R>(
  values: T[],
  concurrency: number,
  mapper: (value: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (true) {
      const index = next++;
      if (index >= values.length) {
        return;
      }
      results[index] = await mapper(values[index]!);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, () => worker()),
  );
  return results;
}

export async function runStdio(config: RuntimeConfig): Promise<void> {
  const server = createServer(config, createServices(config));
  await server.connect(new StdioServerTransport());
}

export function runHttp(config: RuntimeConfig): void {
  const app = createMcpExpressApp({ host: config.host });
  const services = createServices(config);
  app.get("/health", (_request, response) => {
    response.json({ status: "ok" });
  });
  app.post("/mcp", async (request, response) => {
    if (!authorized(request.headers.authorization, config.bearerToken)) {
      response.status(401).json({
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized" },
        id: null,
      });
      return;
    }
    const server = createServer(config, services);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request, response, request.body);
    } catch (error) {
      if (!response.headersSent) {
        response.status(500).json({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : "Internal server error",
          },
          id: null,
        });
      }
    } finally {
      await transport.close();
      await server.close();
    }
  });
  app.all("/mcp", (_request, response) => {
    response.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed" },
      id: null,
    });
  });
  app.listen(config.port, config.host, () => {
    console.error(
      `all-flights-mcp listening on http://${config.host}:${config.port}/mcp`,
    );
  });
}

function authorized(header: string | undefined, expected: string | undefined): boolean {
  if (!expected) {
    return true;
  }
  if (!header?.startsWith("Bearer ")) {
    return false;
  }
  const actual = Buffer.from(header.slice(7));
  const wanted = Buffer.from(expected);
  return actual.length === wanted.length && timingSafeEqual(actual, wanted);
}
