import { start } from "./commands/start";
import { init } from "./commands/init";
import { keys } from "./commands/keys";
import { verify } from "./commands/verify";
import { sync } from "./commands/sync";
import { demo } from "./commands/demo";
import { VERSION } from "./version";

/**
 * CLI entry. `axiorank-gateway` (or `npx @axiorank/gateway`) with no command
 * starts the server; subcommands cover setup, verification, cloud sync, and the
 * offline demo.
 */

interface Parsed {
  command: string;
  args: string[];
  flags: Record<string, string | boolean>;
}

/** Parse argv into a command, positional args, and flags (--k v / --k=v / --k). */
function parseArgv(argv: string[]): Parsed {
  const flags: Record<string, string | boolean> = {};
  const args: string[] = [];
  let command = "start";
  const aliases: Record<string, string> = { "-p": "--port", "-c": "--config", "-h": "--host" };

  let i = 0;
  // First non-flag token is the command (when it names a known one).
  const KNOWN = new Set(["start", "init", "keys", "verify", "pull", "push", "demo", "help", "version"]);
  if (argv[0] && !argv[0].startsWith("-") && KNOWN.has(argv[0])) {
    command = argv[0]!;
    i = 1;
  }
  for (; i < argv.length; i++) {
    let tok = argv[i]!;
    if (tok.startsWith("-") && aliases[tok]) tok = aliases[tok];
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        flags[tok.slice(2, eq)] = tok.slice(eq + 1);
      } else {
        const name = tok.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags[name] = next;
          i++;
        } else {
          flags[name] = true;
        }
      }
    } else {
      args.push(tok);
    }
  }
  return { command, args, flags };
}

const HELP = `axiorank-gateway ${VERSION}

  The security gateway for AI agents. One local, OpenAI-compatible endpoint for
  every provider, with guardrails on by default and a signed receipt on every
  response.

Usage
  npx @axiorank/gateway [start]        Start the gateway (default command)
  npx @axiorank/gateway init           Write a config scaffold + signing key
  npx @axiorank/gateway demo           Run the offline demo (no API key needed)
  npx @axiorank/gateway keys           Print the public JWKS
  npx @axiorank/gateway verify <file>  Verify a receipt or a receipts.jsonl chain
  npx @axiorank/gateway pull           Pull routes from AxioRank Cloud (AXIORANK_KEY)
  npx @axiorank/gateway push [alias]   Push local routes to AxioRank Cloud

Flags
  --port, -p <n>       Listen port (default 8787)
  --host, -h <addr>    Listen host (default 127.0.0.1)
  --config, -c <path>  Config file path
  --no-guardrails      Observe only, do not block or redact
  --no-receipts        Do not sign or log receipts
  --jwks <path|url>    (verify) public key set to verify against
  --body <file>        (verify) response body to check the receipt hash against
  --json               (verify) machine-readable output
`;

async function main(): Promise<void> {
  const { command, args, flags } = parseArgv(process.argv.slice(2));
  if (flags.help || command === "help") {
    console.log(HELP);
    return;
  }
  if (flags.version || command === "version") {
    console.log(VERSION);
    return;
  }
  switch (command) {
    case "start":
      await start(flags);
      break;
    case "init":
      init();
      break;
    case "keys":
      keys(flags);
      break;
    case "verify":
      await verify(args, flags);
      break;
    case "pull":
      await sync("pull", args, flags);
      break;
    case "push":
      await sync("push", args, flags);
      break;
    case "demo":
      await demo();
      break;
    default:
      console.error(`unknown command "${command}"\n`);
      console.log(HELP);
      process.exit(1);
  }
}

main().catch((e) => {
  console.error(`axiorank-gateway: ${(e as Error).message}`);
  process.exit(1);
});
