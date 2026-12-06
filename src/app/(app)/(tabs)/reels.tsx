import { ReelsFeedScreen } from '@/features/reels/components/ReelsFeedScreen';
import { FeatureGate } from '@/features/flags/components/FeatureDisabled';

export default function ReelsTabScreen() {
  return (
    <FeatureGate feature="tab.reels" title="Reels">
      <ReelsTabScreenInner />
    </FeatureGate>
  );
}

function ReelsTabScreenInner() {
  return <ReelsFeedScreen />;
}
