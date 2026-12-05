import { InAppShareSheet } from './InAppShareSheet';

/**
 * Uygulama içi paylaşım panelinin tek mount noktası. `(app)/_layout` içinde
 * diğer host'larla (ShareCenterHost, SubscriptionGateHost) aynı seviyede durur.
 */
export function InAppShareHost() {
  return <InAppShareSheet />;
}
