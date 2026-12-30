import { NoLayoutPlugin } from './components/no-layout-plugin'
import { OriginalUiStrip, useOriginalUiShortcut } from './components/original-ui'
import { RootSlot, Slot } from './lib/slots'

function App() {
  useOriginalUiShortcut()
  return (
    <div className="flex h-screen flex-col bg-sidebar">
      <OriginalUiStrip />
      <div className="min-h-0 flex-1">
        <Slot of={RootSlot} empty={<NoLayoutPlugin />} />
      </div>
    </div>
  )
}

export default App
