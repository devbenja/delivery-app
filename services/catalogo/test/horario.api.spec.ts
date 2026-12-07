// Horario semanal de cada comercio (contracts/api/catalogo.openapi.yaml v0.2.0).
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { contratoApi } from '@delivery/shared';
import { bearer, guardarHorario, nuevoComercio, SIEMPRE_ABIERTO, SIEMPRE_CERRADO, startApp, todaLaSemana } from './support/helpers';

const contrato = contratoApi('catalogo.openapi.yaml');

describe('API de horarios', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await startApp();
  });
  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const miHorario = (comercioId: string) => http().get('/comercios/me/horario').set('Authorization', bearer(comercioId));

  describe('GET /comercios/me/horario', () => {
    it('sin horario cargado: configurado false, sin franjas y cerrado', async () => {
      const comercio = nuevoComercio();

      const res = await miHorario(comercio).expect(200);

      expect(contrato.validar('HorarioComercio', res.body)).toEqual({ ok: true });
      expect(res.body).toEqual({
        comercio_id: comercio,
        zona_horaria: 'America/Managua',
        configurado: false,
        abierto_ahora: false,
        semana: SIEMPRE_CERRADO,
        actualizado_en: null,
      });
    });

    it.each(['CLIENTE', 'REPARTIDOR', 'ADMIN'] as const)('el rol %s no tiene horario: 403', async (rol) => {
      await http().get('/comercios/me/horario').set('Authorization', bearer(nuevoComercio(), rol)).expect(403);
    });

    it('sin token: 401', async () => {
      await http().get('/comercios/me/horario').expect(401);
    });
  });

  describe('PUT /comercios/me/horario', () => {
    it('guarda la semana entera, ordena las franjas por hora y la devuelve igual en el GET', async () => {
      const comercio = nuevoComercio();
      const semana = {
        ...todaLaSemana([{ abre: '11:00', cierra: '22:00' }]),
        lunes: [
          { abre: '17:00', cierra: '22:00' },
          { abre: '11:00', cierra: '14:30' },
        ],
        domingo: [],
      };

      const res = await guardarHorario(app, comercio, semana).expect(200);

      expect(contrato.validar('HorarioComercio', res.body)).toEqual({ ok: true });
      expect(res.body).toMatchObject({ comercio_id: comercio, configurado: true, zona_horaria: 'America/Managua' });
      expect(res.body.semana.lunes).toEqual([
        { abre: '11:00', cierra: '14:30' },
        { abre: '17:00', cierra: '22:00' },
      ]);
      expect(res.body.semana.domingo).toEqual([]);
      expect(Date.parse(res.body.actualizado_en)).not.toBeNaN();
      expect((await miHorario(comercio).expect(200)).body).toEqual(res.body);
    });

    it('volver a guardar reemplaza la semana anterior', async () => {
      const comercio = nuevoComercio();
      await guardarHorario(app, comercio, SIEMPRE_ABIERTO).expect(200);

      const res = await guardarHorario(app, comercio, SIEMPRE_CERRADO).expect(200);

      expect(res.body).toMatchObject({ configurado: true, abierto_ahora: false, semana: SIEMPRE_CERRADO });
    });

    it('abierto las 24 horas: abierto_ahora es true', async () => {
      const res = await guardarHorario(app, nuevoComercio(), SIEMPRE_ABIERTO).expect(200);
      expect(res.body.abierto_ahora).toBe(true);
    });

    it('valida el formato contra el contrato: 25:00 no es una hora, y faltan días → 400', async () => {
      const { domingo: _falta, ...sinDomingo } = todaLaSemana([{ abre: '08:00', cierra: '25:00' }]);

      const res = await guardarHorario(app, nuevoComercio(), sinDomingo);

      expect(res.status).toBe(400);
      expect(contrato.validar('Problema', res.body)).toEqual({ ok: true });
      const campos = res.body.errores.map((e: { campo: string }) => e.campo);
      expect(campos).toEqual(expect.arrayContaining(['semana.domingo', 'semana.lunes[0].cierra']));
    });

    it('franjas que se pisan o que terminan antes de empezar → 400 y no guarda nada', async () => {
      const comercio = nuevoComercio();
      const semana = {
        ...SIEMPRE_CERRADO,
        viernes: [{ abre: '20:00', cierra: '02:00' }],
        sabado: [
          { abre: '11:00', cierra: '15:00' },
          { abre: '14:00', cierra: '22:00' },
        ],
      };

      const res = await guardarHorario(app, comercio, semana);

      expect(res.status).toBe(400);
      expect(res.body.errores.map((e: { campo: string }) => e.campo)).toEqual(['semana.viernes[0]', 'semana.sabado']);
      expect((await miHorario(comercio)).body.configurado).toBe(false);
    });

    it('el comercio sale del token: un cliente no puede cargar horarios → 403', async () => {
      await guardarHorario(app, nuevoComercio(), SIEMPRE_ABIERTO, 'CLIENTE').expect(403);
    });
  });

  describe('GET /comercios/horarios (público)', () => {
    it('lista los comercios con horario y si están abiertos ahora; uno sin horario no aparece', async () => {
      const abierto = nuevoComercio();
      const cerrado = nuevoComercio();
      const sinHorario = nuevoComercio();
      await guardarHorario(app, abierto, SIEMPRE_ABIERTO).expect(200);
      await guardarHorario(app, cerrado, SIEMPRE_CERRADO).expect(200);

      const res = await http().get('/comercios/horarios').expect(200);

      expect(contrato.validar('ListaHorarios', res.body)).toEqual({ ok: true });
      expect(res.body.zona_horaria).toBe('America/Managua');
      const de = (id: string) => res.body.comercios.find((c: { comercio_id: string }) => c.comercio_id === id);
      expect(de(abierto)).toEqual({ comercio_id: abierto, abierto_ahora: true, semana: SIEMPRE_ABIERTO });
      expect(de(cerrado)).toMatchObject({ abierto_ahora: false });
      expect(de(sinHorario)).toBeUndefined();
    });
  });
});
