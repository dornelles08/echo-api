import { ApplyEntitlementsUseCase } from "../../../domain/billing/use-cases/apply-entitlements";
import {
  CheckoutSessionCompletedHandler,
  CheckoutSessionExpiredHandler,
  CustomerSubscriptionCreatedHandler,
  CustomerSubscriptionDeletedHandler,
  CustomerSubscriptionUpdatedHandler,
  InvoicePaidHandler,
  InvoicePaymentActionRequiredHandler,
  InvoicePaymentFailedHandler,
} from "../../../domain/billing/webhooks";
import { DrizzleBillingCustomerRepository } from "../../database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzleBillingWebhookEventRepository } from "../../database/drizzle/repositories/drizzle-billing-webhook-event.repository";
import { DrizzlePaymentRepository } from "../../database/drizzle/repositories/drizzle-payment.repository";
import { DrizzlePlanRepository } from "../../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../../database/drizzle/repositories/drizzle-subscription.repository";
import { DrizzleUserRepository } from "../../database/drizzle/repositories/drizzle-user.repository";
import { EventDispatcher } from "../../stripe/event-handlers";
import { StripeGateway } from "../../stripe/stripe.gateway";

/**
 * Cria e configura o EventDispatcher com todos os handlers de webhook do Stripe
 * (Fase 4: T4.1, T4.2, T4.3).
 *
 * Os handlers correlacionam eventos do Stripe com assinaturas locais, atualizam
 * o espelho de invoices e aplicam entitlements (users.plan_id + subscription.status).
 */
export function makeWebhookEventDispatcher(): EventDispatcher {
  const subscriptionRepository = new DrizzleSubscriptionRepository();
  const billingCustomerRepository = new DrizzleBillingCustomerRepository();
  const paymentRepository = new DrizzlePaymentRepository();
  const webhookEventRepository = new DrizzleBillingWebhookEventRepository();
  const userRepository = new DrizzleUserRepository();
  const planRepository = new DrizzlePlanRepository();
  const billingGateway = new StripeGateway();

  const applyEntitlements = new ApplyEntitlementsUseCase(
    subscriptionRepository,
    planRepository,
    userRepository,
  );

  const dispatcher = new EventDispatcher(webhookEventRepository);

  dispatcher.registerAll([
    new CheckoutSessionCompletedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      billingGateway,
      applyEntitlements,
    ),
    new CheckoutSessionExpiredHandler(subscriptionRepository),
    new CustomerSubscriptionCreatedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
    ),
    new CustomerSubscriptionUpdatedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
    new CustomerSubscriptionDeletedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
    new InvoicePaidHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      billingGateway,
      applyEntitlements,
    ),
    new InvoicePaymentFailedHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
    new InvoicePaymentActionRequiredHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      applyEntitlements,
    ),
  ]);

  return dispatcher;
}
