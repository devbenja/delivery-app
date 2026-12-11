// Configuración dinámica de Expo: parte de app.json y solo agrega lo que depende del entorno.
// PERMITIR_HTTP_LOCAL=1 lo pone únicamente el APK de prueba en la red local (infra/movil/apk.Dockerfile):
// la app habla con la PC por http://192.168.x.x. Los builds de EAS y de Play Store no lo tienen,
// así que ahí Android sigue exigiendo HTTPS.
module.exports = ({ config }) => {
  if (process.env.PERMITIR_HTTP_LOCAL !== '1') return config;
  return { ...config, plugins: [...(config.plugins ?? []), './plugins/http-en-red-local'] };
};
