import { describe, expect, test } from "bun:test";
import { splitUnit } from "./units";

const show = (text: string) =>
  splitUnit(text)
    .map((part) => (part.unit ? `[${part.text}]` : part.text))
    .join("");

describe("splitUnit", () => {
  test("separates units from figures", () => {
    expect(show("214ms")).toBe("214[ms]");
    expect(show("1.25s")).toBe("1.25[s]");
    expect(show("3.8/min")).toBe("3.8[/min]");
    expect(show("12.5k/min")).toBe("12.5k[/min]");
    expect(show("1,204/min")).toBe("1,204[/min]");
    expect(show("3.3%")).toBe("3.3[%]");
    expect(show("<0.1%")).toBe("[<]0.1[%]");
    expect(show("3h 20m")).toBe("3[h ]20[m]");
    expect(show("12.4 ms")).toBe("12.4[ ms]");
    expect(show("1 min")).toBe("1[ min]");
    expect(show("2M")).toBe("2M");
  });
  test("keeps text without digits whole", () => {
    expect(splitUnit("–")).toEqual([{ text: "–", unit: false }]);
    expect(splitUnit("no data")).toEqual([{ text: "no data", unit: false }]);
  });
});
