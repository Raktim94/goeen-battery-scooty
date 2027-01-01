import './styles.css';
import { Capacitor } from '@capacitor/core';
import { App } from './ui/app';

new App(document.getElementById('app')!);

// Offline after first load (browser only; the Android app already bundles everything).
if ('serviceWorker' in navigator && !Capacitor.isNativePlatform() && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
