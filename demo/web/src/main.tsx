import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { usePage } from './lib';
import { Agent } from './views/Agent';
import { Evidence } from './views/Evidence';
import { FilmPage } from './views/Film';
import { Home } from './views/Home';
import { Live } from './views/Live';
import { Originality } from './views/Originality';
import { PhonePage } from './views/PhonePage';
import { Projects } from './views/Projects';
import { SidePanel } from './views/SidePanel';
import { StorePage } from './views/Store';
import './style.css';
import './phone.css';

const PAGES: Record<string, [string, () => React.JSX.Element]> = {
  '/': ['SellerPilot demo', Home], '/phone': ['The app', PhonePage], '/live': ['Live voice', Live], '/store': ['The store', StorePage],
  '/side-panel': ['Chrome side panel', SidePanel], '/agent': ['How the agent works', Agent], '/projects': ['Past projects', Projects],
  '/originality': ['Originality and resources', Originality], '/evidence': ['Evidence', Evidence], '/film': ['The film', FilmPage],
};

function Portal() {
  const page = usePage();
  const [title, View] = PAGES[page] ?? PAGES['/'];
  useEffect(() => { document.title = page === '/' ? title : `${title} · SellerPilot`; }, [page, title]);
  return <View key={page} />;
}
createRoot(document.getElementById('root')!).render(<StrictMode><Portal /></StrictMode>);
