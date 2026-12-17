import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estadoHorario, horaTexto, motivoFueraDeHorario } from './horario';

// Colombia es UTC−5 todo el año: 7:30 a. m. en Bogotá = 12:30 UTC.
const bogota = (hhmm: string) => new Date(`2026-12-16T${hhmm}:00-05:00`);

test('horario de facturación 7:30 a. m. – 5:30 p. m. (hora de Colombia)', () => {
  assert.equal(estadoHorario(bogota('07:29')), 'antes');
  assert.equal(estadoHorario(bogota('07:30')), 'abierto');
  assert.equal(estadoHorario(bogota('12:00')), 'abierto');
  assert.equal(estadoHorario(bogota('17:29')), 'abierto');
  assert.equal(estadoHorario(bogota('17:30')), 'despues');
  assert.equal(estadoHorario(bogota('23:00')), 'despues');
});

test('mensajes fuera de horario', () => {
  assert.equal(motivoFueraDeHorario(bogota('10:00')), null);
  assert.match(motivoFueraDeHorario(bogota('06:00'))!, /empieza a las 7:30 a\. m\./);
  assert.match(motivoFueraDeHorario(bogota('18:00'))!, /terminó a las 5:30 p\. m\./);
  assert.equal(horaTexto('12:05'), '12:05 p. m.');
  assert.equal(horaTexto('00:15'), '12:15 a. m.');
});
