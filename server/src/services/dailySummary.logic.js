// Resumen del día: reglas puras (sin Firestore), para poder testearlas.
//
// Arma los números de un día calendario en Argentina a partir de las
// conversaciones y los registros de uso de IA. Solo cuenta: no incluye
// teléfonos, nombres ni textos de los clientes, porque el resumen se escribe
// en los logs del servidor y en Firestore para revisarlo todos los días.

// Argentina: UTC-3 fijo (mismo criterio que stats.routes.js).
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

// Un cliente que escribió y no recibió respuesta en este tiempo cuenta como "sin respuesta".
export const SIN_RESPUESTA_MIN = 30;

export function toDate(val) {
  if (!val) return null;
  if (typeof val.toDate === 'function') return val.toDate();
  const d = val instanceof Date ? val : new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

// "YYYY-MM-DD" del día calendario en Argentina que contiene `date`.
export function fechaAr(date) {
  return new Date(date.getTime() - AR_OFFSET_MS).toISOString().slice(0, 10);
}

// Rango [inicio, fin] (instantes reales) del día calendario argentino `fecha`.
export function rangoDelDia(fecha) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha ?? '')) throw new Error('fecha inválida (YYYY-MM-DD)');
  const start = new Date(new Date(`${fecha}T00:00:00.000Z`).getTime() + AR_OFFSET_MS);
  const end = new Date(start.getTime() + 86400000 - 1);
  return { start, end };
}

// Fecha argentina del día anterior a `now`.
export function fechaDeAyer(now = new Date()) {
  return fechaAr(new Date(now.getTime() - 86400000));
}

// Milisegundos hasta la próxima `hh:mm` en Argentina, desde `now`.
export function msHastaProxima(hh, mm, now = new Date()) {
  const hoy = fechaAr(now);
  let next = new Date(rangoDelDia(hoy).start.getTime() + (hh * 60 + mm) * 60000);
  if (next <= now) next = new Date(next.getTime() + 86400000);
  return next.getTime() - now.getTime();
}

function enRango(val, startMs, endMs) {
  const d = toDate(val);
  return !!d && d.getTime() >= startMs && d.getTime() <= endMs;
}

// Agrupa el motivo de un envío fallido por su primera parte (código y título de Meta),
// sin el detalle, que puede traer datos del destinatario.
export function motivoCorto(msgError) {
  const s = String(msgError ?? '').trim();
  if (!s) return 'sin motivo';
  const primero = s.split('|')[0];
  const partes = primero.split(' — ').map((p) => p.trim()).filter(Boolean);
  return partes.slice(0, 2).join(' — ').slice(0, 120) || 'sin motivo';
}

const CERRADAS = new Set(['resolved', 'bot_archived']);

export function armarResumen({ fecha, conversations = [], usageLogs = [], now = new Date() }) {
  const { start, end } = rangoDelDia(fecha);
  const startMs = start.getTime();
  const endMs = end.getTime();
  const corte = Math.min(endMs, now.getTime()) - SIN_RESPUESTA_MIN * 60000;

  const r = {
    fecha,
    charlas: { conActividad: 0, nuevas: 0, porCanal: {} },
    mensajes: { deClientes: 0, delBot: 0, deAgentes: 0 },
    derivadas: { delDia: 0, esperandoAhora: 0, esperaMaxMin: null },
    criticasAbiertas: 0,
    sinRespuesta: 0,
    enviosFallidos: { total: 0, porMotivo: {} },
    ia: { llamadas: 0, costoUSD: 0 },
  };

  for (const c of conversations) {
    const msgs = Array.isArray(c.messages) ? c.messages : [];
    const delDia = msgs.filter((m) => enRango(m.timestamp, startMs, endMs));

    if (delDia.length) {
      r.charlas.conActividad += 1;
      const canal = c.channel ?? 'otro';
      r.charlas.porCanal[canal] = (r.charlas.porCanal[canal] ?? 0) + 1;
    }
    if (enRango(c.createdAt, startMs, endMs)) r.charlas.nuevas += 1;

    for (const m of delDia) {
      if (m.role === 'user') r.mensajes.deClientes += 1;
      else if (m.role === 'assistant') r.mensajes.delBot += 1;
      else if (m.role === 'admin') r.mensajes.deAgentes += 1;

      if (m.msgStatus === 'error') {
        r.enviosFallidos.total += 1;
        const motivo = motivoCorto(m.msgError);
        r.enviosFallidos.porMotivo[motivo] = (r.enviosFallidos.porMotivo[motivo] ?? 0) + 1;
      }
    }

    if (enRango(c.escalatedAt, startMs, endMs)) r.derivadas.delDia += 1;

    const abierta = !CERRADAS.has(c.status);
    if (c.status === 'escalated') {
      r.derivadas.esperandoAhora += 1;
      const desde = toDate(c.escalatedAt);
      if (desde) {
        const min = Math.round((now.getTime() - desde.getTime()) / 60000);
        r.derivadas.esperaMaxMin = Math.max(r.derivadas.esperaMaxMin ?? 0, min);
      }
    }
    if (abierta && c.critical) r.criticasAbiertas += 1;

    // Sin respuesta: el último mensaje del día es del cliente y quedó sin contestar más de SIN_RESPUESTA_MIN.
    const ultimo = delDia[delDia.length - 1];
    if (abierta && ultimo?.role === 'user') {
      const t = toDate(ultimo.timestamp);
      if (t && t.getTime() <= corte) r.sinRespuesta += 1;
    }
  }

  for (const u of usageLogs) {
    if (u.service && u.service !== 'claude') continue;
    if (!enRango(u.createdAt, startMs, endMs)) continue;
    r.ia.llamadas += 1;
    r.ia.costoUSD += Number(u.costUSD) || 0;
  }
  r.ia.costoUSD = Math.round(r.ia.costoUSD * 100) / 100;

  return r;
}
