// Mapa en el celular (Android/iOS): la misma página del mapa dentro de un WebView.
// En web, Metro usa Mapa.web.tsx en su lugar.
import { useEffect, useMemo, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { mapaHtml, type DatosMapa } from './mapa-html';

// Los tipos de react-native-webview usan `Props & undefined` por defecto, que TypeScript 6 convierte en `never`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
const VistaWeb = WebView<{}>;

export default function Mapa({ datos }: { datos: DatosMapa }) {
  const html = useMemo(() => mapaHtml(), []);
  const vista = useRef<InstanceType<typeof VistaWeb>>(null);
  const ultimo = useRef(datos);
  ultimo.current = datos;

  useEffect(() => {
    vista.current?.injectJavaScript(`window.actualizar(${JSON.stringify(datos)}); true;`);
  }, [datos]);

  return (
    <VistaWeb
      ref={vista}
      source={{ html, baseUrl: 'https://localhost/' }}
      originWhitelist={['*']}
      onLoadEnd={() => vista.current?.injectJavaScript(`window.actualizar(${JSON.stringify(ultimo.current)}); true;`)}
      style={{ flex: 1, borderRadius: 14 }}
    />
  );
}
