import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { asArray, asRecord } from "../utils.js";

export interface HttpMcpEndpoint {
  url: string;
  bearerToken?: string;
}

export interface StdioMcpEndpoint {
  command: string;
  args?: string[];
}

export type McpEndpoint = HttpMcpEndpoint | StdioMcpEndpoint;

function extractResult(result: Record<string, any>): Record<string, any> {
  const structured = asRecord(result.structuredContent);
  if (Object.keys(structured).length > 0) {
    return structured;
  }
  for (const item of asArray(result.content)) {
    const record = asRecord(item);
    if (record.type !== "text" || typeof record.text !== "string") {
      continue;
    }
    try {
      return asRecord(JSON.parse(record.text));
    } catch {
      // Continue looking for a JSON text result.
    }
  }
  throw new Error("Upstream MCP returned no JSON result");
}

export async function callMcpTool(
  endpoint: McpEndpoint,
  toolName: string,
  args: Record<string, unknown>,
  signal: AbortSignal,
  timeoutMs = 120_000,
): Promise<Record<string, any>> {
  if (signal.aborted) {
    throw signal.reason;
  }

  let transport: Transport;
  if ("url" in endpoint) {
    const headers = endpoint.bearerToken
      ? { Authorization: `Bearer ${endpoint.bearerToken}` }
      : undefined;
    transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
      requestInit: headers ? { headers } : undefined,
    });
  } else {
    transport = new StdioClientTransport({
      command: endpoint.command,
      args: endpoint.args ?? [],
      stderr: "pipe",
    });
  }
  const client = new Client({ name: "all-flights-mcp", version: "1.0.0" });
  const abort = () => {
    void client.close();
  };
  signal.addEventListener("abort", abort, { once: true });

  try {
    await client.connect(transport);
    const result = await client.callTool(
      { name: toolName, arguments: args },
      undefined,
      { signal, timeout: timeoutMs },
    );
    return extractResult(asRecord(result));
  } finally {
    signal.removeEventListener("abort", abort);
    await client.close();
  }
}
