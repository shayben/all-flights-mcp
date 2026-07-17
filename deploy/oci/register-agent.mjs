import crypto from "node:crypto";

const required = [
  "COSMOS_ENDPOINT",
  "COSMOS_DB",
  "COSMOS_KEY",
  "ALL_FLIGHTS_MCP_TOKEN",
];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} is required`);
}

const url = "https://flights.159-54-184-44.sslip.io/mcp";
const listResponse = await fetch(url, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${process.env.ALL_FLIGHTS_MCP_TOKEN}`,
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
});
if (!listResponse.ok) {
  throw new Error(`tools/list returned HTTP ${listResponse.status}`);
}
const listBody = await listResponse.json();
const tools = listBody?.result?.tools;
if (!Array.isArray(tools) || tools.length === 0) {
  throw new Error("tools/list returned no tools");
}

const now = new Date().toISOString();
const scope = "global";
const doc = {
  id: "mcp:all-flights",
  kind: "mcp_server",
  scope,
  name: "all-flights",
  description:
    "Federated flight search across ITA Matrix and configured commercial providers",
  transport: "http",
  url,
  kvSecretName: "mcp-all-flights-token",
  toolSchema: tools.map((tool) => ({
    name: String(tool.name || "").slice(0, 80),
    description: String(tool.description || "").slice(0, 600),
    inputSchema:
      tool.inputSchema && typeof tool.inputSchema === "object"
        ? tool.inputSchema
        : { type: "object" },
  })),
  schemaFetchedAt: now,
  status: "enabled",
  version: 1,
  createdBy: Number(process.env.TELEGRAM_OWNER_USER_ID) || 0,
  createdAt: now,
  updatedAt: now,
};

const database = process.env.COSMOS_DB;
const container = process.env.MCP_REGISTRY_CONTAINER || "registry";
const link = `dbs/${database}/colls/${container}`;
const date = new Date().toUTCString();
const authText = `post\ndocs\n${link}\n${date.toLowerCase()}\n\n`;
const signature = crypto
  .createHmac("sha256", Buffer.from(process.env.COSMOS_KEY, "base64"))
  .update(authText, "utf8")
  .digest("base64");
const authorization = encodeURIComponent(
  `type=master&ver=1.0&sig=${signature}`,
);

const endpoint = process.env.COSMOS_ENDPOINT.replace(/\/?$/, "/");
const saveResponse = await fetch(`${endpoint}${link}/docs`, {
  method: "POST",
  headers: {
    Authorization: authorization,
    "x-ms-date": date,
    "x-ms-version": "2018-12-31",
    "x-ms-documentdb-partitionkey": JSON.stringify([scope]),
    "x-ms-documentdb-is-upsert": "True",
    "Content-Type": "application/json",
  },
  body: JSON.stringify(doc),
});
if (!saveResponse.ok) {
  throw new Error(
    `Cosmos upsert returned HTTP ${saveResponse.status}: ${(await saveResponse.text()).slice(0, 300)}`,
  );
}

console.log(`Registered federated flight MCP with ${tools.length} tools.`);
