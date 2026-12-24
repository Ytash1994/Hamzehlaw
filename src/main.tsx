import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initClientErrorMonitoring } from './lib/errorMonitoring';
import './index.css';

initClientErrorMonitoring();

const Law2App = lazy(() => import('./law2/Law2App.tsx').then((m) => ({ default: m.Law2App })));
const HealthCheckView = lazy(() =>
  import('./components/HealthCheckView.tsx').then((m) => ({ default: m.HealthCheckView }))
);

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

function isHealthRoute(): boolean {
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  return (
    path === '/health' ||
    path.startsWith('/health/') ||
    hash === '#health' ||
    hash === '#/health' ||
    hash.startsWith('#/health/')
  );
}

function resolveRoute(): 'main' | 'law2' | 'health' {
  if (isHealthRoute()) return 'health';
  if (isLaw2Route()) return 'law2';
  return 'main';
}

function RootRouter() {
  const [route, setRoute] = useState<'main' | 'law2' | 'health'>(() => resolveRoute());

  useEffect(() => {
    const sync = () => setRoute(resolveRoute());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  if (route === 'main') return <App />;

  if (route === 'health') {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen clay-canvas-bg flex items-center justify-center p-6" dir="rtl">
              <div className="w-8 h-8 border-2 border-[#9E4735] border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          <HealthCheckView />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <Suspense
        fallback={
          <div className="min-h-screen clay-canvas-bg flex items-center justify-center p-6" dir="rtl">
            <div className="text-center space-y-2">
              <div className="w-8 h-8 border-2 border-[#9E4735] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-[#6E5F5A] dark:text-[#B6A69E]">جارٍ تحميل بوابة العدل واللوائح...</p>
            </div>
          </div>
        }
      >
        <Law2App />
      </Suspense>
    </ErrorBoundary>
  );
}

createRoot(document.getElementById('root')!).render(<RootRouter />);
