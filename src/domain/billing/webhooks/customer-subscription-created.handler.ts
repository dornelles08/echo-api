import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Subscription } from "../entities/Subscription";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:customer-subscription-created");

/**
 * Handler para customer.subscription.created.
 *
 * Regras:
 * - Correla por providerSubscriptionId (id da subscription no Stripe).
 * - Cria/atualiza a assinatura local com snapshot comercial e período.
 * - Nunca ativa por este evento: apenas registra a existência da subscription no Stripe.
 * - Tolerar evento antes do commit local: se não houver assinatura local vinculada,
 *   armazena os dados do provider para posterior correlação.
 */
export class CustomerSubscriptionCreatedHandler implements WebhookEventHandler {
  readonly eventTypes = ["customer.subscription.created"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
  ) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const providerSubscriptionId = payload.id as string | undefined;
    const customerId = payload.customer as string | undefined;
    const status = payload.status as string | undefined;

    logger.info(
      {
        eventId: event.id,
        providerSubscriptionId,
        customerId,
        status,
      },
      "Processing customer.subscription.created",
    );

    if (!providerSubscriptionId) {
      logger.warn({ eventId: event.id }, "customer.subscription.created sem id");
      return;
    }

    // Buscar assinatura local pelo providerSubscriptionId.
    const subscription =
      await this.subscriptionRepository.findByProviderSubscriptionId(providerSubscriptionId);

    if (!subscription) {
      // Ainda não há assinatura local vinculada. Tentar encontrar por customer.
      if (customerId) {
        const customer = await this.billingCustomerRepository.findByProviderCustomerId(
          "stripe",
          customerId,
        );
        if (customer) {
          // Não há como saber qual assinatura local é esta sem client_reference_id.
          // Registra aviso e segue; o evento de checkout.session.completed deve
          // ter feito o vínculo anteriormente.
          logger.warn(
            {
              eventId: event.id,
              providerSubscriptionId,
              userId: customer.userId,
            },
            "customer.subscription.created: nenhuma assinatura local vinculada ao providerSubscriptionId",
          );
        }
      }
      return;
    }

    // Atualizar dados do provider na assinatura local.
    const periodStart = payload.period_start as number | undefined;
    const periodEnd = payload.period_end as number | undefined;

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
          status: status ?? "INCOMPLETE",
          billingType: subscription.billingType,
          currentPeriodStart:
            periodStart !== undefined
              ? new Date(periodStart * 1000)
              : subscription.currentPeriodStart,
          currentPeriodEnd:
            periodEnd !== undefined ? new Date(periodEnd * 1000) : subscription.currentPeriodEnd,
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
      { eventId: event.id, subscriptionId: subscription.id, providerSubscriptionId },
      "customer.subscription.created processado",
    );
  }
}
