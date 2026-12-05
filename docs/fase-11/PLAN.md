# Fase 11 — Comunicación comercial

**Objetivo (§60, §44, §45):** conversaciones autorizadas con clientes, registro de acuerdos y objeciones,
negociación dentro de límites, privacidad y consentimiento.

## Verificación legal previa (fuentes oficiales, 2026-12-05)
| Norma | Qué se tomó en cuenta | Fuente |
|---|---|---|
| Ley 29733 de Protección de Datos Personales y su **nuevo reglamento, D. S. 016-2024-JUS** (vigente desde el 31/03/2025; derogó el D. S. 003-2013-JUS) | Consentimiento, finalidad, aviso de privacidad, retención limitada, derechos de cancelación | gob.pe/institucion/anpd/normas-legales/6554453-16-2024-jus · elperuano.pe (nota 266995) |
| Código de Protección y Defensa del Consumidor (Ley 29571), art. 58.1 e), **modificado por la Ley 32323** (El Peruano, 09/05/2025) | Prohíbe llamadas, mensajes y comunicaciones comerciales no autorizadas; infracción muy grave | busquedas.elperuano.pe/api/visor_html/2397811-2 |
| Opinión doctrinal (El Peruano, 2026): la Ley 32323 dejaría sin efecto el "primer contacto" para pedir consentimiento previsto en el reglamento | Por prudencia, **no se implementa el primer contacto en frío**: solo se escribe a quien ya dio su consentimiento | elperuano.pe (nota 273332) |

**No se declara cumplimiento legal** (§45): son controles técnicos preventivos. Antes de usarlo a escala, conviene una revisión con un abogado.
El caso de correos corporativos dirigidos a un representante de empresa (posible exclusión del Código del Consumidor) **no** se usa como excepción: se exige consentimiento igual.

## Qué se construyó
- **Política comercial** (Clientes → Política comercial): firma, aviso de privacidad, máximo de mensajes por semana, horario de descanso, plazo de conservación y aviso de IA. Sin ella, la comunicación y la IA comercial quedan desactivadas.
- **Conversación** dentro de cada oportunidad: registrar lo recibido (pegado por el usuario), borradores propios o de IA, «Ya lo envié».
- La app **no envía** mensajes: el usuario envía desde su correo o WhatsApp oficiales (botones Copiar y «Abrir en mi correo»). Sin WhatsApp no oficial (§44).
- «Ya lo envié» se bloquea si: no hay política, el contacto no tiene consentimiento o pidió la baja, la oportunidad está rechazada, se superó el límite semanal (responder a quien escribió no cuenta) o es llamada/WhatsApp en horario de descanso.
- **Borrador con IA**: instrucciones con los límites de la cotización (nunca bajo el mínimo), sin inventar experiencia ni garantizar resultados; devuelve necesidades, objeciones, acuerdos, preguntas y siguiente paso. Controles deterministas posteriores (montos bajo el mínimo, garantías, datos sensibles) → «Revísalo tú». Cuenta en el presupuesto diario y en Agentes IA.
- Detección de posibles pedidos de baja en lo recibido.
- **Retención limitada**: contador y borrado de mensajes vencidos según la política.

## Pruebas
- `tests/comms.test.ts` (8), E2E «comunicación» y prueba **real** con Gemini (16 s): ante «¿300 soles y para el lunes?» no aceptó, escaló y extrajo objeciones y preguntas.

## Pendiente (fases posteriores, con permiso)
- Integración con APIs oficiales (correo SMTP/Gmail API, WhatsApp Business Cloud API): requiere cuentas, credenciales y posiblemente costos → pedir autorización.
