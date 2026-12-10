import { describe, it, expect } from "vitest";
import { isExplicitYes, gateDestructiveTools, GATED_REPLY } from "./glassesGate";

const tool = (name: string) => ({ name, run: () => `ran ${name}` });

describe("isExplicitYes", () => {
  it.each(["yes", "Yes.", "YES!", "confirm", "do it", "go ahead", "yes please"])("accepts %s", (t) => {
    expect(isExplicitYes(t)).toBe(true);
  });
  it.each(["", "delete my 3pm", "yes, and also delete Friday", "no", "yes delete everything", undefined])(
    "rejects %s",
    (t) => {
      expect(isExplicitYes(t)).toBe(false);
    }
  );
});

describe("gateDestructiveTools", () => {
  const tools = [tool("get_schedule"), tool("delete_event"), tool("update_event"), tool("create_event")];

  it("holds deletes and moves when the last message is not a plain yes", async () => {
    const gated = gateDestructiveTools(tools, "delete coffee with Sam");
    const byName = Object.fromEntries(gated.map((t) => [t.name, t]));
    expect(await byName.delete_event.run()).toBe(GATED_REPLY);
    expect(await byName.update_event.run()).toBe(GATED_REPLY);
    expect(await byName.get_schedule.run()).toBe("ran get_schedule");
    expect(await byName.create_event.run()).toBe("ran create_event");
  });

  it("lets them run after an explicit yes", async () => {
    const gated = gateDestructiveTools(tools, "yes");
    expect(await gated.find((t) => t.name === "delete_event")!.run()).toBe("ran delete_event");
  });
});
