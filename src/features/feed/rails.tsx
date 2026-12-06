import { useMemo, type ComponentType } from 'react';

import { CheckinsRail } from '@/features/activity/components/CheckinsRail';
import { SuggestedPeopleCard } from '@/features/discovery/components/SuggestedPeopleCard';
import { HelpFeedRail } from '@/features/help/components/HelpFeedRail';
import { HELP_DEMO_REQUESTS } from '@/features/help/demo';
import { useHelpDiscover } from '@/features/help/hooks/use-help';
import { KonseyRail } from '@/features/konsey/components/KonseyRail';
import { LiveNewsRail } from '@/features/live-news/components/LiveNewsRail';
import { LiveRail } from '@/features/live/components/LiveRail';
import { PharmaciesRail } from '@/features/pharmacy/components/PharmaciesRail';
import { PollsSection } from '@/features/polls/components/PollsSection';

/**
 * `feed.layout` ray kimliklerini bileşenlere bağlayan kayıt tablosu.
 * Katalogda (layout.ts) tanımlı her rayın burada bir bileşeni olmalı —
 * yeni özellik rayı katalog + bu tablo ile sisteme "hazır" eklenir.
 */

/** Dost Zorda: çağrılarını kendi içinde çeker (feed prop taşımaz). */
function FeedHelpRail() {
  const query = useHelpDiscover({});
  const items = useMemo(() => {
    const real = (query.data?.pages ?? []).flatMap((page) => page.items);
    const demos = __DEV__ ? HELP_DEMO_REQUESTS : [];
    return [...real, ...demos].slice(0, 8);
  }, [query.data]);
  return <HelpFeedRail items={items} />;
}

export const FEED_RAIL_COMPONENTS: Record<string, ComponentType> = {
  konsey: KonseyRail,
  checkins: CheckinsRail,
  live_news: LiveNewsRail,
  live: LiveRail,
  polls: PollsSection,
  help: FeedHelpRail,
  suggestions: SuggestedPeopleCard,
  pharmacy: PharmaciesRail,
};

export function FeedRail({ id }: { id: string }) {
  const Component = FEED_RAIL_COMPONENTS[id];
  return Component ? <Component /> : null;
}
