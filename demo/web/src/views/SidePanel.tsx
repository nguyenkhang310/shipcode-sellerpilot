import { useRef, useState } from 'react';
import { REPO } from '../lib';
import { Out, Sheet } from '../ui/Chrome';

const STEPS: [number, string, string][] = [
  [0, 'Reads the open page', 'After checking the tab and shop'],
  [6, 'Lists products and stock', 'From the seller centre'],
  [13, 'Answers a question', '“Which products are running low?”'],
  [21, 'Takes photos and a price', 'Plus how many you have'],
  [30, 'Writes the listing', 'A draft to review'],
  [44, 'Fills in the form', 'You press Save'],
];

export function SidePanel() {
  const video = useRef<HTMLVideoElement>(null), [now, setNow] = useState(0);
  const step = STEPS.findLastIndex(([at]) => now >= at);
  return <Sheet title={<>Beside the page<br /><em>you already use</em></>} lead="A recording of the real Chrome extension. The seller page is in Vietnamese." next={['/agent', 'How the agent works']}>
    <div className="panel-demo"><video ref={video} src="/ui/media/side-panel.mp4" poster="/ui/media/side-panel.jpg" muted autoPlay loop playsInline controls onTimeUpdate={event => setNow(event.currentTarget.currentTime)} />
      <ol>{STEPS.map(([at, name, text], index) => <li key={name}><button type="button" data-chosen={index === step} onClick={() => { if (video.current) { video.current.currentTime = at; void video.current.play(); } }}><strong>{name}</strong><span>{text}</span></button></li>)}</ol></div>
    <section className="split"><h2 className="display">What it <em>will not do</em></h2><ul className="plain">
      <li><b>Press Save.</b>The seller does that.</li>
      <li><b>Guess the shop.</b>If the tab or account changes, it stops.</li>
      <li><b>Read other sites.</b>Only the Shopee and TikTok Shop seller centres.</li></ul></section>
    <section className="split"><h2 className="display">Run it <em>yourself</em></h2><div>
      <p className="text">You need Node 22, Python 3.11 and Chrome.</p>
      <pre>{`git clone ${REPO}.git\ncd shipcode-sellerpilot && npm ci\nnpm run extension:setup\nnpm run extension:build\nnpm run demo`}</pre>
      <p className="text">Then load extensions/shopee-connector/dist as an unpacked extension. <Out href={REPO + '/tree/main/extensions/shopee-connector'}>Guide</Out></p></div></section>
  </Sheet>;
}
