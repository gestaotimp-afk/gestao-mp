import type { CapacitorConfig } from '@capacitor/cli';

const liveServerUrl = process.env.CAPACITOR_SERVER_URL?.trim();

const config: CapacitorConfig = {
  appId: 'com.meripobo.suporteti',
  appName: 'Meri Pobo Suporte TI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    ...(liveServerUrl ? { url: liveServerUrl, cleartext: false } : {}),
    allowNavigation: [
      'accounts.google.com',
      '*.firebaseapp.com',
      '*.googleapis.com',
      '*.run.app',
      'wa.me',
      'api.whatsapp.com',
    ],
  },
  android: {
    allowMixedContent: false,
  },
};

export default config;
