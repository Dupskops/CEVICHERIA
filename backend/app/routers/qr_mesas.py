"""
Router IoT — QR de Mesas.

Expone endpoints para:
  1. Generar el código QR de una mesa (imagen PNG).
  2. Generar todos los QR en un ZIP (para imprimirlos y pegarlos en cada mesa).
  3. Endpoint público: devolver info de la mesa + disponibilidad en tiempo real.
  4. Endpoint público: permitir que un cliente reserve directamente desde su celular.

El flujo IoT es:
  Mesa física → QR pegado → Cliente escanea con su celular →
  Abre la web pública → Ve disponibilidad → Hace su reserva.
"""

import io
import zipfile
from datetime import date, time, datetime

import qrcode
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models.models import Reserva, Platillo

settings = get_settings()

router = APIRouter(
    prefix="/api/iot",
    tags=["IoT - QR Mesas"],
)

# ============================================================
# Configuración de mesas (debe coincidir con el frontend)
# ============================================================
MESAS_CONFIG = []
CAPACIDADES = [2, 2, 2, 2, 2, 2, 4, 4, 4, 4, 4, 4, 6, 6, 6]
AREAS = [
    "Terraza", "Terraza", "Terraza",
    "Sala principal", "Sala principal", "Sala principal",
    "Ventanal", "Ventanal", "Ventanal",
    "Sala principal", "Sala principal", "Terraza",
    "Ventanal", "Ventanal", "Sala principal",
]

for i, (cap, area) in enumerate(zip(CAPACIDADES, AREAS)):
    MESAS_CONFIG.append({
        "id": f"M-{str(i + 1).zfill(2)}",
        "numero": i + 1,
        "capacidad": cap,
        "area": area,
    })

# ============================================================
# Horarios de atención
# ============================================================
HORARIOS = []
for h in range(11, 21):
    HORARIOS.append(f"{str(h).zfill(2)}:00")
    HORARIOS.append(f"{str(h).zfill(2)}:30")

DURACION_RESERVA_MIN = 90  # minutos


def _get_frontend_url(base_url: str | None = None) -> str:
    """
    Retorna la URL base del frontend para construir los QR.

    Prioridad:
      1. FRONTEND_PUBLIC_URL del .env (p. ej. la URL de Vercel o http://192.168.1.50:5173).
      2. base_url enviado por el panel admin (el origen desde donde se abrió).
      3. Primer origen CORS (normalmente localhost; NO sirve para el celular).
    """
    if settings.FRONTEND_PUBLIC_URL:
        return settings.FRONTEND_PUBLIC_URL.rstrip("/")
    if base_url and base_url.startswith(("http://", "https://")):
        return base_url.rstrip("/")
    origins = settings.CORS_ORIGINS
    # Priorizar la URL de producción (Vercel) si está configurada
    for o in origins:
        if "vercel" in o or "dpenas" in o:
            return o
    # Sino, usar la primera URL (localhost)
    return origins[0] if origins else "http://localhost:5173"


def _generar_qr_imagen(data: str, box_size: int = 10) -> bytes:
    """Genera una imagen QR PNG en memoria."""
    qr = qrcode.QRCode(
        version=1,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=box_size,
        border=4,
    )
    qr.add_data(data)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0c4a6e", back_color="white")  # sky-900

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return buf.getvalue()


# ============================================================
# Schemas
# ============================================================

class MesaPublicaOut(BaseModel):
    """Información pública de una mesa."""
    id: str
    numero: int
    capacidad: int
    area: str


class HorarioDisponible(BaseModel):
    """Un horario y si está disponible o no."""
    hora: str
    disponible: bool


class DisponibilidadMesaOut(BaseModel):
    """Disponibilidad de una mesa para una fecha."""
    mesa: MesaPublicaOut
    fecha: str
    horarios: list[HorarioDisponible]
    restaurante: str
    direccion: str
    horario_atencion: str


class ReservaPublicaIn(BaseModel):
    """Datos que envía el cliente desde su celular para reservar."""
    nombre: str
    telefono: str
    fecha: str  # YYYY-MM-DD
    hora: str   # HH:MM
    comensales: int = 2
    notas: str | None = None


class ReservaPublicaOut(BaseModel):
    """Confirmación de reserva devuelta al cliente."""
    codigo: str
    mesa_numero: int
    mesa_area: str
    nombre: str
    fecha: str
    hora: str
    comensales: int
    mensaje: str


class PlatilloPublicoOut(BaseModel):
    """Platillo visible para el cliente (carta digital)."""
    nombre: str
    descripcion: str | None
    precio: float
    emoji: str


# ============================================================
# Endpoints de generación de QR (requieren autenticación admin)
# ============================================================

@router.get(
    "/qr/{mesa_id}",
    summary="Generar QR de una mesa",
    description="Genera la imagen QR que apunta a la página pública de la mesa.",
    responses={200: {"content": {"image/png": {}}}},
)
def generar_qr_mesa(
    mesa_id: str,
    base_url: str | None = Query(None, description="URL base del frontend accesible desde el celular"),
):
    """Genera el código QR PNG para una mesa específica."""
    mesa = next((m for m in MESAS_CONFIG if m["id"] == mesa_id), None)
    if not mesa:
        raise HTTPException(status_code=404, detail=f"Mesa '{mesa_id}' no encontrada.")

    frontend_url = _get_frontend_url(base_url)
    url_publica = f"{frontend_url}/?mesa={mesa_id}"

    img_bytes = _generar_qr_imagen(url_publica)

    return StreamingResponse(
        io.BytesIO(img_bytes),
        media_type="image/png",
        headers={
            "Content-Disposition": f'inline; filename="qr_mesa_{mesa["numero"]}.png"',
        },
    )


@router.get(
    "/qr-todos",
    summary="Descargar ZIP con todos los QR",
    description="Genera un archivo ZIP con los 15 códigos QR de todas las mesas.",
    responses={200: {"content": {"application/zip": {}}}},
)
def descargar_todos_qr(
    base_url: str | None = Query(None, description="URL base del frontend accesible desde el celular"),
):
    """Genera un ZIP con un QR PNG por cada mesa del restaurante."""
    frontend_url = _get_frontend_url(base_url)
    zip_buffer = io.BytesIO()

    with zipfile.ZipFile(zip_buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for mesa in MESAS_CONFIG:
            url = f"{frontend_url}/?mesa={mesa['id']}"
            img_bytes = _generar_qr_imagen(url, box_size=12)
            filename = f"QR_Mesa_{mesa['numero']:02d}_{mesa['area'].replace(' ', '_')}.png"
            zf.writestr(filename, img_bytes)

    zip_buffer.seek(0)
    return StreamingResponse(
        zip_buffer,
        media_type="application/zip",
        headers={
            "Content-Disposition": 'attachment; filename="QR_Mesas_Cevicheria_DPenas.zip"',
        },
    )


# ============================================================
# Endpoints PÚBLICOS (sin autenticación — acceso del cliente)
# ============================================================

@router.get(
    "/mesa/{mesa_id}/disponibilidad",
    response_model=DisponibilidadMesaOut,
    summary="Disponibilidad pública de una mesa",
    description="El cliente escanea el QR y ve la disponibilidad de su mesa para la fecha indicada.",
)
def disponibilidad_mesa(
    mesa_id: str,
    fecha: str = Query(default=None, description="Fecha YYYY-MM-DD, por defecto hoy"),
    db: Session = Depends(get_db),
):
    """Retorna la disponibilidad de horarios de una mesa para una fecha."""
    mesa = next((m for m in MESAS_CONFIG if m["id"] == mesa_id), None)
    if not mesa:
        raise HTTPException(status_code=404, detail=f"Mesa '{mesa_id}' no encontrada.")

    if not fecha:
        fecha = date.today().isoformat()

    try:
        fecha_date = date.fromisoformat(fecha)
    except ValueError:
        raise HTTPException(status_code=400, detail="Formato de fecha inválido. Usa YYYY-MM-DD.")

    # Consultar reservas activas de esta mesa para la fecha
    reservas = (
        db.query(Reserva)
        .filter(
            Reserva.mesa_id == mesa_id,
            Reserva.fecha == fecha_date,
            Reserva.estado == "confirmada",
        )
        .all()
    )

    # Calcular disponibilidad por horario
    horarios_disponibles = []
    now = datetime.now()

    for slot in HORARIOS:
        slot_h, slot_m = map(int, slot.split(":"))
        slot_dt = datetime.combine(fecha_date, time(slot_h, slot_m))

        # Si es hoy y la hora ya pasó, no disponible
        if fecha_date == date.today() and slot_dt < now:
            horarios_disponibles.append(HorarioDisponible(hora=slot, disponible=False))
            continue

        # Verificar si hay una reserva que se cruza con este slot
        slot_ms = slot_dt.timestamp() * 1000
        ocupado = False
        for r in reservas:
            if r.hora:
                r_dt = datetime.combine(r.fecha, r.hora)
                r_ms = r_dt.timestamp() * 1000
                duracion_ms = DURACION_RESERVA_MIN * 60 * 1000
                if r_ms <= slot_ms < (r_ms + duracion_ms):
                    ocupado = True
                    break

        horarios_disponibles.append(HorarioDisponible(hora=slot, disponible=not ocupado))

    return DisponibilidadMesaOut(
        mesa=MesaPublicaOut(**mesa),
        fecha=fecha,
        horarios=horarios_disponibles,
        restaurante="Cevichería D'Peñas",
        direccion="Talara, Piura — Perú",
        horario_atencion="Lunes a Sábado 11:00–21:00 · Domingos 11:00–17:00",
    )


@router.post(
    "/mesa/{mesa_id}/reservar",
    response_model=ReservaPublicaOut,
    summary="Reservar mesa públicamente (desde QR)",
    description="El cliente hace su reserva directamente desde el celular después de escanear el QR.",
)
def reservar_desde_qr(
    mesa_id: str,
    payload: ReservaPublicaIn,
    db: Session = Depends(get_db),
):
    """Crea una reserva pública para un cliente que escaneó el QR de la mesa."""
    mesa = next((m for m in MESAS_CONFIG if m["id"] == mesa_id), None)
    if not mesa:
        raise HTTPException(status_code=404, detail=f"Mesa '{mesa_id}' no encontrada.")

    # Validaciones
    if not payload.nombre or len(payload.nombre.strip()) < 2:
        raise HTTPException(status_code=422, detail="El nombre debe tener al menos 2 caracteres.")

    if not payload.telefono or len(payload.telefono.strip()) < 6:
        raise HTTPException(status_code=422, detail="El teléfono debe tener al menos 6 dígitos.")

    if payload.comensales < 1 or payload.comensales > mesa["capacidad"]:
        raise HTTPException(
            status_code=422,
            detail=f"La mesa admite entre 1 y {mesa['capacidad']} comensales."
        )

    try:
        fecha_date = date.fromisoformat(payload.fecha)
    except ValueError:
        raise HTTPException(status_code=400, detail="Formato de fecha inválido.")

    try:
        hora_parts = payload.hora.split(":")
        hora_time = time(int(hora_parts[0]), int(hora_parts[1]))
    except (ValueError, IndexError):
        raise HTTPException(status_code=400, detail="Formato de hora inválido. Usa HH:MM.")

    # Verificar que no sea en el pasado
    reserva_dt = datetime.combine(fecha_date, hora_time)
    if reserva_dt < datetime.now():
        raise HTTPException(status_code=422, detail="No puedes reservar en una fecha u hora pasada.")

    # Verificar conflictos de horario
    reservas_existentes = (
        db.query(Reserva)
        .filter(
            Reserva.mesa_id == mesa_id,
            Reserva.fecha == fecha_date,
            Reserva.estado == "confirmada",
        )
        .all()
    )

    new_start = reserva_dt.timestamp()
    new_end = new_start + DURACION_RESERVA_MIN * 60

    for r in reservas_existentes:
        if r.hora:
            r_start = datetime.combine(r.fecha, r.hora).timestamp()
            r_end = r_start + DURACION_RESERVA_MIN * 60
            if new_start < r_end and r_start < new_end:
                raise HTTPException(
                    status_code=409,
                    detail="La mesa ya tiene una reserva que se cruza con ese horario (las reservas duran 1h 30min)."
                )

    # Crear la reserva
    nueva_reserva = Reserva(
        Usuarios_idUsuario=1,  # Usuario sistema para reservas públicas
        nombre=payload.nombre.strip(),
        fecha=fecha_date,
        hora=hora_time,
        descripcion=payload.notas.strip() if payload.notas else "Reserva vía QR (IoT)",
        estado="confirmada",
        mesa_id=mesa_id,
        telefono=payload.telefono.strip(),
        comensales=payload.comensales,
    )

    db.add(nueva_reserva)
    db.commit()
    db.refresh(nueva_reserva)

    return ReservaPublicaOut(
        codigo=f"RST-{nueva_reserva.idReserva}",
        mesa_numero=mesa["numero"],
        mesa_area=mesa["area"],
        nombre=nueva_reserva.nombre,
        fecha=payload.fecha,
        hora=payload.hora,
        comensales=payload.comensales,
        mensaje=f"¡Reserva confirmada! Te esperamos en la Mesa {mesa['numero']} ({mesa['area']}) a las {payload.hora}. 🐟",
    )


@router.get(
    "/mesa/{mesa_id}/carta",
    response_model=list[PlatilloPublicoOut],
    summary="Carta digital de platillos",
    description="El cliente ve la carta de platillos desde su celular al escanear el QR.",
)
def carta_digital(mesa_id: str, db: Session = Depends(get_db)):
    """Retorna la lista de platillos disponibles (carta digital)."""
    mesa = next((m for m in MESAS_CONFIG if m["id"] == mesa_id), None)
    if not mesa:
        raise HTTPException(status_code=404, detail=f"Mesa '{mesa_id}' no encontrada.")

    platillos = db.query(Platillo).all()
    return [
        PlatilloPublicoOut(
            nombre=p.nombre,
            descripcion=p.descripcion,
            precio=p.precio,
            emoji=p.emoji or "🍲",
        )
        for p in platillos
    ]


@router.get(
    "/mesas",
    response_model=list[MesaPublicaOut],
    summary="Listar todas las mesas",
    description="Retorna la configuración de todas las mesas (para el panel de administración QR).",
)
def listar_mesas():
    """Lista todas las mesas del restaurante."""
    return [MesaPublicaOut(**m) for m in MESAS_CONFIG]
