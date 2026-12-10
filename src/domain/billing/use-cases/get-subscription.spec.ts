import { describe, expect, it } from "vitest";

import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import { Plan } from "../../plan/entities/Plan";
import { User } from "../../user/entities/User";
import type { UserWithPlan } from "../../user/entities/value-objects/UserWithPlan";
import { UserWithPlan as UserWithPlanEntity } from "../../user/entities/value-objects/UserWithPlan";
import { Subscription } from "../entities/Subscription";
import { GetSubscriptionUseCase } from "./get-subscription";

class FakeSubscriptionRepository {
  subscriptions: Map<string, Subscription> = new Map();

  async findByUserId(_userId: string): Promise<Subscription[]> {
    return [];
  }

  async findById(id: string): Promise<Subscription | null> {
    return this.subscriptions.get(id) ?? null;
  }

  async findByProviderSubscriptionId(
    _providerSubscriptionId: string,
  ): Promise<Subscription | null> {
    return null;
  }

  async findByProviderCustomerId(
    _provider: string,
    _providerCustomerId: string,
  ): Promise<Subscription[]> {
    return [];
  }

  async findLiveByUserId(userId: string): Promise<Subscription | null> {
    const subs = Array.from(this.subscriptions.values()).filter(
      (s) => s.userId === userId,
    );
    const liveStatuses = [
      "PENDING",
      "INCOMPLETE",
      "ACTIVE",
      "PAST_DUE",
      "SUSPENDED",
      "CANCEL_AT_PERIOD_END",
    ];
    return subs.find((s) => liveStatuses.includes(s.status)) ?? null;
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

class FakePlanRepository {
  plans: Map<string, Plan> = new Map();

  async findById(id: string): Promise<Plan | null> {
    return this.plans.get(id) ?? null;
  }

  async findByName(_name: string): Promise<Plan | null> {
    return null;
  }

  async findByCode(_code: string): Promise<Plan | null> {
    return null;
  }

  async findAll(_filter?: { isActive?: boolean; name?: string; code?: string }): Promise<Plan[]> {
    return [];
  }

  async create(_plan: Plan): Promise<void> {
    // noop
  }
}

describe("GetSubscriptionUseCase", () => {
  it("should return null when user has no live subscription and user not found", async () => {
    const subscriptionRepository = new FakeSubscriptionRepository();
    const planRepository = new FakePlanRepository();
    const userRepository = new FakeUserRepository();
    const sut = new GetSubscriptionUseCase(
      subscriptionRepository,
      new FakeBillingCustomerRepository(),
      planRepository,
      userRepository,
    );

    const result = await sut.execute({ userId: "user-1" });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.subscription).toBeNull();
      expect(result.value.plan).toBeNull();
    }
  });

  it("should return virtual subscription for user with Free plan and no live subscription", async () => {
    const plan = makePlan({
      id: "plan-free",
      code: "free",
      name: "Free",
      priceCents: 0,
    });
    const user = makeUser({ id: "user-1", planId: "plan-free" });

    const subscriptionRepository = new FakeSubscriptionRepository();
    // Nenhuma subscription ativa

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-free", plan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);
    // Simula que findDetailsById retorna o usuário com o plano Free
    userRepository.detailsById.set(
      "user-1",
      new UserWithPlanEntity({
        id: "user-1",
        name: "Test User",
        email: "test@example.com",
        plan,
        minutesUsed: 0,
        minutesRemaining: 30,
        cycleStart: new Date(),
        cycleEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    );

    const sut = new GetSubscriptionUseCase(
      subscriptionRepository,
      new FakeBillingCustomerRepository(),
      planRepository,
      userRepository,
    );

    const result = await sut.execute({ userId: "user-1" });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.subscription).not.toBeNull();
      expect(result.value.subscription?.status).toBe("ACTIVE");
      expect(result.value.subscription?.planId).toBe("plan-free");
      expect(result.value.subscription?.planName).toBe("Free");
      expect(result.value.subscription?.priceCents).toBe(0);
      expect(result.value.plan).not.toBeNull();
      expect(result.value.plan?.id).toBe("plan-free");
      expect(result.value.plan?.name).toBe("Free");
    }
  });

  it("should return subscription and plan when user has live subscription", async () => {
    const plan = makePlan({
      id: "plan-1",
      code: "starter",
      name: "Starter",
      priceCents: 2990,
    });
    const user = makeUser({ id: "user-1", planId: "plan-1" });
    const subscription = makeSubscription({
      id: "sub-1",
      userId: "user-1",
      planId: "plan-1",
      status: "ACTIVE",
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-1", plan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);

    const sut = new GetSubscriptionUseCase(
      subscriptionRepository,
      new FakeBillingCustomerRepository(),
      planRepository,
      userRepository,
    );

    const result = await sut.execute({ userId: "user-1" });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.subscription).not.toBeNull();
      expect(result.value.subscription?.id).toBe("sub-1");
      expect(result.value.plan).not.toBeNull();
      expect(result.value.plan?.id).toBe("plan-1");
    }
  });
});

function makePlan(
  overrides: Partial<{
    id: string;
    code: string;
    name: string;
    priceCents: number;
    monthlyMinutesLimit: number;
    allowVideoUpload: boolean;
    audioRetentionDays: number;
    videoRetentionDays: number;
    maxSummaryAttemptsPerMedia: number;
    currency: string;
    billingInterval: string;
    isActive: boolean;
  }>,
) {
  return Plan.create(
    {
      name: overrides.name ?? "Free",
      description: "Free plan",
      price: 0,
      priceCents: overrides.priceCents ?? 0,
      monthlyMinutesLimit: overrides.monthlyMinutesLimit ?? 30,
      allowVideoUpload: overrides.allowVideoUpload ?? false,
      audioRetentionDays: overrides.audioRetentionDays ?? 7,
      videoRetentionDays: overrides.videoRetentionDays ?? 0,
      maxSummaryAttemptsPerMedia: overrides.maxSummaryAttemptsPerMedia ?? 1,
      code: overrides.code ?? "free",
      currency: overrides.currency ?? "BRL",
      billingInterval: overrides.billingInterval ?? "month",
      isActive: overrides.isActive ?? true,
    },
    overrides.id,
  );
}

function makeSubscription(
  overrides: Partial<{
    id: string;
    userId: string;
    providerCustomerId: string;
    providerSubscriptionId: string;
    planId: string;
    planCode: string;
    planName: string;
    priceCents: number;
    currency: string;
    billingInterval: string;
    status: string;
    billingType: string;
    currentPeriodStart: Date;
    currentPeriodEnd: Date;
    cancelAtPeriodEnd: boolean;
    canceledAt?: Date;
    scheduledPlanId?: string;
    scheduledChangeAt?: Date;
    hostedCheckoutUrl?: string;
    checkoutExpiresAt?: Date;
    pastDueSince?: Date;
  }>,
) {
  return Subscription.create(
    {
      userId: overrides.userId ?? "user-1",
      provider: "stripe",
      providerCustomerId: overrides.providerCustomerId ?? "cus_123",
      providerSubscriptionId: overrides.providerSubscriptionId ?? "sub_123",
      planId: overrides.planId ?? "plan-1",
      planCode: overrides.planCode ?? "starter",
      planName: overrides.planName ?? "Starter",
      priceCents: overrides.priceCents ?? 2990,
      currency: overrides.currency ?? "BRL",
      billingInterval: overrides.billingInterval ?? "month",
      status: overrides.status ?? "ACTIVE",
      billingType: overrides.billingType ?? "scheduled",
      currentPeriodStart: overrides.currentPeriodStart ?? new Date(),
      currentPeriodEnd:
        overrides.currentPeriodEnd ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      cancelAtPeriodEnd: overrides.cancelAtPeriodEnd ?? false,
      canceledAt: overrides.canceledAt,
      scheduledPlanId: overrides.scheduledPlanId,
      scheduledChangeAt: overrides.scheduledChangeAt,
      hostedCheckoutUrl: overrides.hostedCheckoutUrl,
      checkoutExpiresAt: overrides.checkoutExpiresAt,
      pastDueSince: overrides.pastDueSince,
    },
    overrides.id,
  );
}

function makeUser(overrides: Partial<{ id: string; planId: string }>) {
  return User.create(
    {
      name: "Test User",
      email: "test@example.com",
      planId: overrides.planId ?? "plan-1",
    },
    overrides.id,
  );
}

class FakeUserRepository {
  users: Map<string, User> = new Map();
  detailsById: Map<string, UserWithPlan> = new Map();

  async findById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async findByEmail(_email: string): Promise<User | null> {
    return null;
  }

  async findDetailsById(id: string): Promise<UserWithPlan | null> {
    return this.detailsById.get(id) ?? null;
  }

  async create(_user: User): Promise<void> {
    // noop
  }

  async update(user: User): Promise<void> {
    this.users.set(user.id, user);
  }
}
