"""
Router del Agente D'Peñas — recomendación inteligente de platillos.
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.agent_service import PREFERENCIAS_VALIDAS, recomendar

router = APIRouter(prefix="/api/agente", tags=["Agente IA"])


class RecomendacionRequest(BaseModel):
    mensaje: str | None = Field(None, max_length=500, description="Pedido en lenguaje natural")
    comensales: int | None = Field(None, ge=1, le=20)
    presupuesto_por_persona: float | None = Field(None, gt=0, le=1000)
    preferencias: list[str] = Field(default_factory=list)
    usar_ia: bool = True

    model_config = {
        "json_schema_extra": {
            "example": {
                "mensaje": "Somos 4, algo para compartir que pique, sin mariscos",
                "comensales": 4,
                "presupuesto_por_persona": 35,
                "preferencias": [],
            }
        }
    }


@router.get("/preferencias", summary="Preferencias que entiende el agente")
def listar_preferencias():
    return sorted(PREFERENCIAS_VALIDAS)


@router.post("/recomendar", summary="Recomendar platillos y armar un pedido para el grupo")
async def recomendar_platillos(payload: RecomendacionRequest, db: Session = Depends(get_db)):
    return await recomendar(
        db,
        mensaje=payload.mensaje,
        preferencias=payload.preferencias,
        comensales=payload.comensales,
        presupuesto_por_persona=payload.presupuesto_por_persona,
        usar_ia=payload.usar_ia,
    )
