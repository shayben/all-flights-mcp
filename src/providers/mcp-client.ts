import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { asArray, asRecord } from "../utils.js";

export interface McpEndpoint {
  url: string;
  bearerToken?: string;
}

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
): Promise<Record<string, any>> {
  if (signal.aborted) {
    throw signal.reason;
  }

  const headers = endpoint.bearerToken
    ? { Authorization: `Bearer ${endpoint.bearerToken}` }
    : undefined;
  const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
    requestInit: headers ? { headers } : undefined,
  });
  const client = new Client({ name: "all-flights-mcp", version: "1.0.0" });
  const abort = () => {
    void client.close();
  };
  signal.addEventListener("abort", abort, { once: true });

  try {
    await client.connect(transport);
    const result = await client.callTool({ name: toolName, arguments: args });
    return extractResult(asRecord(result));
  } finally {
    signal.removeEventListener("abort", abort);
    await client.close();
  }
}
