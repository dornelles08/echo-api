import type { Plan } from "../..";
import { type Either, left, right } from "../../either";
import type { EntityNotFoundError } from "../../errors/entity-not-found.error";
import type { PlanRepository } from "../../plan/repositories/plan.repository";
import type { Subscription } from "../entities";
import type { ApplyEntitlementsUseCase } from "./apply-entitlements";
import type { BillingGateway } from "../gateways/billing-gateway.port";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { UserRepository } from "../../user/repositories/user.repository";

interface RetryPaymentRequest {
  userId: string;
}

export interface RetryPaymentResponse {
  action: "activated" | "needs_checkout" | "error";
  subscriptionId: string;
  status: string;
  planId: string | null;
  planName: string | null;
  checkoutUrl: string | null;
  message: string;
}

export type RetryPaymentUseCaseResponse = Either<
  EntityNotFoundError | Error,
  RetryPaymentResponse
>;

export class RetryPaymentUseCase {
  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly planRepository: PlanRepository,
    private readonly userRepository: UserRepository,
    private readonly billingGateway: BillingGateway,
    private readonly applyEntitlements: ApplyEntitlementsUseCase,
  ) {}

  async execute({
    userId,
  }: RetryPaymentRequest): Promise<RetryPaymentUseCaseResponse> {
    // 1. Buscar assinatura viva do usuário (PENDING, INCOMPLETE, etc.)
    const subscription = await this.subscriptionRepository.findLiveByUserId(
      userId,
    );

    if (!subscription) {
      return right({
        action: "error",
        subscriptionId: "",
        status: "NONE",
        planId: null,
        planName: null,
        checkoutUrl: null,
        message: "Nenhuma assinatura encontrada para retry.",
      });
    }

    const plan = await this.planRepository.findById(subscription.planId);

    // 2. Se já está ativa, não há o que retry
    if (subscription.status === "ACTIVE") {
      return right({
        action: "activated",
        subscriptionId: subscription.id,
        status: subscription.status,
        planId: subscription.planId,
        planName: subscription.planName,
        checkoutUrl: null,
        message: "Assinatura já está ativa.",
      });
    }

    // 3. Consultar o Stripe para verificar se o pagamento foi confirmado
    if (subscription.providerSubscriptionId) {
      const stripeResult = await this.billingGateway.retrieveSubscription({
        subscriptionId: subscription.providerSubscriptionId,
      });

      if (stripeResult.isRight()) {
        const stripe = stripeResult.value;
        const stripeStatus = (stripe.status ?? "").toLowerCase();

        // Pagamento confirmado no Stripe → ativar localmente via apply-entitlements
        if (stripeStatus === "active" || stripeStatus === "trialing") {
          const entitlementResult = await this.applyEntitlements.execute({
            userId,
            subscriptionId: subscription.id,
          });

          if (entitlementResult.isLeft()) {
            return left(entitlementResult.value);
          }

          const result = entitlementResult.value;
          return right({
            action: "activated",
            subscriptionId: subscription.id,
            status: result.localStatus,
            planId: result.planId,
            planName: plan?.name ?? null,
            checkoutUrl: null,
            message: "Pagamento confirmado. Plano ativado com sucesso.",
          });
        }

        // Pagamento cancelado ou falhou → informar que precisa contratar novamente
        if (stripeStatus === "canceled" || stripeStatus === "unpaid") {
          return right({
            action: "needs_checkout",
            subscriptionId: subscription.id,
            status: subscription.status,
            planId: subscription.planId,
            planName: subscription.planName,
            checkoutUrl: null,
            message:
              "O pagamento foi cancelado ou falhou no Stripe. Crie um novo checkout.",
          });
        }

        // Pagamento ainda pendente/incompleto → precisa de novo checkout
        if (stripeStatus === "incomplete" || stripeStatus === "incomplete_expired") {
          return right({
            action: "needs_checkout",
            subscriptionId: subscription.id,
            status: subscription.status,
            planId: subscription.planId,
            planName: subscription.planName,
            checkoutUrl: null,
            message:
              "O pagamento ainda não foi confirmado no Stripe. Crie um novo checkout.",
          });
        }

        // Status desconhecido → tentar retry
        return right({
          action: "needs_checkout",
          subscriptionId: subscription.id,
          status: subscription.status,
          planId: subscription.planId,
          planName: subscription.planName,
          checkoutUrl: null,
          message: `Status no Stripe: ${stripe.status}. Crie um novo checkout.`,
        });
      }
    }

    // 4. Se não temos providerSubscriptionId, mas temos hostedCheckoutUrl,
    //    não temos como consultar o Stripe diretamente. Pedir novo checkout.
    if (subscription.hostedCheckoutUrl) {
      return right({
        action: "needs_checkout",
        subscriptionId: subscription.id,
        status: subscription.status,
        planId: subscription.planId,
        planName: subscription.planName,
        checkoutUrl: null,
        message:
          "Não foi possível consultar o status no Stripe. Crie um novo checkout.",
      });
    }

    // 5. Sem informação suficiente
    return right({
      action: "error",
      subscriptionId: subscription.id,
      status: subscription.status,
      planId: subscription.planId,
      planName: subscription.planName,
      checkoutUrl: null,
      message:
        "Não há informações suficientes para verificar o pagamento. Entre em contato com o suporte.",
    });
  }
}
