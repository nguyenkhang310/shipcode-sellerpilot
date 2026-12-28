import type { Heard, ReplyTimeline } from './audioTypes';
import type { LiveCaption } from './timeline';

const HAN = '\u3400-\u9fff';
const WORDS = new RegExp(`[${HAN}][^${HAN}\\w\\s]*\\s*|[^\\s${HAN}]+\\s*`, 'g');
/** Syllables in a second of voice, pauses left out. Used until the whole reply is known. */
const SLOWEST = 4.1, FASTEST = 6;
/** Text that no voice follows is shown anyway. */
const PATIENCE_MS = 4000;
const TICK_MS = 60;

/** How long a word takes to say. Digits are read out, so they count for more than their width. */
function syllables(word: string) {
  let count = 0;
  for (const digits of word.match(/\d+/g) ?? []) count += /^0+$/.test(digits) ? 1 : digits.replace(/0+$/, '').length * 1.4;
  if (/[₫đ$¥]\s*$/i.test(word) && !/[a-z]/i.test(word)) count++;
  if (word.includes('%')) count += 2;
  const plain = word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const vowels = plain.match(/[aeiouy]+/gi)?.length ?? 0;
  count += vowels > 1 && /[^aeiouy]e\W*$/i.test(plain) ? vowels - 1 : vowels;
  return Math.max(count, /\w|[^\x00-\x7f\u2000-\u206f\u3000-\u303f\uff00-\uffef]/.test(word) ? 1 : 0);
}

const measure = (text: string) => (text.match(WORDS) ?? []).reduce((total, word) => total + syllables(word), 0);

/** The words that have begun once `spoken` syllables have been heard. */
export function spokenText(text: string, spoken: number) {
  let begun = 0, end = 0;
  for (const word of text.matchAll(WORDS)) {
    if (begun > spoken) break;
    begun += syllables(word[0]);
    end = word.index + word[0].length;
  }
  return text.slice(0, end).trimEnd();
}

type Reply<Saved> = {
  turnId?: string; text: string; shown: string;
  /** Audio of this reply, in the order it is played. */
  parts: ReplyTimeline[];
  spoken: number; since: number; ended: boolean; saved?: Saved;
};

/**
 * Writes each reply as it is spoken. The text and the saved turn arrive well before the voice has
 * finished, so both wait here for the words to be heard.
 */
export class SpokenCaptions<Saved> {
  private replies: Reply<Saved>[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;

  constructor(private readonly options: {
    heard: () => Heard | undefined; playing: () => boolean;
    show: (caption: LiveCaption) => void; save: (turn: Saved) => void;
  }) {}

  text(turnId: string, text: string) {
    if (this.closed) { this.options.show({ turnId, role: 'assistant', text }); return; }
    const reply = this.open(turnId);
    reply.text = text;
    reply.since ||= Date.now();
    this.follow();
  }

  /** A packet of the reply under way was handed to the speaker. */
  voice(part: ReplyTimeline | undefined) {
    if (this.closed || !part) return;
    const { parts } = this.open();
    if (!parts.includes(part)) parts.push(part);
  }

  /** The reply is complete; what is still to be heard keeps its pace. */
  end() {
    const last = this.replies.at(-1);
    if (last) last.ended = true;
    this.follow();
  }

  save(turnId: string, turn: Saved) {
    const reply = this.replies.find(item => item.turnId === turnId);
    if (reply) { reply.saved = turn; return; }
    this.release(); // An earlier turn keeps its place in the chat.
    this.options.save(turn);
  }

  drop(turnId: string) {
    this.replies = this.replies.filter(reply => reply.turnId !== turnId);
    this.rest();
  }

  /** The voice was cut off: words not yet heard stay unwritten until the turn is saved. */
  cut() {
    for (const reply of this.replies.splice(0)) if (reply.saved) this.options.save(reply.saved);
    this.rest();
  }

  /** Nothing more will be heard: write everything. */
  release() {
    for (const reply of this.replies.splice(0)) this.finish(reply);
    this.rest();
  }

  close() { this.release(); this.closed = true; }

  follow() {
    const heard = this.options.heard(), playing = this.options.playing();
    const speaking = heard ? this.replies.findIndex(reply => reply.parts.includes(heard.reply)) : -1;
    const done = new Set<Reply<Saved>>();
    this.replies.forEach((reply, index) => {
      if (heard && index === speaking) this.reveal(reply, heard);
      else if (index < speaking || !playing && reply.ended) done.add(reply);
      else if (!playing && reply.text && Date.now() - reply.since > PATIENCE_MS) {
        reply.spoken = Infinity;
        this.show(reply, reply.text);
      }
    });
    this.replies = this.replies.filter(reply => !done.has(reply));
    for (const reply of done) this.finish(reply);
    this.rest();
  }

  private open(turnId?: string) {
    let reply = this.replies.at(-1);
    if (reply && !reply.ended && turnId && reply.turnId && reply.turnId !== turnId) reply.ended = true;
    if (!reply || reply.ended) this.replies.push(reply = { text: '', shown: '', parts: [], spoken: 0, since: 0, ended: false });
    reply.turnId ??= turnId;
    this.timer ??= setInterval(() => this.follow(), TICK_MS);
    return reply;
  }

  private rest() {
    if (this.replies.length) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private reveal(reply: Reply<Saved>, heard: Heard) {
    const at = reply.parts.indexOf(heard.reply);
    let spoken = 0, received = 0;
    reply.parts.forEach((part, index) => {
      const voice = part.voice();
      received += voice;
      spoken += index < at ? voice : index === at ? part.voice(heard.seconds) : 0;
    });
    if (!spoken || !received) return;
    const pace = measure(reply.text) / received;
    const known = reply.ended || reply.parts.every(part => part.complete);
    // Half a syllable ahead, so a word is there when the ear catches it.
    reply.spoken = Math.max(reply.spoken, spoken * (known ? pace : Math.min(FASTEST, Math.max(SLOWEST, pace))) + .5);
    this.show(reply, spokenText(reply.text, reply.spoken));
  }

  private finish(reply: Reply<Saved>) {
    this.show(reply, reply.text);
    if (reply.saved) this.options.save(reply.saved);
  }

  private show(reply: Reply<Saved>, text: string) {
    if (!text || !reply.turnId || text === reply.shown) return;
    reply.shown = text;
    this.options.show({ turnId: reply.turnId, role: 'assistant', text });
  }
}
