/**
 * App.tsx — Componente raíz de la aplicación.
 * Integra los módulos de Reservas, Ventas, IoT QR y el widget del chatbot
 * de la Cevichería D'Peñas, con navegación accesible.
 */

import { useState, useEffect, lazy, Suspense } from "react";
import ChatWidget from "./components/chatbot/ChatWidget";
import AppHeader, { type ModuleId } from "./components/layout/AppHeader";
import ReservationsModule from "./components/reservations/ReservationsModule";
import SalesModule from "./components/sales/SalesModule";
import QRTableManager from "./components/iot/QRTableManager";
import MesaPublica from "./components/iot/MesaPublica";
import AgentModule from "./components/agent/AgentModule";

import LoginScreen from "./components/auth/LoginScreen";
import UsersModule from "./components/users/UsersModule";
import DishesModule from "./components/dishes/DishesModule";
// El metaverso (Three.js) se carga bajo demanda para no aumentar el bundle inicial
const MetaversoModule = lazy(() => import("./components/metaverso/MetaversoModule"));
import { getCurrentUser } from "./services/managementApi";
import type { AuthUser } from "./types/management";

function HomePage({ onNavigate, user }: { onNavigate: (module: ModuleId) => void; user: AuthUser }) {
  const cards = [
    {
      icon: "📋",
      title: "Reservas",
      desc: "Calendario y disponibilidad de mesas en tiempo real.",
      module: "reservas" as ModuleId,
    },
    {
      icon: "💰",
      title: "Ventas",
      desc: "Punto de venta y control de ingresos del día.",
      module: "ventas" as ModuleId,
    },
    {
      icon: "🐟",
      title: "Platillos",
      desc: "Mantén actualizado el catálogo de platillos.",
      module: "platillos" as ModuleId,
    },
    {
      icon: "🤖",
      title: "Agente IA",
      desc: "Recomienda platos con datos reales y automatiza tareas con n8n.",
      module: "agente" as ModuleId,
    },
    {
      icon: "🌐",
      title: "Metaverso",
      desc: "Recorre el local en 3D, reserva con tu avatar y capacita al personal.",
      module: "metaverso" as ModuleId,
    },
    ...(user.role === "admin"
      ? [
          {
            icon: "👥",
            title: "Usuarios",
            desc: "Administración de usuarios y permisos del sistema.",
            module: "usuarios" as ModuleId,
          },
          {
            icon: "📡",
            title: "IoT QR",
            desc: "Códigos QR para mesas. Los clientes escanean y reservan.",
            module: "iot" as ModuleId,
          },
        ]
      : []),
  ];

  return (
    <div className="max-w-4xl mx-auto px-6 py-16">
      {/* Hero */}
      <header className="text-center mb-16">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 bg-sky-100 text-sky-700 rounded-full text-sm font-medium mb-6">
          <span aria-hidden="true">🐟</span>
          <span>Sistema de Gestión Administrativa</span>
        </div>
        <h1 className="text-5xl font-bold bg-gradient-to-r from-sky-700 via-cyan-600 to-teal-600 bg-clip-text text-transparent mb-4">
          Cevichería D'Peñas
        </h1>
        <p className="text-lg text-slate-500 max-w-2xl mx-auto leading-relaxed">
          Plataforma de gestión para la cevichería más deliciosa de Talara, Piura.
          Gestiona reservas, platillos, ventas y mucho más.
        </p>
      </header>

      {/* Cards de módulos */}
      <div className={`grid gap-6 mb-16 ${cards.length > 3 ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 md:grid-cols-3'}`}>
        {cards.map((card) => (
          <button
            key={card.title}
            type="button"
            onClick={() => onNavigate(card.module)}
            className="group p-6 bg-white/70 backdrop-blur-sm rounded-2xl border border-slate-200/60 shadow-sm hover:shadow-lg hover:shadow-sky-500/5 hover:-translate-y-1 transition-all duration-300 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"
          >
            <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-sky-100 to-cyan-100 flex items-center justify-center text-2xl mb-4 group-hover:scale-110 transition-transform">
              <span aria-hidden="true">{card.icon}</span>
            </div>
            <h3 className="font-semibold text-slate-800 mb-2">{card.title}</h3>
            <p className="text-sm text-slate-500">{card.desc}</p>
          </button>
        ))}
      </div>

      {/* Indicador del chatbot */}
      <p className="text-center text-sm text-slate-400" aria-live="polite">
        💬 Haz clic en el botón de chat en la esquina inferior derecha para
        hablar con nuestro asistente IA
      </p>
    </div>
  );
}

function App() {
  const [module, setModule] = useState<ModuleId>("inicio");
  const [user, setUser] = useState<AuthUser | null>(null);

  // ============================================================
  // IoT: Detectar parámetro ?mesa= en la URL
  // Si un cliente escanea el QR, llega con ?mesa=M-01 (por ejemplo)
  // y se muestra la página pública SIN login.
  // ============================================================
  const [mesaPublicaId, setMesaPublicaId] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mesa = params.get("mesa");
    if (mesa) {
      setMesaPublicaId(mesa);
    }
  }, []);
  
  useEffect(() => {
    // No intentar auth si estamos en la vista pública del QR
    if (mesaPublicaId) return;
    const token = localStorage.getItem("cevicheria_token");
    if (token) {
      getCurrentUser()
        .then(setUser)
        .catch(() => localStorage.removeItem("cevicheria_token"));
    }
  }, [mesaPublicaId]);
  
  const handleLogout = () => {
    localStorage.removeItem("cevicheria_token");
    setUser(null);
  };

  // Si es la vista pública del QR (cliente escaneó), mostrar MesaPublica
  if (mesaPublicaId) {
    return <MesaPublica mesaId={mesaPublicaId} />;
  }

  if (!user) {
    return <LoginScreen onLogin={setUser} />;
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-sky-50 to-cyan-50">
      <AppHeader active={module} onNavigate={setModule} user={user} onLogout={handleLogout} />

      <main id="main-content">
        {module === "inicio" && <HomePage onNavigate={setModule} user={user} />}
        {module === "reservas" && <ReservationsModule />}
        {module === "ventas" && <SalesModule />}
        {module === "usuarios" && user.role === "admin" && <UsersModule />}
        {module === "platillos" && <DishesModule />}
        {module === "iot" && user.role === "admin" && <QRTableManager />}
        {module === "agente" && <AgentModule user={user} />}
        {module === "metaverso" && (
          <Suspense fallback={<p className="text-center py-20 text-slate-500">🌐 Cargando el Metaverso D'Peñas…</p>}>
            <MetaversoModule />
          </Suspense>
        )}
      </main>

      {/* Widget del chatbot */}
      <ChatWidget />
    </div>
  );
}

export default App;