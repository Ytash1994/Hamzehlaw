import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { Law2App } from './law2/Law2App.tsx';
import './index.css';

function isLaw2Route(): boolean {
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  const queryHasLaw2 =
    params.has('law2') ||
    params.has('Law2') ||
    (params.get('app') ?? '').toLowerCase() === 'law2' ||
    (params.get('mode') ?? '').toLowerCase() === 'law2';

  return (
    path === '/law2' ||
    path.startsWith('/law2/') ||
    hash === '#law2' ||
    hash === '#/law2' ||
    hash.startsWith('#/law2/') ||
    queryHasLaw2
  );
}

function RootRouter() {
  const [law2Active, setLaw2Active] = useState<boolean>(() => isLaw2Route());

  useEffect(() => {
    const sync = () => setLaw2Active(isLaw2Route());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  return law2Active ? <Law2App /> : <App />;
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
