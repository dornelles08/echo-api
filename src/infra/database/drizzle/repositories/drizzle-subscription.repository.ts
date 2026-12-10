import { and, eq, inArray } from "drizzle-orm";

import { db } from "..";
import { Subscription } from "../../../../domain/billing/entities/Subscription";
import type { SubscriptionRepository } from "../../../../domain/billing/repositories/subscription.repository";
import { SubscriptionMapper } from "../mappers/subscription.mapper";
import { subscriptions } from "../schema";

export class DrizzleSubscriptionRepository implements SubscriptionRepository {
  async findByUserId(userId: string): Promise<Subscription[]> {
    const rows = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId))
      .orderBy(subscriptions.createdAt);

    return rows.map(SubscriptionMapper.toDomain);
  }

  async findById(id: string): Promise<Subscription | null> {
    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, id))
      .limit(1);

    return row ? SubscriptionMapper.toDomain(row) : null;
  }

  async findByProviderSubscriptionId(
    providerSubscriptionId: string,
  ): Promise<Subscription | null> {
    const [row] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.providerSubscriptionId, providerSubscriptionId))
      .limit(1);

    return row ? SubscriptionMapper.toDomain(row) : null;
  }

  async findByProviderCustomerId(
    provider: string,
    providerCustomerId: string,
  ): Promise<Subscription[]> {
    const rows = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.provider, provider),
          eq(subscriptions.providerCustomerId, providerCustomerId),
        ),
      )
      .orderBy(subscriptions.createdAt);

    return rows.map(SubscriptionMapper.toDomain);
  }

  async findLiveByUserId(userId: string): Promise<Subscription | null> {
    const liveStatuses = [
      "PENDING",
      "INCOMPLETE",
      "ACTIVE",
      "PAST_DUE",
      "SUSPENDED",
      "CANCEL_AT_PERIOD_END",
    ] as const;

    const [row] = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.userId, userId),
          inArray(subscriptions.status, liveStatuses),
        ),
      )
      .limit(1);

    return row ? SubscriptionMapper.toDomain(row) : null;
  }

  async findPastDueSinceBefore(before: Date): Promise<Subscription[]> {
    const rows = await db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.status, "PAST_DUE"),
          // pastDueSince é armazenado como timestamp; comparamos com o limite.
          // Usamos lt (menor que) para pastDueSince antes da data de corte.
          // pastDueSince pode ser null; apenas PAST_DUE com preenchido.
        ),
      );

    // Filtrar no JS pois pastDueSince pode estar armazenado de forma variável
    // e precisamos comparar com a data de corte.
    return rows
      .map(SubscriptionMapper.toDomain)
      .filter(
        (s) =>
          s.pastDueSince !== undefined &&
          s.pastDueSince !== null &&
          s.pastDueSince < before,
      );
  }

  async findByStatus(statuses: string[]): Promise<Subscription[]> {
    if (statuses.length === 0) {
      return [];
    }

    const rows = await db
      .select()
      .from(subscriptions)
      .where(inArray(subscriptions.status, statuses))
      .orderBy(subscriptions.createdAt);

    return rows.map(SubscriptionMapper.toDomain);
  }

  async create(subscription: Subscription): Promise<void> {
    await db.insert(subscriptions).values(SubscriptionMapper.toPersistence(subscription));
  }

  async update(subscription: Subscription): Promise<void> {
    await db
      .update(subscriptions)
      .set(SubscriptionMapper.toPersistence(subscription))
      .where(eq(subscriptions.id, subscription.id));
  }

  async attachProviderData(
    userId: string,
    providerCustomerId: string,
    providerSubscriptionId: string
  ): Promise<void> {
    const existing = await this.findByProviderSubscriptionId(
      providerSubscriptionId,
    );

    if (existing) {
      await this.update(
        Subscription.create(
          {
            userId: existing.userId,
            provider: existing.provider,
            providerCustomerId,
            providerSubscriptionId,
            planId: existing.planId,
            planCode: existing.planCode,
            planName: existing.planName,
            priceCents: existing.priceCents,
            currency: existing.currency,
            billingInterval: existing.billingInterval,
            status: existing.status,
            billingType: existing.billingType,
            currentPeriodStart: existing.currentPeriodStart,
            currentPeriodEnd: existing.currentPeriodEnd,
            cancelAtPeriodEnd: existing.cancelAtPeriodEnd,
          },
          existing.id,
        ),
      );
      return;
    }

    const userSubscription = await this.findByUserId(userId);
    const latest = userSubscription[0];

    if (latest) {
      // Vincula à assinatura existente mais recente do usuário.
      await this.update(
        Subscription.create(
          {
            userId,
            provider: "stripe",
            providerCustomerId,
            providerSubscriptionId,
            planId: latest.planId,
            planCode: latest.planCode,
            planName: latest.planName,
            priceCents: latest.priceCents,
            currency: latest.currency,
            billingInterval: latest.billingInterval,
            status: latest.status,
            billingType: latest.billingType,
            currentPeriodStart: latest.currentPeriodStart,
            currentPeriodEnd: latest.currentPeriodEnd,
            cancelAtPeriodEnd: latest.cancelAtPeriodEnd,
          },
          latest.id,
        ),
      );
      return;
    }

    throw new Error(
      `Subscription not found for user ${userId} and provider subscription ${providerSubscriptionId}`,
    );
  }
}
