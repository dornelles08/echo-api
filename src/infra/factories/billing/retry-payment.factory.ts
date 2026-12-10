import { ApplyEntitlementsUseCase } from "../../../domain/billing/use-cases/apply-entitlements";
import { RetryPaymentUseCase } from "../../../domain/billing/use-cases/retry-payment";
import { DrizzleBillingCustomerRepository } from "../../database/drizzle/repositories/drizzle-billing-customer.repository";
import { DrizzlePlanRepository } from "../../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleSubscriptionRepository } from "../../database/drizzle/repositories/drizzle-subscription.repository";
import { DrizzleUserRepository } from "../../database/drizzle/repositories/drizzle-user.repository";
import { StripeGateway } from "../../stripe/stripe.gateway";

export function makeRetryPaymentUseCase() {
  return new RetryPaymentUseCase(
    new DrizzleSubscriptionRepository(),
    new DrizzlePlanRepository(),
    new DrizzleUserRepository(),
    new StripeGateway(),
    new ApplyEntitlementsUseCase(
      new DrizzleSubscriptionRepository(),
      new DrizzlePlanRepository(),
      new DrizzleUserRepository(),
    ),
  );
}
