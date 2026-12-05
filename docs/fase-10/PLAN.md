# Fase 10 — Primer flujo comercial

**Objetivo (§60):** recorrer de punta a punta, con datos reales del usuario, el flujo
empresa autorizada → oportunidad → demo privada → pruebas → cotización → propuesta.
Se prioriza la utilidad comercial sobre la automatización avanzada (§41).

## Qué se construyó
| Paso | Dónde | Controles |
|---|---|---|
| Empresa y oportunidad | Clientes (Fase 9) | Consentimiento obligatorio para contactar (§45) |
| Demo privada | Botón «Crear demo privada» en la oportunidad → proyecto con carpeta, vinculado al negocio y a la oportunidad | Instrucciones fijas: no publicar, no desplegar, sin datos personales reales (§46) |
| Pruebas | Pestaña Ejecutar del proyecto + IA (Fases 3–5) | Supervisión del proyecto |
| Cotización | «Nueva cotización» en la oportunidad | Motor determinista en céntimos (§47): la IA no fija precios |
| Propuesta | «Descargar propuesta» (HTML listo para imprimir a PDF) o «Guardar en el proyecto» (`propuestas/`) | Nunca muestra costos internos, margen ni mínimo |

## Motor de precios (§47)
- Costo = horas × costo interno por hora + costos directos.
- Contingencia (15 % por defecto) y margen (30 % por defecto), ajustables.
- Mínimo = costo + contingencia (o el que fije el usuario). Recomendado = mínimo × (1 + margen).
- Ofrecer por debajo del mínimo: se puede guardar, pero **no se puede marcar como enviada sin aprobación expresa** (queda en la auditoría).
- Marcar como enviada exige un contacto con consentimiento registrado.
- IGV 18 % opcional y separado; mantenimiento mensual opcional; validez de 1 a 180 días.
- Una cotización enviada o aceptada no se edita ni se borra: se crea otra versión (COT-AAAA-NNNN).

## Riesgos y límites
- El IGV y la facturación electrónica (SUNAT) no se emiten aquí: la propuesta no es un comprobante de pago. Finanzas llega en la Fase 13.
- El envío real al cliente (correo/WhatsApp) es de la Fase 11 y requiere verificar la Ley 29733 antes.
- Investigación de empresas con IA: se hace en el chat de un proyecto de investigación; la app no raspa sitios ni compra bases de datos (§42).

## Criterios de aceptación
- Pruebas: `tests/quotes.test.ts` (cálculo, validación, aprobación, consentimiento, numeración, demo, propuesta sin costos internos ni HTML inyectado) y E2E «flujo comercial».
- Comprobación del usuario: registrar una empresa real autorizada, crear la demo, cotizar y descargar la propuesta.
