import { FeatureGateLayout } from '@/features/flags/components/FeatureDisabled';

export default function EarthquakeLayout() {
  return <FeatureGateLayout feature="module.earthquake" title="Deprem Merkezi" />;
}
