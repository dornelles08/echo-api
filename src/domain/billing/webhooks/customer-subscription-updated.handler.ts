import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Subscription } from "../entities/Subscription";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { ApplyEntitlementsUseCase } from "../use-cases/apply-entitlements";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:customer-subscription-updated");

/**
 * Handler para customer.subscription.updated.
 *
 * Regras:
 * - Correla por providerSubscriptionId.
 * - Atualiza status, período, cancel_at_period_end, canceled_at na assinatura local.
 * - Aplica entitlements (Atualiza users.plan_id e subscriptions.status em transação).
 * - É idempotente: processar várias vezes não corrompe o estado.
 */
export class CustomerSubscriptionUpdatedHandler implements WebhookEventHandler {
  readonly eventTypes = ["customer.subscription.updated"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly applyEntitlements: ApplyEntitlementsUseCase,
  ) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const providerSubscriptionId = payload.id as string | undefined;
    const status = payload.status as string | undefined;
    const cancelAtPeriodEnd = payload.cancel_at_period_end as boolean | undefined;
    const canceledAt = payload.canceled_at as number | undefined;
    const periodStart = payload.current_period_start as number | undefined;
    const periodEnd = payload.current_period_end as number | undefined;

    logger.info(
      {
        eventId: event.id,
        providerSubscriptionId,
        status,
        cancelAtPeriodEnd,
      },
      "Processing customer.subscription.updated",
    );

    if (!providerSubscriptionId) {
      logger.warn({ eventId: event.id }, "customer.subscription.updated sem id");
      return;
    }

    const subscription =
      await this.subscriptionRepository.findByProviderSubscriptionId(providerSubscriptionId);

    if (!subscription) {
      logger.warn(
        { eventId: event.id, providerSubscriptionId },
        "customer.subscription.updated: nenhuma assinatura local encontrada",
      );
      return;
    }

    await this.subscriptionRepository.update(
      Subscription.create(
        {
          userId: subscription.userId,
          provider: subscription.provider,
          providerCustomerId: subscription.providerCustomerId,
          providerSubscriptionId,
          planId: subscription.planId,
          planCode: subscription.planCode,
          planName: subscription.planName,
          priceCents: subscription.priceCents,
          currency: subscription.currency,
          billingInterval: subscription.billingInterval,
          status: status ?? subscription.status,
          billingType: subscription.billingType,
          currentPeriodStart:
            periodStart !== undefined
              ? new Date(periodStart * 1000)
              : subscription.currentPeriodStart,
          currentPeriodEnd:
            periodEnd !== undefined ? new Date(periodEnd * 1000) : subscription.currentPeriodEnd,
          cancelAtPeriodEnd: cancelAtPeriodEnd ?? subscription.cancelAtPeriodEnd,
          canceledAt:
            canceledAt !== undefined ? new Date(canceledAt * 1000) : subscription.canceledAt,
          scheduledPlanId: subscription.scheduledPlanId,
          scheduledChangeAt: subscription.scheduledChangeAt,
          hostedCheckoutUrl: subscription.hostedCheckoutUrl,
          checkoutExpiresAt: subscription.checkoutExpiresAt,
          pastDueSince: subscription.pastDueSince,
        },
        subscription.id,
      ),
    );

    // Aplicar entitlements: atualiza users.plan_id + subscription status.
    const entitlementResult = await this.applyEntitlements.execute({
      userId: subscription.userId,
      subscriptionId: subscription.id,
    });

    if (entitlementResult.isLeft()) {
      logger.error(
        {
          eventId: event.id,
          subscriptionId: subscription.id,
          error: (entitlementResult.value as Error).message,
        },
        "Falha ao aplicar entitlements após customer.subscription.updated",
      );
      throw entitlementResult.value;
    }

    logger.info(
      {
        eventId: event.id,
        subscriptionId: subscription.id,
        providerSubscriptionId,
        status,
        localStatus: entitlementResult.isRight() ? entitlementResult.value.localStatus : undefined,
      },
      "customer.subscription.updated processado",
    );
  }
}
