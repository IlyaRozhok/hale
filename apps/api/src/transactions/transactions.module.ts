import { Module } from "@nestjs/common";
import { CashController } from "../cash/cash.controller";
import { CashService } from "../cash/cash.service";
import { MonoModule } from "../mono/mono.module";
import { PlanModule } from "../plan/plan.module";
import { TodayModule } from "../today/today.module";
import { ExchangeService } from "./exchange.service";
import { TransactionsController } from "./transactions.controller";
import { TransactionsService } from "./transactions.service";

@Module({
  imports: [MonoModule, PlanModule, TodayModule],
  controllers: [TransactionsController, CashController],
  providers: [TransactionsService, CashService, ExchangeService],
})
export class TransactionsModule {}
