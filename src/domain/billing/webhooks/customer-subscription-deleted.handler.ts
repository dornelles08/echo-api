import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Subscription } from "../entities/Subscription";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { ApplyEntitlementsUseCase } from "../use-cases/apply-entitlements";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:customer-subscription-deleted");

/**
 * Handler para customer.subscription.deleted.
 *
 * Regras:
 * - Marca a assinatura local como CANCELED.
 * - Aplica entitlements (usuário volta para Free).
 * - Não apagar arquivos nem minutos já consumidos.
 */
export class CustomerSubscriptionDeletedHandler implements WebhookEventHandler {
  readonly eventTypes = ["customer.subscription.deleted"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly applyEntitlements: ApplyEntitlementsUseCase,
  ) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const providerSubscriptionId = payload.id as string | undefined;

    logger.info(
      { eventId: event.id, providerSubscriptionId },
      "Processing customer.subscription.deleted",
    );

    if (!providerSubscriptionId) {
      logger.warn({ eventId: event.id }, "customer.subscription.deleted sem id");
      return;
    }

    const subscription =
      await this.subscriptionRepository.findByProviderSubscriptionId(providerSubscriptionId);

    if (!subscription) {
      logger.warn(
        { eventId: event.id, providerSubscriptionId },
        "customer.subscription.deleted: nenhuma assinatura local encontrada",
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
          status: "CANCELED",
          billingType: subscription.billingType,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: false,
          canceledAt: new Date(),
          scheduledPlanId: subscription.scheduledPlanId,
          scheduledChangeAt: subscription.scheduledChangeAt,
          hostedCheckoutUrl: subscription.hostedCheckoutUrl,
          checkoutExpiresAt: subscription.checkoutExpiresAt,
          pastDueSince: subscription.pastDueSince,
        },
        subscription.id,
      ),
    );

    // Aplicar entitlements: usuário volta para Free.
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
        "Falha ao aplicar entitlements após customer.subscription.deleted",
      );
      throw entitlementResult.value;
    }

    logger.info(
      {
        eventId: event.id,
        subscriptionId: subscription.id,
        providerSubscriptionId,
      },
      "customer.subscription.deleted processado",
    );
  }
}
