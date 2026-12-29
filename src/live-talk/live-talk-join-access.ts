import { effectiveSubscriptionTier } from '../subscriptions/subscription.constants';

type JoinUser = {
  subscriptionTier?: string;
  subscriptionExpiresAt?: Date | null;
};

export function liveTalkJoinRequiresPro(user: JoinUser, now = new Date()): boolean {
  return effectiveSubscriptionTier({
    subscriptionTier: user.subscriptionTier ?? 'FREE',
    subscriptionExpiresAt: user.subscriptionExpiresAt ?? null,
  }, now) === 'FREE';
}
