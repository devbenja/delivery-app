// Plugin de Expo: permite HTTP sin cifrar (android:usesCleartextTraffic) en el APK de prueba en red local.
// Solo lo activa app.config.js con PERMITIR_HTTP_LOCAL=1. Nunca en un build para la tienda.
const { withAndroidManifest } = require('expo/config-plugins');

module.exports = function httpEnRedLocal(config) {
  return withAndroidManifest(config, (c) => {
    c.modResults.manifest.application[0].$['android:usesCleartextTraffic'] = 'true';
    return c;
  });
};
