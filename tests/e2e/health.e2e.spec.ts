import { describe, expect, it } from "vitest";

import { useTestApp } from "./helpers/test-app";

describe("health & infrastructure", () => {
  const app = useTestApp();

  it("GET /api/health returns 200 with dependency status", async () => {
    const response = await app.inject({ method: "GET", url: "/api/health" });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(["ok", "degraded"]).toContain(body.status);
    expect(body.dependencies).toBeDefined();
    expect(body.dependencies.database).toBeDefined();
  });

  it("returns 404 for unknown routes", async () => {
    const response = await app.inject({ method: "GET", url: "/api/definitely-not-a-route" });

    expect(response.statusCode).toBe(404);
  });

  it("does not serve routes outside the /api prefix", async () => {
    const response = await app.inject({ method: "GET", url: "/health" });

    expect(response.statusCode).toBe(404);
  });

  it("mounts the Stripe webhook under /api/webhooks/stripe", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/webhooks/stripe",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ id: "evt_test" }),
    });

    // Sem header stripe-signature o handler responde 400 antes de tocar o banco:
    // prova que a rota (com raw body) está montada sob /api.
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: "missing_stripe_signature" });
  });

  it("reflects an allowed Origin in CORS headers", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/health",
      headers: { origin: "http://localhost:3000" },
    });

    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(response.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not reflect a disallowed Origin in CORS headers", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/health",
      headers: { origin: "http://evil.example.com" },
    });

    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("handles CORS preflight requests", async () => {
    const response = await app.inject({
      method: "OPTIONS",
      url: "/api/users",
      headers: {
        origin: "http://localhost:3000",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });

    expect(response.statusCode).toBeLessThan(300);
    expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  });
});
