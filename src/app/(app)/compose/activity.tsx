import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * "Ben Buradayım" akışı mekân keşfiyle birleşti: bu rota artık
 * /checkin ekranına yönlendirir (mevcut ?place=&name= parametreleri korunur).
 */
export default function ActivityComposeRedirect() {
  const { place, name } = useLocalSearchParams<{ place?: string; name?: string }>();
  return (
    <Redirect
      href={{
        pathname: '/checkin',
        params:
          typeof place === 'string' && place.length > 0
            ? { place, name: typeof name === 'string' ? name : '' }
            : {},
      }}
    />
  );
}
