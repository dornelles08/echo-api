import { and, eq, inArray } from "drizzle-orm";

import { UsageCounter } from "../../../../domain/usage";
import { User } from "../../../../domain/user/entities/User";
import { UserWithPlan } from "../../../../domain/user/entities/value-objects/UserWithPlan";
import type { UserRepository } from "../../../../domain/user/repositories/user.repository";
import { db } from "..";
import { PlanMapper } from "../mappers/plan.mapper";
import { UserMapper } from "../mappers/user.mapper";
import { plans, subscriptions, users } from "../schema";

const LIVE_SUBSCRIPTION_STATUSES = [
  "PENDING",
  "INCOMPLETE",
  "ACTIVE",
  "PAST_DUE",
  "SUSPENDED",
  "CANCEL_AT_PERIOD_END",
] as const;

export class DrizzleUserRepository implements UserRepository {
  async findByEmail(email: string): Promise<User | null> {
    const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);

    return row ? UserMapper.toDomain(row) : null;
  }

  async findById(id: string): Promise<User | null> {
    const [row] = await db.select().from(users).where(eq(users.id, id)).limit(1);

    return row ? UserMapper.toDomain(row) : null;
  }

  async findDetailsById(id: string): Promise<UserWithPlan | null> {
    const [row] = await db
      .select({ user: users, plan: plans })
      .from(users)
      .innerJoin(plans, eq(users.planId, plans.id))
      .where(eq(users.id, id))
      .limit(1);

    if (!row) {
      return null;
    }

    // Resolve o ciclo de uso: se há uma assinatura "viva", usa o período da
    // assinatura (current_period_start / current_period_end). Caso contrário,
    // usa o mês civil (plano Free).
    let cycleStart: Date;
    let cycleEnd: Date;

    const [liveSubscription] = await db
      .select({ currentPeriodStart: subscriptions.currentPeriodStart, currentPeriodEnd: subscriptions.currentPeriodEnd })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.userId, id),
          inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES),
        ),
      )
      .orderBy(subscriptions.createdAt)
      .limit(1);

    if (liveSubscription) {
      cycleStart = liveSubscription.currentPeriodStart;
      cycleEnd = liveSubscription.currentPeriodEnd;
    } else {
      const civilCycle = UsageCounter.getCurrentCycleDates();
      cycleStart = civilCycle.cycleStart;
      cycleEnd = civilCycle.cycleEnd;
    }

    return new UserWithPlan({
      id: row.user.id,
      name: row.user.name,
      email: row.user.email,
      plan: PlanMapper.toDomain(row.plan),
      cycleEnd,
      cycleStart,
      createdAt: row.user.createdAt,
      updatedAt: row.user.updatedAt,
    });
  }

  async create(user: User): Promise<void> {
    await db.insert(users).values(UserMapper.toPersistence(user));
  }

  async update(user: User): Promise<void> {
    await db
      .update(users)
      .set(UserMapper.toPersistence(user))
      .where(eq(users.id, user.id));
  }
}
