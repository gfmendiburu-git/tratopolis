import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'es.tratopolis.game',
  appName: 'Tratópolis',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#302452',
    webContentsDebuggingEnabled: true,
  },
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;
