import type { FlightProvider } from "./types.js";
import { DuffelProvider } from "./providers/duffel.js";
import { GoogleFlightsProvider } from "./providers/google-flights.js";
import { ItaMcpProvider } from "./providers/ita-mcp.js";
import { SkyscannerProvider } from "./providers/skyscanner.js";
import { StandardMcpProvider, type StandardMcpConfig } from "./providers/standard-mcp.js";

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function upstreamConfigs(raw: string | undefined): StandardMcpConfig[] {
  if (!raw || raw.trim() === "") {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error("UPSTREAM_MCP_PROVIDERS_JSON is invalid JSON", { cause: error });
  }
  if (!Array.isArray(parsed)) {
    throw new Error("UPSTREAM_MCP_PROVIDERS_JSON must be a JSON array");
  }
  return parsed as StandardMcpConfig[];
}

export interface RuntimeConfig {
  transport: "stdio" | "http";
  host: string;
  port: number;
  bearerToken?: string;
  cacheTtlMs: number;
  providerTimeoutMs: number;
  providers: FlightProvider[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const transport = env.MCP_TRANSPORT === "http" ? "http" : "stdio";
  const providerTimeoutMs = positiveInt(env.PROVIDER_TIMEOUT_MS, 45_000);
  const providers: FlightProvider[] = [
    new ItaMcpProvider({
      url: env.ITA_MCP_URL,
      bearerToken: env.ITA_MCP_BEARER_TOKEN,
      command: env.ITA_MCP_COMMAND,
      argsJson: env.ITA_MCP_ARGS_JSON,
    }),
    new GoogleFlightsProvider({
      url: env.GOOGLE_FLIGHTS_MCP_URL,
      bearerToken: env.GOOGLE_FLIGHTS_MCP_BEARER_TOKEN,
      command: env.GOOGLE_FLIGHTS_MCP_COMMAND,
      argsJson: env.GOOGLE_FLIGHTS_MCP_ARGS_JSON,
    }),
    new DuffelProvider({
      accessToken: env.DUFFEL_ACCESS_TOKEN,
      baseUrl: env.DUFFEL_API_BASE_URL,
    }),
    new SkyscannerProvider({
      apiKey: env.SKYSCANNER_API_KEY,
      baseUrl: env.SKYSCANNER_API_BASE_URL,
      market: env.SKYSCANNER_MARKET ?? "US",
      locale: env.SKYSCANNER_LOCALE ?? "en-US",
      pollIntervalMs: positiveInt(env.SKYSCANNER_POLL_INTERVAL_MS, 1_000),
      maxPolls: positiveInt(env.SKYSCANNER_MAX_POLLS, 12),
    }),
    ...upstreamConfigs(env.UPSTREAM_MCP_PROVIDERS_JSON).map(
      (entry) =>
        new StandardMcpProvider(entry, env, providerTimeoutMs),
    ),
  ];

  return {
    transport,
    host: env.HOST ?? "127.0.0.1",
    port: positiveInt(env.PORT, 3000),
    ...(env.MCP_BEARER_TOKEN ? { bearerToken: env.MCP_BEARER_TOKEN } : {}),
    cacheTtlMs: positiveInt(env.RESULT_CACHE_TTL_MS, 3_600_000),
    providerTimeoutMs,
    providers,
  };
}
