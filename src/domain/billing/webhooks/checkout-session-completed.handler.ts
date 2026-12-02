import { randomUUID } from "node:crypto";
import { createLogger } from "../../../infra/libs/logger";
import type { Either, left, right } from "../../either";
import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import { BillingCustomer } from "../entities/BillingCustomer";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import type { BillingGateway } from "../gateways/billing-gateway.port";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { ApplyEntitlementsUseCase } from "../use-cases/apply-entitlements";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:checkout-session-completed");

/**
 * Handler para checkout.session.completed.
 *
 * Regras:
 * - Correla por client_reference_id (id local da assinatura) ou metadata.subscriptionId.
 * - Nunca ativa a assinatura apenas por este evento: a ativação ocorre em invoice.paid.
 * - Marca a assinatura local como ativa no Stripe (providerSubscriptionId) e atualiza período.
 * - Tolerar evento antes do commit local: se a assinatura ainda não existe, ignora com aviso.
 */
export class CheckoutSessionCompletedHandler implements WebhookEventHandler {
  readonly eventTypes = ["checkout.session.completed"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly billingGateway: BillingGateway,
    private readonly applyEntitlements: ApplyEntitlementsUseCase,
  ) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const clientReferenceId =
      (payload.client_reference_id as string) ??
      (payload.metadata as Record<string, unknown> | undefined)?.subscriptionId ??
      "";

    const subscriptionId = payload.subscription as string | undefined;
    const customerId = payload.customer as string | undefined;

    logger.info(
      {
        eventId: event.id,
        clientReferenceId,
        subscriptionId,
        customerId,
      },
      "Processing checkout.session.completed",
    );

    // 1. Encontrar a assinatura local pelo client_reference_id.
    let subscription = await this.subscriptionRepository.findById(clientReferenceId);

    if (!subscription) {
      // Pode ser que a assinatura local ainda não tenha sido criada (ex.: checkout
      // criado diretamente no Stripe). Tentar por providerSubscriptionId se houver.
      if (subscriptionId) {
        subscription =
          await this.subscriptionRepository.findByProviderSubscriptionId(subscriptionId);
      }

      if (!subscription) {
        logger.warn(
          { eventId: event.id, clientReferenceId, subscriptionId },
          "Local subscription not found for checkout.session.completed; skipping",
        );
        return;
      }
    }

    // 2. Garantir que o customer exista localmente.
    if (customerId && !subscription.providerCustomerId) {
      const customer = await this.billingCustomerRepository.findByUserId(subscription.userId);
      if (!customer) {
        await this.billingCustomerRepository.create(
          BillingCustomer.create(
            {
              userId: subscription.userId,
              provider: "stripe",
              providerCustomerId: customerId,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
            crypto.randomUUID(),
          ),
        );
      }
    }

    // 3. Vincular dados do provider na assinatura local, se ainda não vinculado.
    if (
      subscriptionId &&
      (!subscription.providerSubscriptionId ||
        subscription.providerSubscriptionId !== subscriptionId)
    ) {
      await this.subscriptionRepository.attachProviderData(
        subscription.userId,
        subscription.providerCustomerId,
        subscriptionId,
      );
    }

    // 4. Não aplicar entitlements aqui: checkout.session.completed sozinho não
    //    ativa. A ativação ocorre em invoice.paid (T4.2).
    logger.info(
      { eventId: event.id, subscriptionId: subscription.id },
      "Checkout session completed recorded; activation deferred to invoice.paid",
    );
  }
}
