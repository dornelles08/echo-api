import { createLogger } from "../../../infra/libs/logger";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import { Payment } from "../entities/Payment";
import { Subscription } from "../entities/Subscription";
import type { BillingGateway } from "../gateways/billing-gateway.port";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";
import type { ApplyEntitlementsUseCase } from "../use-cases/apply-entitlements";
import type { WebhookEventHandler } from "./event-handler";

const logger = createLogger("webhook:invoice-paid");

/**
 * Handler para invoice.paid.
 *
 * Regras:
 * - Upsert do espelho em payments (por provider_invoice_id).
 * - Obter subscription em invoice.parent.subscription_details.subscription
 *   (com fallback para o campo legado invoice.subscription).
 * - invoice.paid é o gatilho de ativação/renovação: aplica entitlements.
 * - Se past_due_since estava preenchido, limpa (retornou à adimplência).
 */
export class InvoicePaidHandler implements WebhookEventHandler {
  readonly eventTypes = ["invoice.paid"];

  constructor(
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly billingGateway: BillingGateway,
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
        amountPaid,
      },
      "Processing invoice.paid",
    );

    if (!invoiceId) {
      logger.warn({ eventId: event.id }, "invoice.paid sem id");
      return;
    }

    // 1. Encontrar a assinatura local vinculada a esta invoice.
    let subscription: { id: string; userId: string; providerSubscriptionId: string } | null = null;

    if (subscriptionIdStripe) {
      subscription =
        await this.subscriptionRepository.findByProviderSubscriptionId(subscriptionIdStripe);
    }

    if (!subscription && customerId) {
      // Fallback 1: encontrar assinatura local pelo customer (BillingCustomer já vinculado).
      const customer = await this.billingCustomerRepository.findByProviderCustomerId(
        "stripe",
        customerId,
      );
      if (customer) {
        const subs = await this.subscriptionRepository.findByUserId(customer.userId);
        subscription = subs.find((s) => s.providerCustomerId === customerId) ?? null;
      }

      // Fallback 2: buscar direto pelo providerCustomerId na assinatura (quando o
      // BillingCustomer ainda não foi criado, ex.: invoice.paid chegou antes do
      // checkout-session-completed ter vinculado o customer localmente).
      if (!subscription) {
        const subsByCustomer = await this.subscriptionRepository.findByProviderCustomerId(
          "stripe",
          customerId,
        );
        subscription = subsByCustomer[0] ?? null;
      }
    }

    if (!subscription) {
      logger.warn(
        { eventId: event.id, invoiceId, subscriptionIdStripe, customerId },
        "invoice.paid: nenhuma assinatura local vinculada",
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
      status: status ?? "paid",
      periodStart: periodStart !== null ? new Date(periodStart * 1000) : new Date(),
      periodEnd: periodEnd !== null ? new Date(periodEnd * 1000) : new Date(),
      paidAt: new Date(),
      hostedInvoiceUrl: (payload.hosted_invoice_url as string) ?? undefined,
      invoicePdfUrl: (payload.invoice_pdf_url as string) ?? undefined,
      attemptCount: (payload.attempt_count as number) ?? 0,
      failureCode: undefined,
      failureMessage: undefined,
    });

    await this.paymentRepository.upsert(payment);

    // 3. Limpar past_due_since se existir (retornou à adimplência) e definir status ACTIVE.
    //    Busca pelo id da assinatura local (que já temos), pois o subscriptionIdStripe
    //    pode não vir no payload do invoice.paid (ex.: eventos de teste ou Stripe sem
    //    expandir a subscription). Usar "" nunca encontraria o registro.
    const current = await this.subscriptionRepository.findById(subscription.id);

    if (current && (current.pastDueSince || current.status !== "ACTIVE")) {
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
            status: "ACTIVE",
            billingType: current.billingType,
            currentPeriodStart: current.currentPeriodStart,
            currentPeriodEnd: current.currentPeriodEnd,
            cancelAtPeriodEnd: current.cancelAtPeriodEnd,
            canceledAt: current.canceledAt,
            scheduledPlanId: current.scheduledPlanId,
            scheduledChangeAt: current.scheduledChangeAt,
            hostedCheckoutUrl: current.hostedCheckoutUrl,
            checkoutExpiresAt: current.checkoutExpiresAt,
            pastDueSince: undefined,
          },
          current.id,
        ),
      );
    }

    // 4. Aplicar entitlements (ativa ou renova).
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
        "Falha ao aplicar entitlements após invoice.paid",
      );
      throw entitlementResult.value;
    }

    logger.info(
      {
        eventId: event.id,
        invoiceId,
        subscriptionId: subscription.id,
        localStatus: entitlementResult.isRight() ? entitlementResult.value.localStatus : undefined,
        changed: entitlementResult.isRight() ? entitlementResult.value.changed : undefined,
      },
      "invoice.paid processado",
    );
  }
}
