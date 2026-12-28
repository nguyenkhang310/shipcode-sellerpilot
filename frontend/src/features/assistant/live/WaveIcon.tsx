import { View } from 'react-native';

const BARS = [.30, .62, 1, .50, .78, .30];

/** Sound as a few round bars: the sign for Live. */
export function WaveIcon({ size, color }: { size: number; color: string }) {
  const bar = Math.max(1.5, size / 11);
  return <View accessible={false} aria-hidden style={{ height: size, flexDirection: 'row', alignItems: 'center', gap: bar * .95 }}>
    {BARS.map((height, index) => <View key={index} style={{ width: bar, height: size * height * .86, borderRadius: bar / 2, backgroundColor: color }} />)}
  </View>;
}
