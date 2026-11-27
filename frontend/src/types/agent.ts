/** Tipos del Agente D'Peñas y de la automatización RPA. */

export type AgentPreference =
  | "picante" | "frio" | "caliente" | "frito" | "ligero"
  | "compartir" | "contundente" | "sin_mariscos" | "solo_pescado";

export interface AgentRequest {
  mensaje?: string;
  comensales?: number;
  presupuesto_por_persona?: number;
  preferencias?: AgentPreference[];
}

export interface AgentDish {
  id: number;
  nombre: string;
  emoji: string;
  precio: number;
  descripcion: string;
  puntaje: number;
  razones: string[];
}

export interface AgentOrderItem {
  id: number;
  nombre: string;
  emoji: string;
  precio: number;
  cantidad: number;
  subtotal: number;
}

export interface AgentRecommendation {
  interpretacion: {
    preferencias: AgentPreference[];
    comensales: number;
    presupuesto_por_persona: number | null;
    fuente: "gemini" | "reglas" | "formulario";
  };
  recomendaciones: AgentDish[];
  pedido_sugerido: { items: AgentOrderItem[]; total: number; por_persona: number };
  mensaje: string;
  descartados: number;
}

export interface AutomationRun {
  tarea: string;
  nombre: string;
  origen: "n8n" | "manual";
  ok: boolean;
  fecha: string;
  resumen: string;
  resultado: Record<string, unknown>;
}

export interface AutomationTask {
  id: string;
  nombre: string;
  programacion: string;
  descripcion: string;
  ultima_ejecucion: AutomationRun | null;
}
