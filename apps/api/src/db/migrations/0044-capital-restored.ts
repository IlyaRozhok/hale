import type { MigrationInterface, QueryRunner } from "typeorm";

// К2: days of `capital_snapshots` from before the table existed can be filled in by the owner's one-off command
// (src/capital/backfill.ts), worked back from the operations. Such a row is told apart from one the server wrote on
// its own day: `restored` is true on it, and `carried` names what could not be worked back and holds a later day's
// value (a jsonb array of strings, see CarriedPart in domain/capital-history.ts).
// Existing rows: every row gets restored = false (a real row) and carried = []; no other column and no other table is
// touched. The migration itself restores nothing: no row is added.
// Down: both columns are dropped. Rows the command wrote stay, and can no longer be told from real ones — delete them
// first (`DELETE FROM capital_snapshots WHERE restored`) if that matters.
export class CapitalRestored1797292800000 implements MigrationInterface {
  name = "CapitalRestored1797292800000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE capital_snapshots
      ADD COLUMN restored boolean NOT NULL DEFAULT false,
      ADD COLUMN carried jsonb NOT NULL DEFAULT '[]'::jsonb`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE capital_snapshots DROP COLUMN carried, DROP COLUMN restored`);
  }
}
