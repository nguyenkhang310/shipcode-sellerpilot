import type { ReactNode } from 'react';
import { STUDIO } from '../lib';
import { Out, Sheet } from '../ui/Chrome';

const GH = 'https://github.com/';
type Work = { award?: string; event?: string; name: string; image: string; text: string; roles: string; result: string; links: [string, string][] };
const AWARDED: Work[] = [
  { award: '3rd place', event: 'IT Hackathon 2026, International University, VNU-HCM', name: 'SeamNest', image: 'seamnest', text: 'Plans how fabric is cut so less is wasted.',
    roles: 'Huỳnh Trung Nghĩa wrote the chosen solver. Nguyên Khang and Lê Minh Hoàng were on the team.', result: '89.50% average fabric use over 33 runs', links: [['Slides', 'https://seamnest-shipcode.vercel.app/'], ['Code', GH + 'nguyenkhang310/FinalHackathonIU']] },
  { award: '2nd place', event: 'AWS Hackathon, Take Ownership Build Challenge 2026', name: 'Take Ownership', image: 'take-ownership', text: 'A full shop with an AI assistant, built in 90 minutes.',
    roles: 'Trần Công Thạch built the database and product API. Nguyên Khang built the store and admin pages.', result: 'Deployed and open to try', links: [['Open it', 'https://take-ownership-fawn.vercel.app'], ['Code', GH + 'nguyenkhang310/take-ownership']] },
  { award: '3rd place', event: 'Hackathon HCM-UTE 2026', name: 'ShipCODE SENTINAL', image: 'sentinal', text: 'Checks messages, links, QR codes and calls for scams.',
    roles: 'ShipCODE team', result: 'Web, app, Telegram bot and Chrome extension', links: [['Slides', 'https://sentinal-shipcode.vercel.app/'], ['Code', GH + 'nguyenkhang310/hackathon-ute-2026']] },
  { award: 'Top 10', event: 'UIT Data Science Challenge 2026', name: 'Vietnamese legal search and Q&A', image: 'uit-legal', text: 'Finds the law behind a question and answers from it.',
    roles: 'Huỳnh Trung Nghĩa: lead, retrieval. Phạm Thế Quân: answers. Nguyên Khang: reranking and evaluation.', result: '0.954 for retrieval, 0.652 for answers', links: [['Code, results and certificate', GH + 'solvarhuynh/UIT-Data-Science-Challenge-2026']] },
];
const MORE: [string, string, [string, string][]][] = [
  ['SmartLens and SolvarAI', 'Public-service forms and voice help. VNPT AI Hackathon 2026 entry.', [['Open it', 'https://nan928904--smartlens.ap-south.modal.run/demo']]],
  ['Climate Lab', 'Climate and CO₂ data, 39,643 records.', [['Open it', 'https://climatelab-shipcode.vercel.app/'], ['Code', GH + 'nguyenkhang310/climate-lab']]],
  ['CardioPredict', 'Heart disease model, ROC-AUC 0.847 on 253,680 records.', [['Open it', 'https://cardiopredict-shipcode.vercel.app/'], ['Code', GH + 'nguyenkhang310/cardiopredict']]],
];
const Links = ({ items }: { items: [string, string][] }) => <p className="links">{items.map(([name, href]) => <Out key={href} href={href}>{name}</Out>)}</p>;
const Row = ({ name, children }: { name: string; children: ReactNode }) => <div><dt>{name}</dt><dd>{children}</dd></div>;

export function Projects() {
  return <Sheet title={<>We have done <em>this before</em></>} next={['/originality', 'Originality and resources']}>
    <section className="first"><div><span className="bubble">1st place</span><h2 className="display">UTE <span className="keep">SV-Startup</span> 2026</h2><p className="text">Track 1, with an earlier SellerPilot. <a href="/originality">See what is new</a></p></div>
      <figure><img src="/ui/work/giai.jpg" alt="Third prize plaque, board and medal from IT Hackathon 2026" /><figcaption>3rd prize, IT Hackathon 2026</figcaption></figure></section>
    <div className="works">{AWARDED.map(work => <article key={work.name}>
      <img src={`/ui/work/${work.image}.jpg`} alt={`${work.name} on screen`} loading="lazy" />
      <div><p className="award"><span className="bubble">{work.award}</span>{work.event}</p><h3>{work.name}</h3><p className="text">{work.text}</p>
        <dl><Row name="Who did what">{work.roles}</Row><Row name="Result">{work.result}</Row></dl><Links items={work.links} /></div></article>)}</div>
    <section className="split"><h2 className="display">Also <em>running</em></h2><ul className="plain">{MORE.map(([name, text, links]) => <li key={name}><b>{name}</b>{text}<Links items={links} /></li>)}</ul></section>
    <section className="split"><h2 className="display">Check <em>us</em></h2><p className="text">Also listed on <Out href={GH + 'nguyenkhang310'}>the team leader’s GitHub</Out> and on <Out href={STUDIO}>the ShipCODE studio site</Out>.</p></section>
  </Sheet>;
}
