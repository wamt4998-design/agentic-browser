import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.agenticbrowser.app',
  appName: 'Agentic Browser',
  webDir: 'dist',
  android: { allowMixedContent: true },
}

export default config
