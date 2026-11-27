"""
Configuración centralizada del backend.
Carga las variables de entorno desde .env usando pydantic-settings.
"""

from pydantic_settings import BaseSettings
from functools import lru_cache


class Settings(BaseSettings):
    """Configuración de la aplicación cargada desde variables de entorno."""

    # --- Aplicación ---
    APP_NAME: str = "Cevichería D'Peñas - API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = True

    # --- Base de Datos (PostgreSQL / Supabase) ---
    DATABASE_URL: str = "postgresql+psycopg://user:password@localhost:5432/cevicheria_db"

    # --- Google Gemini API ---
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-3.8-flash"

    # --- Seguridad ---
    SECRET_KEY: str = ""

    # --- CORS ---
    CORS_ORIGINS: list[str] = ["http://localhost:5173", "http://localhost:3000"]
    # Permite orígenes de la red local (celular conectado a la misma WiFi que la PC)
    CORS_ORIGIN_REGEX: str = (
        r"^https?://(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}"
        r"|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$"
    )

    # --- IoT / QR ---
    # URL pública del frontend que se codifica en los QR de las mesas.
    # Ej. local: http://192.168.1.50:5173  |  Producción: https://cevicheria-dpenas.vercel.app
    FRONTEND_PUBLIC_URL: str = ""

    # --- Automatización RPA (n8n) ---
    # Clave compartida que n8n envía en la cabecera X-Automation-Key.
    # Si está vacía, los endpoints de automatización responden 503.
    AUTOMATION_API_KEY: str = ""
    # Minutos de tolerancia antes de marcar una reserva como "no_asistio".
    NO_SHOW_TOLERANCIA_MIN: int = 15

    model_config = {
        "env_file": ".env",
        "env_file_encoding": "utf-8",
        "case_sensitive": True,
    }


@lru_cache()
def get_settings() -> Settings:
    """Retorna la instancia de Settings cacheada (singleton)."""
    return Settings()
