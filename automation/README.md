# Automatización RPA y Agente D'Peñas (Avance 4)

## Procesos automatizados

| Flujo n8n | Programación | Endpoint FastAPI | Proceso manual que reemplaza |
|---|---|---|---|
| `01_no_show.json` | Cada 1 minuto | `POST /api/automatizacion/n8n/no_show` | El mozo revisaba de memoria qué clientes no llegaron para liberar la mesa |
| `02_recomendacion_diaria.json` | Diario 10:00 | `POST /api/automatizacion/n8n/recomendacion` | Decidir "a ojo" qué plato promocionar y redactar el mensaje del día |
| `03_cierre_diario.json` | Diario 21:15 | `POST /api/automatizacion/n8n/cierre_diario` | Consolidar las ventas del día en Excel |

n8n envía la cabecera `X-Automation-Key`, que debe coincidir con `AUTOMATION_API_KEY` en `backend/.env`.
Sin esa clave el backend responde 401 (y 503 si la clave no está configurada).

```mermaid
flowchart LR
    S[Schedule Trigger n8n] -->|HTTP POST + X-Automation-Key| A[FastAPI /api/automatizacion/n8n/tarea]
    A --> B{Tarea}
    B -->|no_show| C[Reservas confirmadas + 15 min sin llegada ni venta → estado no_asistio]
    B -->|recomendacion| D[Agente D'Peñas: plato estrella + plato a impulsar + combo -10 %]
    B -->|cierre_diario| E[Ventas, ingresos, top 3 platos, reservas por estado]
    C & D & E --> F[(PostgreSQL · Supabase)]
    A --> G[Bitácora → panel "Agente IA › Automatizaciones"]
    A --> H[Telegram opcional]
```

## Agente D'Peñas (recomendador)

`POST /api/agente/recomendar`

```json
{ "mensaje": "Somos 4, algo para compartir que pique, sin mariscos", "presupuesto_por_persona": 35 }
```

Ciclo del agente:

1. **Percibe**: lee la carta y las ventas reales de 30 días desde Supabase.
2. **Interpreta**: Gemini convierte el texto en preferencias con un prompt few-shot. Si la IA no está disponible (sin clave o sin cuota), usa un intérprete por reglas.
3. **Decide**: puntúa cada plato por preferencias, popularidad, presupuesto y tamaño del grupo; descarta los que violan restricciones (p. ej. alergia a mariscos).
4. **Actúa**: devuelve las 3 mejores recomendaciones con sus razones y un pedido sugerido para todo el grupo.

## Cómo ejecutarlo en local

1. Backend en la PC: `uvicorn app.main:app --reload` (desde `backend/`).
2. n8n en Docker (desde la raíz del repo):

   ```powershell
   docker compose --env-file backend/.env up n8n
   ```

3. Abrir http://localhost:5678, crear el usuario local de n8n e importar los tres archivos de `automation/n8n/` (menú *Import from File*). Dentro del contenedor también están en `/flujos`.
4. Activar cada flujo. Las ejecuciones aparecen en el panel web: módulo **Agente IA → Automatizaciones**.

Sin n8n, el botón **Ejecutar ahora** del panel dispara la misma tarea (origen "manual"), útil para la demo.

### Por línea de comandos (probado con n8n 2.49.8)

Cada flujo tiene dos disparadores: el **Schedule Trigger** (producción) y un
**Execute Workflow Trigger** ("Ejecución manual / subflujo"), necesario para ejecutarlo desde el CLI
o desde otro flujo. En Git Bash antepón `MSYS_NO_PATHCONV=1` para que no altere las rutas.

```powershell
# Importar (o actualizar) un flujo
docker exec cevicheria-n8n n8n import:workflow --input=/flujos/02_recomendacion_diaria.json
# Ejecutarlo una vez (otro puerto de broker porque n8n ya está corriendo)
docker exec -e N8N_RUNNERS_BROKER_PORT=5690 cevicheria-n8n n8n execute --id JnUDPUrL76fOseFG
# Activar la programación
docker exec cevicheria-n8n n8n publish:workflow --id=JnUDPUrL76fOseFG
docker restart cevicheria-n8n
```

IDs: `XIjLcfoNmTm1RNdM` (no-show), `JnUDPUrL76fOseFG` (recomendación diaria), `zNZckbhSFdwfhBrZ` (cierre diario).

> **Cuidado con el no-show sobre datos reales:** la primera vez marcará como "No asistió" todas las
> reservas confirmadas antiguas que no tengan venta asociada.

## Pruebas

`pytest tests/test_agente_automatizacion.py -v` usa SQLite en memoria (no toca Supabase):
interpretación del agente, exclusión por restricciones, pedido dentro del presupuesto,
recomendación diaria, rechazo sin clave, no-show solo de reservas vencidas sin venta,
cierre diario y bitácora.
