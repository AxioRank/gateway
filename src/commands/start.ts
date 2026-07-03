import { loadConfig } from "../config/load";
import { startGateway } from "../server";
import { VERSION } from "../version";

/** Boot the gateway and print a status banner. */
export async function start(flags: Record<string, string | boolean>): Promise<void> {
  const { config, path } = loadConfig(typeof flags.config === "string" ? flags.config : undefined);
  if (typeof flags.port === "string") config.port = Number(flags.port);
  if (typeof flags.host === "string") config.host = flags.host;
  if (flags["no-guardrails"]) {
    config.guardrails.prompt = "observe";
    config.guardrails.completion = "observe";
  }
  if (flags["no-receipts"]) config.receipts.enabled = false;

  const running = await startGateway(config, VERSION);
  const base = `http://${running.host}:${running.port}`;
  const cloud = process.env.AXIORANK_KEY ? "connected (routes + telemetry)" : "offline (no AXIORANK_KEY)";

  console.log(`
  AxioRank Gateway ${VERSION}
  ${"-".repeat(40)}
  Endpoint    ${base}/v1
  Health      ${base}/healthz
  JWKS        ${base}/.well-known/axiorank/jwks.json
  Config      ${path ?? "defaults (no config file found)"}
  Guardrails  prompt=${config.guardrails.prompt}  completion=${config.guardrails.completion}
  Receipts    ${config.receipts.enabled ? config.receipts.dir : "disabled"}
  Signing key ${running.keyId}
  Routes      ${config.routes.length ? config.routes.map((r) => r.alias).join(", ") : "none (direct passthrough)"}
  Cloud       ${cloud}
  ${"-".repeat(40)}
  Point your OpenAI client's base_url at ${base}/v1 and go.
`);

  const shutdown = () => {
    void running.close().then(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
