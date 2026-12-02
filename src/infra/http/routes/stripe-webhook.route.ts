import type { FastifyInstance } from "fastify";
import type Stripe from "stripe";
import { BillingWebhookEvent } from "../../../domain/billing/entities/BillingWebhookEvent";
import { ApplyEntitlementsUseCase } from "../../../domain/billing/use-cases/apply-entitlements";
import { ProcessWebhookEventUseCase } from "../../../domain/billing/use-cases/process-webhook-event";
import { CheckoutSessionCompletedHandler } from "../../../domain/billing/webhooks/checkout-session-completed.handler";
import { CheckoutSessionExpiredHandler } from "../../../domain/billing/webhooks/checkout-session-expired.handler";
import { CustomerSubscriptionCreatedHandler } from "../../../domain/billing/webhooks/customer-subscription-created.handler";
import { CustomerSubscriptionDeletedHandler } from "../../../domain/billing/webhooks/customer-subscription-deleted.handler";
import { CustomerSubscriptionUpdatedHandler } from "../../../domain/billing/webhooks/customer-subscription-updated.handler";
import { InvoicePaidHandler } from "../../../domain/billing/webhooks/invoice-paid.handler";
import { InvoicePaymentActionRequiredHandler } from "../../../domain/billing/webhooks/invoice-payment-action-required.handler";
import { InvoicePaymentFailedHandler } from "../../../domain/billing/webhooks/invoice-payment-failed.handler";
import { BillingWebhookEventMapper } from "../../../infra/database/drizzle/mappers/billing-webhook-event.mapper";
import { DrizzleBillingCustomerRepository } from "../../../infra/database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzleBillingWebhookEventRepository } from "../../../infra/database/drizzle/repositories/drizzle-billing-webhook-event.repository";
import { DrizzlePaymentRepository } from "../../../infra/database/drizzle/repositories/drizzle-payment.repository";
import { DrizzlePlanRepository } from "../../../infra/database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../../../infra/database/drizzle/repositories/drizzle-subscription.repository";
import { DrizzleUserRepository } from "../../../infra/database/drizzle/repositories/drizzle-user.repository";
import { createLogger } from "../../../infra/libs/logger";
import { EventDispatcher } from "../../../infra/stripe/event-handlers";
import { StripeGateway } from "../../../infra/stripe/stripe.gateway";

const logger = createLogger("stripe-webhook");

export async function stripeWebhookRoutes(app: FastifyInstance) {
  const stripeGateway = new StripeGateway();
  const webhookEventRepository = new DrizzleBillingWebhookEventRepository();
  const billingCustomerRepository = new DrizzleBillingCustomerRepository();
  const subscriptionRepository = new DrizzleSubscriptionRepository();
  const paymentRepository = new DrizzlePaymentRepository();
  const planRepository = new DrizzlePlanRepository();
  const userRepository = new DrizzleUserRepository();

  // Cria o dispatcher e registra todos os handlers de webhook.
  const dispatcher = new EventDispatcher(webhookEventRepository);

  const applyEntitlements = new ApplyEntitlementsUseCase(
    subscriptionRepository,
    planRepository,
    userRepository,
  );

  dispatcher.register(
    new CheckoutSessionCompletedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      stripeGateway,
      applyEntitlements,
    ),
  );
  dispatcher.register(new CheckoutSessionExpiredHandler(subscriptionRepository));
  dispatcher.register(
    new CustomerSubscriptionCreatedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
    ),
  );
  dispatcher.register(
    new CustomerSubscriptionUpdatedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
  );
  dispatcher.register(
    new CustomerSubscriptionDeletedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
  );
  dispatcher.register(
    new InvoicePaidHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      stripeGateway,
      applyEntitlements,
    ),
  );
  dispatcher.register(
    new InvoicePaymentFailedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
  );
  dispatcher.register(
    new InvoicePaymentActionRequiredHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
  );

  const processWebhookEvent = new ProcessWebhookEventUseCase(
    webhookEventRepository,
    billingCustomerRepository,
    subscriptionRepository,
    paymentRepository,
    dispatcher,
  );

  // Captura o corpo bruto (buffer) para verificação da assinatura HMAC do Stripe.
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    done(null, body);
  });

  app.post(
    "/webhooks/stripe",
    {
      config: { rateLimit: false },
    },
    async (request, reply) => {
      const signature = request.headers["stripe-signature"];
      const payload = request.body as Buffer;

      if (!signature || typeof signature !== "string") {
        logger.warn({ hasSignature: Boolean(signature) }, "Webhook sem assinatura Stripe");
        return reply.status(400).send({ error: "missing_stripe_signature" });
      }

      // 1. Valida a assinatura HMAC do Stripe.
      let event: Stripe.Event;
      try {
        event = await stripeGateway.constructWebhookEvent({
          signature,
          payload,
        });
      } catch (error) {
        logger.warn({ error: (error as Error).message }, "Webhook Stripe com assinatura inválida");
        return reply.status(400).send({ error: "invalid_stripe_signature" });
      }

      // 2. Persiste o evento para deduplicação antes de processar.
      const existing = await webhookEventRepository.findByProviderEventId("stripe", event.id);

      if (existing) {
        logger.info(
          { eventId: event.id, eventType: event.type, status: existing.processingStatus },
          "Webhook duplicado ignorado",
        );
        return reply.status(200).send({ status: "duplicate" });
      }

      // Projeção segura do payload — apenas campos necessários, sem dados de cartão.
      const normalizedPayload: Record<string, unknown> = {};

      const dataObject = event.data?.object as unknown as Record<string, unknown> | undefined;
      if (dataObject) {
        normalizedPayload.id = dataObject.id;
        normalizedPayload.status = dataObject.status;
        normalizedPayload.amount_due = dataObject.amount_due;
        normalizedPayload.amount_paid = dataObject.amount_paid;
        normalizedPayload.currency = dataObject.currency;
        normalizedPayload.customer = dataObject.customer;
        normalizedPayload.subscription = dataObject.subscription;
        normalizedPayload.period_start = dataObject.period_start;
        normalizedPayload.period_end = dataObject.period_end;
        normalizedPayload.client_reference_id = dataObject.client_reference_id;
        normalizedPayload.metadata = dataObject.metadata;
        normalizedPayload.cancel_at_period_end = dataObject.cancel_at_period_end;
        normalizedPayload.canceled_at = dataObject.canceled_at;
        normalizedPayload.current_period_start = dataObject.current_period_start;
        normalizedPayload.current_period_end = dataObject.current_period_end;
        normalizedPayload.failure_code = dataObject.failure_code;
        normalizedPayload.failure_message = dataObject.failure_message;
        normalizedPayload.attempt_count = dataObject.attempt_count;
        normalizedPayload.hosted_invoice_url = dataObject.hosted_invoice_url;
        normalizedPayload.invoice_pdf_url = dataObject.invoice_pdf_url;
      }

      const billingEvent = BillingWebhookEvent.create({
        provider: "stripe",
        providerEventId: event.id,
        eventType: event.type,
        apiVersion: event.api_version ?? undefined,
        objectId: (dataObject?.id as string) ?? "",
        normalizedPayload,
        processingStatus: "pending",
      });

      try {
        await webhookEventRepository.create(billingEvent);
      } catch (error) {
        // Se o evento já foi inserido por outra requisição concorrente,
        // trata como duplicado.
        logger.warn(
          { eventId: event.id, error: (error as Error).message },
          "Webhook duplicado (concorrência) ignorado",
        );
        return reply.status(200).send({ status: "duplicate" });
      }

      // 3. Processa o evento via dispatcher (usa o use case de processamento).
      const processResult = await processWebhookEvent.execute({ event: billingEvent });

      if (processResult.isLeft()) {
        logger.error(
          {
            eventId: event.id,
            eventType: event.type,
            error: (processResult.value as Error).message,
          },
          "Webhook processamento falhou",
        );
        // Mesmo com falha no processamento, respondemos 2xx para o Stripe não
        // reenviar o evento. O evento fica marcado como failed para retry manual.
        return reply.status(200).send({ status: "processing_error" });
      }

      // 4. Responde 2xx rápido.
      logger.info(
        {
          eventId: event.id,
          eventType: event.type,
          objectId: billingEvent.objectId,
        },
        "Webhook Stripe recebido e processado",
      );

      return reply.status(200).send({ status: "processed" });
    },
  );
}
