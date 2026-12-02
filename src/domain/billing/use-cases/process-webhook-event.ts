import { createLogger } from "../../../infra/libs/logger";
import type { EventDispatcher } from "../../../infra/stripe/event-handlers";
import { type Either, left, right } from "../../either";
import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import type { BillingWebhookEvent } from "../entities/BillingWebhookEvent";
import type { BillingCustomerRepository } from "../repositories/billing-customer.repository";
import type { BillingWebhookEventRepository } from "../repositories/billing-webhook-event.repository";
import type { PaymentRepository } from "../repositories/payment.repository";
import type { SubscriptionRepository } from "../repositories/subscription.repository";

const logger = createLogger("process-webhook-event");

interface ProcessWebhookEventRequest {
  event: BillingWebhookEvent;
}

type ProcessWebhookEventResponse = Either<EntityNotFoundError | Error, void>;

export class ProcessWebhookEventUseCase {
  constructor(
    private readonly webhookEventRepository: BillingWebhookEventRepository,
    private readonly billingCustomerRepository: BillingCustomerRepository,
    private readonly subscriptionRepository: SubscriptionRepository,
    private readonly paymentRepository: PaymentRepository,
    private readonly dispatcher: EventDispatcher,
  ) {}

  async execute({ event }: ProcessWebhookEventRequest): Promise<ProcessWebhookEventResponse> {
    if (!event) {
      return left(new EntityNotFoundError("BillingWebhookEvent"));
    }

    try {
      await this.dispatcher.dispatch(event);
      return right(undefined);
    } catch (error) {
      logger.error(
        {
          eventId: event.id,
          eventType: event.eventType,
          error: (error as Error).message,
        },
        "ProcessWebhookEventUseCase: falha ao dispatchar evento",
      );
      return left(error as Error);
    }
  }
}
