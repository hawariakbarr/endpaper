import { runCatalogHarvest } from "@/lib/catalog-harvester";

interface CliArgs {
  source?: string;
  query?: string;
  maxPages?: number;
  dryRun: boolean;
  dbPath?: string;
}

function parseCliArgs(argv: string[]): CliArgs {
  const args: CliArgs = { dryRun: false };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (token === "--source") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--source requires a source id (e.g. bne_digital, gallica, manybooks, feedbooks).");
      }
      args.source = next.trim();
      continue;
    }
    if (token === "--query") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--query requires a search string.");
      }
      args.query = next.trim();
      continue;
    }
    if (token === "--max-pages") {
      const next = argv[++i];
      const parsed = Number(next);
      if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error("--max-pages requires a positive integer.");
      }
      args.maxPages = parsed;
      continue;
    }
    if (token === "--db") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--db requires a file path.");
      }
      args.dbPath = next.trim();
      continue;
    }
    if (token === "--help" || token === "-h") {
      process.stdout.write(
        "Usage: npm run catalog:harvest -- [--source <id>] [--query <text>] [--max-pages <n>] [--dry-run] [--db <path>]\n"
      );
      process.exit(0);
    }
    throw new Error(`Unknown flag: ${token}`);
  }

  return args;
}

async function main(): Promise<void> {
  const cli = parseCliArgs(process.argv.slice(2));
  const summary = await runCatalogHarvest({
    sourceId: cli.source,
    query: cli.query,
    maxPages: cli.maxPages,
    dryRun: cli.dryRun,
    dbPath: cli.dbPath
  });
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exit(1);
});
