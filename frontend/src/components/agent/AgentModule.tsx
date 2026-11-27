/**
 * AgentModule — Agente D'Peñas (IA) y Automatizaciones RPA (n8n).
 *
 * Pestaña "Recomendador": el cliente o el mozo describe lo que busca y el agente
 *   recomienda platillos con sus razones y arma un pedido para todo el grupo.
 * Pestaña "Automatizaciones" (admin): flujos programados en n8n, su última
 *   ejecución, la bitácora y un botón para ejecutarlos manualmente en la demo.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  listAutomationRuns,
  listAutomationTasks,
  recommendDishes,
  runAutomationTask,
} from "../../services/managementApi";
import type {
  AgentPreference,
  AgentRecommendation,
  AutomationRun,
  AutomationTask,
} from "../../types/agent";
import type { AuthUser } from "../../types/management";

const PREFS: { id: AgentPreference; label: string }[] = [
  { id: "picante", label: "🌶️ Picante" },
  { id: "frio", label: "🧊 Fresco" },
  { id: "caliente", label: "🍲 Caliente" },
  { id: "frito", label: "🍤 Frito" },
  { id: "ligero", label: "🥗 Ligero" },
  { id: "compartir", label: "👨‍👩‍👧 Para compartir" },
  { id: "contundente", label: "💪 Contundente" },
  { id: "sin_mariscos", label: "🚫🦐 Sin mariscos" },
  { id: "solo_pescado", label: "🐟 Solo pescado" },
];

const PREF_LABEL = Object.fromEntries(PREFS.map((p) => [p.id, p.label]));

const EXAMPLES = [
  "Somos 4, algo para compartir que pique",
  "Mi esposa es alérgica a los mariscos, algo calientito",
  "Algo fresco y ligero, máximo 30 soles por persona",
];

const FLOW_STEPS = [
  { icon: "⏰", title: "n8n Schedule", text: "Dispara el flujo según la programación" },
  { icon: "🔐", title: "HTTP + clave", text: "POST a FastAPI con X-Automation-Key" },
  { icon: "🤖", title: "Regla / Agente", text: "No-show, recomendación o cierre" },
  { icon: "🗄️", title: "Supabase", text: "Actualiza reservas y lee ventas" },
  { icon: "📣", title: "Panel / Telegram", text: "Bitácora y aviso al personal" },
];

const TASK_ICON: Record<string, string> = { no_show: "⏱️", recomendacion: "🤖", cierre_diario: "📊" };

function formatTime(iso: string) {
  return new Date(iso).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "medium" });
}

// ------------------------------------------------------------
// Recomendador
// ------------------------------------------------------------

function Recommender() {
  const [message, setMessage] = useState("");
  const [guests, setGuests] = useState(2);
  const [budget, setBudget] = useState<string>("");
  const [prefs, setPrefs] = useState<AgentPreference[]>([]);
  const [result, setResult] = useState<AgentRecommendation | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (id: AgentPreference) =>
    setPrefs((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));

  const submit = async (e?: FormEvent, text = message) => {
    e?.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const data = await recommendDishes({
        mensaje: text.trim() || undefined,
        comensales: guests,
        presupuesto_por_persona: budget ? Number(budget) : undefined,
        preferencias: prefs,
      });
      setResult(data);
      // Refleja en el formulario lo que el agente entendió del texto
      setGuests(data.interpretacion.comensales);
      if (data.interpretacion.presupuesto_por_persona) setBudget(String(data.interpretacion.presupuesto_por_persona));
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar al agente.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid lg:grid-cols-5 gap-6">
      <form onSubmit={submit} className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
        <div>
          <label htmlFor="agent-msg" className="text-sm font-semibold text-slate-700">¿Qué se te antoja?</label>
          <textarea
            id="agent-msg"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            placeholder="Ej.: Somos 4, algo para compartir que pique, sin mariscos"
            className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
          />
          <div className="flex flex-wrap gap-1.5 mt-2">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setMessage(ex);
                  void submit(undefined, ex);
                }}
                className="text-xs px-2.5 py-1 rounded-full bg-sky-50 text-sky-700 hover:bg-sky-100"
              >
                {ex}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm text-slate-600">
            Comensales
            <input type="number" min={1} max={20} value={guests} onChange={(e) => setGuests(Math.max(1, Number(e.target.value)))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
          <label className="text-sm text-slate-600">
            Presupuesto por persona (S/)
            <input type="number" min={1} step="1" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Opcional" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          </label>
        </div>

        <fieldset>
          <legend className="text-sm text-slate-600 mb-1.5">Preferencias</legend>
          <div className="flex flex-wrap gap-1.5">
            {PREFS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={prefs.includes(p.id)}
                onClick={() => toggle(p.id)}
                className={`text-xs px-2.5 py-1.5 rounded-full border transition ${
                  prefs.includes(p.id) ? "bg-sky-600 text-white border-sky-600" : "bg-white text-slate-600 border-slate-200 hover:border-sky-300"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </fieldset>

        <button type="submit" disabled={loading} className="w-full rounded-xl bg-gradient-to-r from-sky-600 to-cyan-600 text-white py-2.5 text-sm font-semibold shadow hover:shadow-md disabled:opacity-60">
          {loading ? "El agente está pensando…" : "🤖 Recomendar"}
        </button>
        {error && <p className="text-sm text-rose-700 bg-rose-50 rounded-lg p-2" role="alert">{error}</p>}
      </form>

      <section className="lg:col-span-3 space-y-4" aria-live="polite">
        {!result && !loading && (
          <div className="h-full min-h-64 rounded-2xl border-2 border-dashed border-slate-200 flex flex-col items-center justify-center text-center p-8 text-slate-400">
            <span className="text-5xl mb-3" aria-hidden="true">🤖</span>
            <p className="font-medium text-slate-500">Cuéntale al agente qué buscas</p>
            <p className="text-sm">Analiza la carta y las ventas reales para recomendarte lo mejor.</p>
          </div>
        )}

        {result && (
          <>
            <div className="bg-gradient-to-br from-sky-600 to-cyan-600 text-white rounded-2xl p-5 shadow">
              <p className="text-xs uppercase tracking-wider text-sky-100 mb-1">Agente D'Peñas</p>
              <p className="text-base leading-relaxed">{result.mensaje}</p>
              <div className="flex flex-wrap gap-1.5 mt-3 text-xs">
                <span className="px-2 py-0.5 rounded-full bg-white/20">👥 {result.interpretacion.comensales}</span>
                {result.interpretacion.presupuesto_por_persona && (
                  <span className="px-2 py-0.5 rounded-full bg-white/20">💰 S/ {result.interpretacion.presupuesto_por_persona} c/u</span>
                )}
                {result.interpretacion.preferencias.map((p) => (
                  <span key={p} className="px-2 py-0.5 rounded-full bg-white/20">{PREF_LABEL[p] ?? p}</span>
                ))}
                <span className="px-2 py-0.5 rounded-full bg-white/30 font-semibold">
                  Interpretado con {result.interpretacion.fuente === "gemini" ? "Gemini (IA)" : result.interpretacion.fuente === "reglas" ? "reglas (respaldo)" : "el formulario"}
                </span>
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              {result.recomendaciones.map((r, i) => (
                <article key={r.id} className={`bg-white rounded-2xl border p-4 shadow-sm ${i === 0 ? "border-sky-300 ring-2 ring-sky-100" : "border-slate-200"}`}>
                  <div className="flex items-start justify-between">
                    <span className="text-3xl" aria-hidden="true">{r.emoji}</span>
                    {i === 0 && <span className="text-[10px] font-bold uppercase bg-sky-100 text-sky-700 rounded-full px-2 py-0.5">Top</span>}
                  </div>
                  <h3 className="font-semibold text-slate-800 mt-2">{r.nombre}</h3>
                  <p className="text-sky-700 font-bold">S/ {r.precio.toFixed(2)}</p>
                  <ul className="mt-2 space-y-1">
                    {r.razones.map((why) => (
                      <li key={why} className="text-xs text-slate-500">✓ {why}</li>
                    ))}
                  </ul>
                </article>
              ))}
              {result.recomendaciones.length === 0 && (
                <p className="sm:col-span-3 text-sm text-slate-500 bg-slate-50 rounded-xl p-4">Ningún platillo cumple todas las condiciones.</p>
              )}
            </div>

            {result.pedido_sugerido.items.length > 0 && (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                <h3 className="font-semibold text-slate-800 mb-3">🧾 Pedido sugerido para el grupo</h3>
                <table className="w-full text-sm">
                  <tbody>
                    {result.pedido_sugerido.items.map((it) => (
                      <tr key={it.id} className="border-b border-slate-100 last:border-0">
                        <td className="py-1.5">{it.emoji} {it.nombre}</td>
                        <td className="py-1.5 text-center text-slate-500">× {it.cantidad}</td>
                        <td className="py-1.5 text-right">S/ {it.subtotal.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="flex justify-between mt-3 pt-3 border-t border-slate-200 text-sm">
                  <span className="text-slate-500">Por persona: <b className="text-slate-700">S/ {result.pedido_sugerido.por_persona.toFixed(2)}</b></span>
                  <span className="font-bold text-slate-800">Total S/ {result.pedido_sugerido.total.toFixed(2)}</span>
                </div>
                {result.descartados > 0 && (
                  <p className="text-xs text-slate-400 mt-2">{result.descartados} platillo(s) descartados por tus restricciones o presupuesto.</p>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------
// Automatizaciones RPA
// ------------------------------------------------------------

function Automations() {
  const [tasks, setTasks] = useState<AutomationTask[]>([]);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([listAutomationTasks(), listAutomationRuns()]);
      setTasks(t);
      setRuns(r);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar la automatización.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 15000); // refresco cada 15 s
    return () => window.clearInterval(id);
  }, [refresh]);

  const run = async (taskId: string) => {
    setRunning(taskId);
    try {
      await runAutomationTask(taskId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "La tarea falló.");
    } finally {
      setRunning(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Flujo */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
        <h3 className="font-semibold text-slate-800 mb-3">Flujo automatizado con n8n</h3>
        <ol className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          {FLOW_STEPS.map((s, i) => (
            <li key={s.title} className="relative bg-slate-50 rounded-xl p-3 text-center">
              <span className="text-2xl" aria-hidden="true">{s.icon}</span>
              <p className="text-sm font-semibold text-slate-700 mt-1">{i + 1}. {s.title}</p>
              <p className="text-xs text-slate-500">{s.text}</p>
            </li>
          ))}
        </ol>
      </div>

      {error && <p className="text-sm text-rose-700 bg-rose-50 rounded-lg p-3" role="alert">{error}</p>}

      {/* Tareas */}
      <div className="grid md:grid-cols-3 gap-4">
        {tasks.map((t) => (
          <article key={t.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-xl bg-amber-100 flex items-center justify-center text-xl" aria-hidden="true">{TASK_ICON[t.id] ?? "⚙️"}</span>
              <div>
                <h3 className="font-semibold text-slate-800 leading-tight">{t.nombre}</h3>
                <p className="text-xs text-amber-700 font-medium">{t.programacion}</p>
              </div>
            </div>
            <p className="text-sm text-slate-500 mt-3 flex-1">{t.descripcion}</p>
            <div className="mt-3 text-xs rounded-lg bg-slate-50 p-2 text-slate-600 min-h-12">
              {t.ultima_ejecucion ? (
                <>
                  <span className={t.ultima_ejecucion.ok ? "text-emerald-600" : "text-rose-600"}>●</span>{" "}
                  {formatTime(t.ultima_ejecucion.fecha)} · {t.ultima_ejecucion.origen}
                  <br />
                  {t.ultima_ejecucion.resumen}
                </>
              ) : (
                "Aún no se ha ejecutado."
              )}
            </div>
            <button
              type="button"
              onClick={() => void run(t.id)}
              disabled={running !== null}
              className="mt-3 rounded-xl border border-sky-200 text-sky-700 hover:bg-sky-50 py-2 text-sm font-medium disabled:opacity-60"
            >
              {running === t.id ? "Ejecutando…" : "▶ Ejecutar ahora"}
            </button>
          </article>
        ))}
      </div>

      {/* Bitácora */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800">Bitácora de ejecuciones</h3>
          <button type="button" onClick={() => void refresh()} className="text-xs text-sky-700 hover:underline">Actualizar</button>
        </div>
        {runs.length === 0 ? (
          <p className="px-5 py-6 text-sm text-slate-400">Sin ejecuciones todavía. Activa los flujos en n8n o usa “Ejecutar ahora”.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-xs uppercase">
              <tr>
                <th className="text-left px-5 py-2">Fecha</th>
                <th className="text-left px-3 py-2">Tarea</th>
                <th className="text-left px-3 py-2">Origen</th>
                <th className="text-left px-3 py-2">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r, i) => (
                <tr key={`${r.fecha}-${i}`} className="border-t border-slate-100">
                  <td className="px-5 py-2 whitespace-nowrap text-slate-500">{formatTime(r.fecha)}</td>
                  <td className="px-3 py-2">{TASK_ICON[r.tarea]} {r.nombre}</td>
                  <td className="px-3 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${r.origen === "n8n" ? "bg-violet-100 text-violet-700" : "bg-slate-100 text-slate-600"}`}>{r.origen}</span>
                  </td>
                  <td className={`px-3 py-2 ${r.ok ? "text-slate-700" : "text-rose-700"}`}>{r.resumen}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------
// Módulo
// ------------------------------------------------------------

export default function AgentModule({ user }: { user: AuthUser }) {
  const [tab, setTab] = useState<"recomendador" | "rpa">("recomendador");
  const isAdmin = user.role === "admin";

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
      <header className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-600">IA · RPA · No-Code</p>
          <h1 className="text-2xl font-bold text-slate-800">🤖 Agente D'Peñas</h1>
          <p className="text-sm text-slate-500 max-w-2xl">
            Recomienda platillos con datos reales de la carta y las ventas, y ejecuta las tareas repetitivas del local con n8n.
          </p>
        </div>
        {isAdmin && (
          <div className="flex bg-slate-100 rounded-xl p-1" role="tablist" aria-label="Secciones del agente">
            {[
              { id: "recomendador" as const, label: "🍽️ Recomendador" },
              { id: "rpa" as const, label: "⚙️ Automatizaciones" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium ${tab === t.id ? "bg-white shadow-sm text-sky-700" : "text-slate-600"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </header>
      {tab === "rpa" && isAdmin ? <Automations /> : <Recommender />}
    </div>
  );
}
