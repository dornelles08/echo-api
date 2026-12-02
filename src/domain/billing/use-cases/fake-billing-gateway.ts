import type { Either } from "../../either";
import { right } from "../../either";
import type {
  CreateCheckoutSessionOutput,
  CreateCustomerOutput,
  CreatePortalSessionOutput,
  RetrieveInvoiceOutput,
  RetrieveSubscriptionOutput,
  UpdateSubscriptionOutput,
} from "../gateways/billing-gateway.port";

export class FakeBillingGateway {
  async createCustomer(): Promise<Either<Error, CreateCustomerOutput>> {
    return right({ customerId: "cus_123" });
  }

  async createCheckoutSession(): Promise<Either<Error, CreateCheckoutSessionOutput>> {
    return right({
      checkoutUrl: "https://checkout.stripe.com/session/cs_123",
      checkoutSessionId: "cs_123",
    });
  }

  async updateSubscription(): Promise<Either<Error, UpdateSubscriptionOutput>> {
    return right({ subscriptionId: "sub_123" });
  }

  async createPortalSession(): Promise<Either<Error, CreatePortalSessionOutput>> {
    return right({
      portalUrl: "https://billing.stripe.com/session/bps_123",
    });
  }

  async retrieveSubscription(): Promise<Either<Error, RetrieveSubscriptionOutput>> {
    return right({
      id: "sub_123",
      status: "active",
      customer: "cus_123",
      currentPeriodStart: Math.floor(Date.now() / 1000),
      currentPeriodEnd: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      cancelAtPeriodEnd: false,
      canceledAt: null,
      items: [],
    });
  }

  async retrieveInvoice(): Promise<Either<Error, RetrieveInvoiceOutput>> {
    return right({
      id: "in_123",
      status: "paid",
      amountDue: 2990,
      amountPaid: 2990,
      currency: "BRL",
      customer: "cus_123",
      subscription: "sub_123",
      periodStart: Math.floor(Date.now() / 1000),
      periodEnd: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      hostedInvoiceUrl: "https://invoice.stripe.com/in/in_123",
      invoicePdfUrl: null,
      attemptCount: 1,
      failureCode: null,
      failureMessage: null,
    });
  }
}
