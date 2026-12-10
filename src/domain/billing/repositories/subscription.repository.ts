import type { Subscription } from "../entities";

export interface SubscriptionRepository {
  findByUserId(userId: string): Promise<Subscription[]>;
  findById(id: string): Promise<Subscription | null>;
  findByProviderSubscriptionId(providerSubscriptionId: string): Promise<Subscription | null>;
  findByProviderCustomerId(
    provider: string,
    providerCustomerId: string,
  ): Promise<Subscription[]>;
  findLiveByUserId(userId: string): Promise<Subscription | null>;
  findPastDueSinceBefore(before: Date): Promise<Subscription[]>;
  findByStatus(statuses: string[]): Promise<Subscription[]>;
  create(subscription: Subscription): Promise<void>;
  update(subscription: Subscription): Promise<void>;
  attachProviderData(
    userId: string,
    providerCustomerId: string,
    providerSubscriptionId: string,
  ): Promise<void>;
}
