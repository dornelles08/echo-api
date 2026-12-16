import { pgClient } from "../src/infra/database/drizzle";
import { env } from "../src/infra/env";
import { createLogger } from "../src/infra/libs/logger";
import { getStripeClient } from "../src/infra/stripe/stripe.client";
import {
  type PlanForStripeSync,
  type StripeSyncPort,
  stripeModeFromKey,
  syncPlanPrices,
} from "../src/infra/stripe/sync-plan-prices";

const logger = createLogger("stripe-sync-prices");

/**
 * Sincroniza os planos do banco com a Stripe (Product/Price).
 *
 * Usa `DATABASE_URL` e `STRIPE_SECRET_KEY` do ambiente (test ou live conforme
 * a chave). Idempotente: pode rodar de novo sem duplicar recursos. Sai com
 * código 1 se qualquer plano falhar — que é o que faz o deploy parar.
 *
 * Manual: `pnpm billing:sync-prices` (`-- --dry-run` para só inspecionar).
 */
async function main(dryRun = false) {
  if (!env.STRIPE_SECRET_KEY) {
    throw new Error("STRIPE_SECRET_KEY é obrigatória para sincronizar com a Stripe");
  }
  const stripeMode = stripeModeFromKey(env.STRIPE_SECRET_KEY);

  const plans = await pgClient<PlanForStripeSync[]>`
    SELECT id, code, name, price_cents as "priceCents", currency,
           billing_interval as "billingInterval",
           stripe_product_id as "stripeProductId",
           stripe_price_id as "stripePriceId",
           is_active as "isActive"
    FROM plans
    ORDER BY price_cents, code
  `;

  logger.info(
    { planCount: plans.length, stripeMode, dryRun },
    "Iniciando sincronização de planos com a Stripe",
  );

  const results = await syncPlanPrices(plans, {
    // O SDK real é reduzido ao port mínimo que o núcleo consome.
    stripe: getStripeClient() as unknown as StripeSyncPort,
    dryRun,
    logger,
    saveIds: async (plan, productId, priceId) => {
      await pgClient`
        UPDATE plans
        SET stripe_product_id = ${productId},
            stripe_price_id = ${priceId},
            updated_at = now()
        WHERE id = ${plan.id}
      `;
    },
  });

  for (const result of results) {
    logger.info(
      {
        planCode: result.planCode,
        outcome: result.outcome,
        productId: result.productId,
        priceId: result.priceId,
      },
      "Plano processado",
    );
  }

  logger.info({ planCount: results.length }, "Sincronização de planos concluída");
}

const dryRun = process.argv.includes("--dry-run");

main(dryRun)
  .catch((error) => {
    logger.fatal({ error: (error as Error).message }, "Sincronização com a Stripe falhou");
    process.exitCode = 1;
  })
  .finally(async () => {
    await pgClient.end();
  });
