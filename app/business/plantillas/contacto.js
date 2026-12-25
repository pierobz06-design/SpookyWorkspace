const LIMITES = { nombre: 80, contacto: 120, mensaje: 1000 };

const pagina = (texto, status) =>
  new Response(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Contacto</title><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"></head><body><p>${texto}</p><p><a href="/">Volver</a></p></body></html>`, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function onRequestPost({ request, env }) {
  if (Number(request.headers.get('content-length') ?? 0) > 20000) return pagina('El mensaje es demasiado largo.', 413);
  let datos;
  try {
    datos = await request.formData();
  } catch {
    return pagina('No se pudo leer el formulario.', 400);
  }
  if (datos.get('trampa')) return pagina('Gracias.', 200);
  for (const [campo, max] of Object.entries(LIMITES)) {
    const valor = datos.get(campo);
    if (typeof valor !== 'string' || !valor.trim() || valor.length > max) return pagina('Revisa los datos e inténtalo otra vez.', 400);
  }
  const contacto = datos.get('contacto').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contacto) && !/^\+?[\d\s-]{7,15}$/.test(contacto)) return pagina('Escribe un teléfono o un correo válido.', 400);

  if (!env.TURNSTILE_SECRET) return pagina('Esta es una demo: el mensaje no se guardó ni se envió.', 200);
  const control = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: String(datos.get('cf-turnstile-response') ?? '') }),
  });
  if (!(await control.json()).success) return pagina('No se pudo comprobar el envío. Inténtalo otra vez.', 403);
  return pagina('Recibimos la prueba. Falta indicar a dónde se envían los mensajes.', 200);
}
