import { RegistryContext } from '@effect/atom-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './app'
import { PluginBoundary } from './components/plugin-boundary'
import { TabContent } from './components/tab-content'
import { TabHeader } from './components/tab-header'
import { ThemeProvider } from './components/theme-provider'
import { Toaster } from './components/toaster'
import { TooltipProvider } from './components/ui/tooltip'
import { HeaderSlot, MainSlot, setKernelDefault, setPluginRegistry } from './lib/slots'
import { appRegistry } from './lib/workspace-atoms'
import { startRendererPlugins } from './plugins/built-in-renderer-plugins'
import './index.css'

const queryClient = new QueryClient()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element not found')
const root = createRoot(rootElement)

const HeaderDefault = () => (
  <PluginBoundary plugin="dia" at={HeaderSlot.name} resetKey={TabHeader}>
    <TabHeader />
  </PluginBoundary>
)

setKernelDefault(MainSlot, TabContent)
setKernelDefault(HeaderSlot, HeaderDefault)

const renderApp = () =>
  root.render(
    <StrictMode>
      <RegistryContext.Provider value={appRegistry}>
        <ThemeProvider>
          <QueryClientProvider client={queryClient}>
            <TooltipProvider delay={400}>
              <Toaster>
                <App />
              </Toaster>
            </TooltipProvider>
          </QueryClientProvider>
        </ThemeProvider>
      </RegistryContext.Provider>
    </StrictMode>
  )

void startRendererPlugins().then(setPluginRegistry).finally(renderApp)
