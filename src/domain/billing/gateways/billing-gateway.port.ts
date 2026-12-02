import type { Either } from "../../either";

export interface CreateCustomerInput {
  userId: string;
  email?: string;
  metadata?: Record<string, string>;
}

export interface CreateCustomerOutput {
  customerId: string;
}

export interface CreateCheckoutSessionInput {
  customerId: string;
  priceId: string;
  clientReferenceId: string;
  successUrl: string;
  cancelUrl: string;
  metadata?: Record<string, string>;
}

export interface CreateCheckoutSessionOutput {
  checkoutUrl: string;
  checkoutSessionId: string;
}

export interface UpdateSubscriptionInput {
  subscriptionId: string;
  priceId?: string;
  prorationBehavior?: "none" | "create_prorations";
  cancelAtPeriodEnd?: boolean;
  metadata?: Record<string, string>;
}

export interface UpdateSubscriptionOutput {
  subscriptionId: string;
}

export interface CreatePortalSessionInput {
  customerId: string;
  returnUrl: string;
}

export interface CreatePortalSessionOutput {
  portalUrl: string;
}

export interface RetrieveSubscriptionInput {
  subscriptionId: string;
}

export interface RetrieveSubscriptionOutput {
  id: string;
  status: string;
  customer: string;
  currentPeriodStart: number;
  currentPeriodEnd: number;
  cancelAtPeriodEnd: boolean;
  canceledAt: number | null;
  items: Array<{
    id: string;
    price: {
      id: string;
    };
    currentPeriodStart: number;
    currentPeriodEnd: number;
  }>;
}

export interface RetrieveInvoiceInput {
  invoiceId: string;
}

export interface RetrieveInvoiceOutput {
  id: string;
  status: string;
  amountDue: number;
  amountPaid: number;
  currency: string;
  customer: string;
  subscription: string | null;
  periodStart: number | null;
  periodEnd: number | null;
  hostedInvoiceUrl: string | null;
  invoicePdfUrl: string | null;
  attemptCount: number;
  failureCode: string | null;
  failureMessage: string | null;
}

export interface BillingGateway {
  createCustomer(input: CreateCustomerInput): Promise<Either<Error, CreateCustomerOutput>>;
  createCheckoutSession(
    input: CreateCheckoutSessionInput,
  ): Promise<Either<Error, CreateCheckoutSessionOutput>>;
  updateSubscription(
    input: UpdateSubscriptionInput,
  ): Promise<Either<Error, UpdateSubscriptionOutput>>;
  createPortalSession(
    input: CreatePortalSessionInput,
  ): Promise<Either<Error, CreatePortalSessionOutput>>;
  retrieveSubscription(
    input: RetrieveSubscriptionInput,
  ): Promise<Either<Error, RetrieveSubscriptionOutput>>;
  retrieveInvoice(input: RetrieveInvoiceInput): Promise<Either<Error, RetrieveInvoiceOutput>>;
}
