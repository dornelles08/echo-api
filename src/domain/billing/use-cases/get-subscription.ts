import type { Plan } from "../..";
import { type Either, left, right } from "../../either";
import type { EntityNotFoundError } from "../../errors/entity-not-found.error";
import type { PlanRepository } from "../../plan/repositories/plan.repository";
import { Subscription } from "../entities";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { UserRepository } from "../../user/repositories/user.repository";

interface GetSubscriptionUseCaseRequest {
  userId: string;
}

type GetSubscriptionUseCaseResponse = Either<
  EntityNotFoundError,
  {
    subscription: Subscription | null;
    plan: Plan | null;
  }
>;

export class GetSubscriptionUseCase {
  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly planRepository: PlanRepository,
    private readonly userRepository: UserRepository,
  ) {}

  async execute({
    userId,
  }: GetSubscriptionUseCaseRequest): Promise<GetSubscriptionUseCaseResponse> {
    const subscription = await this.subscriptionRepository.findLiveByUserId(userId);

    if (!subscription) {
      // Usuário sem subscription ativa (ex.: plano Free). Retorna uma
      // subscription virtual baseada no plano do usuário na tabela users.
      const userWithPlan = await this.userRepository.findDetailsById(userId);

      if (!userWithPlan) {
        return right({ subscription: null, plan: null });
      }

      const now = new Date();
      const cycleStart = userWithPlan.cycleStart ?? now;
      const cycleEnd =
        userWithPlan.cycleEnd ??
        new Date(now.getFullYear(), now.getMonth() + 1, 0);

      const virtualSubscription = Subscription.create(
        {
          userId,
          provider: "free",
          providerCustomerId: "free",
          providerSubscriptionId: `free-${userId}`,
          planId: userWithPlan.plan.id,
          planCode: userWithPlan.plan.code ?? "",
          planName: userWithPlan.plan.name,
          priceCents: userWithPlan.plan.priceCents ?? 0,
          currency: userWithPlan.plan.currency ?? "BRL",
          billingInterval: userWithPlan.plan.billingInterval ?? "month",
          status: "ACTIVE",
          billingType: "scheduled",
          currentPeriodStart: cycleStart,
          currentPeriodEnd: cycleEnd,
          cancelAtPeriodEnd: false,
          canceledAt: undefined,
          hostedCheckoutUrl: undefined,
          checkoutExpiresAt: undefined,
          pastDueSince: undefined,
        },
        `free-${userId}`,
      );

      return right({ subscription: virtualSubscription, plan: userWithPlan.plan });
    }

    const plan = await this.planRepository.findById(subscription.planId);

    return right({ subscription, plan: plan ?? null });
  }
}
