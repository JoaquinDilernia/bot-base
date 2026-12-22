import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armarResumen, rangoDelDia, fechaAr, fechaDeAyer, msHastaProxima, motivoCorto } from './dailySummary.logic.js';

// 11/12 a las 15:00 en Argentina = 18:00 UTC
const NOW = new Date('2026-12-11T18:00:00Z');
const ar = (hhmm, dia = '2026-12-11') => new Date(`${dia}T${hhmm}:00-03:00`);

test('el día se arma en horario de Argentina', () => {
  const { start, end } = rangoDelDia('2026-12-11');
  assert.equal(start.toISOString(), '2026-12-11T03:00:00.000Z');
  assert.equal(end.toISOString(), '2026-12-12T02:59:59.999Z');
  // 23:30 en Argentina del 11 ya es 12 en UTC, pero sigue siendo el 11
  assert.equal(fechaAr(ar('23:30')), '2026-12-11');
  assert.equal(fechaDeAyer(NOW), '2026-12-10');
});

test('calcula cuánto falta para la próxima hora argentina', () => {
  // 15:00 → 00:10 del día siguiente = 9 h 10 min
  assert.equal(msHastaProxima(0, 10, NOW), (9 * 60 + 10) * 60000);
  // 15:00 → 16:00 del mismo día
  assert.equal(msHastaProxima(16, 0, NOW), 60 * 60000);
});

test('el motivo de un envío fallido queda corto y sin detalle', () => {
  assert.equal(motivoCorto('131047 — Re-engagement message — Message failed to send because more than 24 hours'), '131047 — Re-engagement message');
  assert.equal(motivoCorto('131026 — Undeliverable | 130472 — Experiment'), '131026 — Undeliverable');
  assert.equal(motivoCorto(''), 'sin motivo');
});

test('cuenta charlas, mensajes, derivadas, sin respuesta, fallidos e IA del día', () => {
  const conversations = [
    { // nueva por WhatsApp, el bot respondió
      channel: 'whatsapp', status: 'bot', createdAt: ar('09:00'),
      messages: [
        { role: 'user', timestamp: ar('09:00') },
        { role: 'assistant', timestamp: ar('09:01') },
      ],
    },
    { // vieja, derivada hoy, cliente esperando hace más de 30 min, un envío fallido
      channel: 'instagram', status: 'escalated', critical: true, createdAt: ar('10:00', '2026-12-01'),
      escalatedAt: ar('13:00'),
      messages: [
        { role: 'user', timestamp: ar('10:00', '2026-12-01') },
        { role: 'admin', timestamp: ar('12:00'), msgStatus: 'error', msgError: '131047 — Re-engagement message — detalle' },
        { role: 'user', timestamp: ar('14:00') },
      ],
    },
    { // archivada: no cuenta como sin respuesta ni crítica
      channel: 'whatsapp', status: 'bot_archived', critical: true, createdAt: ar('11:00'),
      messages: [{ role: 'user', timestamp: ar('11:00') }],
    },
    { // cliente escribió hace 10 min: todavía no cuenta como sin respuesta
      channel: 'whatsapp', status: 'bot', createdAt: ar('14:50'),
      messages: [{ role: 'user', timestamp: ar('14:50') }],
    },
    { // sin actividad hoy
      channel: 'whatsapp', status: 'resolved', createdAt: ar('10:00', '2026-12-05'),
      messages: [{ role: 'user', timestamp: ar('10:00', '2026-12-05') }],
    },
  ];
  const usageLogs = [
    { service: 'claude', costUSD: 0.012, createdAt: ar('09:01') },
    { service: 'claude', costUSD: 0.020, createdAt: ar('14:00') },
    { service: 'claude', costUSD: 5, createdAt: ar('10:00', '2026-12-10') }, // otro día
    { service: 'whisper', costUSD: 1, createdAt: ar('10:00') }, // otro servicio
  ];

  const r = armarResumen({ fecha: '2026-12-11', conversations, usageLogs, now: NOW });

  assert.deepEqual(r.charlas, { conActividad: 4, nuevas: 3, porCanal: { whatsapp: 3, instagram: 1 } });
  assert.deepEqual(r.mensajes, { deClientes: 4, delBot: 1, deAgentes: 1 });
  assert.deepEqual(r.derivadas, { delDia: 1, esperandoAhora: 1, esperaMaxMin: 120 });
  assert.equal(r.criticasAbiertas, 1);
  assert.equal(r.sinRespuesta, 1);
  assert.deepEqual(r.enviosFallidos, { total: 1, porMotivo: { '131047 — Re-engagement message': 1 } });
  assert.deepEqual(r.ia, { llamadas: 2, costoUSD: 0.03 });
});

test('el resumen no trae teléfonos, nombres ni textos', () => {
  const r = armarResumen({
    fecha: '2026-12-11',
    now: NOW,
    conversations: [{
      contactId: '5491100000000', contactName: 'Cliente Prueba', channel: 'whatsapp', status: 'bot',
      createdAt: ar('09:00'),
      messages: [{ role: 'user', content: 'hola quiero comprar', timestamp: ar('09:00') }],
    }],
  });
  const json = JSON.stringify(r);
  assert.ok(!json.includes('5491100000000'));
  assert.ok(!json.includes('Cliente Prueba'));
  assert.ok(!json.includes('hola quiero comprar'));
});

test('rechaza una fecha mal escrita', () => {
  assert.throws(() => rangoDelDia('11/12/2026'));
});
