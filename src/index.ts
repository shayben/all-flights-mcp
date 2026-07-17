#!/usr/bin/env node

import "dotenv/config";
import { loadConfig } from "./config.js";
import { runHttp, runStdio } from "./server.js";

const config = loadConfig();

if (config.transport === "http") {
  runHttp(config);
} else {
  await runStdio(config);
}
