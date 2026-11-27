/**
 * QRTableManager — Panel de administración IoT / QR para mesas.
 * Permite al administrador ver, generar y descargar los códigos QR
 * que se pegan en cada mesa del restaurante. Los clientes los escanean
 * con su celular para ver disponibilidad y hacer reservas.
 */

import { useState, useEffect } from "react";
import { QRCodeSVG } from "qrcode.react";

interface MesaInfo {
  id: string;
  numero: number;
  capacidad: number;
  area: string;
}

// Si no hay VITE_API_URL, usamos rutas relativas ("") para que Vite
// haga proxy de /api al backend automáticamente en localhost, WiFi y túneles (datos móviles).
const API_BASE_URL = import.meta.env.VITE_API_URL || "";

export default function QRTableManager() {
  const [mesas, setMesas] = useState<MesaInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMesa, setSelectedMesa] = useState<MesaInfo | null>(null);
  const [downloading, setDownloading] = useState(false);

  // Datos de mesas (usamos la misma config del frontend)
  useEffect(() => {
    const capacidades = [2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 6, 6, 6];
    const areas = [
      "Terraza", "Terraza", "Terraza",
      "Sala principal", "Sala principal", "Sala principal",
      "Ventanal", "Ventanal", "Ventanal",
      "Sala principal", "Sala principal", "Terraza",
      "Ventanal", "Ventanal", "Sala principal",
    ];
    const mesasData = capacidades.map((cap, i) => ({
      id: `M-${String(i + 1).padStart(2, "0")}`,
      numero: i + 1,
      capacidad: cap,
      area: areas[i],
    }));
    setMesas(mesasData);
    setLoading(false);
  }, []);

  const getFrontendUrl = () => {
    // En producción, usar la URL real del frontend
    return window.location.origin;
  };

  const getQrUrl = (mesaId: string) => {
    return `${getFrontendUrl()}/?mesa=${mesaId}`;
  };

  const handleDownloadAll = async () => {
    setDownloading(true);
    try {
      const baseUrl = encodeURIComponent(getFrontendUrl());
      const response = await fetch(`${API_BASE_URL}/api/iot/qr-todos?base_url=${baseUrl}`);
      if (!response.ok) throw new Error("Error descargando QRs");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "QR_Mesas_Cevicheria_DPenas.zip";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      alert("Error al descargar. Verifica que el backend esté corriendo.");
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadSingle = (mesa: MesaInfo) => {
    // Descargar QR individual desde el backend
    const url = `${API_BASE_URL}/api/iot/qr/${mesa.id}?base_url=${encodeURIComponent(getFrontendUrl())}`;
    const a = document.createElement("a");
    a.href = url;
    a.download = `QR_Mesa_${mesa.numero}.png`;
    a.target = "_blank";
    a.click();
  };

  const handlePrint = () => {
    window.print();
  };

  const areaColors: Record<string, { bg: string; text: string; border: string }> = {
    Terraza: { bg: "bg-amber-50", text: "text-amber-700", border: "border-amber-200" },
    "Sala principal": { bg: "bg-sky-50", text: "text-sky-700", border: "border-sky-200" },
    Ventanal: { bg: "bg-emerald-50", text: "text-emerald-700", border: "border-emerald-200" },
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-sky-600 border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-violet-100 text-violet-700 rounded-full text-xs font-semibold">
              <span aria-hidden="true">📡</span> IoT
            </span>
          </div>
          <h2 className="text-2xl font-bold text-slate-800">
            📱 QR de Mesas — Panel IoT
          </h2>
          <p className="text-sm text-slate-500 mt-1 max-w-2xl">
            Cada mesa tiene un código QR único. Imprímelos y pégalos en las mesas.
            Los clientes escanean con su celular para ver disponibilidad y reservar directamente.
          </p>
        </div>

        <div className="flex gap-2 shrink-0">
          <button
            type="button"
            onClick={handlePrint}
            className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-medium hover:bg-slate-200 transition-colors"
          >
            🖨️ Imprimir
          </button>
          <button
            type="button"
            onClick={handleDownloadAll}
            disabled={downloading}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 text-white text-sm font-semibold shadow-md hover:shadow-lg hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 transition-all"
          >
            {downloading ? "Descargando..." : "⬇️ Descargar todos (ZIP)"}
          </button>
        </div>
      </header>

      {/* Explicación IoT */}
      <div className="bg-gradient-to-r from-violet-500/5 via-purple-500/5 to-fuchsia-500/5 rounded-2xl border border-violet-200/60 p-5">
        <h3 className="font-semibold text-violet-800 text-sm mb-3">
          🔗 ¿Cómo funciona el IoT con QR?
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          {[
            { icon: "🪑", title: "1. Mesa física", desc: "Pega el QR impreso en cada mesa del restaurante." },
            { icon: "📱", title: "2. Escaneo", desc: "El cliente escanea el QR con la cámara de su celular." },
            { icon: "📊", title: "3. Disponibilidad", desc: "Ve los horarios disponibles de su mesa en tiempo real." },
            { icon: "✅", title: "4. Reserva", desc: "Hace su reserva directamente, sin llamar ni esperar." },
          ].map((step) => (
            <div key={step.title} className="flex items-start gap-2.5 p-3 bg-white/60 rounded-xl">
              <span className="text-xl shrink-0" aria-hidden="true">{step.icon}</span>
              <div>
                <p className="text-xs font-semibold text-violet-800">{step.title}</p>
                <p className="text-[11px] text-slate-600 mt-0.5">{step.desc}</p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Grid de QRs de mesas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 print:grid-cols-3">
        {mesas.map((mesa) => {
          const colors = areaColors[mesa.area] || areaColors["Sala principal"];
          return (
            <div
              key={mesa.id}
              className={`group relative bg-white/80 backdrop-blur-sm rounded-2xl border ${colors.border} shadow-sm hover:shadow-lg hover:-translate-y-1 transition-all duration-300 p-4 text-center print:break-inside-avoid`}
            >
              {/* Badge de área */}
              <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${colors.bg} ${colors.text} mb-3`}>
                {mesa.area}
              </span>

              {/* Número de mesa */}
              <h4 className="text-lg font-bold text-slate-800 mb-1">
                Mesa {mesa.numero}
              </h4>
              <p className="text-xs text-slate-500 mb-3">
                {mesa.capacidad} personas · {mesa.id}
              </p>

              {/* QR Code */}
              <div className="inline-block p-3 bg-white rounded-xl border border-slate-100 shadow-sm mb-3">
                <QRCodeSVG
                  value={getQrUrl(mesa.id)}
                  size={120}
                  level="H"
                  fgColor="#0c4a6e"
                  bgColor="white"
                  includeMargin={false}
                />
              </div>

              {/* URL */}
              <p className="text-[9px] text-slate-400 break-all mb-3 px-2 print:hidden">
                {getQrUrl(mesa.id)}
              </p>

              {/* Acciones */}
              <div className="flex gap-1.5 print:hidden">
                <button
                  type="button"
                  onClick={() => setSelectedMesa(mesa)}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-sky-50 text-sky-700 text-[11px] font-medium hover:bg-sky-100 transition-colors"
                >
                  👁️ Vista previa
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadSingle(mesa)}
                  className="flex-1 px-2 py-1.5 rounded-lg bg-violet-50 text-violet-700 text-[11px] font-medium hover:bg-violet-100 transition-colors"
                >
                  ⬇️ Descargar
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal de vista previa */}
      {selectedMesa && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm print:hidden"
          onClick={() => setSelectedMesa(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl p-8 max-w-sm w-full mx-4 text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4">
              <span className="inline-block px-3 py-1 bg-violet-100 text-violet-700 rounded-full text-xs font-semibold">
                📡 QR IoT
              </span>
            </div>

            <h3 className="text-2xl font-bold text-slate-800 mb-1">
              Mesa {selectedMesa.numero}
            </h3>
            <p className="text-sm text-slate-500 mb-6">
              {selectedMesa.area} · {selectedMesa.capacidad} personas
            </p>

            <div className="inline-block p-6 bg-gradient-to-br from-sky-50 to-violet-50 rounded-2xl border border-sky-100 mb-6">
              <QRCodeSVG
                value={getQrUrl(selectedMesa.id)}
                size={200}
                level="H"
                fgColor="#0c4a6e"
                bgColor="white"
                includeMargin
              />
            </div>

            <p className="text-xs text-slate-500 mb-4">
              Escanea este código con tu cámara del celular para ver la disponibilidad y reservar.
            </p>

            <div className="text-[10px] text-slate-400 bg-slate-50 rounded-xl p-2 mb-6 break-all">
              {getQrUrl(selectedMesa.id)}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleDownloadSingle(selectedMesa)}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-purple-500 text-white text-sm font-semibold hover:shadow-lg transition-all"
              >
                ⬇️ Descargar PNG
              </button>
              <button
                type="button"
                onClick={() => setSelectedMesa(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 text-slate-600 text-sm font-medium hover:bg-slate-200 transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Footer informativo */}
      <div className="text-center text-xs text-slate-400 space-y-1 print:hidden">
        <p>
          💡 <strong>Tip:</strong> Imprime los QR en papel adhesivo y pégalos en cada mesa. 
          Los clientes solo necesitan su celular para escanear y reservar.
        </p>
        <p>
          El sistema IoT conecta la mesa física con el sistema digital mediante el QR,
          sin necesidad de hardware adicional.
        </p>
      </div>
    </div>
  );
}
