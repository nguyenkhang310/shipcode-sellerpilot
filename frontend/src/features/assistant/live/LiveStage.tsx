import { useEffect, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SystemIcon } from '../../../components/ui/SystemIcon';
import { canDrawLight, LiveLight } from './LiveLight';
import { liveStage, useLiveStage } from './stage';
import { screenTop, stageShapes } from './stageShape';

const WIDTH = 300;
const SHADOW = 34;
const LEAVE_MS = 420;

/** The dark glass that drops from the top of the screen while Live is open. */
export function LiveStage({ reduceMotion }: { reduceMotion: boolean }) {
  const { open, mood, energy } = useLiveStage();
  const { top: inset } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [mounted, setMounted] = useState(false);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (open) {
      setMounted(true);
      // Draw one frame in the starting place, then let the glass drop.
      const timer = setTimeout(() => setEntered(true), 30);
      return () => clearTimeout(timer);
    }
    setEntered(false);
    const timer = setTimeout(() => setMounted(false), reduceMotion ? 0 : LEAVE_MS);
    return () => clearTimeout(timer);
  }, [open, reduceMotion]);
  if (!mounted) return null;

  const shapes = stageShapes(screenTop(Platform.OS, inset), inset, width);
  const shape = !entered ? shapes.hidden : mood === 'thinking' ? shapes.thinking : shapes.orb;
  if (!canDrawLight()) return entered ? <View testID="live-stage" pointerEvents="none" style={styles.stage}>
    <View style={[styles.plain, { marginTop: shapes.thinking.top, width: shapes.thinking.width, height: shapes.thinking.height }]}>
      <SystemIcon name={mood === 'thinking' ? 'ellipsis-horizontal' : 'pulse-outline'} size={24} color="#FFF" />
    </View>
  </View> : null;
  return <View testID="live-stage" pointerEvents="none" style={styles.stage}>
    <View style={{ width: WIDTH, height: shapes.orb.top + shapes.orb.height + SHADOW }}>
      <LiveLight mood={mood} energy={energy} level={liveStage.level} animate={!reduceMotion} shape={shape} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  stage: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', zIndex: 30, elevation: 30 },
  plain: { borderRadius: 30, backgroundColor: '#101014', alignItems: 'center', justifyContent: 'center' },
});
