import ArrowRight from 'framework7-icons/react/esm/ArrowRight.js';
import { Footer, Header } from '../ui/Chrome';
import { useNarrow } from '../lib';

const ROWS: [string, string, string?][] = [
  ['/agent', 'How the agent works'],
  ['/projects', 'Past projects'],
  ['/originality', 'Originality and resources'],
  ['/evidence', 'Evidence'],
  ['/film', 'The film'],
  ['/ui/files/SellerPilot-Proposal.pdf', 'The proposal', 'pdf'],
];

export function Home() {
  const narrow = useNarrow();
  return <><Header home /><main className="home">
    <div className="home-head"><h1 className="display">One assistant,<br /><em>four ways to try it</em></h1></div>
    <nav className="doors" aria-label="Try SellerPilot">
      <a className="door door-app" href={narrow ? '/app' : '/phone'}>
        <span className="door-art"><i className="sun" /><img className="door-phone" src="/ui/media/app-overview.jpg" alt="" /></span>
        <strong className="display">The app</strong><b className="pill">Open the app<ArrowRight width={15} height={15} /></b></a>
      <a className="door door-live" href="/live">
        <span className="door-art"><img className="door-halo" src="/ui/media/live-aurora.webp" alt="" /><img className="door-phone" src="/ui/media/app-live.jpg" alt="" /></span>
        <strong className="display">Live voice</strong><b className="pill pill-orange">Start talking<ArrowRight width={15} height={15} /></b></a>
      <a className="door door-store" href="/store">
        <span className="door-art"><span className="door-shelf">{['bottle', 'mug', 'headphones', 'keyboard', 'backpack', 'speaker'].map(name => <img key={name} src={`/catalog/${name}.jpg`} alt="" />)}</span></span>
        <strong className="display">The store</strong><b className="pill">Visit the store<ArrowRight width={15} height={15} /></b></a>
      <a className="door door-panel" href="/side-panel">
        <span className="door-art"><img className="door-browser" src="/ui/media/side-panel.jpg" alt="" /></span>
        <strong className="display">Side panel</strong><b className="pill">See it work<ArrowRight width={15} height={15} /></b></a>
    </nav>
    <section className="rows" aria-labelledby="rows-title"><h2 id="rows-title" className="display">And everything <em>behind it</em></h2>
      <div>{ROWS.map(([href, name, file]) => <a key={href} href={href} {...(file ? { target: '_blank', rel: 'noreferrer' } : {})}>
        <strong>{name}</strong><ArrowRight width={22} height={22} /></a>)}</div></section>
  </main><Footer /></>;
}
