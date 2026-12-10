import type { Plan } from "../..";
import { type Either, left, right } from "../../either";
import type { EntityNotFoundError } from "../../errors/entity-not-found.error";
import type { PlanRepository } from "../../plan/repositories/plan.repository";
import type { Subscription } from "../entities";
import type { BillingGateway } from "../gateways/billing-gateway.port";
import type { SubscriptionRepository } from "../repositories/subscription.repository";

interface PaymentStatusRequest {
  userId: string;
}

export interface StripePaymentInfo {
  checkoutStatus: string | null;
  subscriptionStatus: string | null;
  invoicePaid: boolean;
  amountPaidCents: number | null;
  currency: string | null;
  subscriptionId: string | null;
  checkoutSessionId: string | null;
}

export interface PaymentStatusResponse {
  subscription: {
    id: string;
    status: string;
    planId: string;
    planName: string;
    priceCents: number;
    currency: string;
    checkoutExpiresAt: Date | null;
    createdAt: Date;
    providerSubscriptionId: string | null;
    hostedCheckoutUrl: string | null | undefined;
  } | null;
  stripe: StripePaymentInfo;
  canRetry: boolean;
  canActivate: boolean;
  message: string;
}

export type PaymentStatusUseCaseResponse = Either<
  EntityNotFoundError,
  PaymentStatusResponse
>;

export class PaymentStatusUseCase {
  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly planRepository: PlanRepository,
    private readonly billingGateway: BillingGateway,
  ) {}

  async execute({
    userId,
  }: PaymentStatusRequest): Promise<PaymentStatusUseCaseResponse> {
    const subscription = await this.subscriptionRepository.findLiveByUserId(userId);

    if (!subscription) {
      return right({
        subscription: null,
        stripe: {
          checkoutStatus: null,
          subscriptionStatus: null,
          invoicePaid: false,
          amountPaidCents: null,
          currency: null,
          subscriptionId: null,
          checkoutSessionId: null,
        },
        canRetry: false,
        canActivate: false,
        message: "Nenhuma assinatura encontrada.",
      });
    }

    const plan = await this.planRepository.findById(subscription.planId);

    const stripeInfo: StripePaymentInfo = {
      checkoutStatus: null,
      subscriptionStatus: null,
      invoicePaid: false,
      amountPaidCents: null,
      currency: null,
      subscriptionId: null,
      checkoutSessionId: null,
    };

    let canRetry = false;
    let canActivate = false;
    let message = "";

    // Tentar consultar o Stripe se tivermos um ID de subscription ou checkout
    if (subscription.providerSubscriptionId) {
      const stripeResult = await this.billingGateway.retrieveSubscription({
        subscriptionId: subscription.providerSubscriptionId,
      });

      if (stripeResult.isRight()) {
        const stripe = stripeResult.value;
        stripeInfo.subscriptionStatus = stripe.status;
        stripeInfo.subscriptionId = stripe.id;

        const stripeStatus = (stripe.status ?? "").toLowerCase();

        if (stripeStatus === "active" || stripeStatus === "trialing") {
          canActivate = true;
          message =
            "Pagamento confirmado no Stripe. O plano será ativado ao resolver.";
        } else if (stripeStatus === "canceled" || stripeStatus === "unpaid") {
          canRetry = true;
          message =
            "O pagamento foi cancelado ou falhou no Stripe. É necessário contratar novamente.";
        } else if (stripeStatus === "incomplete" || stripeStatus === "incomplete_expired") {
          canRetry = true;
          message =
            "O pagamento ainda não foi confirmado no Stripe. Tente novamente ou aguarde.";
        } else {
          canRetry = true;
          message = `Status no Stripe: ${stripe.status}.`;
        }
      }
    }

    // Se não conseguimos consultar por subscription, tentar por checkout session
    if (!stripeInfo.subscriptionId && subscription.hostedCheckoutUrl) {
      // Extrair o ID da sessão de checkout da URL (formato: .../pay/cs_test_...)
      const checkoutSessionMatch = subscription.hostedCheckoutUrl.match(
        /cs_[a-zA-Z0-9]+/,
      );
      if (checkoutSessionMatch) {
        // Não temos retrieve de checkout session no gateway, então marcamos como retry possível
        canRetry = true;
        message =
          "Não foi possível consultar o status no Stripe. Tente novamente ou entre em contato com o suporte.";
      }
    }

    if (!canActivate && !canRetry) {
      message =
        "Não foi possível determinar o status do pagamento. Entre em contato com o suporte.";
    }

    return right({
      subscription: {
        id: subscription.id,
        status: subscription.status,
        planId: subscription.planId,
        planName: subscription.planName,
        priceCents: subscription.priceCents,
        currency: subscription.currency,
        checkoutExpiresAt: subscription.checkoutExpiresAt ?? null,
        createdAt: subscription.createdAt ?? new Date(),
        providerSubscriptionId: subscription.providerSubscriptionId,
        hostedCheckoutUrl: subscription.hostedCheckoutUrl,
      },
      stripe: stripeInfo,
      canRetry,
      canActivate,
      message,
    });
  }
}
