import { BadRequestException, Controller, Get, Inject, Query } from "@nestjs/common";
import { CAPITAL_MAX_DAYS, capitalQuery, type CapitalDto } from "@hale/contracts";
import { CapitalService } from "./capital.service";

/** Task К1: all the money by day. Owner-authenticated by the global guard (not `@Public()`); read only. */
@Controller("capital")
export class CapitalController {
  constructor(@Inject(CapitalService) private readonly capital: CapitalService) {}

  /** The days of the span that have figures; both `from` and `to` are needed, and the span has a length limit. */
  @Get()
  span(@Query() query: unknown): Promise<CapitalDto> {
    const r = capitalQuery.safeParse(query);
    if (!r.success) throw new BadRequestException(`from, to: expected YYYY-MM-DD, from not after to, at most ${CAPITAL_MAX_DAYS} days`);
    return this.capital.span(r.data.from, r.data.to);
  }
}
