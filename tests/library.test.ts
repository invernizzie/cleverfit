import { describe, expect, test } from "bun:test";
import {
  defaultConfig,
  effectivePrice,
  evaluateCategories,
  fundingSourceMap,
  loadConfig,
  resolveProfile,
  VERSION,
} from "../src/index";

describe("public library surface", () => {
  test("exports the config, pricing, and category APIs", () => {
    expect(VERSION).toMatch(/^0\.1\.0$/);
    expect(typeof loadConfig).toBe("function");
    expect(typeof effectivePrice).toBe("function");
    expect(typeof evaluateCategories).toBe("function");
    expect(defaultConfig().general.currency).toBe("USD");
    expect(fundingSourceMap(defaultConfig())).toBeInstanceOf(Map);
    expect(typeof resolveProfile).toBe("function");
  });
});
