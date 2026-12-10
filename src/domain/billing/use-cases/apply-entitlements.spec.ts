import { describe, expect, it } from "vitest";

import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import { Plan } from "../../plan/entities/Plan";
import { User } from "../../user/entities/User";
import { Subscription } from "../entities/Subscription";
import { ApplyEntitlementsUseCase } from "./apply-entitlements";

class FakeSubscriptionRepository {
  subscriptions: Map<string, Subscription> = new Map();

  async findById(id: string) {
    return this.subscriptions.get(id) ?? null;
  }

  async findByProviderSubscriptionId(_id: string) {
    return null;
  }

  async findByProviderCustomerId(
    _provider: string,
    _providerCustomerId: string,
  ): Promise<Subscription[]> {
    return [];
  }

  async findByUserId(_userId: string): Promise<Subscription[]> {
    return [];
  }

  async findLiveByUserId(_userId: string): Promise<Subscription | null> {
    return null;
  }

  async findPastDueSinceBefore(_before: Date) {
    return [];
  }

  async findByStatus(_statuses: string[]) {
    return [];
  }

  async create(_subscription: Subscription) {
    // noop
  }

  async update(subscription: Subscription) {
    this.subscriptions.set(subscription.id, subscription);
  }

  async attachProviderData(
    _userId: string,
    _providerCustomerId: string,
    _providerSubscriptionId: string,
  ) {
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

  async findByName(name: string): Promise<Plan | null> {
    return Array.from(this.plans.values()).find((p) => p.name === name) ?? null;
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

class FakeUserRepository {
  users: Map<string, User> = new Map();

  async findById(id: string) {
    return this.users.get(id) ?? null;
  }

  async findByEmail(_email: string) {
    return null;
  }

  async findDetailsById(_id: string) {
    return null;
  }

  async create(_user: User) {
    // noop
  }

  async update(user: User) {
    this.users.set(user.id, user);
  }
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

describe("ApplyEntitlementsUseCase", () => {
  it("ativa assinatura ACTIVE e aplica plano pago", async () => {
    const plan = makePlan({
      id: "plan-1",
      code: "starter",
      name: "Starter",
      priceCents: 2990,
    });
    const user = makeUser({ id: "user-1", planId: "plan-free" });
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

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-1",
    });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.localStatus).toBe("ACTIVE");
      expect(result.value.planId).toBe("plan-1");
      expect(result.value.changed).toBe(true);
    }

    // Verificar que o plano do usuário foi atualizado
    const updatedUser = await userRepository.findById("user-1");
    expect(updatedUser?.planId).toBe("plan-1");

    // Verificar que o status da assinatura foi atualizado
    const updatedSub = await subscriptionRepository.findById("sub-1");
    expect(updatedSub?.status).toBe("ACTIVE");
  });

  it("mantém plano Free quando assinatura está CANCELED", async () => {
    const freePlan = makePlan({
      id: "plan-free",
      code: "free",
      name: "Free",
      priceCents: 0,
    });
    const paidPlan = makePlan({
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
      status: "CANCELED",
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-free", freePlan);
    planRepository.plans.set("plan-1", paidPlan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-1",
    });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.localStatus).toBe("CANCELED");
      expect(result.value.planId).toBe("plan-free");
      expect(result.value.changed).toBe(true);
    }

    const updatedUser = await userRepository.findById("user-1");
    expect(updatedUser?.planId).toBe("plan-free");
  });

  it("suspende assinatura PAST_DUE além da tolerância e aplica Free", async () => {
    const freePlan = makePlan({
      id: "plan-free",
      code: "free",
      name: "Free",
      priceCents: 0,
    });
    const paidPlan = makePlan({
      id: "plan-1",
      code: "starter",
      name: "Starter",
      priceCents: 2990,
    });
    const user = makeUser({ id: "user-1", planId: "plan-1" });
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const subscription = makeSubscription({
      id: "sub-1",
      userId: "user-1",
      planId: "plan-1",
      status: "PAST_DUE",
      pastDueSince: eightDaysAgo,
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-free", freePlan);
    planRepository.plans.set("plan-1", paidPlan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-1",
    });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.localStatus).toBe("SUSPENDED");
      expect(result.value.planId).toBe("plan-free");
    }

    const updatedUser = await userRepository.findById("user-1");
    expect(updatedUser?.planId).toBe("plan-free");
  });

  it("mantém plano pago quando PAST_DUE dentro da tolerância (menos de 7 dias)", async () => {
    const paidPlan = makePlan({
      id: "plan-1",
      code: "starter",
      name: "Starter",
      priceCents: 2990,
    });
    const user = makeUser({ id: "user-1", planId: "plan-1" });
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const subscription = makeSubscription({
      id: "sub-1",
      userId: "user-1",
      planId: "plan-1",
      status: "PAST_DUE",
      pastDueSince: twoDaysAgo,
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-1", paidPlan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-1",
    });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.localStatus).toBe("PAST_DUE");
      expect(result.value.planId).toBe("plan-1");
      expect(result.value.changed).toBe(false);
    }

    const updatedUser = await userRepository.findById("user-1");
    expect(updatedUser?.planId).toBe("plan-1");
  });

  it("aplica downgrade agendado no fim do período", async () => {
    const starterPlan = makePlan({
      id: "plan-starter",
      code: "starter",
      name: "Starter",
      priceCents: 2990,
    });
    const freePlan = makePlan({
      id: "plan-free",
      code: "free",
      name: "Free",
      priceCents: 0,
    });
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const user = makeUser({ id: "user-1", planId: "plan-starter" });
    const subscription = makeSubscription({
      id: "sub-1",
      userId: "user-1",
      planId: "plan-starter",
      status: "CANCEL_AT_PERIOD_END",
      cancelAtPeriodEnd: true,
      scheduledPlanId: "plan-free",
      scheduledChangeAt: yesterday,
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-starter", starterPlan);
    planRepository.plans.set("plan-free", freePlan);

    const userRepository = new FakeUserRepository();
    userRepository.users.set("user-1", user);

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-1",
    });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.localStatus).toBe("CANCEL_AT_PERIOD_END");
      expect(result.value.planId).toBe("plan-free");
    }

    const updatedUser = await userRepository.findById("user-1");
    expect(updatedUser?.planId).toBe("plan-free");
  });

  it("retorna EntityNotFoundError quando assinatura não existe", async () => {
    const subscriptionRepository = new FakeSubscriptionRepository();
    const planRepository = new FakePlanRepository();
    const userRepository = new FakeUserRepository();

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-1",
      subscriptionId: "sub-inexistente",
    });

    expect(result.isLeft()).toBe(true);
    if (result.isLeft()) {
      expect(result.value).toBeInstanceOf(EntityNotFoundError);
    }
  });

  it("retorna EntityNotFoundError quando usuário não existe", async () => {
    const plan = makePlan({ id: "plan-1", code: "starter", name: "Starter", priceCents: 2990 });
    const subscription = makeSubscription({
      id: "sub-1",
      userId: "user-inexistente",
      planId: "plan-1",
      status: "ACTIVE",
    });

    const subscriptionRepository = new FakeSubscriptionRepository();
    subscriptionRepository.subscriptions.set("sub-1", subscription);

    const planRepository = new FakePlanRepository();
    planRepository.plans.set("plan-1", plan);

    const userRepository = new FakeUserRepository();

    const sut = new ApplyEntitlementsUseCase(
      subscriptionRepository,
      planRepository,
      userRepository,
    );

    const result = await sut.execute({
      userId: "user-inexistente",
      subscriptionId: "sub-1",
    });

    expect(result.isLeft()).toBe(true);
    if (result.isLeft()) {
      expect(result.value).toBeInstanceOf(EntityNotFoundError);
    }
  });
});
