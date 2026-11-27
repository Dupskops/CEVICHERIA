"""
Agente D'Peñas — agente inteligente de recomendación de platillos.

Ciclo del agente (percibir → interpretar → decidir → actuar):
  1. Percibir: lee la carta (Platillos) y la popularidad real de cada plato
     (DetalleVentas de los últimos 30 días) desde PostgreSQL / Supabase.
  2. Interpretar: convierte el pedido en lenguaje natural del cliente
     ("algo picante para 4, sin mariscos, S/ 35 por persona") en preferencias
     estructuradas. Usa Google Gemini con un prompt few-shot y, si la IA no está
     disponible (sin clave, sin cuota o error), un intérprete por reglas.
  3. Decidir: puntúa cada platillo según preferencias, presupuesto,
     tamaño del grupo y popularidad; descarta los que violan restricciones.
  4. Actuar: devuelve las 3 mejores recomendaciones con sus razones y arma
     un pedido sugerido para todo el grupo.

Las funciones de decisión son puras (sin BD ni red) para poder probarlas.
"""

from __future__ import annotations

import asyncio
import json
import math
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models.models import DetalleVenta, Platillo, Venta

settings = get_settings()

# ============================================================
# Base de conocimiento: etiquetas inferidas del nombre/descripcion
# ============================================================

PREFERENCIAS_VALIDAS = {
    "picante", "frio", "caliente", "frito", "ligero", "compartir",
    "contundente", "sin_mariscos", "solo_pescado",
}

ETIQUETAS_PLATO: dict[str, list[str]] = {
    "frio": ["ceviche", "tiradito", "leche de tigre", "causa"],
    "picante": ["aji", "rocoto", "leche de tigre", "ceviche", "tiradito", "picante"],
    "mariscos": ["marisco", "mixto", "mixta", "camaron", "concha", "pulpo", "calamar", "langost", "parihuela"],
    "pescado": ["pescado", "clasico", "tiradito", "sudado", "leche de tigre"],
    "frito": ["chicharron", "jalea", "frit", "empaniz", "crocante"],
    "caliente": ["sopa", "sudado", "chupe", "parihuela", "arroz", "guis", "vapor"],
    "compartir": ["jalea", "chicharron", "ronda", "fuente", "piqueo"],
    "ligero": ["tiradito", "leche de tigre", "clasico", "causa"],
    "contundente": ["arroz", "jalea", "chupe", "parihuela", "chicharron"],
    "entrada": ["leche de tigre", "causa", "tiradito"],
}

ETIQUETA_LEGIBLE = {
    "picante": "picante",
    "frio": "fresco y frío",
    "caliente": "caliente",
    "frito": "frito y crocante",
    "ligero": "ligero",
    "compartir": "ideal para compartir",
    "contundente": "contundente",
}

# Reglas del intérprete de respaldo (texto normalizado → preferencia)
REGLAS_TEXTO: list[tuple[str, str]] = [
    (r"sin (los )?marisco|alergi\w* (a|al|a los) marisco|no (como|me gustan?) (los )?marisco", "sin_mariscos"),
    (r"solo pescado|solamente pescado", "solo_pescado"),
    (r"picant|aji|rocoto|que pique", "picante"),
    (r"frit|crocant|chicharr", "frito"),
    (r"sopa|calient|calientito|caldo", "caliente"),
    (r"fresc|frio|refrescant|ceviche", "frio"),
    (r"ligero|liviano|dieta|light|saludable", "ligero"),
    (r"compartir|grupo|familia|piqueo", "compartir"),
    (r"contundente|hambre|llenador|abundante", "contundente"),
]


def normalizar(texto: str) -> str:
    """Minúsculas sin tildes para comparar palabras clave."""
    texto = unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode()
    return texto.lower()


def etiquetar(nombre: str, descripcion: str | None) -> set[str]:
    base = normalizar(f"{nombre} {descripcion or ''}")
    return {tag for tag, claves in ETIQUETAS_PLATO.items() if any(c in base for c in claves)}


# ============================================================
# Estructuras
# ============================================================

@dataclass
class PlatoInfo:
    id: int
    nombre: str
    precio: float
    descripcion: str = ""
    emoji: str = "🍲"
    vendidos: int = 0
    etiquetas: set[str] = field(default_factory=set)

    def __post_init__(self):
        if not self.etiquetas:
            self.etiquetas = etiquetar(self.nombre, self.descripcion)


@dataclass
class Interpretacion:
    preferencias: list[str]
    comensales: int
    presupuesto_por_persona: float | None
    fuente: str  # "gemini" | "reglas" | "formulario"


# ============================================================
# 1. Percibir (BD)
# ============================================================

def cargar_platos(db: Session, dias: int = 30) -> list[PlatoInfo]:
    desde = datetime.utcnow() - timedelta(days=dias)
    vendidos = dict(
        db.query(DetalleVenta.Platillos_idPlatillo, func.coalesce(func.sum(DetalleVenta.cantidad), 0))
        .join(Venta, Venta.idVenta == DetalleVenta.Ventas_idVenta)
        .filter(Venta.fecha >= desde)
        .group_by(DetalleVenta.Platillos_idPlatillo)
        .all()
    )
    return [
        PlatoInfo(
            id=p.idPlatillo,
            nombre=p.nombre,
            precio=float(p.precio),
            descripcion=p.descripcion or "",
            emoji=p.emoji or "🍲",
            vendidos=int(vendidos.get(p.idPlatillo, 0)),
        )
        for p in db.query(Platillo).all()
    ]


# ============================================================
# 2. Interpretar
# ============================================================

def interpretar_reglas(texto: str) -> dict:
    t = normalizar(texto)
    prefs: list[str] = []
    for patron, pref in REGLAS_TEXTO:
        if re.search(patron, t) and pref not in prefs:
            prefs.append(pref)
    comensales = None
    m = re.search(r"(?:para|somos|mesa de)\s+(\d{1,2})", t) or re.search(r"(\d{1,2})\s+personas", t)
    if m:
        comensales = int(m.group(1))
    presupuesto = None
    m = re.search(r"s/\.?\s*(\d+(?:[.,]\d+)?)", t) or re.search(r"(\d+(?:[.,]\d+)?)\s*soles", t)
    if m:
        presupuesto = float(m.group(1).replace(",", "."))
    if re.search(r"barato|economic|poco presupuesto", t) and presupuesto is None:
        presupuesto = 28.0
    return {"preferencias": prefs, "comensales": comensales, "presupuesto_por_persona": presupuesto}


PROMPT_INTERPRETE = """Eres el intérprete del Agente D'Peñas, una cevichería de Talara (Perú).
Convierte el pedido del cliente en JSON con esta forma exacta:
{"preferencias": [...], "comensales": número o null, "presupuesto_por_persona": número o null}
Preferencias permitidas: picante, frio, caliente, frito, ligero, compartir, contundente, sin_mariscos, solo_pescado.
Responde SOLO el JSON.

Ejemplo 1
Cliente: "Somos 4 y queremos algo para compartir, que pique"
{"preferencias": ["compartir", "picante"], "comensales": 4, "presupuesto_por_persona": null}

Ejemplo 2
Cliente: "Mi esposa es alérgica a los mariscos, algo calientito, máximo 30 soles cada uno"
{"preferencias": ["sin_mariscos", "caliente"], "comensales": 2, "presupuesto_por_persona": 30}

Ejemplo 3
Cliente: "Algo fresco y ligero para el calor"
{"preferencias": ["frio", "ligero"], "comensales": null, "presupuesto_por_persona": null}

Cliente: "%s"
"""


async def interpretar_con_ia(texto: str, timeout: float = 8.0) -> dict | None:
    """Interpreta el texto con Gemini (few-shot). Devuelve None si no es posible."""
    if not settings.GEMINI_API_KEY:
        return None
    try:
        import google.generativeai as genai

        model = genai.GenerativeModel(
            settings.GEMINI_MODEL,
            generation_config={"response_mime_type": "application/json", "temperature": 0},
        )
        resp = await asyncio.wait_for(
            model.generate_content_async(PROMPT_INTERPRETE % texto.replace('"', "'")), timeout
        )
        data = json.loads(resp.text)
        prefs = [p for p in data.get("preferencias", []) if p in PREFERENCIAS_VALIDAS]
        comensales = data.get("comensales")
        presupuesto = data.get("presupuesto_por_persona")
        return {
            "preferencias": prefs,
            "comensales": int(comensales) if isinstance(comensales, (int, float)) else None,
            "presupuesto_por_persona": float(presupuesto) if isinstance(presupuesto, (int, float)) else None,
        }
    except Exception as exc:  # cuota, red, JSON inválido → respaldo por reglas
        print(f"[Agente] Interpretación IA no disponible: {exc}")
        return None


async def interpretar(
    mensaje: str | None,
    preferencias: list[str] | None,
    comensales: int | None,
    presupuesto: float | None,
    usar_ia: bool = True,
) -> Interpretacion:
    """Combina el formulario con lo que se entiende del texto libre."""
    prefs = [p for p in (preferencias or []) if p in PREFERENCIAS_VALIDAS]
    fuente = "formulario"
    if mensaje and mensaje.strip():
        datos = (await interpretar_con_ia(mensaje)) if usar_ia else None
        fuente = "gemini" if datos else "reglas"
        datos = datos or interpretar_reglas(mensaje)
        for p in datos["preferencias"]:
            if p not in prefs:
                prefs.append(p)
        # Lo que el cliente dice explícitamente en el texto prevalece sobre el formulario
        comensales = datos["comensales"] or comensales
        presupuesto = datos["presupuesto_por_persona"] or presupuesto
    return Interpretacion(
        preferencias=prefs,
        comensales=max(1, min(int(comensales or 2), 20)),
        presupuesto_por_persona=presupuesto,
        fuente=fuente,
    )


# ============================================================
# 3. Decidir
# ============================================================

def puntuar(platos: list[PlatoInfo], it: Interpretacion) -> list[dict]:
    """Devuelve los platos permitidos ordenados por puntaje, con sus razones."""
    max_vendidos = max([p.vendidos for p in platos] + [1])
    ranking = []
    for p in platos:
        if "sin_mariscos" in it.preferencias and "mariscos" in p.etiquetas:
            continue
        if "solo_pescado" in it.preferencias and "pescado" not in p.etiquetas:
            continue
        score = 0.0
        razones: list[str] = []

        populares = p.vendidos / max_vendidos
        score += 1.5 * populares
        if p.vendidos and populares >= 0.6:
            razones.append(f"de los más pedidos ({p.vendidos} vendidos en 30 días)")

        for pref in it.preferencias:
            if pref in ETIQUETA_LEGIBLE and pref in p.etiquetas:
                score += 2
                razones.append(f"es {ETIQUETA_LEGIBLE[pref]}")

        if "sin_mariscos" in it.preferencias:
            razones.append("no lleva mariscos")
        if it.comensales >= 3 and "compartir" in p.etiquetas:
            score += 1
            if "compartir" not in it.preferencias:
                razones.append(f"rinde para compartir entre {it.comensales}")

        if it.presupuesto_por_persona:
            if p.precio <= it.presupuesto_por_persona:
                score += 1
                razones.append(f"entra en el presupuesto (S/ {p.precio:.2f})")
            elif p.precio > it.presupuesto_por_persona * 1.5 and "compartir" not in p.etiquetas:
                continue
            else:
                score -= 1.5

        if not razones:
            razones.append("clásico de la casa")
        ranking.append({"plato": p, "score": round(score, 2), "razones": razones})
    ranking.sort(key=lambda r: (-r["score"], r["plato"].precio))
    return ranking


def armar_pedido(ranking: list[dict], it: Interpretacion) -> dict:
    """Pedido para todo el grupo: platos de fondo que cubren a cada comensal."""
    fondos = [r["plato"] for r in ranking if "entrada" not in r["plato"].etiquetas] or [r["plato"] for r in ranking]
    entradas = [r["plato"] for r in ranking if "entrada" in r["plato"].etiquetas]
    items: dict[int, dict] = {}
    pendientes = it.comensales
    i = 0
    while pendientes > 0 and fondos:
        p = fondos[i % min(len(fondos), 3)]
        cubre = 2 if ("compartir" in p.etiquetas and pendientes >= 2) else 1
        item = items.setdefault(p.id, {"id": p.id, "nombre": p.nombre, "emoji": p.emoji, "precio": p.precio, "cantidad": 0})
        item["cantidad"] += 1
        pendientes -= cubre
        i += 1
    if entradas and it.comensales >= 2:
        e = entradas[0]
        if e.id not in items:
            total_tmp = sum(x["precio"] * x["cantidad"] for x in items.values())
            limite = (it.presupuesto_por_persona or math.inf) * it.comensales
            if total_tmp + e.precio <= limite:
                items[e.id] = {"id": e.id, "nombre": e.nombre, "emoji": e.emoji, "precio": e.precio,
                               "cantidad": max(1, it.comensales // 3)}
    lista = list(items.values())
    for x in lista:
        x["subtotal"] = round(x["precio"] * x["cantidad"], 2)
    total = round(sum(x["subtotal"] for x in lista), 2)
    return {"items": lista, "total": total, "por_persona": round(total / it.comensales, 2) if lista else 0}


# ============================================================
# 4. Actuar
# ============================================================

def redactar_mensaje(top: list[dict], pedido: dict, it: Interpretacion) -> str:
    if not top:
        return ("No encontré platillos que cumplan todas tus condiciones. "
                "Prueba quitando alguna preferencia o ampliando el presupuesto.")
    p = top[0]["plato"]
    texto = f"Para {it.comensales} {'persona' if it.comensales == 1 else 'personas'} te recomiendo {p.emoji} {p.nombre}"
    texto += f": {', '.join(top[0]['razones'][:2])}."
    if len(top) > 1:
        texto += " También van muy bien " + " y ".join(f"{r['plato'].emoji} {r['plato'].nombre}" for r in top[1:3]) + "."
    if pedido["items"]:
        texto += f" El pedido sugerido suma S/ {pedido['total']:.2f} (S/ {pedido['por_persona']:.2f} por persona)."
    return texto


async def recomendar(
    db: Session,
    mensaje: str | None = None,
    preferencias: list[str] | None = None,
    comensales: int | None = None,
    presupuesto_por_persona: float | None = None,
    usar_ia: bool = True,
) -> dict:
    platos = cargar_platos(db)
    return await recomendar_desde_platos(platos, mensaje, preferencias, comensales, presupuesto_por_persona, usar_ia)


async def recomendar_desde_platos(
    platos: list[PlatoInfo],
    mensaje: str | None = None,
    preferencias: list[str] | None = None,
    comensales: int | None = None,
    presupuesto_por_persona: float | None = None,
    usar_ia: bool = True,
) -> dict:
    it = await interpretar(mensaje, preferencias, comensales, presupuesto_por_persona, usar_ia)
    ranking = puntuar(platos, it)
    top = ranking[:3]
    pedido = armar_pedido(ranking, it)
    return {
        "interpretacion": {
            "preferencias": it.preferencias,
            "comensales": it.comensales,
            "presupuesto_por_persona": it.presupuesto_por_persona,
            "fuente": it.fuente,
        },
        "recomendaciones": [
            {
                "id": r["plato"].id,
                "nombre": r["plato"].nombre,
                "emoji": r["plato"].emoji,
                "precio": r["plato"].precio,
                "descripcion": r["plato"].descripcion,
                "puntaje": r["score"],
                "razones": r["razones"],
            }
            for r in top
        ],
        "pedido_sugerido": pedido,
        "mensaje": redactar_mensaje(top, pedido, it),
        "descartados": len(platos) - len(ranking),
    }


# ============================================================
# Recomendación diaria (la ejecuta n8n cada mañana)
# ============================================================

def recomendacion_diaria(platos: list[PlatoInfo]) -> dict:
    """Plato estrella, plato a impulsar y combo promocional del día."""
    if not platos:
        return {"estrella": None, "a_impulsar": None, "combo": None, "mensaje": "No hay platillos en la carta."}
    por_venta = sorted(platos, key=lambda p: (-p.vendidos, p.precio))
    estrella = por_venta[0]
    candidatos = [p for p in reversed(por_venta) if p.id != estrella.id]
    impulsar = candidatos[0] if candidatos else None
    combo = None
    if impulsar:
        normal = estrella.precio + impulsar.precio
        promo = round(normal * 0.9, 1)
        combo = {
            "platos": [estrella.nombre, impulsar.nombre],
            "precio_normal": round(normal, 2),
            "precio_promo": promo,
            "descuento": "10 %",
        }
    mensaje = f"🐟 Hoy en D'Peñas: el favorito es {estrella.emoji} {estrella.nombre}"
    if combo:
        mensaje += (f". Combo del día: {estrella.nombre} + {impulsar.emoji} {impulsar.nombre} "
                    f"a S/ {combo['precio_promo']:.2f} (antes S/ {combo['precio_normal']:.2f}). ¡Reserva tu mesa!")
    return {
        "estrella": {"nombre": estrella.nombre, "vendidos": estrella.vendidos},
        "a_impulsar": {"nombre": impulsar.nombre, "vendidos": impulsar.vendidos} if impulsar else None,
        "combo": combo,
        "mensaje": mensaje,
    }
