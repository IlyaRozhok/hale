import { describe, expect, it } from "vitest";
import type { CategoryDto, ObservationDto } from "@hale/contracts";
import { observationRef, observationText } from "./observation";

describe("an observation (В7)", () => {
  const spike = (over: Partial<ObservationDto> = {}): ObservationDto => ({
    kind: "spike", period: "month", category: "cafe", spent: 482_000, usual: 310_000, amount: null, from: "2026-11-01", to: "2026-11-11", ...over,
  });
  const subs: ObservationDto = { kind: "subscriptions", period: null, category: null, spent: null, usual: null, amount: 51_900, from: "2026-11-11", to: "2026-11-17" };

  it("names the month, the week, the subscriptions and the owner's own category in whole phrases", () => {
    const categories: CategoryDto[] = [{ key: "c_1", name: "Кот", icon: "paw", system: false }];
    expect(observationText(spike(), undefined, "2026-11-11")).toBe("Кафе и рестораны с начала ноября 4\u00A0820\u00A0₴. Обычно к этому дню около 3\u00A0100\u00A0₴.");
    expect(observationText(spike({ period: "week", category: "groceries", spent: 214_000, usual: 140_000, from: "2026-11-05" }), undefined, "2026-11-11")).toBe(
      "Продукты за неделю 2\u00A0140\u00A0₴. Обычно около 1\u00A0400\u00A0₴.",
    );
    expect(observationText(spike({ category: "c_1" }), categories, "2026-11-11")).toBe("Кот с начала ноября 4\u00A0820\u00A0₴. Обычно к этому дню около 3\u00A0100\u00A0₴.");
    expect(observationText(subs, undefined, "2026-11-11")).toBe("На этой неделе спишутся подписки: около 519\u00A0₴.");
  });

  it("never says more, too much or over, and never exclaims", () => {
    for (const o of [spike(), spike({ period: "week" }), subs]) {
      expect(observationText(o, undefined, "2026-11-11")).not.toMatch(/больше|слишком|превыси|!/);
    }
  });

  it("keeps a month's spike to itself in the first three days of the month; a week's is said", () => {
    expect(observationText(spike({ from: "2026-12-01", to: "2026-12-03" }), undefined, "2026-12-03")).toBeNull();
    expect(observationText(spike({ from: "2026-12-01", to: "2026-12-04" }), undefined, "2026-12-04")).toBe("Кафе и рестораны с начала декабря 4\u00A0820\u00A0₴. Обычно к этому дню около 3\u00A0100\u00A0₴.");
    expect(observationText(spike({ period: "week", from: "2026-11-27", to: "2026-12-03" }), undefined, "2026-12-03")).toBe("Кафе и рестораны за неделю 4\u00A0820\u00A0₴. Обычно около 3\u00A0100\u00A0₴.");
  });

  it("is named to the server by its kind and category", () => {
    expect(observationRef(spike())).toEqual({ kind: "spike", category: "cafe" });
    expect(observationRef(subs)).toEqual({ kind: "subscriptions", category: null });
    expect(observationRef(spike({ category: null }))).toBeNull();
  });

  it("an incomplete observation says nothing", () => {
    expect(observationText(spike({ spent: null }), undefined, "2026-11-11")).toBeNull();
    expect(observationText(spike({ usual: null }), undefined, "2026-11-11")).toBeNull();
    expect(observationText(spike({ category: null }), undefined, "2026-11-11")).toBeNull();
    expect(observationText({ ...subs, amount: null }, undefined, "2026-11-11")).toBeNull();
  });
});
