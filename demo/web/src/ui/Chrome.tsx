import type { ReactNode } from 'react';
import ArrowLeft from 'framework7-icons/react/esm/ArrowLeft.js';
import ArrowRight from 'framework7-icons/react/esm/ArrowRight.js';
import ArrowUpRight from 'framework7-icons/react/esm/ArrowUpRight.js';
import { REPO } from '../lib';

export const Brand = () => <a className="brand" href="/" aria-label="SellerPilot, all parts of the demo"><img src="/ui/brand/sellerpilot.png" alt="" width="52" height="52" /><span className="display">Seller<em>Pilot</em></span></a>;

export function Header({ home = false }: { home?: boolean }) {
  return <header className="top">
    <Brand />
    <nav>{home ? <span className="top-event">Hong Kong AI Agents Challenge <b>Team ShipCODE</b></span> : null}
      <a className="pill pill-line" href={REPO} target="_blank" rel="noreferrer">Source code</a>
      {home ? <a className="pill" href="/film">Watch the film</a> : <a className="pill" href="/"><ArrowLeft width={15} height={15} />All parts</a>}</nav>
  </header>;
}

export function Footer() {
  return <footer className="foot">
    <p><b>Team ShipCODE</b>Bùi Nguyễn Nguyên Khang, Trần Công Thạch, Lê Minh Hoàng, Phạm Thế Quân, Huỳnh Trung Nghĩa. HCMC University of Technology and Engineering, Vietnam.</p>
    <p>All shop data is made up, and your demo shop is deleted after you leave. Not affiliated with Shopee, TikTok Shop or Google.</p>
  </footer>;
}

/** Title, one sentence, then the content. Every supporting page starts the same way. */
export function Sheet({ title, lead, next, children }: { title: ReactNode; lead?: string; next: [string, string]; children: ReactNode }) {
  return <><Header /><main className="sheet">
    <div className="sheet-head"><h1 className="display">{title}</h1>{lead ? <p className="lead">{lead}</p> : null}</div>
    {children}
    <a className="next" href={next[0]}><span>Next</span><b className="display">{next[1]}</b><ArrowRight width={34} height={34} /></a>
  </main><Footer /></>;
}
export const Out = ({ href, children }: { href: string; children: ReactNode }) => <a className="out" href={href} target="_blank" rel="noreferrer">{children}<ArrowUpRight width={13} height={13} /></a>;
