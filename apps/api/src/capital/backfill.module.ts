import { type DynamicModule, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
// First, and only for its order: today/ and plan/ import each other (today.service → plan.service → limit.service →
// today.service), and the cycle resolves only when it is entered through plan.service, as the server enters it by
// MonoModule. Entered through today/, the command dies at load («Cannot access 'TodayService' before
// initialization»). Nothing of plan/ is used or provided here.
import "../plan/plan.service";
import { entities } from "../db/entities";
import { migrations } from "../db/data-source";
import { Clock } from "../time/clock";
import { TodayService } from "../today/today.service";
import { CapitalBackfillService } from "./capital-backfill.service";

/**
 * Task К2: the module of the owner's backfill command, and of nothing else. `AppModule` does not import it, so the
 * running server has no `CapitalBackfillService` to call. It is deliberately small: the database, the clock and
 * `TodayService` for today's figures. No `ScheduleModule` (so `TodayService`'s cron is not registered and nothing
 * ticks while the command runs), no monobank client, no controllers, and migrations are not run from here.
 */
@Module({})
export class CapitalBackfillModule {
  static forRoot(databaseUrl: string): DynamicModule {
    return {
      module: CapitalBackfillModule,
      imports: [TypeOrmModule.forRoot({ type: "postgres", url: databaseUrl, entities, migrations, synchronize: false })],
      providers: [Clock, TodayService, CapitalBackfillService],
    };
  }
}
