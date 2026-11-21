import { expect, test } from "vitest";
import { formatVersion } from "@domain/game/version";

test("formats release and prerelease versions for display", () => {
  expect(formatVersion("0.0.0")).toBe("v0.0.0");
  expect(formatVersion("1.0.0-rc.1")).toBe("v1.0.0-rc.1");
});
