export type MessageBlock =
  | { kind: 'paragraph' | 'heading'; text: string }
  | { kind: 'item'; marker: string; text: string; depth: number; tight: boolean };

/** Split a reply into paragraphs, headings and list items. Anything else stays plain text. */
export function messageBlocks(source: string): MessageBlock[] {
  const blocks: MessageBlock[] = [];
  let open = false;
  for (const line of source.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) { open = false; continue; }
    const heading = /^\s{0,3}#{1,4}\s+(.+?)\s*#*$/.exec(line);
    const item = /^(\s*)(?:([-*•–])|(\d{1,2})[.)])\s+(.+)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (heading) { blocks.push({ kind: 'heading', text: heading[1]! }); open = false; }
    else if (item) {
      blocks.push({ kind: 'item', marker: item[2] ? '•' : item[3] + '.', text: item[4]!.trimEnd(),
        depth: Math.min(2, Math.floor(item[1]!.length / 2)), tight: last?.kind === 'item' });
      open = true;
    } else if (open && last && last.kind !== 'heading') last.text += '\n' + line.trim();
    else { blocks.push({ kind: 'paragraph', text: line.trim() }); open = true; }
  }
  return blocks;
}
