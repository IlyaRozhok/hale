import { Module } from "@nestjs/common";
import { CapitalController } from "./capital.controller";
import { CapitalService } from "./capital.service";

/**
 * Task К1: reading all the money by day, in its own module. The rows are written by `TodayService` where the day is
 * fixed; this module only reads them, and needs neither the Clock nor `TodayModule`.
 */
@Module({
  controllers: [CapitalController],
  providers: [CapitalService],
})
export class CapitalModule {}
