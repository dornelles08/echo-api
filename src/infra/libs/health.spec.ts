import { afterEach, describe, expect, it, vi } from "vitest";

const { createClientMock } = vi.hoisted(() => ({
  createClientMock: vi.fn(() => ({
    connect: vi.fn().mockResolvedValue(undefined),
    ping: vi.fn().mockResolvedValue("PONG"),
    disconnect: vi.fn().mockResolvedValue(undefined),
  })),
}));

vi.mock("redis", () => ({ createClient: createClientMock }));

vi.mock("../database/drizzle", () => ({
  db: { execute: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock("@aws-sdk/client-s3", () => ({
  GetBucketLocationCommand: class {
    constructor(readonly input: unknown) {}
  },
  S3Client: class {
    readonly send = vi.fn().mockResolvedValue({});

    constructor(readonly config: unknown) {}
  },
}));

async function loadCheckHealth() {
  vi.resetModules();
  const mod = await import("./health");
  return mod.checkHealth;
}

describe("checkHealth redis credentials", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    createClientMock.mockClear();
  });

  it("passes REDIS_USERNAME/REDIS_PASSWORD to the redis client", async () => {
    vi.stubEnv("REDIS_USERNAME", "echo");
    vi.stubEnv("REDIS_PASSWORD", "secret");

    const checkHealth = await loadCheckHealth();
    const report = await checkHealth();

    expect(report.dependencies.redis?.status).toBe("up");
    expect(createClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ username: "echo", password: "secret" }),
    );
  });

  it("passes undefined credentials when they are not configured", async () => {
    vi.stubEnv("REDIS_USERNAME", "");
    vi.stubEnv("REDIS_PASSWORD", "");

    const checkHealth = await loadCheckHealth();
    const report = await checkHealth();

    expect(report.dependencies.redis?.status).toBe("up");
    expect(createClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ username: undefined, password: undefined }),
    );
  });
});
