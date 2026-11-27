"""
Router de Automatización RPA — consumido por los flujos de n8n.

Dos grupos de rutas:
  * /api/automatizacion/n8n/{tarea}   → n8n, protegida con cabecera X-Automation-Key.
  * /api/automatizacion/...           → panel web (JWT), para ver la bitácora
                                         y ejecutar una tarea manualmente en la demo.
"""

import secrets

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.services import automation_service as auto
from app.services.auth import oauth2_scheme

router = APIRouter(prefix="/api/automatizacion", tags=["Automatización RPA"])


def verificar_clave(x_automation_key: str | None = Header(default=None)) -> None:
    clave = get_settings().AUTOMATION_API_KEY
    if not clave:
        raise HTTPException(status_code=503, detail="AUTOMATION_API_KEY no está configurada en el backend.")
    if not x_automation_key or not secrets.compare_digest(x_automation_key, clave):
        raise HTTPException(status_code=401, detail="Clave de automatización inválida.")


def _ejecutar(tarea: str, db: Session, origen: str) -> dict:
    if tarea not in auto.TAREAS:
        raise HTTPException(status_code=404, detail=f"Tarea desconocida: {tarea}")
    try:
        if tarea == "no_show":
            resultado = auto.ejecutar_no_show(db, get_settings().NO_SHOW_TOLERANCIA_MIN)
        elif tarea == "recomendacion":
            resultado = auto.ejecutar_recomendacion(db)
        else:
            resultado = auto.ejecutar_cierre(db)
    except Exception as exc:
        db.rollback()
        auto.registrar(tarea, origen, {"resumen": f"Error: {exc}"}, ok=False)
        raise HTTPException(status_code=500, detail=f"La tarea {tarea} falló: {exc}")
    return auto.registrar(tarea, origen, resultado)


@router.post("/n8n/{tarea}", dependencies=[Depends(verificar_clave)], summary="Ejecutar tarea desde n8n")
def ejecutar_desde_n8n(tarea: str, db: Session = Depends(get_db)):
    return _ejecutar(tarea, db, "n8n")


@router.post("/ejecutar/{tarea}", summary="Ejecutar tarea manualmente desde el panel")
def ejecutar_manual(tarea: str, db: Session = Depends(get_db), token: str = Depends(oauth2_scheme)):
    return _ejecutar(tarea, db, "manual")


@router.get("/tareas", summary="Catálogo de automatizaciones y su última ejecución")
def listar_tareas(token: str = Depends(oauth2_scheme)):
    historial = auto.bitacora()
    return [
        {
            "id": tid,
            **info,
            "ultima_ejecucion": next((h for h in historial if h["tarea"] == tid), None),
        }
        for tid, info in auto.TAREAS.items()
    ]


@router.get("/ejecuciones", summary="Bitácora de ejecuciones (últimas 50)")
def listar_ejecuciones(token: str = Depends(oauth2_scheme)):
    return auto.bitacora()
