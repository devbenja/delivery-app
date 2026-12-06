import { useState } from 'react';
import { Login } from './componentes/Login';
import { Panel } from './componentes/Panel';
import { borrarSesion, guardarSesion, leerSesion, type Sesion } from './sesion';

export function App() {
  // Una sesión guardada de otro rol no sirve aquí (el panel es solo para comercios).
  const [sesion, setSesion] = useState<Sesion | null>(() => {
    const guardada = leerSesion();
    return guardada?.usuario.rol === 'COMERCIO' ? guardada : null;
  });
  const [aviso, setAviso] = useState<string | null>(null);

  function salir(mensaje: string | null) {
    borrarSesion();
    setSesion(null);
    setAviso(mensaje);
  }

  if (!sesion) {
    return (
      <Login
        aviso={aviso}
        alEntrar={(nueva) => {
          guardarSesion(nueva);
          setAviso(null);
          setSesion(nueva);
        }}
      />
    );
  }
  return <Panel sesion={sesion} alSalir={() => salir(null)} alVencer={() => salir('Tu sesión venció. Vuelve a entrar.')} />;
}
