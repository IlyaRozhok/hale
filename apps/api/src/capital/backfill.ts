import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { BACKFILL_NO_DATABASE, BACKFILL_USAGE, backfillLines, parseBackfillArgs } from "./backfill-command";
import { CapitalBackfillModule } from "./backfill.module";
import { CapitalBackfillService } from "./capital-backfill.service";

// Task К2, the owner's one-off command: fills the days of `capital_snapshots` from before the server kept them.
// It writes to real data, so only the owner runs it, by hand, after the deploy; nothing in the server starts it.
// Usage: tsx src/capital/backfill.ts [--days=N] [--dry-run]   (reads DATABASE_URL from the environment)
//   --dry-run   prints every day it would write and writes nothing
//   --days=N    goes back at most N days from the anchor day (default: to the day tracking began)
const args = parseBackfillArgs(process.argv.slice(2));
if (!args) {
  console.error(BACKFILL_USAGE);
  process.exit(2);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error(BACKFILL_NO_DATABASE);
  process.exit(2);
}
const ctx = await NestFactory.createApplicationContext(CapitalBackfillModule.forRoot(url), { logger: ["error", "warn"] });
try {
  for (const line of backfillLines(await ctx.get(CapitalBackfillService).run(args))) console.log(line);
} finally {
  await ctx.close();
}
