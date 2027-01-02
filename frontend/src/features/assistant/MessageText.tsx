import { memo, useState } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { messageBlocks } from './messageBlocks';

const inline = (text: string) => text.split(/(\*\*[^*]+\*\*|`[^`\n]+`)/g).map((part, i) =>
  part.length > 4 && part.startsWith('**') && part.endsWith('**') ? <Text key={i} style={{ fontWeight: '600' }}>{part.slice(2, -2)}</Text>
    : part.length > 2 && part.startsWith('`') && part.endsWith('`') ? part.slice(1, -1) : part);

/** Small native renderer: text stays selectable; model output is never HTML. */
export const MessageText = memo(function MessageText({ text: source }: { text: string }) {
  // Keep the currency sign on the same line as its amount.
  const text = source.replace(/(\d) (?=₫)/g, '$1\u00A0');
  const { ui, IOS, desktop } = useTheme();
  return <View style={{ gap: desktop ? 8 : 12 }}>{messageBlocks(text).map((block, index) => block.kind === 'item'
    ? <View key={index} style={{ flexDirection: 'row', gap: 9, paddingLeft: block.depth * 16, marginTop: block.tight ? -4 : 0 }}>
      <Text style={[ui.markdown, { minWidth: 12, color: IOS.secondary, fontVariant: ['tabular-nums'] }]}>{block.marker}</Text>
      <Text selectable style={[ui.markdown, { flex: 1, minWidth: 0 }]}>{inline(block.text)}</Text>
    </View>
    : <Text selectable key={index} accessibilityRole={block.kind === 'heading' ? 'header' : undefined}
      style={[ui.markdown, block.kind === 'heading' && { fontWeight: '700', marginTop: index ? 6 : 0 }]}>{inline(block.text)}</Text>)}</View>;
});

/** Words written as they are spoken. Their room is kept from the start, so what follows does not move. */
export function SpokenText({ text, expected }: { text: string; expected: string }) {
  const [room, setRoom] = useState(0);
  return <View style={{ minHeight: room }}>
    <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" pointerEvents="none"
      onLayout={event => setRoom(Math.ceil(event.nativeEvent.layout.height))}
      style={{ position: 'absolute', left: 0, right: 0, opacity: 0 }}><MessageText text={expected} /></View>
    {text ? <MessageText text={text} /> : null}
  </View>;
}
