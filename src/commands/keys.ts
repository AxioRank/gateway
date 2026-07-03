import { loadConfig } from "../config/load";
import { loadOrCreateKey } from "../receipts/keystore";

/** Print the gateway's public JWKS (so a third party can verify receipts). */
export function keys(flags: Record<string, string | boolean>): void {
  const { config } = loadConfig(typeof flags.config === "string" ? flags.config : undefined);
  const key = loadOrCreateKey(config.receipts.dir);
  const jwks = { keys: [{ ...key.publicJwk, kid: key.keyId }] };
  console.log(JSON.stringify(jwks, null, 2));
}
