import { FeatureGateLayout } from '@/features/flags/components/FeatureDisabled';

export default function Layout() {
  return <FeatureGateLayout feature="module.announcements" title="Duyurular" />;
}
