import { describe, expect, it } from "vitest";
import type { Either } from "../../either";
import { right } from "../../either";
import type { EntityNotFoundError } from "../../errors/entity-not-found.error";
import { Plan } from "../../plan/entities/Plan";
import { User } from "../../user/entities/User";
import type { Subscription } from "../entities/Subscription";
import type {
  ApplyEntitlementsResponse,
  ApplyEntitlementsUseCase,
} from "../use-cases/apply-entitlements";
import { FakeBillingGateway } from "../use-cases/fake-billing-gateway";
import { InvoicePaidHandler } from "./invoice-paid.handler";

class FakeSubscriptionRepository {
  subscriptions: Map<string, Subscription> = new Map();

  async findByUserId(_userId: string): Promise<Subscription[]> {
    return [];
  }

  async findById(id: string): Promise<Subscription | null> {
    return this.subscriptions.get(id) ?? null;
  }

  async findByProviderSubscriptionId(providerSubscriptionId: string): Promise<Subscription | null> {
    return this.subscriptions.get(providerSubscriptionId) ?? null;
  }

  async findByProviderCustomerId(
    _provider: string,
    _providerCustomerId: string,
  ): Promise<Subscription[]> {
    return [];
  }

  async findLiveByUserId(_userId: string): Promise<Subscription | null> {
    return null;
  }

  async findPastDueSinceBefore(_before: Date): Promise<Subscription[]> {
    return [];
  }

  async findByStatus(_statuses: string[]): Promise<Subscription[]> {
    return [];
  }

  async create(_subscription: Subscription): Promise<void> {
    // noop
  }

  async update(subscription: Subscription): Promise<void> {
    this.subscriptions.set(subscription.id, subscription);
  }

  async attachProviderData(
    _userId: string,
    _providerCustomerId: string,
    _providerSubscriptionId: string,
  ): Promise<void> {
    // noop
  }
}

class FakeBillingCustomerRepository {
  async findByUserId(_userId: string) {
    return null;
  }

  async findByProviderCustomerId(_provider: string, _providerCustomerId: string) {
    return null;
  }

  async create(_billingCustomer: any): Promise<void> {
    // noop
  }

  async update(_billingCustomer: any): Promise<void> {
    // noop
  }

  async attachProviderData(
    _userId: string,
    _provider: string,
    _providerCustomerId: string,
  ): Promise<void> {
    // noop
  }
}

class FakePaymentRepository {
  payments: Map<string, any> = new Map();

  async upsert(payment: any): Promise<void> {
    this.payments.set(payment.providerInvoiceId, payment);
  }

  async findByProviderInvoiceId(_id: string): Promise<any | null> {
    return this.payments.get(_id) ?? null;
  }

  async findById(_id: string, _userId: string): Promise<any | null> {
    return null;
  }

  async listByUserId(_userId: string, _pagination?: { page?: number; perPage?: number }) {
    return { payments: [], total: 0 };
  }
}

class FakeApplyEntitlementsUseCase {
  async execute(_request: {
    userId: string;
    subscriptionId: string;
  }): Promise<Either<EntityNotFoundError | Error, any>> {
    return right({
      subscriptionId: "sub-1",
      userId: "user-1",
      localStatus: "ACTIVE",
      planId: "plan-1",
      changed: true,
    });
  }
}

describe("InvoicePaidHandler", () => {
  it("should not throw when invoice has no id", async () => {
    const subscriptionRepository = new FakeSubscriptionRepository();
    const billingCustomerRepository = new FakeBillingCustomerRepository();
    const paymentRepository = new FakePaymentRepository();
    const applyEntitlements = new FakeApplyEntitlementsUseCase();
    const billingGateway = new FakeBillingGateway();

    const sut = new InvoicePaidHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      billingGateway,
      applyEntitlements as unknown as ApplyEntitlementsUseCase,
    );

    const event = {
      id: undefined,
      type: "invoice.paid",
      data: {
        object: {
          id: undefined,
        },
      },
    } as any;

    await expect(
      sut.handle({
        id: "evt_123",
        provider: "stripe",
        providerEventId: "evt_123",
        eventType: "invoice.paid",
        objectId: "in_123",
        normalizedPayload: event.data.object,
        processingStatus: "pending",
        attempts: 0,
        receivedAt: new Date(),
      } as any),
    ).resolves.toBeUndefined();
  });

  it("should not throw when no subscription is found", async () => {
    const subscriptionRepository = new FakeSubscriptionRepository();
    const billingCustomerRepository = new FakeBillingCustomerRepository();
    const paymentRepository = new FakePaymentRepository();
    const applyEntitlements = new FakeApplyEntitlementsUseCase();
    const billingGateway = new FakeBillingGateway();

    const sut = new InvoicePaidHandler(
      subscriptionRepository,
      billingCustomerRepository,
      paymentRepository,
      billingGateway,
      applyEntitlements as unknown as ApplyEntitlementsUseCase,
    );

    const event = {
      id: "in_123",
      type: "invoice.paid",
      data: {
        object: {
          id: "in_123",
          status: "paid",
          subscription: "sub_stripe_999",
        },
      },
    } as any;

    await expect(
      sut.handle({
        id: "evt_123",
        provider: "stripe",
        providerEventId: "evt_123",
        eventType: "invoice.paid",
        objectId: "in_123",
        normalizedPayload: event.data.object,
        processingStatus: "pending",
        attempts: 0,
        receivedAt: new Date(),
      } as any),
    ).resolves.toBeUndefined();
  });
});
