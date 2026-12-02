import type { FastifyBaseLogger } from "fastify";
import cron from "node-cron";
import { ApplyEntitlementsUseCase } from "../../domain/billing/use-cases/apply-entitlements";
import { DrizzleBillingCustomerRepository } from "../database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzlePlanRepository } from "../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../database/drizzle/repositories/drizzle-subscription.repository";
import { DrizzleUserRepository } from "../database/drizzle/repositories/drizzle-user.repository";
import { env } from "../env";

type JobLogger = Pick<FastifyBaseLogger, "info" | "error">;

/**
 * Job de tolerância de inadimplência (7 dias).
 *
 * Para assinaturas com status local PAST_DUE cujo pastDueSince ultrapassou
 * a janela de tolerância, aciona o ApplyEntitlementsUseCase, que transitiona
 * para SUSPENDED e define users.plan_id = Free.
 *
 * Não apaga arquivos nem minutos já consumidos. A restauração ocorre
 * automaticamente em invoice.paid (webhook) ou pela reconciliação (T4.5).
 */
export function registerBillingToleranceJob(logger: JobLogger): void {
  const pattern = env.BILLING_TOLERANCE_CRON ?? "0 4 * * *";

  if (pattern === "disabled") {
    logger.info("Billing tolerance job is disabled (BILLING_TOLERANCE_CRON=disabled)");
    return;
  }

  if (!cron.validate(pattern)) {
    throw new Error(`Invalid BILLING_TOLERANCE_CRON pattern: ${pattern}`);
  }

  cron.schedule(
    pattern,
    async () => {
      try {
        const subscriptionRepository = new DrizzleSubscriptionRepository();
        const billingCustomerRepository = new DrizzleBillingCustomerRepository();
        const planRepository = new DrizzlePlanRepository();
        const userRepository = new DrizzleUserRepository();

        const applyEntitlements = new ApplyEntitlementsUseCase(
          subscriptionRepository,
          planRepository,
          userRepository,
        );

        const now = Date.now();
        const toleranceMs = 7 * 24 * 60 * 60 * 1000;
        const cutoff = new Date(now - toleranceMs);

        const candidates = await subscriptionRepository.findPastDueSinceBefore(cutoff);

        let processed = 0;
        let suspended = 0;

        for (const subscription of candidates) {
          processed += 1;

          const result = await applyEntitlements.execute({
            userId: subscription.userId,
            subscriptionId: subscription.id,
          });

          if (result.isLeft()) {
            logger.error(
              {
                subscriptionId: subscription.id,
                userId: subscription.userId,
                error: (result.value as Error).message,
              },
              "Billing tolerance: falha ao aplicar entitlements",
            );
            continue;
          }

          const value = result.value;
          if (value.localStatus === "SUSPENDED") {
            suspended += 1;
            logger.info(
              {
                subscriptionId: subscription.id,
                userId: subscription.userId,
                planId: value.planId,
              },
              "Billing tolerance: assinatura suspensa após tolerância",
            );
          }
        }

        logger.info(
          { processed, suspended, cutoff: cutoff.toISOString() },
          "Billing tolerance job executado",
        );
      } catch (error) {
        logger.error(error, "Billing tolerance job crashed");
      }
    },
    { noOverlap: true },
  );

  logger.info({ pattern }, "Billing tolerance job scheduled");
}
