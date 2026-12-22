// Resumen del día: lee Firestore, arma los números (dailySummary.logic.js),
// los guarda en `bot-base_daily_summaries/{fecha}` y los escribe en el log como
// una línea `[resumen-dia] {...}`, para poder revisarlos desde los logs de Railway
// sin entrar al panel.
import admin from 'firebase-admin';
import { getDb } from './firebase.service.js';
import { armarResumen, rangoDelDia, fechaDeAyer, msHastaProxima } from './dailySummary.logic.js';

const CONVERSATIONS = 'bot-base_conversations';
const USAGE_LOGS = 'bot-base_usage_logs';
const SUMMARIES = 'bot-base_daily_summaries';

export async function generarResumen(fecha, { now = new Date(), guardar = true } = {}) {
  const db = getDb();
  const { start, end } = rangoDelDia(fecha);
  const startTs = admin.firestore.Timestamp.fromDate(start);

  // Toda charla con mensajes del día tiene updatedAt >= inicio del día.
  // Las derivadas que siguen esperando se traen aparte, aunque no tengan actividad.
  const [convSnap, escaladasSnap, usageSnap] = await Promise.all([
    db.collection(CONVERSATIONS).where('updatedAt', '>=', startTs).get(),
    db.collection(CONVERSATIONS).where('status', '==', 'escalated').get(),
    db.collection(USAGE_LOGS).where('createdAt', '>=', start).where('createdAt', '<=', end).get(),
  ]);

  const porId = new Map();
  for (const d of [...convSnap.docs, ...escaladasSnap.docs]) porId.set(d.id, d.data());

  const resumen = armarResumen({
    fecha,
    conversations: [...porId.values()],
    usageLogs: usageSnap.docs.map((d) => d.data()),
    now,
  });

  if (guardar) {
    await db.collection(SUMMARIES).doc(fecha).set({ ...resumen, generadoEn: new Date() });
  }
  console.log(`[resumen-dia] ${JSON.stringify(resumen)}`);
  return resumen;
}

// Todos los días a las 00:10 (Argentina) arma el resumen del día anterior.
// Se apaga con RESUMEN_DIA_DESACTIVADO=1.
export function programarResumenDiario() {
  if (process.env.RESUMEN_DIA_DESACTIVADO === '1') return;
  const correr = async () => {
    try {
      await generarResumen(fechaDeAyer());
    } catch (err) {
      console.error('[resumen-dia] Error generando el resumen:', err.message);
    }
    setTimeout(correr, msHastaProxima(0, 10));
  };
  setTimeout(correr, msHastaProxima(0, 10));
}
