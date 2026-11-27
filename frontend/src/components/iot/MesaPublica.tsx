/**
 * MesaPublica — Página pública IoT para clientes.
 * 
 * Esta página se muestra cuando un cliente escanea el QR de una mesa
 * con su celular. NO requiere login. Muestra:
 * - Información de la mesa
 * - Disponibilidad de horarios en tiempo real
 * - Formulario para hacer reserva directamente
 * 
 * Es la pieza clave del flujo IoT:
 * Mesa física → QR → Celular del cliente → Esta página → Reserva.
 */

import { useState, useEffect, useCallback } from "react";

// Si no hay VITE_API_URL, usamos rutas relativas ("") para que Vite
// haga proxy de /api al backend automáticamente en localhost, WiFi y túneles (datos móviles).
const API_BASE_URL = import.meta.env.VITE_API_URL || "";

interface MesaInfo {
  id: string;
  numero: number;
  capacidad: number;
  area: string;
}

interface Horario {
  hora: string;
  disponible: boolean;
}

interface Disponibilidad {
  mesa: MesaInfo;
  fecha: string;
  horarios: Horario[];
  restaurante: string;
  direccion: string;
  horario_atencion: string;
}

interface Platillo {
  nombre: string;
  descripcion: string | null;
  precio: number;
  emoji: string;
}

interface ReservaConfirmada {
  codigo: string;
  mesa_numero: number;
  mesa_area: string;
  nombre: string;
  fecha: string;
  hora: string;
  comensales: number;
  mensaje: string;
}

type Tab = "disponibilidad" | "reservar" | "carta";

export default function MesaPublica({ mesaId }: { mesaId: string }) {
  const [disponibilidad, setDisponibilidad] = useState<Disponibilidad | null>(null);
  const [platillos, setPlatillos] = useState<Platillo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>("disponibilidad");
  const [selectedDate, setSelectedDate] = useState(() => {
    return new Date().toISOString().split("T")[0];
  });

  // Formulario de reserva
  const [nombre, setNombre] = useState("");
  const [telefono, setTelefono] = useState("");
  const [comensales, setComensales] = useState(2);
  const [notas, setNotas] = useState("");
  const [selectedHora, setSelectedHora] = useState<string | null>(null);
  const [reservando, setReservando] = useState(false);
  const [reservaError, setReservaError] = useState<string | null>(null);
  const [reservaExitosa, setReservaExitosa] = useState<ReservaConfirmada | null>(null);

  const fetchDisponibilidad = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE_URL}/api/iot/mesa/${mesaId}/disponibilidad?fecha=${selectedDate}`);
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || "Error consultando disponibilidad");
      }
      const data = await res.json();
      setDisponibilidad(data);
    } catch (err: any) {
      setError(err.message || "No se pudo conectar con el servidor.");
    } finally {
      setLoading(false);
    }
  }, [mesaId, selectedDate]);

  const fetchCarta = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/iot/mesa/${mesaId}/carta`);
      if (res.ok) {
        setPlatillos(await res.json());
      }
    } catch {
      // No es crítico si falla
    }
  }, [mesaId]);

  useEffect(() => {
    fetchDisponibilidad();
    fetchCarta();
  }, [fetchDisponibilidad, fetchCarta]);

  const handleReservar = async () => {
    if (!selectedHora) {
      setReservaError("Selecciona un horario disponible.");
      return;
    }
    if (nombre.trim().length < 2) {
      setReservaError("Ingresa tu nombre (mínimo 2 caracteres).");
      return;
    }
    if (telefono.trim().length < 6) {
      setReservaError("Ingresa un teléfono válido (mínimo 6 dígitos).");
      return;
    }

    setReservando(true);
    setReservaError(null);

    try {
      const res = await fetch(`${API_BASE_URL}/api/iot/mesa/${mesaId}/reservar`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nombre: nombre.trim(),
          telefono: telefono.trim(),
          fecha: selectedDate,
          hora: selectedHora,
          comensales,
          notas: notas.trim() || null,
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || "Error al crear la reserva.");
      }

      const data: ReservaConfirmada = await res.json();
      setReservaExitosa(data);
      // Refrescar disponibilidad
      fetchDisponibilidad();
    } catch (err: any) {
      setReservaError(err.message || "No se pudo completar la reserva.");
    } finally {
      setReservando(false);
    }
  };

  const horasDisponibles = disponibilidad?.horarios.filter((h) => h.disponible).length ?? 0;
  const today = new Date().toISOString().split("T")[0];
  const maxDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().split("T")[0];
  })();

  // Pantalla de error
  if (error && !loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-900 via-sky-950 to-cyan-950 flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-xl rounded-3xl border border-white/20 p-8 max-w-sm w-full text-center">
          <div className="text-4xl mb-4">😔</div>
          <h2 className="text-xl font-bold text-white mb-2">Error de conexión</h2>
          <p className="text-sm text-white/70 mb-6">{error}</p>
          <button
            type="button"
            onClick={() => fetchDisponibilidad()}
            className="px-6 py-2.5 bg-white/20 text-white rounded-xl text-sm font-medium hover:bg-white/30 transition-colors"
          >
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  // Pantalla de reserva exitosa
  if (reservaExitosa) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-emerald-900 via-teal-900 to-cyan-900 flex items-center justify-center p-4">
        <div className="bg-white/10 backdrop-blur-xl rounded-3xl border border-white/20 p-8 max-w-sm w-full text-center">
          <div className="w-16 h-16 mx-auto rounded-full bg-emerald-400/20 border-2 border-emerald-400 flex items-center justify-center text-3xl mb-6 animate-bounce">
            ✅
          </div>
          <h2 className="text-2xl font-bold text-white mb-2">¡Reserva Confirmada!</h2>
          
          <div className="bg-white/10 rounded-2xl p-4 mb-6 text-left space-y-2">
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Código</span>
              <span className="text-sm font-bold text-emerald-300">{reservaExitosa.codigo}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Mesa</span>
              <span className="text-sm font-medium text-white">
                {reservaExitosa.mesa_numero} · {reservaExitosa.mesa_area}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Nombre</span>
              <span className="text-sm font-medium text-white">{reservaExitosa.nombre}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Fecha</span>
              <span className="text-sm font-medium text-white">{reservaExitosa.fecha}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Hora</span>
              <span className="text-sm font-medium text-white">{reservaExitosa.hora}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-white/60">Comensales</span>
              <span className="text-sm font-medium text-white">{reservaExitosa.comensales}</span>
            </div>
          </div>

          <p className="text-sm text-white/80 mb-6">{reservaExitosa.mensaje}</p>

          <button
            type="button"
            onClick={() => {
              setReservaExitosa(null);
              setNombre("");
              setTelefono("");
              setNotas("");
              setSelectedHora(null);
              setActiveTab("disponibilidad");
            }}
            className="w-full py-3 bg-white/20 text-white rounded-xl text-sm font-medium hover:bg-white/30 transition-colors"
          >
            Hacer otra reserva
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-sky-950 to-cyan-950">
      {/* Header */}
      <header className="sticky top-0 z-40 bg-white/5 backdrop-blur-xl border-b border-white/10">
        <div className="max-w-lg mx-auto px-4 py-4 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-sky-400/20 text-sky-300 rounded-full text-xs font-medium mb-2">
            <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
            <span>IoT · En vivo</span>
          </div>
          <h1 className="text-2xl font-bold text-white">
            🐟 Cevichería D'Peñas
          </h1>
          {disponibilidad && (
            <p className="text-sm text-white/60 mt-1">
              Mesa {disponibilidad.mesa.numero} · {disponibilidad.mesa.area} · {disponibilidad.mesa.capacidad} personas
            </p>
          )}
        </div>
      </header>

      <main className="max-w-lg mx-auto px-4 py-6 space-y-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-16 gap-3">
            <div className="animate-spin rounded-full h-8 w-8 border-2 border-sky-400 border-t-transparent" />
            <p className="text-sm text-white/60">Cargando disponibilidad…</p>
          </div>
        ) : (
          <>
            {/* Tabs */}
            <div className="flex gap-1 bg-white/5 rounded-xl p-1">
              {(
                [
                  { id: "disponibilidad" as Tab, label: "📊 Horarios", desc: `${horasDisponibles} disp.` },
                  { id: "reservar" as Tab, label: "📝 Reservar", desc: "" },
                  { id: "carta" as Tab, label: "🍽️ Carta", desc: `${platillos.length} platos` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 px-3 py-2.5 rounded-lg text-xs font-medium transition-all ${
                    activeTab === tab.id
                      ? "bg-white/15 text-white shadow-sm"
                      : "text-white/50 hover:text-white/80 hover:bg-white/5"
                  }`}
                >
                  <span className="block">{tab.label}</span>
                  {tab.desc && <span className="block text-[10px] opacity-70 mt-0.5">{tab.desc}</span>}
                </button>
              ))}
            </div>

            {/* Tab: Disponibilidad */}
            {activeTab === "disponibilidad" && disponibilidad && (
              <section className="space-y-4">
                {/* Selector de fecha */}
                <div className="bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-4">
                  <label htmlFor="fecha-pub" className="block text-xs font-medium text-white/70 mb-2">
                    📅 Selecciona una fecha
                  </label>
                  <input
                    id="fecha-pub"
                    type="date"
                    value={selectedDate}
                    min={today}
                    max={maxDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="w-full rounded-xl bg-white/10 border border-white/20 text-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400/50 [color-scheme:dark]"
                  />
                </div>

                {/* Grid de horarios */}
                <div className="bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-white">Horarios disponibles</h3>
                    <span className="text-xs text-emerald-400 font-medium">
                      {horasDisponibles} de {disponibilidad.horarios.length} libres
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {disponibilidad.horarios.map((h) => (
                      <button
                        key={h.hora}
                        type="button"
                        disabled={!h.disponible}
                        onClick={() => {
                          setSelectedHora(h.hora);
                          setActiveTab("reservar");
                        }}
                        className={`px-2 py-2.5 rounded-xl text-xs font-medium transition-all ${
                          h.disponible
                            ? selectedHora === h.hora
                              ? "bg-sky-500 text-white shadow-md shadow-sky-500/25 scale-105"
                              : "bg-emerald-400/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-400/25 hover:scale-105 active:scale-95"
                            : "bg-white/5 text-white/25 cursor-not-allowed line-through"
                        }`}
                      >
                        {h.hora}
                      </button>
                    ))}
                  </div>
                  <p className="mt-3 text-[11px] text-white/40 text-center">
                    Toca un horario disponible para reservar · Las reservas duran 1h 30min
                  </p>
                </div>

                {/* Info del restaurante */}
                <div className="bg-white/5 rounded-2xl border border-white/10 p-4 space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg" aria-hidden="true">📍</span>
                    <div>
                      <p className="text-sm font-medium text-white">{disponibilidad.restaurante}</p>
                      <p className="text-xs text-white/50">{disponibilidad.direccion}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-lg" aria-hidden="true">🕐</span>
                    <p className="text-xs text-white/50">{disponibilidad.horario_atencion}</p>
                  </div>
                </div>
              </section>
            )}

            {/* Tab: Reservar */}
            {activeTab === "reservar" && (
              <section className="space-y-4">
                <div className="bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-5 space-y-4">
                  <h3 className="text-sm font-semibold text-white">📝 Hacer reserva</h3>

                  {/* Hora seleccionada */}
                  {selectedHora ? (
                    <div className="flex items-center justify-between bg-sky-400/10 rounded-xl border border-sky-400/30 px-4 py-2.5">
                      <span className="text-sm text-sky-300">
                        🕐 {selectedHora} · {selectedDate}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedHora(null);
                          setActiveTab("disponibilidad");
                        }}
                        className="text-[11px] text-sky-400 underline"
                      >
                        Cambiar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab("disponibilidad")}
                      className="w-full py-3 rounded-xl border border-dashed border-white/20 text-sm text-white/50 hover:bg-white/5 transition-colors"
                    >
                      Selecciona un horario primero →
                    </button>
                  )}

                  {/* Campos del formulario */}
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="pub-nombre" className="block text-xs font-medium text-white/70 mb-1">
                        Tu nombre *
                      </label>
                      <input
                        id="pub-nombre"
                        type="text"
                        value={nombre}
                        onChange={(e) => setNombre(e.target.value)}
                        placeholder="P. ej. Juan Pérez"
                        className="w-full rounded-xl bg-white/10 border border-white/20 text-white px-4 py-2.5 text-sm placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                      />
                    </div>

                    <div>
                      <label htmlFor="pub-tel" className="block text-xs font-medium text-white/70 mb-1">
                        Teléfono *
                      </label>
                      <input
                        id="pub-tel"
                        type="tel"
                        value={telefono}
                        onChange={(e) => setTelefono(e.target.value)}
                        placeholder="P. ej. 987 654 321"
                        className="w-full rounded-xl bg-white/10 border border-white/20 text-white px-4 py-2.5 text-sm placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                      />
                    </div>

                    <div>
                      <label htmlFor="pub-comensales" className="block text-xs font-medium text-white/70 mb-1">
                        Comensales
                      </label>
                      <select
                        id="pub-comensales"
                        value={comensales}
                        onChange={(e) => setComensales(Number(e.target.value))}
                        className="w-full rounded-xl bg-white/10 border border-white/20 text-white px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400/50 [color-scheme:dark]"
                      >
                        {Array.from({ length: disponibilidad?.mesa.capacidad ?? 6 }, (_, i) => (
                          <option key={i + 1} value={i + 1}>
                            {i + 1} {i === 0 ? "persona" : "personas"}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="pub-notas" className="block text-xs font-medium text-white/70 mb-1">
                        Notas (opcional)
                      </label>
                      <textarea
                        id="pub-notas"
                        value={notas}
                        onChange={(e) => setNotas(e.target.value)}
                        rows={2}
                        placeholder="P. ej. cumpleaños, alergias..."
                        className="w-full resize-none rounded-xl bg-white/10 border border-white/20 text-white px-4 py-2.5 text-sm placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-sky-400/50"
                      />
                    </div>
                  </div>

                  {/* Error */}
                  {reservaError && (
                    <div className="px-4 py-2.5 rounded-xl bg-rose-400/10 border border-rose-400/30 text-xs text-rose-300">
                      ⚠️ {reservaError}
                    </div>
                  )}

                  {/* Botón de reservar */}
                  <button
                    type="button"
                    onClick={handleReservar}
                    disabled={reservando || !selectedHora}
                    className="w-full py-3.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 text-white text-sm font-bold shadow-lg shadow-sky-500/25 hover:shadow-xl hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 transition-all"
                  >
                    {reservando ? (
                      <span className="flex items-center justify-center gap-2">
                        <span className="animate-spin rounded-full h-4 w-4 border-2 border-white/40 border-t-white" />
                        Reservando…
                      </span>
                    ) : (
                      "✅ Confirmar Reserva"
                    )}
                  </button>
                </div>
              </section>
            )}

            {/* Tab: Carta */}
            {activeTab === "carta" && (
              <section className="space-y-3">
                <div className="bg-white/5 backdrop-blur-sm rounded-2xl border border-white/10 p-4">
                  <h3 className="text-sm font-semibold text-white mb-3">🍽️ Nuestra Carta</h3>
                  {platillos.length === 0 ? (
                    <p className="text-sm text-white/50 text-center py-8">
                      La carta estará disponible pronto.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {platillos.map((p, i) => (
                        <div
                          key={i}
                          className="flex items-center gap-3 bg-white/5 rounded-xl border border-white/10 p-3 hover:bg-white/10 transition-colors"
                        >
                          <span className="text-2xl shrink-0">{p.emoji}</span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-white truncate">{p.nombre}</p>
                            {p.descripcion && (
                              <p className="text-[11px] text-white/50 truncate">{p.descripcion}</p>
                            )}
                          </div>
                          <span className="text-sm font-bold text-emerald-400 shrink-0">
                            S/ {p.precio.toFixed(2)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="max-w-lg mx-auto px-4 py-6 text-center">
        <p className="text-[11px] text-white/30">
          Cevichería D'Peñas · Talara, Piura · Sistema IoT con QR
        </p>
      </footer>
    </div>
  );
}
