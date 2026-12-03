import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * Yolculuk arama artık ana yolculuk ekranında (/ride) yaşar; bu adres yalnızca
 * eski bağlantıları (menü, favoriler, harita) aynı parametrelerle oraya taşır.
 */
export default function RideSearchRedirect() {
  const params = useLocalSearchParams();
  return <Redirect href={{ pathname: '/ride', params }} />;
}
