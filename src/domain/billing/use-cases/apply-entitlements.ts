import { type Either, left, right } from "../../either";
import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import type { PlanRepository } from "../../plan/repositories/plan.repository";
import type { UserRepository } from "../../user/repositories/user.repository";
import { Subscription } from "../entities/Subscription";
import type { SubscriptionRepository } from "../repositories/subscription.repository";

/**
 * Tolerância de inadimplência em dias antes de suspender benefícios pagos.
 */
const PAST_DUE_TOLERANCE_DAYS = 7;

/**
 * Status locais do domínio Echo.
 */
export type SubscriptionLocalStatus =
  | "PENDING"
  | "INCOMPLETE"
  | "ACTIVE"
  | "PAST_DUE"
  | "SUSPENDED"
  | "CANCELED"
  | "CANCEL_AT_PERIOD_END";

/**
 * Status do Stripe que mapeamos para o domínio local.
 */
export type StripeSubscriptionStatus =
  | "incomplete"
  | "incomplete_expired"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "paused"
  | "trialing"
  | "unpaid";

/**
 * Mapeia um status do Stripe para o status local do domínio.
 */
export function mapStripeStatusToLocal(
  stripeStatus: StripeSubscriptionStatus,
): SubscriptionLocalStatus {
  switch (stripeStatus) {
    case "incomplete":
      return "INCOMPLETE";
    case "incomplete_expired":
      return "INCOMPLETE";
    case "active":
      return "ACTIVE";
    case "past_due":
      return "PAST_DUE";
    case "canceled":
      return "CANCELED";
    case "unpaid":
      return "PAST_DUE";
    case "paused":
      return "PAST_DUE";
    case "trialing":
      return "ACTIVE";
    default:
      return "INCOMPLETE";
  }
}

/**
 * Resultado da aplicação de entitlements.
 */
export interface ApplyEntitlementsResult {
  subscriptionId: string;
  userId: string;
  localStatus: SubscriptionLocalStatus;
  planId: string;
  previousPlanId?: string;
  previousLocalStatus?: SubscriptionLocalStatus;
  changed: boolean;
}

interface ApplyEntitlementsRequest {
  userId: string;
  subscriptionId: string;
}

export type ApplyEntitlementsResponse = Either<
  EntityNotFoundError | Error,
  ApplyEntitlementsResult
>;

export class ApplyEntitlementsUseCase {
  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly planRepository: PlanRepository,
    private readonly userRepository: UserRepository,
  ) {}

  async execute({
    userId,
    subscriptionId,
  }: ApplyEntitlementsRequest): Promise<ApplyEntitlementsResponse> {
    // 1. Buscar assinatura
    const subscription = await this.subscriptionRepository.findById(subscriptionId);

    if (!subscription) {
      return left(new EntityNotFoundError("Subscription"));
    }

    // 2. Buscar usuário
    const user = await this.userRepository.findById(userId);

    if (!user) {
      return left(new EntityNotFoundError("User"));
    }

    // 3. O status gravado na assinatura local já está no formato local do domínio.
    //    Não reaplica o mapeamento de Stripe (que só deve ser usado nos handlers de webhook).
    const localStatus = subscription.status as SubscriptionLocalStatus;

    // 4. Aplicar regra de tolerância: PAST_DUE além de 7 dias vira SUSPENDED.
    let effectiveLocalStatus = localStatus;

    if (
      localStatus === "PAST_DUE" &&
      subscription.pastDueSince &&
      Date.now() - subscription.pastDueSince.getTime() >=
        PAST_DUE_TOLERANCE_DAYS * 24 * 60 * 60 * 1000
    ) {
      effectiveLocalStatus = "SUSPENDED";
    }

    // 5. Determinar o plano efetivo com base no status efetivo
    let effectivePlanId: string;
    let changed = false;
    let previousPlanId: string | undefined;
    let previousLocalStatus: SubscriptionLocalStatus | undefined;

    // Verificar se há mudança agendada para fim de período (downgrade/upgrade)
    if (
      effectiveLocalStatus === "CANCEL_AT_PERIOD_END" &&
      subscription.scheduledPlanId &&
      subscription.scheduledChangeAt &&
      new Date() >= subscription.scheduledChangeAt
    ) {
      // Aplicar mudança agendada no fim do período
      effectivePlanId = subscription.scheduledPlanId;
      previousPlanId = user.planId;
      previousLocalStatus = effectiveLocalStatus;
      changed = previousPlanId !== effectivePlanId;
    } else if (effectiveLocalStatus === "ACTIVE" || effectiveLocalStatus === "PAST_DUE") {
      // Assinatura ativa ou em atraso dentro da tolerância: usar plano da assinatura
      effectivePlanId = subscription.planId;
      previousPlanId = user.planId;
      previousLocalStatus = effectiveLocalStatus;
      changed = previousPlanId !== effectivePlanId;
    } else if (effectiveLocalStatus === "CANCELED" || effectiveLocalStatus === "SUSPENDED") {
      // Assinatura cancelada ou suspensa: usar plano Free
      const freePlan = await this.planRepository.findByName("Free");
      if (!freePlan) {
        return left(new EntityNotFoundError("Plan"));
      }
      effectivePlanId = freePlan.id;
      previousPlanId = user.planId;
      previousLocalStatus = effectiveLocalStatus;
      changed = previousPlanId !== effectivePlanId;
    } else {
      // PENDING, INCOMPLETE: manter plano atual do usuário
      effectivePlanId = user.planId;
      previousPlanId = user.planId;
      previousLocalStatus = effectiveLocalStatus;
      changed = false;
    }

    // 6. Atualizar o plano do usuário no banco (users.plan_id)
    user.planId = effectivePlanId;
    await this.userRepository.update(user);

    // 7. Atualizar status da assinatura local
    await this.subscriptionRepository.update(
      Subscription.create(
        {
          userId: subscription.userId,
          provider: subscription.provider,
          providerCustomerId: subscription.providerCustomerId,
          providerSubscriptionId: subscription.providerSubscriptionId,
          planId: subscription.planId,
          planCode: subscription.planCode,
          planName: subscription.planName,
          priceCents: subscription.priceCents,
          currency: subscription.currency,
          billingInterval: subscription.billingInterval,
          status: effectiveLocalStatus,
          billingType: subscription.billingType,
          currentPeriodStart: subscription.currentPeriodStart,
          currentPeriodEnd: subscription.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          canceledAt: subscription.canceledAt,
          scheduledPlanId: subscription.scheduledPlanId,
          scheduledChangeAt: subscription.scheduledChangeAt,
          hostedCheckoutUrl: subscription.hostedCheckoutUrl,
          checkoutExpiresAt: subscription.checkoutExpiresAt,
          pastDueSince: subscription.pastDueSince,
        },
        subscription.id,
      ),
    );

    return right({
      subscriptionId: subscription.id,
      userId,
      localStatus: effectiveLocalStatus,
      planId: effectivePlanId,
      previousPlanId,
      previousLocalStatus,
      changed,
    });
  }
}
