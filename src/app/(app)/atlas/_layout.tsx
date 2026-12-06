import { FeatureGateLayout } from '@/features/flags/components/FeatureDisabled';

export default function Layout() {
  return <FeatureGateLayout feature="map.history_atlas" title="Tarih Atlası" />;
}
