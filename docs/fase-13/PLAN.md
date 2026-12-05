# Fase 13 — Finanzas

**Objetivo (§49, §60):** ingresos y gastos reales, costos de proyectos, pagos pendientes, recurrentes, rentabilidad, presupuestos, cotizaciones, costo de IA y obligaciones próximas. Información accionable y exportable, en soles por defecto.

## Reglas aplicadas
- **Solo dinero real**: una cotización aceptada se registra como «por cobrar» (botón en la oportunidad) y pasa a ingreso solo al marcar «Ya lo cobré». Nada potencial se suma como cobrado.
- **Sin conexión bancaria ni operaciones financieras**: la app solo registra.
- **Monedas**: PEN por defecto; cada moneda se suma por separado (no se inventan tipos de cambio).
- **Sin gráficos decorativos**: tarjetas con cifras y listas accionables.
- Borrados y cambios quedan en la auditoría.

## Qué se construyó
- `app/business/finances.ts`, migración 11 (`fin_entries`, `fin_recurring`).
- Página **Finanzas**: mes navegable; cobrado, pagado, resultado, por cobrar y por pagar; obligaciones y cobros próximos (30 días) y vencidos con «Ya lo cobré / Ya lo pagué»; movimientos; rentabilidad por proyecto (cobrado − pagado); presupuesto mensual por negocio; recurrentes; uso de IA del mes (el equivalente de API se muestra como estimación, no como gasto); exportación CSV para Excel (con protección contra inyección de fórmulas).
- **Recurrentes**: se generan como «por pagar/por cobrar» en su fecha, una sola vez, conservando el día original (31 → 30 de noviembre → 31 de diciembre).
- **Inicio**: cobros y pagos vencidos o para hoy aparecen en «Requiere tu atención».

## Pruebas
- `tests/finances.test.ts` (6) y E2E «finanzas». Base vacía verificada (§57).

## Límites
- No emite comprobantes electrónicos (SUNAT) ni calcula impuestos a pagar: solo registra. Para declaraciones, consultar a un contador.
