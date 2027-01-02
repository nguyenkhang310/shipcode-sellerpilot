import { useRef, useState } from 'react';
import { REPO } from '../lib';
import { Out, Sheet } from '../ui/Chrome';

const STEPS: [number, string][] = [
  [0, 'Reads the open page'],
  [6, 'Lists products and stock'],
  [13, 'Answers a question'],
  [21, 'Takes photos and a price'],
  [30, 'Writes the listing'],
  [44, 'Fills in the form'],
];

export function SidePanel() {
  const video = useRef<HTMLVideoElement>(null), [now, setNow] = useState(0);
  const step = STEPS.findLastIndex(([at]) => now >= at);
  return <Sheet title={<>Beside the page<br /><em>you already use</em></>} next={['/agent', 'How the agent works']}>
    <div className="panel-demo"><video ref={video} src="/ui/media/side-panel.mp4" poster="/ui/media/side-panel.jpg" muted autoPlay loop playsInline controls onTimeUpdate={event => setNow(event.currentTarget.currentTime)} />
      <ol>{STEPS.map(([at, name], index) => <li key={name}><button type="button" data-chosen={index === step} onClick={() => { if (video.current) { video.current.currentTime = at; void video.current.play(); } }}><strong>{name}</strong></button></li>)}</ol></div>
    <section className="split"><h2 className="display">What it <em>will not do</em></h2><ul className="plain">
      <li><b>Press Save</b></li>
      <li><b>Guess the shop</b></li>
      <li><b>Read other sites</b></li></ul></section>
    <section className="split"><h2 className="display">Run it <em>yourself</em></h2><div>
      <pre>{`git clone ${REPO}.git\ncd shipcode-sellerpilot && npm ci\nnpm run extension:setup\nnpm run extension:build\nnpm run demo`}</pre>
      <p className="text"><Out href={REPO + '/tree/main/extensions/shopee-connector'}>Guide</Out></p></div></section>
  </Sheet>;
}
