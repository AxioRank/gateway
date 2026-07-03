import { readFileSync, writeFileSync } from "node:fs";
import { discoverConfigPath, loadConfig } from "../config/load";
import { makeCloudClient, pullRoutes, pushRoute } from "../cloud/client";
import { stripJsonComments } from "../config/load";

/**
 * Sync routes with AxioRank Cloud. `pull` writes the workspace's routes into the
 * local config file; `push` uploads the local routes. Both need AXIORANK_KEY.
 */
export async function sync(direction: "pull" | "push", args: string[], flags: Record<string, string | boolean>): Promise<void> {
  const { config } = loadConfig(typeof flags.config === "string" ? flags.config : undefined);
  const client = makeCloudClient({ baseUrl: config.cloud.baseUrl, fail: config.cloud.fail });
  if (!client) {
    console.error("AXIORANK_KEY is not set. Route sync needs a workspace API key.");
    process.exit(1);
  }

  if (direction === "pull") {
    const routes = await pullRoutes(client);
    const path = discoverConfigPath(typeof flags.config === "string" ? flags.config : undefined) ?? "axiorank.gateway.json";
    const existing = safeReadJson(path);
    const merged = { ...existing, routes };
    writeFileSync(path, JSON.stringify(merged, null, 2) + "\n");
    console.log(`Pulled ${routes.length} route(s) into ${path}`);
    return;
  }

  // push
  const only = args[0];
  const toPush = only ? config.routes.filter((r) => r.alias === only) : config.routes;
  if (toPush.length === 0) {
    console.error(only ? `no local route named "${only}"` : "no local routes to push");
    process.exit(1);
  }
  for (const route of toPush) {
    await pushRoute(client, route);
    console.log(`Pushed "${route.alias}"`);
  }
}

function safeReadJson(path: string): Record<string, unknown> {
  try {
    return JSON.parse(stripJsonComments(readFileSync(path, "utf8"))) as Record<string, unknown>;
  } catch {
    return {};
  }
}
