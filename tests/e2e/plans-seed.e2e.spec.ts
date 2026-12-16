import { beforeEach, describe, expect, it } from "vitest";

import { plansSeed } from "../../src/infra/database/drizzle/seeds/plans";
import { seedPlans } from "../../src/infra/database/drizzle/seeds/seed-plans";
import { e2eSql, resetTestDb } from "./helpers/test-db";

describe("seedPlans (idempotente, fonte da verdade = arquivo)", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  it("banco vazio: cadastra todos os planos, incluindo o Free padrão", async () => {
    await e2eSql()`TRUNCATE TABLE plans CASCADE`;

    const results = await seedPlans(e2eSql());

    expect(results.map((r) => [r.code, r.outcome])).toEqual(
      plansSeed.map((p) => [p.code, "created"]),
    );
    const rows = await e2eSql()`SELECT code FROM plans ORDER BY price_cents`;
    expect(rows.map((r) => r.code)).toEqual(["free", "starter", "pro", "business"]);
  });

  it("banco já semeado: não duplica nem altera IDs numa segunda execução", async () => {
    const before = await e2eSql()`SELECT id, code FROM plans ORDER BY code`;

    const results = await seedPlans(e2eSql());

    expect(results.every((r) => r.outcome === "unchanged")).toBe(true);
    const after = await e2eSql()`SELECT id, code FROM plans ORDER BY code`;
    expect(after).toEqual(before);
  });

  it("banco parcial: cadastra apenas os planos ausentes", async () => {
    const starterId = (await e2eSql()`SELECT id FROM plans WHERE code = 'starter'`)[0]?.id;
    await e2eSql()`DELETE FROM plans WHERE code != 'starter'`;

    const results = await seedPlans(e2eSql());

    expect(results.find((r) => r.code === "starter")?.outcome).toBe("unchanged");
    expect(results.filter((r) => r.outcome === "created")).toHaveLength(3);
    const rows = await e2eSql()`SELECT id, code FROM plans`;
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.code === "starter")?.id).toBe(starterId);
  });

  it("plano divergente no banco: atualiza conforme o arquivo preservando id e IDs Stripe", async () => {
    await e2eSql()`
      UPDATE plans
      SET price_cents = 1, monthly_minutes_limit = 999,
          stripe_product_id = 'prod_keep', stripe_price_id = 'price_keep'
      WHERE code = 'pro'
    `;
    const proBefore = (await e2eSql()`SELECT id FROM plans WHERE code = 'pro'`)[0];

    const results = await seedPlans(e2eSql());

    expect(results.find((r) => r.code === "pro")?.outcome).toBe("updated");
    const proAfter = (
      await e2eSql()`SELECT id, price_cents, monthly_minutes_limit, stripe_product_id, stripe_price_id FROM plans WHERE code = 'pro'`
    )[0];
    expect(proAfter?.id).toBe(proBefore?.id);
    expect(proAfter).toMatchObject({
      price_cents: 7990,
      monthly_minutes_limit: 1200,
      stripe_product_id: "prod_keep",
      stripe_price_id: "price_keep",
    });
  });

  it("linha legada localizada por nome (code vazio) é adotada sem duplicar", async () => {
    await e2eSql()`UPDATE plans SET code = '' WHERE code = 'free'`;
    const freeBefore = (await e2eSql()`SELECT id FROM plans WHERE name = 'Free'`)[0];

    const results = await seedPlans(e2eSql());
    const free = results.find((r) => r.code === "free");

    expect(free).toMatchObject({ outcome: "updated", adoptedByName: true });
    const rows = await e2eSql()`SELECT id, code FROM plans WHERE name = 'Free'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: freeBefore?.id, code: "free" });
  });

  it("novo plano no arquivo é cadastrado ao rodar de novo", async () => {
    const extra = {
      code: "team",
      name: "Team",
      description: "Plano de teste",
      priceCents: 39990,
      currency: "BRL",
      billingInterval: "month",
      monthlyMinutesLimit: 6000,
      allowVideoUpload: true,
      audioRetentionDays: 365,
      videoRetentionDays: 180,
      maxSummaryAttemptsPerMedia: 10,
      isActive: true,
    };

    const results = await seedPlans(e2eSql(), [...plansSeed, extra]);

    expect(results.find((r) => r.code === "team")?.outcome).toBe("created");
    const rows = await e2eSql()`SELECT code FROM plans WHERE code = 'team'`;
    expect(rows).toHaveLength(1);
  });
});
