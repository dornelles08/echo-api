import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Payment } from "../entities/Payment";
import { Subscription } from "../entities/Subscription";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { ApplyEntitlementsUseCase } from "../use-cases/apply-entitlements";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:invoice-payment-action-required");

/**
 * Handler para invoice.payment_action_required.
 *
 * Regras:
 * - Upsert do espelho em payments com status indicando ação necessária (ex.: 3DS).
 * - Mantém a assinatura local em PAST_DUE (dentro da tolerância) enquanto o cliente
 *   não completar a ação.
 * - Não suspender aqui: a suspensão ocorre pelo job de tolerância após 7 dias (T4.4).
 */
export class InvoicePaymentActionRequiredHandler implements WebhookEventHandler {
  readonly eventTypes = ["invoice.payment_action_required"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly applyEntitlements: ApplyEntitlementsUseCase,
  ) {}

  async handle(event: BillingWebhookEvent): Promise<void> {
    const payload = event.normalizedPayload;
    const invoiceId = payload.id as string | undefined;
    const subscriptionIdStripe = (payload.subscription as string) ?? null;
    const customerId = payload.customer as string | undefined;
    const status = payload.status as string | undefined;
    const amountDue = (payload.amount_due as number) ?? 0;
    const amountPaid = (payload.amount_paid as number) ?? 0;
    const currency = (payload.currency as string) ?? "BRL";
    const periodStart = (payload.period_start as number) ?? null;
    const periodEnd = (payload.period_end as number) ?? null;

    logger.info(
      {
        eventId: event.id,
        invoiceId,
        subscriptionIdStripe,
        customerId,
        status,
        amountDue,
      },
      "Processing invoice.payment_action_required",
    );

    if (!invoiceId) {
      logger.warn({ eventId: event.id }, "invoice.payment_action_required sem id");
      return;
    }

    // 1. Encontrar a assinatura local vinculada a esta invoice.
    let subscription: { id: string; userId: string; providerSubscriptionId: string } | null = null;

    if (subscriptionIdStripe) {
      subscription =
        await this.subscriptionRepository.findByProviderSubscriptionId(subscriptionIdStripe);
    }

    if (!subscription && customerId) {
      const customer = await this.billingCustomerRepository.findByProviderCustomerId(
        "stripe",
        customerId,
      );
      if (customer) {
        const subs = await this.subscriptionRepository.findByUserId(customer.userId);
        subscription = subs.find((s) => s.providerCustomerId === customerId) ?? null;
      }
    }

    if (!subscription) {
      logger.warn(
        { eventId: event.id, invoiceId, subscriptionIdStripe, customerId },
        "invoice.payment_action_required: nenhuma assinatura local vinculada",
      );
      return;
    }

    // 2. Upsert do espelho local da invoice.
    const payment = Payment.create({
      userId: subscription.userId,
      subscriptionId: subscription.id,
      providerInvoiceId: invoiceId,
      number: (payload.number as string) ?? invoiceId,
      amountDueCents: amountDue,
      amountPaidCents: amountPaid,
      currency,
      status: status ?? "open",
      periodStart: periodStart !== null ? new Date(periodStart * 1000) : new Date(),
      periodEnd: periodEnd !== null ? new Date(periodEnd * 1000) : new Date(),
      hostedInvoiceUrl: (payload.hosted_invoice_url as string) ?? undefined,
      invoicePdfUrl: (payload.invoice_pdf_url as string) ?? undefined,
      attemptCount: (payload.attempt_count as number) ?? 0,
      failureCode: undefined,
      failureMessage: undefined,
    });

    await this.paymentRepository.upsert(payment);

    // 3. Garantir past_due_since marcado se ainda não estiver.
    const current = await this.subscriptionRepository.findByProviderSubscriptionId(
      subscriptionIdStripe ?? "",
    );

    if (current && !current.pastDueSince && current.status !== "SUSPENDED") {
      await this.subscriptionRepository.update(
        Subscription.create(
          {
            userId: current.userId,
            provider: current.provider,
            providerCustomerId: current.providerCustomerId,
            providerSubscriptionId: current.providerSubscriptionId,
            planId: current.planId,
            planCode: current.planCode,
            planName: current.planName,
            priceCents: current.priceCents,
            currency: current.currency,
            billingInterval: current.billingInterval,
            status: "PAST_DUE",
            billingType: current.billingType,
            currentPeriodStart: current.currentPeriodStart,
            currentPeriodEnd: current.currentPeriodEnd,
            cancelAtPeriodEnd: current.cancelAtPeriodEnd,
            canceledAt: current.canceledAt,
            scheduledPlanId: current.scheduledPlanId,
            scheduledChangeAt: current.scheduledChangeAt,
            hostedCheckoutUrl: current.hostedCheckoutUrl,
            checkoutExpiresAt: current.checkoutExpiresAt,
            pastDueSince: new Date(),
          },
          current.id,
        ),
      );
    }

    // 4. Aplicar entitlements (mantém PAST_DUE durante tolerância).
    const entitlementResult = await this.applyEntitlements.execute({
      userId: subscription.userId,
      subscriptionId: subscription.id,
    });

    if (entitlementResult.isLeft()) {
      logger.error(
        {
          eventId: event.id,
          invoiceId,
          subscriptionId: subscription.id,
          error: (entitlementResult.value as Error).message,
        },
        "Falha ao aplicar entitlements após invoice.payment_action_required",
      );
      throw entitlementResult.value;
    }

    logger.info(
      {
        eventId: event.id,
        invoiceId,
        subscriptionId: subscription.id,
        localStatus: entitlementResult.isRight() ? entitlementResult.value.localStatus : undefined,
      },
      "invoice.payment_action_required processado",
    );
  }
}
