"""
Servicio de Automatización (RPA) — Cevichería D'Peñas.

Tareas repetitivas que antes hacía el personal a mano y que ahora ejecuta
n8n de forma programada llamando a los endpoints de /api/automatizacion:

  * no_show         (cada minuto)  Libera mesas de reservas sin llegada tras la tolerancia.
  * recomendacion   (10:00)        El Agente D'Peñas analiza ventas y propone el combo del día.
  * cierre_diario   (21:15)        Resumen de ventas, platos top y reservas del día.

Cada ejecución queda en una bitácora en memoria que el panel muestra
(las últimas 50), con el origen: "n8n" o "manual" (botón del panel).
"""

from __future__ import annotations

from collections import Counter, deque
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.models import DetalleVenta, Reserva, Venta
from app.services.agent_service import cargar_platos, recomendacion_diaria

ESTADO_NO_ASISTIO = "no_asistio"

TAREAS = {
    "no_show": {
        "nombre": "Liberar mesas por inasistencia",
        "programacion": "Cada 1 minuto",
        "descripcion": "Marca como 'No asistió' las reservas confirmadas sin llegada ni venta tras la tolerancia y libera la mesa.",
    },
    "recomendacion": {
        "nombre": "Recomendación diaria del Agente",
        "programacion": "Todos los días 10:00",
        "descripcion": "El agente analiza las ventas de 7 días, elige el plato estrella y el plato a impulsar y redacta el combo del día.",
    },
    "cierre_diario": {
        "nombre": "Cierre diario de ventas",
        "programacion": "Todos los días 21:15",
        "descripcion": "Consolida ventas, ingresos, platos más vendidos y reservas del día sin hacerlo a mano en Excel.",
    },
}

_bitacora: deque[dict[str, Any]] = deque(maxlen=50)


def registrar(tarea: str, origen: str, resultado: dict, ok: bool = True) -> dict:
    entrada = {
        "tarea": tarea,
        "nombre": TAREAS[tarea]["nombre"],
        "origen": origen,
        "ok": ok,
        "fecha": datetime.now().isoformat(timespec="seconds"),
        "resumen": resultado.get("resumen", ""),
        "resultado": resultado,
    }
    _bitacora.appendleft(entrada)
    return entrada


def bitacora() -> list[dict]:
    return list(_bitacora)


def limpiar_bitacora() -> None:
    _bitacora.clear()


# ------------------------------------------------------------
# no_show
# ------------------------------------------------------------

def detectar_no_show(reservas: list, ahora: datetime, tolerancia_min: int) -> list:
    """Reservas confirmadas cuya hora + tolerancia ya pasó y que no tienen ventas."""
    vencidas = []
    for r in reservas:
        if (r.estado or "").lower() != "confirmada" or not r.fecha or not r.hora:
            continue
        limite = datetime.combine(r.fecha, r.hora) + timedelta(minutes=tolerancia_min)
        if limite < ahora and not list(getattr(r, "ventas", []) or []):
            vencidas.append(r)
    return vencidas


def ejecutar_no_show(db: Session, tolerancia_min: int, ahora: datetime | None = None) -> dict:
    ahora = ahora or datetime.now()
    candidatas = (
        db.query(Reserva)
        .filter(Reserva.estado == "confirmada", Reserva.fecha <= ahora.date())
        .all()
    )
    vencidas = detectar_no_show(candidatas, ahora, tolerancia_min)
    for r in vencidas:
        r.estado = ESTADO_NO_ASISTIO
        nota = f"[RPA {ahora:%H:%M}] No asistió tras {tolerancia_min} min de tolerancia"
        r.descripcion = (f"{r.descripcion} · {nota}" if r.descripcion else nota)[:255]
    db.commit()
    liberadas = [
        {"idReserva": r.idReserva, "nombre": r.nombre, "mesa": r.mesa_id, "hora": r.hora.strftime("%H:%M")}
        for r in vencidas
    ]
    return {
        "revisadas": len(candidatas),
        "liberadas": liberadas,
        "resumen": f"{len(liberadas)} reserva(s) marcadas como 'No asistió' de {len(candidatas)} revisadas",
    }


# ------------------------------------------------------------
# recomendacion
# ------------------------------------------------------------

def ejecutar_recomendacion(db: Session) -> dict:
    platos = cargar_platos(db, dias=7)
    rec = recomendacion_diaria(platos)
    rec["resumen"] = rec["mensaje"]
    return rec


# ------------------------------------------------------------
# cierre_diario
# ------------------------------------------------------------

def ejecutar_cierre(db: Session, dia: date | None = None) -> dict:
    dia = dia or date.today()
    ventas = db.query(Venta).filter(func.date(Venta.fecha) == dia).all()
    total = float(sum((v.total or 0) for v in ventas))
    conteo: Counter[str] = Counter()
    ids = [v.idVenta for v in ventas]
    if ids:
        for d in db.query(DetalleVenta).filter(DetalleVenta.Ventas_idVenta.in_(ids)).all():
            nombre = d.platillo.nombre if d.platillo else f"Platillo {d.Platillos_idPlatillo}"
            conteo[nombre] += d.cantidad or 0
    reservas = db.query(Reserva).filter(Reserva.fecha == dia).all()
    estados = Counter((r.estado or "sin_estado") for r in reservas)
    top = [{"platillo": n, "cantidad": c} for n, c in conteo.most_common(3)]
    return {
        "fecha": dia.isoformat(),
        "ventas": len(ventas),
        "ingresos": round(total, 2),
        "ticket_promedio": round(total / len(ventas), 2) if ventas else 0,
        "top_platillos": top,
        "reservas": dict(estados),
        "resumen": f"{len(ventas)} ventas · S/ {total:.2f} · {len(reservas)} reservas "
                   f"({estados.get(ESTADO_NO_ASISTIO, 0)} no asistieron)",
    }
