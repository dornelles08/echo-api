import { PaymentStatusUseCase } from "../../../domain/billing/use-cases/payment-status";
import { DrizzleBillingCustomerRepository } from "../../database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzlePlanRepository } from "../../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../../database/drizzle/repositories/drizzle-subscription.repository";
import { StripeGateway } from "../../stripe/stripe.gateway";

export function makePaymentStatusUseCase() {
  return new PaymentStatusUseCase(
    new DrizzleSubscriptionRepository(),
    new DrizzlePlanRepository(),
    new StripeGateway(),
  );
}
