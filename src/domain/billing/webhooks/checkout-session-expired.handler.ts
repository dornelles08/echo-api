import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Subscription } from "../entities/Subscription";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:checkout-session-expired");

/**
 * Handler para checkout.session.expired.
 *
 * Regras:
 * - Marca a assinatura local como expirada (INCOMPLETE) se ainda não houver
 *   pagamento confirmado.
 * - Não remove a assinatura: permite reutilização dentro da janela de 24h.
 */
export class CheckoutSessionExpiredHandler implements WebhookEventHandler {
  readonly eventTypes = ["checkout.session.expired"];

  constructor(private readonly subscriptionRepository: SubscriptionRepository) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const clientReferenceId = payload.client_reference_id as string | undefined;

    logger.info({ eventId: event.id, clientReferenceId }, "Processing checkout.session.expired");

    if (!clientReferenceId) {
      logger.warn({ eventId: event.id }, "checkout.session.expired sem client_reference_id");
      return;
    }

    const subscription = await this.subscriptionRepository.findById(clientReferenceId);

    if (!subscription) {
      logger.warn(
        { eventId: event.id, clientReferenceId },
        "Local subscription not found for checkout.session.expired; skipping",
      );
      return;
    }

    // Se já está ativa/paga, não altera.
    if (subscription.status === "ACTIVE" || subscription.status === "CANCEL_AT_PERIOD_END") {
      logger.info(
        { eventId: event.id, subscriptionId: subscription.id, status: subscription.status },
        "Checkout expirado mas assinatura já está ativa; ignorando",
      );
      return;
    }

    await this.subscriptionRepository.update(
      Subscription.create(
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
          status: "INCOMPLETE",
          billingType: subscription.billingType,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          canceledAt: subscription.canceledAt,
          scheduledPlanId: subscription.scheduledPlanId,
          scheduledChangeAt: subscription.scheduledChangeAt,
          hostedCheckoutUrl: subscription.hostedCheckoutUrl,
          checkoutExpiresAt: subscription.checkoutExpiresAt,
          pastDueSince: subscription.pastDueSince,
        },
        subscription.id,
      ),
    );

    logger.info(
      { eventId: event.id, subscriptionId: subscription.id },
      "Checkout expirado; assinatura local marcada como INCOMPLETE",
    );
  }
}
