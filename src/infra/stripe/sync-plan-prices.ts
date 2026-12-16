/**
 * Núcleo da sincronização plano → Stripe (Product/Price), testável com fake.
 *
 * Regras:
 * - O identificador estável do plano na Stripe é o `code`, gravado em
 *   `metadata.planCode` do Product (e do Price). (`metadata.planId` é só
 *   rastreabilidade — UUIDs mudam quando o banco é reconstruído.) Nome nunca
 *   é usado como chave de busca. Nota: `lookup_key` existe em Price, mas a
 *   API atual rejeita o parâmetro na escrita de Product — por isso a
 *   descoberta varre a lista e valida por metadata (e, se vier na resposta,
 *   tolera `lookup_key` legado).
 * - O nome de exibição do Product na Stripe leva o prefixo "Echo"
 *   (`Pro` → `Echo Pro`) para não se confundir com outros produtos da conta.
 *   O nome no banco permanece sem prefixo.
 * - IDs já gravados só são aceitos se existirem na Stripe e corresponderem
 *   ao plano (produto não arquivado e vinculado ao `code`; preço ativo, do
 *   mesmo produto, mesma moeda/valor/intervalo). Inválidos são substituídos
 *   pela descoberta/criação segura — nunca são sobrescritos "no escuro".
 * - Price é imutável: divergência cria um novo Price. Toda criação usa
 *   `Idempotency-Key` determinística derivada do plano.
 * - Qualquer falha num plano é coletada e relançada ao final (exit 1 no
 *   script) — a sincronização nunca "passa verde" com plano faltando.
 */

export const STRIPE_PRODUCT_NAME_PREFIX = "Echo";

/** Nome do Product na Stripe: `Echo <nome do plano>` (sem duplicar prefixo). */
export function stripeProductName(planName: string): string {
  const name = planName.trim();
  return new RegExp(`^${STRIPE_PRODUCT_NAME_PREFIX}\\b`, "i").test(name)
    ? name
    : `${STRIPE_PRODUCT_NAME_PREFIX} ${name}`;
}

/** Modo da chave sem expor o segredo: só o indicativo test/live. */
export function stripeModeFromKey(secretKey: string): "test" | "live" | "unknown" {
  if (secretKey.includes("_live_") || secretKey.includes("_live")) return "live";
  if (secretKey.includes("_test_") || secretKey.includes("_test")) return "test";
  return "unknown";
}

export interface PlanForStripeSync {
  id: string;
  code: string;
  name: string;
  priceCents: number;
  currency: string;
  billingInterval: string;
  stripeProductId: string | null;
  stripePriceId: string | null;
  isActive: boolean;
}

export interface StripeProductLike {
  id: string;
  name?: string | null;
  lookup_key?: string | null;
  archived?: boolean;
  metadata?: Record<string, string> | null;
}

export interface StripePriceLike {
  id: string;
  active?: boolean;
  currency?: string;
  unit_amount?: number | null;
  type?: string | null;
  product?: string | { id: string } | null;
  recurring?: { interval?: string } | null;
  metadata?: Record<string, string> | null;
}

export interface StripeSyncPort {
  products: {
    retrieve(id: string): Promise<StripeProductLike>;
    // `products.list` não aceita `lookup_keys` nesta versão da API (isso é
    // parâmetro de `prices.list`); a descoberta varre páginas e valida
    // `lookup_key`/`metadata.planCode` por item.
    list(params: {
      limit: number;
      starting_after?: string;
    }): Promise<{ data: StripeProductLike[] }>;
    create(
      params: {
        name: string;
        metadata: Record<string, string>;
      },
      options: { idempotencyKey: string },
    ): Promise<StripeProductLike>;
    update(
      id: string,
      params: {
        name?: string;
        metadata?: Record<string, string>;
      },
    ): Promise<StripeProductLike>;
  };
  prices: {
    retrieve(id: string): Promise<StripePriceLike>;
    list(params: {
      product: string;
      active: boolean;
      limit: number;
    }): Promise<{ data: StripePriceLike[] }>;
    create(
      params: {
        product: string;
        unit_amount: number;
        currency: string;
        recurring: { interval: string };
        metadata: Record<string, string>;
      },
      options: { idempotencyKey: string },
    ): Promise<StripePriceLike>;
  };
}

export interface SyncLogger {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

const noopLogger: SyncLogger = { info: () => {}, warn: () => {}, error: () => {} };

export type PlanSyncOutcome =
  | "synced"
  | "would-create-product"
  | "would-create-price"
  | "skipped-inactive"
  | "failed";

export interface PlanSyncResult {
  planCode: string;
  outcome: PlanSyncOutcome;
  productId: string | null;
  priceId: string | null;
  error?: string;
}

export interface SyncPlanPricesDeps {
  stripe: StripeSyncPort;
  /** Persiste os IDs resolvidos no banco (só é chamado quando mudam). */
  saveIds: (plan: PlanForStripeSync, productId: string, priceId: string) => Promise<void>;
  dryRun?: boolean;
  logger?: SyncLogger;
}

function isResourceMissing(error: unknown): boolean {
  const e = error as { code?: string; statusCode?: number };
  return e?.code === "resource_missing" || e?.statusCode === 404;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** O recurso pertence a este plano? (`code` é a identidade; nome não conta.) */
function productBelongsToPlan(product: StripeProductLike, code: string): boolean {
  if (product.archived) return false;
  const metadataCode = product.metadata?.planCode;
  if (product.lookup_key === code) return metadataCode === undefined || metadataCode === code;
  return metadataCode === code;
}

function priceMatchesPlan(
  price: StripePriceLike,
  plan: PlanForStripeSync,
  productId: string,
): boolean {
  if (price.active !== true) return false;
  const priceProductId = typeof price.product === "string" ? price.product : price.product?.id;
  if (priceProductId !== productId) return false;
  // Stripe devolve a moeda em minúsculas ("brl"); o banco guarda "BRL".
  if (price.currency?.toLowerCase() !== plan.currency.toLowerCase()) return false;
  if (price.unit_amount !== plan.priceCents) return false;
  if (price.type != null && price.type !== "recurring") return false;
  if (price.recurring?.interval !== plan.billingInterval) return false;
  const metadataCode = price.metadata?.planCode;
  if (metadataCode !== undefined && metadataCode !== plan.code) return false;
  return true;
}

async function resolveProduct(
  plan: PlanForStripeSync,
  stripe: StripeSyncPort,
  dryRun: boolean,
  logger: SyncLogger,
): Promise<StripeProductLike | null> {
  if (plan.stripeProductId) {
    try {
      const product = await stripe.products.retrieve(plan.stripeProductId);
      if (productBelongsToPlan(product, plan.code)) return product;
      logger.warn(
        { planCode: plan.code, productId: plan.stripeProductId },
        "Product do banco não corresponde ao plano; buscando na Stripe",
      );
    } catch (error) {
      if (!isResourceMissing(error)) throw error;
      logger.warn(
        { planCode: plan.code, productId: plan.stripeProductId },
        "Product do banco não existe na Stripe; buscando na Stripe",
      );
    }
  }

  // Varredura paginada: `products.list` não filtra por lookup_key/metadata
  // nesta versão da API. A validação por item (code via lookup_key/metadata)
  // evita adotar produto de outro projeto por coincidência de nome.
  const candidates: StripeProductLike[] = [];
  let startingAfter: string | undefined;
  for (let page = 0; page < 100; page++) {
    const params = startingAfter ? { limit: 100, starting_after: startingAfter } : { limit: 100 };
    const { data } = await stripe.products.list(params);
    candidates.push(...data.filter((p) => productBelongsToPlan(p, plan.code)));
    if (data.length < 100) break;
    startingAfter = data[data.length - 1]?.id;
    if (!startingAfter) break;
  }
  if (candidates.length > 1) {
    throw new Error(
      `Múltiplos Products na Stripe para o plano "${plan.code}"; resolva manualmente antes de sincronizar`,
    );
  }
  const [existing] = candidates;
  if (existing) {
    logger.info(
      { planCode: plan.code, productId: existing.id },
      "Product já existe na Stripe, reutilizando",
    );
    return existing;
  }

  if (dryRun) return null;

  const product = await stripe.products.create(
    {
      name: stripeProductName(plan.name),
      metadata: { planCode: plan.code, planId: plan.id },
    },
    { idempotencyKey: `echo:${plan.code}:product:v1` },
  );
  logger.info({ planCode: plan.code, productId: product.id }, "Product criado na Stripe");
  return product;
}

/** Alinha nome (`Echo <Plano>`) e metadata de um Product existente. */
async function alignProduct(
  plan: PlanForStripeSync,
  product: StripeProductLike,
  stripe: StripeSyncPort,
  logger: SyncLogger,
): Promise<void> {
  const expectedName = stripeProductName(plan.name);
  const params: Parameters<StripeSyncPort["products"]["update"]>[1] = {};
  if (product.name !== expectedName) params.name = expectedName;
  if (product.metadata?.planCode !== plan.code || product.metadata?.planId !== plan.id) {
    params.metadata = { planCode: plan.code, planId: plan.id };
  }
  if (Object.keys(params).length === 0) return;

  await stripe.products.update(product.id, params);
  logger.info({ planCode: plan.code, productId: product.id }, "Product atualizado na Stripe");
}

async function resolvePrice(
  plan: PlanForStripeSync,
  productId: string,
  stripe: StripeSyncPort,
  dryRun: boolean,
  logger: SyncLogger,
): Promise<StripePriceLike | null> {
  if (plan.stripePriceId) {
    try {
      const price = await stripe.prices.retrieve(plan.stripePriceId);
      if (priceMatchesPlan(price, plan, productId)) return price;
      logger.warn(
        { planCode: plan.code, priceId: plan.stripePriceId, productId },
        "Price do banco não corresponde ao plano/produto; buscando Price válido",
      );
    } catch (error) {
      if (!isResourceMissing(error)) throw error;
      logger.warn(
        { planCode: plan.code, priceId: plan.stripePriceId },
        "Price do banco não existe na Stripe; buscando Price válido",
      );
    }
  }

  const { data } = await stripe.prices.list({ product: productId, active: true, limit: 100 });
  const match = data.find((p) => priceMatchesPlan(p, plan, productId));
  if (match) {
    logger.info(
      { planCode: plan.code, priceId: match.id },
      "Price já existe na Stripe, reutilizando",
    );
    return match;
  }

  if (dryRun) return null;

  const currency = plan.currency.toLowerCase();
  const price = await stripe.prices.create(
    {
      product: productId,
      unit_amount: plan.priceCents,
      currency,
      recurring: { interval: plan.billingInterval },
      metadata: { planCode: plan.code, planId: plan.id },
    },
    {
      idempotencyKey: `echo:${plan.code}:price:${plan.priceCents}:${currency}:${plan.billingInterval}`,
    },
  );
  logger.info({ planCode: plan.code, priceId: price.id }, "Price criado na Stripe");
  return price;
}

export async function syncPlanPrices(
  plans: readonly PlanForStripeSync[],
  deps: SyncPlanPricesDeps,
): Promise<PlanSyncResult[]> {
  const { stripe, saveIds, dryRun = false } = deps;
  const logger = deps.logger ?? noopLogger;

  if (plans.length === 0) {
    throw new Error("Nenhum plano encontrado no banco local para sincronizar com a Stripe");
  }

  const results: PlanSyncResult[] = [];
  const failures: Array<{ planCode: string; message: string }> = [];

  for (const plan of plans) {
    if (!plan.isActive) {
      logger.info({ planCode: plan.code }, "Plano inativo, pulando sincronização");
      results.push({
        planCode: plan.code,
        outcome: "skipped-inactive",
        productId: plan.stripeProductId,
        priceId: plan.stripePriceId,
      });
      continue;
    }

    try {
      const product = await resolveProduct(plan, stripe, dryRun, logger);
      if (!product) {
        results.push({
          planCode: plan.code,
          outcome: "would-create-product",
          productId: null,
          priceId: null,
        });
        continue;
      }

      if (!dryRun) await alignProduct(plan, product, stripe, logger);

      const price = await resolvePrice(plan, product.id, stripe, dryRun, logger);
      if (!price) {
        results.push({
          planCode: plan.code,
          outcome: "would-create-price",
          productId: product.id,
          priceId: null,
        });
        continue;
      }

      if (!dryRun && (plan.stripeProductId !== product.id || plan.stripePriceId !== price.id)) {
        await saveIds(plan, product.id, price.id);
        logger.info(
          { planCode: plan.code, productId: product.id, priceId: price.id },
          "Plano atualizado com IDs da Stripe",
        );
      }

      results.push({
        planCode: plan.code,
        outcome: "synced",
        productId: product.id,
        priceId: price.id,
      });
    } catch (error) {
      const message = errorMessage(error);
      logger.error({ planCode: plan.code, error: message }, "Falha ao sincronizar plano");
      failures.push({ planCode: plan.code, message });
      results.push({
        planCode: plan.code,
        outcome: "failed",
        productId: plan.stripeProductId,
        priceId: plan.stripePriceId,
        error: message,
      });
    }
  }

  if (failures.length > 0) {
    const detail = failures.map((f) => `${f.planCode}: ${f.message}`).join("; ");
    throw new Error(`Falha ao sincronizar ${failures.length} plano(s) com a Stripe — ${detail}`);
  }

  return results;
}
