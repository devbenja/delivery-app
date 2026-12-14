// El mapa para elegir el punto de entrega, en el celular (Android/iOS). En web, Metro usa MapaElegir.web.tsx.
import { useEffect, useMemo, useRef } from 'react';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { leerMensajeDelMapa, mapaElegirHtml, type MensajeDelMapa } from './mapa-elegir-html';
import type { Punto } from './seguimiento-socket';

// Ver Mapa.tsx: los tipos de react-native-webview con TypeScript 6.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
const VistaWeb = WebView<{}>;

export interface PropsMapaElegir {
  /** Dónde abre. Cambiarlo después no mueve el mapa: para eso está `irA`. */
  inicio: Punto;
  /** El punto al que tiene que volar (el GPS). Uno nuevo, aunque sea igual, vuelve a volar. */
  irA: Punto | null;
  alMensaje: (m: MensajeDelMapa) => void;
}

export default function MapaElegir({ inicio, irA, alMensaje }: PropsMapaElegir) {
  const html = useMemo(() => mapaElegirHtml(inicio), []); // eslint-disable-line react-hooks/exhaustive-deps
  const vista = useRef<InstanceType<typeof VistaWeb>>(null);

  useEffect(() => {
    if (irA) vista.current?.injectJavaScript(`window.actualizar(${JSON.stringify(irA)}); true;`);
  }, [irA]);

  return (
    <VistaWeb
      ref={vista}
      source={{ html, baseUrl: 'https://localhost/' }}
      originWhitelist={['*']}
      onMessage={(ev: WebViewMessageEvent) => {
        const m = leerMensajeDelMapa(ev.nativeEvent.data);
        if (m) alMensaje(m);
      }}
      style={{ flex: 1 }}
    />
  );
}
