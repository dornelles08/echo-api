import { afterEach, describe, expect, it, vi } from "vitest";

async function loadRedisConfig() {
  vi.resetModules();
  const mod = await import("./index");
  return mod.redisConfig as Record<string, unknown>;
}

describe("redisConfig", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("includes username/password from env", async () => {
    vi.stubEnv("REDIS_USERNAME", "echo");
    vi.stubEnv("REDIS_PASSWORD", "secret");

    const config = await loadRedisConfig();

    expect(config.username).toBe("echo");
    expect(config.password).toBe("secret");
  });

  it("maps empty credentials to undefined so no empty AUTH is sent", async () => {
    vi.stubEnv("REDIS_USERNAME", "");
    vi.stubEnv("REDIS_PASSWORD", "");

    const config = await loadRedisConfig();

    expect(config.username).toBeUndefined();
    expect(config.password).toBeUndefined();
  });
});
