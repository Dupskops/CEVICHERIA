"""
Pruebas del Agente D'Peñas y de la automatización RPA (n8n).

Usan una base SQLite en memoria: no tocan la base de datos real de Supabase.
Ejecutar con: pytest tests/test_agente_automatizacion.py -v
"""

from datetime import date, datetime, time, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import get_settings
from app.database import Base, get_db
from app.main import app
from app.models.models import DetalleVenta, Platillo, Reserva, Usuario, Venta
from app.services import automation_service as auto
from app.services.agent_service import (
    Interpretacion,
    PlatoInfo,
    armar_pedido,
    interpretar_reglas,
    puntuar,
    recomendacion_diaria,
)

CLAVE = "clave-de-prueba"

# ============================================================
# Datos de prueba
# ============================================================

CARTA = [
    ("Ceviche Clásico", "Pescado fresco marinado en limón con cebolla, ají y cilantro", 25),
    ("Ceviche Mixto", "Mezcla de pescado, conchas, camarones y pulpo", 35),
    ("Chicharrón de Pescado", "Trozos de pescado empanizados y fritos, con yuca", 28),
    ("Jalea Mixta", "Fritura de pescado y mariscos con yuca y salsa criolla", 38),
    ("Sudado de Pescado", "Pescado cocido al vapor con tomate, cebolla y ají amarillo", 30),
    ("Leche de Tigre", "Clásico jugo de ceviche con trozos de pescado", 15),
    ("Parihuela", "Sopa concentrada de mariscos y pescado", 35),
]


def platos(vendidos=None):
    vendidos = vendidos or {}
    return [PlatoInfo(id=i + 1, nombre=n, descripcion=d, precio=p, vendidos=vendidos.get(n, 0)) for i, (n, d, p) in enumerate(CARTA)]


@pytest.fixture
def db_session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    db.add(Usuario(idUsuario=1, usuario="admin", clave="x", rol="admin"))
    for i, (n, d, p) in enumerate(CARTA):
        db.add(Platillo(idPlatillo=i + 1, nombre=n, descripcion=d, precio=p))
    db.commit()
    yield db
    db.close()


@pytest.fixture
def client(db_session, monkeypatch):
    monkeypatch.setattr(get_settings(), "AUTOMATION_API_KEY", CLAVE)
    monkeypatch.setattr(get_settings(), "GEMINI_API_KEY", "")  # sin IA: intérprete por reglas
    app.dependency_overrides[get_db] = lambda: db_session
    auto.limpiar_bitacora()
    yield TestClient(app)
    app.dependency_overrides.clear()


# ============================================================
# Agente: interpretación y decisión
# ============================================================

def test_interprete_reglas_extrae_preferencias_grupo_y_presupuesto():
    r = interpretar_reglas("Somos 4, queremos algo para compartir que pique, sin mariscos, S/ 35 cada uno")
    assert set(r["preferencias"]) >= {"compartir", "picante", "sin_mariscos"}
    assert r["comensales"] == 4
    assert r["presupuesto_por_persona"] == 35


def test_agente_excluye_mariscos_si_el_cliente_lo_pide():
    it = Interpretacion(["sin_mariscos"], 2, None, "reglas")
    nombres = [r["plato"].nombre for r in puntuar(platos(), it)]
    assert "Ceviche Mixto" not in nombres and "Jalea Mixta" not in nombres and "Parihuela" not in nombres
    assert "Ceviche Clásico" in nombres


def test_agente_prioriza_preferencia_y_popularidad():
    it = Interpretacion(["frito"], 2, None, "reglas")
    ranking = puntuar(platos({"Chicharrón de Pescado": 40, "Ceviche Clásico": 10}), it)
    assert ranking[0]["plato"].nombre == "Chicharrón de Pescado"
    assert any("frito" in r for r in ranking[0]["razones"])


def test_pedido_sugerido_cubre_al_grupo_y_respeta_presupuesto():
    it = Interpretacion(["compartir"], 4, 35.0, "reglas")
    pedido = armar_pedido(puntuar(platos(), it), it)
    assert pedido["items"]
    assert pedido["por_persona"] <= 35


def test_recomendacion_diaria_elige_estrella_y_plato_a_impulsar():
    rec = recomendacion_diaria(platos({"Ceviche Clásico": 50, "Leche de Tigre": 20, "Jalea Mixta": 1}))
    assert rec["estrella"]["nombre"] == "Ceviche Clásico"
    assert rec["a_impulsar"]["vendidos"] == 0
    assert rec["combo"]["precio_promo"] < rec["combo"]["precio_normal"]


def test_endpoint_recomendar(client):
    resp = client.post("/api/agente/recomendar", json={"mensaje": "algo calientito sin mariscos para 2"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["interpretacion"]["fuente"] == "reglas"
    assert "sin_mariscos" in data["interpretacion"]["preferencias"]
    assert all(r["nombre"] not in ("Parihuela", "Jalea Mixta", "Ceviche Mixto") for r in data["recomendaciones"])
    assert data["mensaje"]


# ============================================================
# Automatización RPA
# ============================================================

def test_n8n_sin_clave_es_rechazado(client):
    assert client.post("/api/automatizacion/n8n/no_show").status_code == 401
    assert client.post("/api/automatizacion/n8n/no_show", headers={"X-Automation-Key": "mala"}).status_code == 401


def test_no_show_libera_solo_reservas_vencidas_sin_venta(client, db_session):
    ahora = datetime.now()
    vencida = ahora - timedelta(minutes=40)
    futura = ahora + timedelta(hours=2)
    db_session.add_all([
        Reserva(idReserva=1, Usuarios_idUsuario=1, nombre="Vencida", fecha=vencida.date(), hora=vencida.time().replace(microsecond=0), estado="confirmada", mesa_id="M-01"),
        Reserva(idReserva=2, Usuarios_idUsuario=1, nombre="Futura", fecha=futura.date(), hora=futura.time().replace(microsecond=0), estado="confirmada", mesa_id="M-02"),
        Reserva(idReserva=3, Usuarios_idUsuario=1, nombre="Con venta", fecha=vencida.date(), hora=vencida.time().replace(microsecond=0), estado="confirmada", mesa_id="M-03"),
    ])
    db_session.add(Venta(idVenta=1, Reservas_idReserva=3, numero="V-1", total=Decimal("50")))
    db_session.commit()

    resp = client.post("/api/automatizacion/n8n/no_show", headers={"X-Automation-Key": CLAVE})
    assert resp.status_code == 200
    liberadas = [x["idReserva"] for x in resp.json()["resultado"]["liberadas"]]
    assert liberadas == [1]
    estados = {r.idReserva: r.estado for r in db_session.query(Reserva).all()}
    assert estados == {1: "no_asistio", 2: "confirmada", 3: "confirmada"}


def test_cierre_diario_y_bitacora(client, db_session):
    db_session.add(Reserva(idReserva=9, Usuarios_idUsuario=1, nombre="Ana", fecha=date.today(), hora=time(13, 0), estado="confirmada"))
    db_session.add(Venta(idVenta=5, Reservas_idReserva=9, numero="V-5", total=Decimal("75"), fecha=datetime.now()))
    db_session.add(DetalleVenta(Ventas_idVenta=5, Platillos_idPlatillo=1, cantidad=3, precio_unitario=Decimal("25"), subtotal=Decimal("75")))
    db_session.commit()

    resp = client.post("/api/automatizacion/n8n/cierre_diario", headers={"X-Automation-Key": CLAVE})
    assert resp.status_code == 200
    res = resp.json()["resultado"]
    assert res["ventas"] == 1 and res["ingresos"] == 75
    assert res["top_platillos"][0] == {"platillo": "Ceviche Clásico", "cantidad": 3}

    client.post("/api/automatizacion/n8n/recomendacion", headers={"X-Automation-Key": CLAVE})
    log = client.get("/api/automatizacion/ejecuciones", headers={"Authorization": "Bearer x"}).json()
    assert [e["tarea"] for e in log] == ["recomendacion", "cierre_diario"]
    assert all(e["origen"] == "n8n" for e in log)


def test_ejecucion_manual_requiere_sesion(client):
    assert client.post("/api/automatizacion/ejecutar/recomendacion").status_code == 401
    ok = client.post("/api/automatizacion/ejecutar/recomendacion", headers={"Authorization": "Bearer x"})
    assert ok.status_code == 200 and ok.json()["origen"] == "manual"
    assert client.post("/api/automatizacion/ejecutar/inventada", headers={"Authorization": "Bearer x"}).status_code == 404
