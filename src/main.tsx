import './plugins/languages/register';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { targetProfileRegistry } from './core/capabilities/registry';
import { extensionRegistry } from './core/extensions/registry';
import { hydrateWorkspaceStoreFromIndexedDb } from './core/projects/store';
import './styles/global.css';

async function bootstrap() {
  await Promise.all([
    targetProfileRegistry.hydrateFromIndexedDb(),
    extensionRegistry.hydrateFromIndexedDb(),
    hydrateWorkspaceStoreFromIndexedDb(),
  ]);
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
