/**
 * MetaversoModule — "Metaverso D'Peñas" (Avance 5: AR, VR y Metaverso).
 *
 * Gemelo digital 3D del salón de la cevichería donde clientes y personal
 * entran como avatares para:
 *  1. Recorrer virtualmente el local (Sala principal, Ventanal, Terraza al mar).
 *  2. Ver la disponibilidad REAL de las mesas (misma API FastAPI + Supabase).
 *  3. Reservar una mesa desde el mundo virtual (se guarda en la base de datos).
 *  4. Explorar la carta digital y los platillos en exhibición 3D.
 *  5. Capacitar al personal nuevo con un recorrido guiado por puntos de control.
 *  6. Entrar en modo VR (WebXR) con un visor compatible.
 *
 * Los visitantes virtuales (NPC) simulan la presencia multiusuario.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MetaverseScene, CHECKPOINTS, STATUS_COLORS, TABLE_LAYOUT, WORLD_BOUNDS, type SceneDish } from "./metaverseScene";
import { TABLES, TIME_SLOTS } from "../../data/tables";
import { MENU_ITEMS } from "../../data/menu";
import { useReservations } from "../../hooks/useReservations";
import { listDishes } from "../../services/managementApi";
import { todayISO, timeTo12h } from "../../utils/format";
import type { TableStatus } from "../../types/reservations";

type Mode = "explorar" | "capacitacion";

const AVATAR_COLORS = ["#0284c7", "#db2777", "#16a34a", "#f59e0b", "#7c3aed", "#0f172a"];

const STATUS_LABEL: Record<TableStatus, string> = {
  disponible: "Libre",
  reservada: "Reservada",
  ocupada: "Ocupada",
};

/** Franja horaria más cercana a la hora actual (o la primera del día). */
function currentSlot(): string {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const found = TIME_SLOTS.find((s) => {
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m >= mins;
  });
  return found ?? TIME_SLOTS[0];
}

interface FeedItem {
  id: number;
  text: string;
}

export default function MetaversoModule() {
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<MetaverseScene | null>(null);
  const feedId = useRef(0);

  const { getTableStatus, getReservationsByDate, createReservation } = useReservations();

  const [date, setDate] = useState(todayISO());
  const [time, setTime] = useState(currentSlot());
  const [mode, setMode] = useState<Mode>("explorar");
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [dishes, setDishes] = useState<SceneDish[]>(() =>
    MENU_ITEMS.map((m) => ({ name: m.name, price: m.price, emoji: m.emoji }))
  );
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [selectedDish, setSelectedDish] = useState<number | null>(null);
  const [nearby, setNearby] = useState<string | null>(null);
  const [zone, setZone] = useState("Sala principal");
  const [pos, setPos] = useState({ x: 0, z: 9, yaw: Math.PI });
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [visited, setVisited] = useState<string[]>([]);
  const [showHelp, setShowHelp] = useState(true);
  const [webglError, setWebglError] = useState(false);

  // Formulario de reserva virtual
  const [form, setForm] = useState({ name: "", phone: "", guests: 2 });
  const [formMsg, setFormMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const pushEvent = useCallback((text: string) => {
    feedId.current += 1;
    const id = feedId.current;
    setFeed((prev) => (prev[0]?.text === text ? prev : [{ id, text }, ...prev].slice(0, 6)));
  }, []);

  // Estados de mesa calculados con los datos reales de reservas
  const statuses = useMemo(() => {
    const map: Record<string, TableStatus> = {};
    for (const t of TABLES) map[t.id] = getTableStatus(t.id, date, time);
    return map;
  }, [getTableStatus, date, time]);

  const freeCount = Object.values(statuses).filter((s) => s === "disponible").length;

  // Inicializar la escena 3D una sola vez
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let scene: MetaverseScene;
    try {
      scene = new MetaverseScene(el, TABLES, dishes, avatarColor, {
        onSelectTable: (id) => {
          setSelectedDish(null);
          setSelectedTable(id);
          setFormMsg(null);
        },
        onSelectDish: (i) => {
          setSelectedTable(null);
          setSelectedDish(i);
        },
        onNearby: setNearby,
        onCheckpoint: (id) => {
          setVisited((prev) => (prev.includes(id) ? prev : [...prev, id]));
          const cp = CHECKPOINTS.find((c) => c.id === id);
          pushEvent(`🎯 Punto de capacitación completado: ${cp?.label}`);
        },
        onZone: (z) => {
          setZone(z);
          pushEvent(`📍 Entraste a: ${z}`);
        },
        onPosition: (x, z, yaw) => setPos({ x, z, yaw }),
        onEvent: pushEvent,
      });
    } catch (err) {
      console.error(err);
      setWebglError(true);
      return;
    }
    sceneRef.current = scene;
    pushEvent("🌐 Te uniste al Metaverso D'Peñas. ¡Bienvenido!");
    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
    // La escena se crea una sola vez; los cambios se envían por métodos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cargar la carta real desde el backend (fallback: carta local)
  useEffect(() => {
    listDishes()
      .then((data) => {
        const live = data
          .filter((d) => d.available !== false)
          .map((d) => ({ name: d.name, price: Number(d.price) || 0, emoji: d.emoji || "🍽️" }));
        if (live.length) setDishes(live);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => sceneRef.current?.setDishes(dishes), [dishes]);
  useEffect(() => sceneRef.current?.setTableStatuses(statuses), [statuses]);
  useEffect(() => sceneRef.current?.setAvatarColor(avatarColor), [avatarColor]);
  useEffect(() => {
    sceneRef.current?.setTour(mode === "capacitacion");
    setVisited([]);
    if (mode === "capacitacion") pushEvent("🎓 Modo capacitación: visita los 5 puntos morados del salón.");
  }, [mode, pushEvent]);

  const table = selectedTable ? TABLES.find((t) => t.id === selectedTable) ?? null : null;
  const tableStatus = table ? statuses[table.id] : null;
  const tableReservations = table
    ? getReservationsByDate(date).filter((r) => r.tableId === table.id)
    : [];
  const dish = selectedDish !== null ? dishes[selectedDish] : null;

  const handleReserve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!table) return;
    if (!form.name.trim() || !form.phone.trim()) {
      setFormMsg({ ok: false, text: "Completa nombre y celular." });
      return;
    }
    setSaving(true);
    const res = await createReservation({
      customerName: form.name,
      phone: form.phone,
      date,
      time,
      guests: form.guests,
      tableId: table.id,
      notes: "Reserva realizada desde el Metaverso D'Peñas",
    });
    setSaving(false);
    if (res.ok) {
      setFormMsg({ ok: true, text: `Reserva ${res.reservation?.code} confirmada para las ${timeTo12h(time)}.` });
      pushEvent(`✅ ${form.name} reservó la Mesa ${table.number} desde el metaverso.`);
      setForm({ name: "", phone: "", guests: 2 });
    } else {
      setFormMsg({ ok: false, text: res.error ?? "No se pudo reservar." });
    }
  };

  const toggleFullscreen = () => {
    const el = wrapperRef.current;
    if (!el) return;
    if (document.fullscreenElement) document.exitFullscreen();
    else el.requestFullscreen?.();
  };

  // Conversión de coordenadas del mundo al minimapa (SVG 200x130)
  const mapW = 200;
  const mapH = 130;
  const toMap = (x: number, z: number) => ({
    x: ((x - (WORLD_BOUNDS.minX - 0.6)) / (WORLD_BOUNDS.maxX - WORLD_BOUNDS.minX + 1.2)) * mapW,
    y: ((z - (WORLD_BOUNDS.minZ - 0.6)) / (WORLD_BOUNDS.maxZ - WORLD_BOUNDS.minZ + 1.2)) * mapH,
  });
  const me = toMap(pos.x, pos.z);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <header className="flex flex-wrap items-end justify-between gap-4 mb-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-600">AR · VR · Metaverso</p>
          <h1 className="text-2xl font-bold text-slate-800">🌐 Metaverso D'Peñas</h1>
          <p className="text-sm text-slate-500 max-w-2xl">
            Recorre el gemelo digital del local, consulta mesas con datos reales y reserva sin salir del mundo virtual.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex bg-slate-100 rounded-xl p-1" role="group" aria-label="Modo del metaverso">
            {(["explorar", "capacitacion"] as Mode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
                  mode === m ? "bg-white shadow-sm text-violet-700" : "text-slate-600 hover:text-slate-800"
                }`}
              >
                {m === "explorar" ? "🧭 Explorar / Reservar" : "🎓 Capacitación"}
              </button>
            ))}
          </div>
          <label className="text-sm text-slate-600 flex items-center gap-1">
            <span className="sr-only">Fecha</span>
            <input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm bg-white" />
          </label>
          <label className="text-sm text-slate-600">
            <span className="sr-only">Hora</span>
            <select value={time} onChange={(e) => setTime(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm bg-white">
              {TIME_SLOTS.map((s) => (
                <option key={s} value={s}>
                  {timeTo12h(s)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      <div ref={wrapperRef} className="relative rounded-2xl overflow-hidden border border-slate-200 shadow-xl bg-sky-100" style={{ height: "min(72vh, 680px)", minHeight: 460 }}>
        <div ref={containerRef} className="absolute inset-0" />

        {webglError && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 text-white p-6 text-center">
            Tu navegador no soporta WebGL. Prueba con Chrome, Edge o Firefox actualizados.
          </div>
        )}

        {/* Barra superior del HUD */}
        <div className="absolute top-3 left-3 flex flex-wrap gap-2 pointer-events-none">
          <span className="px-3 py-1.5 rounded-full bg-slate-900/75 text-white text-xs font-medium backdrop-blur">📍 {zone}</span>
          <span className="px-3 py-1.5 rounded-full bg-emerald-600/90 text-white text-xs font-medium">
            🟢 {freeCount}/{TABLES.length} mesas libres · {timeTo12h(time)}
          </span>
          <span className="px-3 py-1.5 rounded-full bg-violet-600/90 text-white text-xs font-medium">👥 5 visitantes en línea</span>
        </div>

        {/* Minimapa */}
        <div className="absolute top-3 right-3 bg-white/90 backdrop-blur rounded-xl p-2 shadow-md">
          <p className="text-[10px] font-semibold text-slate-500 mb-1">MINIMAPA · clic para ir</p>
          <svg width={mapW} height={mapH} className="block rounded-md bg-slate-100" role="img" aria-label="Minimapa del salón virtual">
            {(() => {
              const terr = toMap(10, WORLD_BOUNDS.minZ - 0.6);
              return <rect x={terr.x} y={0} width={mapW - terr.x} height={mapH} fill="#e7cfa9" />;
            })()}
            {TABLES.map((t) => {
              const p = TABLE_LAYOUT[t.id];
              const m = toMap(p.x, p.z);
              return (
                <g key={t.id} className="cursor-pointer" onClick={() => sceneRef.current?.teleportToTable(t.id)}>
                  <circle cx={m.x} cy={m.y} r={t.capacity > 4 ? 7 : 5.5} fill={STATUS_COLORS[statuses[t.id]]} stroke="#fff" strokeWidth={1.5} />
                  <text x={m.x} y={m.y + 3} textAnchor="middle" fontSize={7} fontWeight={700} fill="#fff">
                    {t.number}
                  </text>
                </g>
              );
            })}
            {mode === "capacitacion" &&
              CHECKPOINTS.map((c) => {
                const m = toMap(c.x, c.z);
                return <circle key={c.id} cx={m.x} cy={m.y} r={4} fill="none" stroke={visited.includes(c.id) ? "#22c55e" : "#a855f7"} strokeWidth={2} />;
              })}
            <g transform={`translate(${me.x} ${me.y}) rotate(${(-pos.yaw * 180) / Math.PI + 180})`}>
              <polygon points="0,-6 4,4 -4,4" fill="#0284c7" stroke="#fff" strokeWidth={1} />
            </g>
          </svg>
          <div className="flex gap-2 mt-1 text-[10px] text-slate-600">
            <span><span style={{ color: STATUS_COLORS.disponible }}>●</span> Libre</span>
            <span><span style={{ color: STATUS_COLORS.reservada }}>●</span> Reservada</span>
            <span><span style={{ color: STATUS_COLORS.ocupada }}>●</span> Ocupada</span>
          </div>
        </div>

        {/* Ayuda de controles */}
        {showHelp && (
          <div className="absolute bottom-3 left-3 max-w-xs bg-slate-900/80 text-white text-xs rounded-xl p-3 backdrop-blur">
            <div className="flex justify-between items-center mb-1">
              <p className="font-semibold">🎮 Controles</p>
              <button type="button" onClick={() => setShowHelp(false)} className="text-slate-300 hover:text-white" aria-label="Ocultar ayuda">✕</button>
            </div>
            <ul className="space-y-0.5 text-slate-200">
              <li><b>W A S D</b> / flechas: caminar · <b>Shift</b>: correr</li>
              <li><b>Clic en el piso</b>: caminar hasta ahí</li>
              <li><b>Arrastrar</b>: girar cámara · <b>Rueda</b>: zoom</li>
              <li><b>Clic en mesa/platillo</b> o tecla <b>E</b> cerca: interactuar</li>
              <li><b>Enter VR</b>: modo realidad virtual (visor WebXR)</li>
            </ul>
            <div className="flex items-center gap-1.5 mt-2">
              <span>Avatar:</span>
              {AVATAR_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setAvatarColor(c)} aria-label={`Color de avatar ${c}`} className={`w-4 h-4 rounded-full border-2 ${avatarColor === c ? "border-white" : "border-transparent"}`} style={{ background: c }} />
              ))}
            </div>
          </div>
        )}
        {!showHelp && (
          <button type="button" onClick={() => setShowHelp(true)} className="absolute bottom-3 left-3 bg-slate-900/80 text-white text-xs rounded-lg px-3 py-2">🎮 Controles</button>
        )}

        {/* Indicador de proximidad */}
        {nearby && !selectedTable && selectedDish === null && (
          <div className="absolute bottom-20 left-1/2 -translate-x-1/2 bg-white/95 rounded-full px-4 py-2 text-sm shadow-lg text-slate-700 pointer-events-none">
            Pulsa <kbd className="px-1.5 py-0.5 bg-slate-200 rounded font-bold">E</kbd> para interactuar con <b>{nearby}</b>
          </div>
        )}

        {/* Feed de eventos */}
        <div className="absolute bottom-16 right-3 w-72 space-y-1 pointer-events-none hidden md:block">
          {feed.map((f) => (
            <div key={f.id} className="bg-white/85 backdrop-blur rounded-lg px-3 py-1.5 text-xs text-slate-700 shadow-sm animate-[fade-in_0.3s_ease-out]">
              {f.text}
            </div>
          ))}
        </div>

        <button type="button" onClick={toggleFullscreen} className="absolute top-[200px] right-3 bg-white/90 hover:bg-white rounded-lg px-3 py-1.5 text-xs font-medium shadow">
          ⛶ Pantalla completa
        </button>

        {/* Progreso de capacitación */}
        {mode === "capacitacion" && (
          <div className="absolute top-14 left-3 w-64 bg-white/95 rounded-xl p-3 shadow-lg">
            <p className="text-sm font-semibold text-violet-700 mb-1">🎓 Recorrido de inducción</p>
            <p className="text-xs text-slate-500 mb-2">Camina hasta cada punto morado. {visited.length}/{CHECKPOINTS.length}</p>
            <div className="h-1.5 bg-slate-200 rounded-full mb-2 overflow-hidden">
              <div className="h-full bg-violet-500 transition-all" style={{ width: `${(visited.length / CHECKPOINTS.length) * 100}%` }} />
            </div>
            <ol className="space-y-0.5 text-xs">
              {CHECKPOINTS.map((c, i) => (
                <li key={c.id} className={visited.includes(c.id) ? "text-emerald-600 line-through" : "text-slate-700"}>
                  {visited.includes(c.id) ? "✅" : `${i + 1}.`} {c.label}
                </li>
              ))}
            </ol>
            {visited.length === CHECKPOINTS.length && (
              <p className="mt-2 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded p-2">🏅 ¡Inducción completada! El empleado conoce la distribución del local.</p>
            )}
          </div>
        )}

        {/* Panel de mesa */}
        {table && tableStatus && (
          <aside className="absolute top-3 right-3 bottom-3 w-80 max-w-[calc(100%-1.5rem)] bg-white rounded-2xl shadow-2xl p-4 overflow-y-auto z-10" aria-label={`Mesa ${table.number}`}>
            <div className="flex justify-between items-start">
              <div>
                <p className="text-xs text-slate-500">{table.area}</p>
                <h2 className="text-xl font-bold text-slate-800">Mesa {table.number}</h2>
              </div>
              <button type="button" onClick={() => setSelectedTable(null)} className="text-slate-400 hover:text-slate-700 text-lg" aria-label="Cerrar">✕</button>
            </div>
            <div className="flex gap-2 my-3">
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold text-white" style={{ background: STATUS_COLORS[tableStatus] }}>
                {STATUS_LABEL[tableStatus]}
              </span>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">🪑 {table.capacity} personas</span>
            </div>
            <p className="text-xs text-slate-500 mb-1">Reservas del día en esta mesa:</p>
            {tableReservations.length === 0 ? (
              <p className="text-sm text-slate-400 mb-3">Sin reservas registradas.</p>
            ) : (
              <ul className="mb-3 space-y-1">
                {tableReservations.map((r) => (
                  <li key={r.id} className="text-sm bg-amber-50 text-amber-800 rounded-lg px-2 py-1">
                    🕐 {timeTo12h(r.time)} · {r.guests} pers. · {r.code}
                  </li>
                ))}
              </ul>
            )}

            {tableStatus === "disponible" ? (
              <form onSubmit={handleReserve} className="space-y-2 border-t pt-3">
                <p className="text-sm font-semibold text-slate-700">Reservar desde el metaverso · {timeTo12h(time)}</p>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nombre del cliente" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Celular" inputMode="tel" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                <label className="flex items-center justify-between text-sm text-slate-600">
                  Comensales
                  <input type="number" min={1} max={table.capacity} value={form.guests} onChange={(e) => setForm({ ...form, guests: Number(e.target.value) })} className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-sm" />
                </label>
                <button type="submit" disabled={saving} className="w-full rounded-lg bg-violet-600 hover:bg-violet-700 text-white py-2 text-sm font-semibold disabled:opacity-60">
                  {saving ? "Guardando en Supabase…" : "Confirmar reserva"}
                </button>
              </form>
            ) : (
              <p className="text-sm text-slate-600 bg-slate-50 rounded-lg p-3 border-t">
                Esta mesa no está disponible a las {timeTo12h(time)}. Cambia la hora en la parte superior o busca otra mesa verde.
              </p>
            )}
            {formMsg && (
              <p className={`mt-2 text-sm rounded-lg p-2 ${formMsg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`} role="status">
                {formMsg.text}
              </p>
            )}
          </aside>
        )}

        {/* Panel de platillo */}
        {dish && (
          <aside className="absolute top-3 right-3 w-72 bg-white rounded-2xl shadow-2xl p-4 z-10">
            <div className="flex justify-between">
              <span className="text-5xl" aria-hidden="true">{dish.emoji}</span>
              <button type="button" onClick={() => setSelectedDish(null)} className="text-slate-400 hover:text-slate-700 text-lg" aria-label="Cerrar">✕</button>
            </div>
            <h2 className="text-lg font-bold text-slate-800 mt-2">{dish.name}</h2>
            <p className="text-2xl font-extrabold text-violet-700">S/ {dish.price.toFixed(2)}</p>
            <p className="text-xs text-slate-500 mt-2">
              {MENU_ITEMS.find((m) => m.name === dish.name)?.description ?? "Platillo de la carta de D'Peñas, preparado con insumos frescos de Talara."}
            </p>
            <p className="text-xs text-slate-400 mt-3">Pregúntale al Asistente IA (chat) por recomendaciones de este platillo.</p>
          </aside>
        )}
      </div>

      <section className="grid md:grid-cols-3 gap-4 mt-6">
        {[
          { t: "Gemelo digital", d: "El salón virtual replica las 15 mesas y zonas reales. Sus colores salen de la misma base de datos Supabase que usa el panel." },
          { t: "Reserva inmersiva", d: "El cliente recorre el local, elige su mesa favorita (por ejemplo, junto al mar) y reserva; la reserva aparece al instante en el módulo Reservas." },
          { t: "Capacitación del personal", d: "Los mozos nuevos aprenden la distribución del local y los puntos clave (recepción, carta, terraza) antes de su primer turno." },
        ].map((c) => (
          <div key={c.t} className="bg-white/70 rounded-xl border border-slate-200 p-4">
            <h3 className="font-semibold text-slate-800 text-sm mb-1">{c.t}</h3>
            <p className="text-xs text-slate-500 leading-relaxed">{c.d}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
