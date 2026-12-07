import { useMemo, useState } from 'react';
import { crearManejoDeSesion } from './api';
import { Login } from './componentes/Login';
import { Panel } from './componentes/Panel';
import { borrarSesion, guardarSesion, leerSesion, type Sesion } from './sesion';

export function App() {
  // Las llaves del edificio: una sesión guardada de otro rol no abre la torre de control.
  const [sesion, setSesion] = useState<Sesion | null>(() => {
    const guardada = leerSesion();
    return guardada?.usuario.rol === 'ADMIN' ? guardada : null;
  });
  const [aviso, setAviso] = useState<string | null>(null);
  const manejo = useMemo(() => (sesion ? crearManejoDeSesion(sesion, guardarSesion) : null), [sesion]);

  function salir(mensaje: string | null, { cerrarEnServidor = false } = {}) {
    if (cerrarEnServidor) void manejo?.cerrar();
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
  return (
    <Panel
      sesion={sesion}
      manejo={manejo!}
      alSalir={() => salir(null, { cerrarEnServidor: true })}
      alVencer={() => salir('Tu sesión venció. Vuelve a entrar.')}
      alCerrarTodas={() => salir('Cerraste la sesión en todos tus dispositivos.')}
    />
  );
}
