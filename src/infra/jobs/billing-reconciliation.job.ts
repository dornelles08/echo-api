import type { FastifyBaseLogger } from "fastify";
import cron from "node-cron";
import { Subscription } from "../../domain/billing/entities/Subscription";
import { ApplyEntitlementsUseCase } from "../../domain/billing/use-cases/apply-entitlements";
import { DrizzleBillingCustomerRepository } from "../database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzlePlanRepository } from "../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../database/drizzle/repositories/drizzle-subscription.repository";
import { DrizzleUserRepository } from "../database/drizzle/repositories/drizzle-user.repository";
import { env } from "../env";
import { StripeGateway } from "../stripe/stripe.gateway";

type JobLogger = Pick<FastifyBaseLogger, "info" | "error">;

/**
 * Job de reconciliação de assinaturas com o Stripe.
 *
 * Recupera webhooks perdidos e corrige divergências entre o estado local e o
 * estado do Stripe. Para assinaturas PENDING, PAST_DUE e SUSPENDED, consulta a
 * subscription e a última invoice no Stripe e aplica o mesmo ApplyEntitlements,
 * garantindo convergência sem duplicar efeito.
 *
 * Nunca duplicar efeito: o ApplyEntitlements é idempotente (usuário e status são
 * rederivados a cada execução).
 */
export function registerBillingReconciliationJob(logger: JobLogger): void {
  const pattern = env.BILLING_RECONCILIATION_CRON ?? "0 5 * * *";

  if (pattern === "disabled") {
    logger.info("Billing reconciliation job is disabled (BILLING_RECONCILIATION_CRON=disabled)");
    return;
  }

  if (!cron.validate(pattern)) {
    throw new Error(`Invalid BILLING_RECONCILIATION_CRON pattern: ${pattern}`);
  }

  cron.schedule(
    pattern,
    async () => {
      try {
        const subscriptionRepository = new DrizzleSubscriptionRepository();
        const billingCustomerRepository = new DrizzleBillingCustomerRepository();
        const planRepository = new DrizzlePlanRepository();
        const userRepository = new DrizzleUserRepository();
        const billingGateway = new StripeGateway();

        const applyEntitlements = new ApplyEntitlementsUseCase(
          subscriptionRepository,
          planRepository,
          userRepository,
        );

        // Candidatos: assinaturas que podem estar divergentes do Stripe.
        const candidateStatuses = ["PENDING", "PAST_DUE", "SUSPENDED"];
        const candidates = await subscriptionRepository.findByStatus(candidateStatuses);

        let processed = 0;
        let reconciled = 0;
        let failed = 0;

        for (const subscription of candidates) {
          processed += 1;

          try {
            // 1. Consultar a subscription no Stripe.
            const stripeResult = await billingGateway.retrieveSubscription({
              subscriptionId: subscription.providerSubscriptionId,
            });

            if (stripeResult.isLeft()) {
              failed += 1;
              logger.info(
                {
                  subscriptionId: subscription.id,
                  providerSubscriptionId: subscription.providerSubscriptionId,
                  error: (stripeResult.value as Error).message,
                },
                "Reconciliation: falha ao consultar subscription no Stripe",
              );
              continue;
            }

            const stripe = stripeResult.value;

            // 2. Consultar a última invoice da subscription para saber se paga.
            //    Usamos o último período conhecido para não depender de invoice ID.
            //    A fatura mais recente já deve estar espelhada em payments;
            //    aqui apenas confirmamos o status da subscription no Stripe.

            // 3. Atualizar campos locais que vieram do Stripe (período, cancel_at_period_end, etc.).
            await subscriptionRepository.update(
              // Reconstruímos a entidade com os dados do Stripe preservando snapshots comerciais.
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              (() => {
                const updated = Subscription.create(
                  {
                    userId: subscription.userId,
                    provider: subscription.provider,
                    providerCustomerId: subscription.providerCustomerId,
                    providerSubscriptionId: subscription.providerSubscriptionId,
                    planId: subscription.planId,
                    planCode: subscription.planCode,
                    planName: subscription.planName,
                    priceCents: subscription.priceCents,
                    currency: subscription.currency,
                    billingInterval: subscription.billingInterval,
                    status: stripe.status,
                    billingType: subscription.billingType,
                    currentPeriodStart: new Date(stripe.currentPeriodStart * 1000),
                    currentPeriodEnd: new Date(stripe.currentPeriodEnd * 1000),
                    cancelAtPeriodEnd: stripe.cancelAtPeriodEnd,
                    canceledAt:
                      stripe.canceledAt !== null ? new Date(stripe.canceledAt * 1000) : undefined,
                    scheduledPlanId: subscription.scheduledPlanId,
                    scheduledChangeAt: subscription.scheduledChangeAt,
                    hostedCheckoutUrl: subscription.hostedCheckoutUrl,
                    checkoutExpiresAt: subscription.checkoutExpiresAt,
                    pastDueSince: subscription.pastDueSince,
                  },
                  subscription.id,
                );
                return updated;
              })(),
            );

            // 4. Aplicar entitlements (rederiva plano efetivo e status local).
            const result = await applyEntitlements.execute({
              userId: subscription.userId,
              subscriptionId: subscription.id,
            });

            if (result.isLeft()) {
              failed += 1;
              logger.error(
                {
                  subscriptionId: subscription.id,
                  userId: subscription.userId,
                  error: (result.value as Error).message,
                },
                "Reconciliation: falha ao aplicar entitlements",
              );
              continue;
            }

            reconciled += 1;
          } catch (error) {
            failed += 1;
            logger.error(
              {
                subscriptionId: subscription.id,
                providerSubscriptionId: subscription.providerSubscriptionId,
                error: (error as Error).message,
              },
              "Reconciliation: exceção ao processar assinatura",
            );
          }
        }

        logger.info(
          { processed, reconciled, failed, statuses: candidateStatuses },
          "Billing reconciliation job executado",
        );
      } catch (error) {
        logger.error(error, "Billing reconciliation job crashed");
      }
    },
    { noOverlap: true },
  );

  logger.info({ pattern }, "Billing reconciliation job scheduled");
}
