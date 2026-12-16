import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const Law2App = lazy(() => import('./law2/Law2App.tsx').then((m) => ({ default: m.Law2App })));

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

  if (!law2Active) return <App />;

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6" dir="rtl">
          <div className="text-center space-y-2">
            <div className="w-8 h-8 border-2 border-[#1E3A5F] border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-slate-600 dark:text-slate-400">جارٍ تحميل بوابة Law2...</p>
          </div>
        </div>
      }
    >
      <Law2App />
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
