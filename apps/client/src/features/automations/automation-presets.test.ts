import { describe, expect, it } from "vitest";

import { validateAutomation } from "@openengage/core/automations";

import { createPresetAutomation } from "./automation-presets";

describe("automation presets", () => {
  it("watches for a purchase during the whole hour before the cart email", () => {
    const definition = createPresetAutomation("Cart", "cart", {
      id: "template",
      name: "Cart reminder",
    } as Parameters<typeof createPresetAutomation>[2]);

    // A decision only sees events after it starts, so nothing may delay it.
    expect(definition.edges.find((edge) => edge.source === "source")?.target).toBe(
      "purchase-check",
    );
    expect(definition.nodes.find((node) => node.id === "purchase-check")?.config).toMatchObject({
      resourceId: "purchase_completed",
      withinMinutes: 60,
    });
    expect(validateAutomation(definition)).toEqual([]);
  });
});
