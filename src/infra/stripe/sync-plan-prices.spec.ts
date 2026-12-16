import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type PlanForStripeSync,
  type StripePriceLike,
  type StripeProductLike,
  type StripeSyncPort,
  stripeProductName,
  syncPlanPrices,
} from "./sync-plan-prices";

function makePlan(overrides: Partial<PlanForStripeSync> = {}): PlanForStripeSync {
  return {
    id: "plan-pro-id",
    code: "pro",
    name: "Pro",
    priceCents: 7990,
    currency: "BRL",
    billingInterval: "month",
    stripeProductId: null,
    stripePriceId: null,
    isActive: true,
    ...overrides,
  };
}

function missingError() {
  return Object.assign(new Error("No such product"), { code: "resource_missing" });
}

/** Fake Stripe stateful: suficiente para provar idempotência entre execuções. */
class FakeStripe implements StripeSyncPort {
  productsById = new Map<string, StripeProductLike>();
  pricesById = new Map<string, StripePriceLike>();
  private seq = 0;
  failNextPriceCreate: Error | null = null;

  readonly products = {
    retrieve: vi.fn(async (id: string) => {
      const product = this.productsById.get(id);
      if (!product) throw missingError();
      return product;
    }),
    list: vi.fn(async (params: { limit: number; starting_after?: string }) => {
      const all = [...this.productsById.values()];
      const start = params.starting_after
        ? all.findIndex((p) => p.id === params.starting_after) + 1
        : 0;
      return { data: all.slice(start, start + params.limit) };
    }),
    create: vi.fn(
      async (
        params: { name: string; metadata: Record<string, string> },
        _options: { idempotencyKey: string },
      ) => {
        const product: StripeProductLike = {
          id: `prod_${++this.seq}`,
          name: params.name,
          lookup_key: null,
          archived: false,
          metadata: { ...params.metadata },
        };
        this.productsById.set(product.id, product);
        return product;
      },
    ),
    update: vi.fn(
      async (id: string, params: { name?: string; metadata?: Record<string, string> }) => {
        const product = this.productsById.get(id);
        if (!product) throw missingError();
        Object.assign(product, params, {
          metadata: { ...product.metadata, ...params.metadata },
        });
        return product;
      },
    ),
  };

  readonly prices = {
    retrieve: vi.fn(async (id: string) => {
      const price = this.pricesById.get(id);
      if (!price) throw missingError();
      return price;
    }),
    list: vi.fn(async (params: { product: string; active: boolean; limit: number }) => ({
      data: [...this.pricesById.values()].filter(
        (p) => p.product === params.product && p.active === params.active,
      ),
    })),
    create: vi.fn(
      async (
        params: {
          product: string;
          unit_amount: number;
          currency: string;
          recurring: { interval: string };
          metadata: Record<string, string>;
        },
        _options: { idempotencyKey: string },
      ) => {
        if (this.failNextPriceCreate) {
          const error = this.failNextPriceCreate;
          this.failNextPriceCreate = null;
          throw error;
        }
        const price: StripePriceLike = {
          id: `price_${++this.seq}`,
          active: true,
          currency: params.currency,
          unit_amount: params.unit_amount,
          type: "recurring",
          product: params.product,
          recurring: params.recurring,
          metadata: { ...params.metadata },
        };
        this.pricesById.set(price.id, price);
        return price;
      },
    ),
  };

  seedProduct(product: StripeProductLike) {
    this.productsById.set(product.id, product);
    return product;
  }

  seedPrice(price: StripePriceLike) {
    this.pricesById.set(price.id, price);
    return price;
  }
}

describe("stripeProductName", () => {
  it("prefixa 'Echo' no nome de exibição do Product", () => {
    expect(stripeProductName("Pro")).toBe("Echo Pro");
    expect(stripeProductName("Free")).toBe("Echo Free");
  });

  it("não duplica o prefixo se o nome já começa com Echo", () => {
    expect(stripeProductName("Echo Pro")).toBe("Echo Pro");
  });
});

describe("syncPlanPrices", () => {
  let stripe: FakeStripe;
  let saveIds: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    stripe = new FakeStripe();
    saveIds = vi.fn(async () => {});
  });

  it("cria Product (Echo <Plano>) e Price quando nada existe e persiste os IDs", async () => {
    const plan = makePlan();

    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result).toMatchObject({ planCode: "pro", outcome: "synced" });
    const product = stripe.productsById.get(result?.productId ?? "");
    expect(product).toMatchObject({
      name: "Echo Pro",
      metadata: { planCode: "pro", planId: "plan-pro-id" },
    });
    const price = stripe.pricesById.get(result?.priceId ?? "");
    expect(price).toMatchObject({
      currency: "brl",
      unit_amount: 7990,
      recurring: { interval: "month" },
    });
    expect(saveIds).toHaveBeenCalledWith(plan, product?.id, price?.id);
  });

  it("recupera Product/Price existentes por metadata sem criar novos", async () => {
    const product = stripe.seedProduct({
      id: "prod_existing",
      name: "Echo Pro",
      lookup_key: "pro",
      archived: false,
      metadata: { planCode: "pro" },
    });
    stripe.seedPrice({
      id: "price_existing",
      active: true,
      currency: "brl",
      unit_amount: 7990,
      type: "recurring",
      product: product.id,
      recurring: { interval: "month" },
      metadata: { planCode: "pro" },
    });

    const plan = makePlan();
    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result).toMatchObject({
      outcome: "synced",
      productId: "prod_existing",
      priceId: "price_existing",
    });
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.prices.create).not.toHaveBeenCalled();
    expect(saveIds).toHaveBeenCalledWith(plan, "prod_existing", "price_existing");
  });

  it("com IDs válidos no banco, não cria nem atualiza recursos", async () => {
    const product = stripe.seedProduct({
      id: "prod_ok",
      name: "Echo Pro",
      lookup_key: "pro",
      archived: false,
      metadata: { planCode: "pro", planId: "plan-pro-id" },
    });
    const price = stripe.seedPrice({
      id: "price_ok",
      active: true,
      currency: "brl",
      unit_amount: 7990,
      type: "recurring",
      product: product.id,
      recurring: { interval: "month" },
      metadata: { planCode: "pro", planId: "plan-pro-id" },
    });

    const plan = makePlan({ stripeProductId: product.id, stripePriceId: price.id });
    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result).toMatchObject({ outcome: "synced" });
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.products.update).not.toHaveBeenCalled();
    expect(stripe.prices.create).not.toHaveBeenCalled();
    expect(saveIds).not.toHaveBeenCalled();
  });

  it("execução repetida não duplica Product/Price (inclusive com moeda BRL no banco)", async () => {
    const first = makePlan();
    const [r1] = await syncPlanPrices([first], { stripe, saveIds });

    const second = makePlan({
      stripeProductId: r1?.productId ?? null,
      stripePriceId: r1?.priceId ?? null,
    });
    await syncPlanPrices([second], { stripe, saveIds });

    expect(stripe.productsById.size).toBe(1);
    expect(stripe.pricesById.size).toBe(1);
    expect(stripe.products.create).toHaveBeenCalledTimes(1);
    expect(stripe.prices.create).toHaveBeenCalledTimes(1);
  });

  it("produto existe mas Price diverge (valor) → cria só um novo Price", async () => {
    const product = stripe.seedProduct({
      id: "prod_ok",
      name: "Echo Pro",
      lookup_key: "pro",
      archived: false,
      metadata: { planCode: "pro", planId: "plan-pro-id" },
    });
    stripe.seedPrice({
      id: "price_old",
      active: true,
      currency: "brl",
      unit_amount: 4990,
      type: "recurring",
      product: product.id,
      recurring: { interval: "month" },
      metadata: { planCode: "pro" },
    });

    const plan = makePlan({ stripeProductId: product.id, stripePriceId: "price_old" });
    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result?.outcome).toBe("synced");
    expect(result?.priceId).not.toBe("price_old");
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.prices.create).toHaveBeenCalledTimes(1);
    expect(saveIds).toHaveBeenCalledWith(plan, product.id, result?.priceId);
  });

  it("intervalo divergente também exige novo Price", async () => {
    const product = stripe.seedProduct({
      id: "prod_ok",
      name: "Echo Pro",
      lookup_key: "pro",
      archived: false,
      metadata: { planCode: "pro", planId: "plan-pro-id" },
    });
    stripe.seedPrice({
      id: "price_yearly",
      active: true,
      currency: "brl",
      unit_amount: 7990,
      type: "recurring",
      product: product.id,
      recurring: { interval: "year" },
      metadata: { planCode: "pro" },
    });

    const plan = makePlan({ stripeProductId: product.id, stripePriceId: "price_yearly" });
    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result?.priceId).not.toBe("price_yearly");
    expect(stripe.prices.create).toHaveBeenCalledTimes(1);
  });

  it("IDs inexistentes na Stripe são recuperados/criados com segurança", async () => {
    const plan = makePlan({ stripeProductId: "prod_missing", stripePriceId: "price_missing" });

    const [result] = await syncPlanPrices([plan], { stripe, saveIds });

    expect(result?.outcome).toBe("synced");
    expect(result?.productId).not.toBe("prod_missing");
    expect(result?.priceId).not.toBe("price_missing");
    expect(saveIds).toHaveBeenCalledTimes(1);
  });

  it("adota Product legado identificado só por metadata.planCode (sem lookup_key)", async () => {
    stripe.seedProduct({
      id: "prod_spike",
      name: "Echo Pro",
      lookup_key: null,
      archived: false,
      metadata: { planCode: "pro" },
    });
    stripe.seedPrice({
      id: "price_spike",
      active: true,
      currency: "brl",
      unit_amount: 7990,
      type: "recurring",
      product: "prod_spike",
      recurring: { interval: "month" },
      metadata: { planCode: "pro" },
    });

    const [result] = await syncPlanPrices([makePlan()], { stripe, saveIds });

    expect(result).toMatchObject({ productId: "prod_spike", priceId: "price_spike" });
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(stripe.prices.create).not.toHaveBeenCalled();
  });

  it("alinhamento: Product legado sem prefixo recebe o nome 'Echo <Plano>'", async () => {
    stripe.seedProduct({
      id: "prod_legacy",
      name: "Pro",
      lookup_key: "pro",
      archived: false,
      metadata: { planCode: "pro" },
    });

    await syncPlanPrices([makePlan()], { stripe, saveIds });

    expect(stripe.productsById.get("prod_legacy")?.name).toBe("Echo Pro");
    expect(stripe.products.update).toHaveBeenCalledTimes(1);
  });

  it("dry-run não cria nem persiste nada", async () => {
    const [result] = await syncPlanPrices([makePlan()], { stripe, saveIds, dryRun: true });

    expect(result?.outcome).toBe("would-create-product");
    expect(stripe.products.create).not.toHaveBeenCalled();
    expect(saveIds).not.toHaveBeenCalled();
  });

  it("plano inativo é pulado sem tocar na Stripe", async () => {
    const [result] = await syncPlanPrices([makePlan({ isActive: false })], { stripe, saveIds });

    expect(result?.outcome).toBe("skipped-inactive");
    expect(stripe.products.list).not.toHaveBeenCalled();
    expect(stripe.products.create).not.toHaveBeenCalled();
  });

  it("erro da Stripe num plano faz o sync inteiro falhar (exit 1 no script)", async () => {
    stripe.failNextPriceCreate = new Error("Stripe indisponível");

    await expect(syncPlanPrices([makePlan()], { stripe, saveIds })).rejects.toThrow(/pro/);
    expect(saveIds).not.toHaveBeenCalled();
  });

  it("falha num plano não impede os demais, mas o resultado final é erro", async () => {
    const bad = makePlan({ code: "starter", name: "Starter", priceCents: 2990 });
    const good = makePlan();
    stripe.failNextPriceCreate = new Error("boom");

    await expect(syncPlanPrices([bad, good], { stripe, saveIds })).rejects.toThrow(/starter/);
    expect(saveIds).toHaveBeenCalledTimes(1);
  });

  it("nenhum plano no banco é erro, não sucesso silencioso", async () => {
    await expect(syncPlanPrices([], { stripe, saveIds })).rejects.toThrow(/Nenhum plano/);
  });
});
