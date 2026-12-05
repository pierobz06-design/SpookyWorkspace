import fs from 'node:fs';
import path from 'node:path';

/**
 * Plantillas de soluciones para la fábrica de proyectos (§46). Cada una deja en la carpeta de la
 * demo los documentos de trabajo (requisitos, alcance, arquitectura sugerida y lista de entrega) y
 * las reglas de demo: privada, con datos de ejemplo identificados y separada del CRM y de Finanzas.
 * No genera código ni instala nada: la IA y el usuario lo construyen con las tecnologías que elijan.
 */

export const SOLUTION_TEMPLATES = {
  none: { label: 'Sin plantilla', summary: '' },
  'web-info': { label: 'Web informativa', summary: 'Sitio de pocas páginas para presentar el negocio y captar contactos.' },
  'web-reservas': { label: 'Web con reservas o citas', summary: 'Sitio con agenda: el cliente elige fecha y hora y el negocio gestiona las citas.' },
  tienda: { label: 'Tienda en línea', summary: 'Catálogo, carrito y pedido; el pago real solo con pasarela autorizada por el cliente.' },
  'sistema-interno': { label: 'Sistema interno', summary: 'Aplicación de gestión (registros, búsqueda, reportes) para el personal del negocio.' },
  automatizacion: { label: 'Automatización', summary: 'Proceso repetitivo que se hace solo (reportes, avisos, conciliaciones, integraciones).' },
} as const;
export type SolutionTemplate = keyof typeof SOLUTION_TEMPLATES;

const SCOPE: Record<Exclude<SolutionTemplate, 'none'>, { must: string[]; later: string[]; architecture: string[]; tests: string[] }> = {
  'web-info': {
    must: ['Inicio con propuesta de valor clara', 'Servicios', 'Sobre nosotros', 'Contacto: formulario, WhatsApp y mapa', 'Diseño adaptable al móvil', 'Textos y metadatos para buscadores'],
    later: ['Blog', 'Varios idiomas', 'Estadísticas de visitas'],
    architecture: ['Sitio estático (HTML/CSS) o generador de sitios estáticos', 'Formulario hacia el correo del negocio (servicio autorizado por el cliente)', 'Hosting estático y dominio propio del cliente'],
    tests: ['Se ve bien en móvil, tableta y escritorio', 'Todos los enlaces funcionan', 'El formulario llega (en demo: se simula y se indica)', 'Carga en menos de 3 s', 'Contraste y textos alternativos en imágenes'],
  },
  'web-reservas': {
    must: ['Catálogo de servicios con duración y precio', 'Calendario con horarios disponibles', 'Reserva con nombre y contacto (con aviso de privacidad)', 'Confirmación al cliente y aviso al negocio', 'Panel del negocio: ver, mover y cancelar citas', 'Diseño adaptable al móvil'],
    later: ['Recordatorios automáticos', 'Pago de adelanto', 'Varios profesionales o sedes'],
    architecture: ['Frontend web + API pequeña + base de datos', 'Autenticación para el panel del negocio', 'Zona horaria de Lima (America/Lima) en todo el sistema'],
    tests: ['No se puede reservar dos veces el mismo horario', 'Cancelar libera el horario', 'Horarios fuera de atención no aparecen', 'El panel exige inicio de sesión', 'Datos personales solo los necesarios'],
  },
  tienda: {
    must: ['Catálogo con fotos, precios y stock', 'Carrito', 'Pedido con datos de envío', 'Panel para gestionar productos y pedidos', 'Políticas de envío, cambios y privacidad', 'Diseño adaptable al móvil'],
    later: ['Pasarela de pago real (solo con cuenta del cliente y su autorización)', 'Cupones', 'Integración con facturación electrónica'],
    architecture: ['Plataforma de comercio electrónico o aplicación propia según volumen', 'Pasarela de pago del cliente (en la demo: pago simulado y claramente marcado)', 'Precios en soles con IGV visible'],
    tests: ['El stock baja con cada pedido', 'No se compra sin stock', 'Totales e IGV correctos', 'En la demo ningún pago es real', 'Panel protegido con inicio de sesión'],
  },
  'sistema-interno': {
    must: ['Inicio de sesión y roles', 'Registro, edición y búsqueda de los datos principales', 'Reportes exportables (CSV o Excel)', 'Historial de cambios', 'Copias de seguridad'],
    later: ['Integración con otros sistemas', 'Aplicación móvil', 'Paneles con gráficos'],
    architecture: ['Aplicación web con API y base de datos relacional', 'Roles y permisos mínimos', 'Despliegue en la nube del cliente o en su red'],
    tests: ['Cada rol ve solo lo que le corresponde', 'Validaciones en todos los formularios', 'Las búsquedas encuentran registros con tildes', 'La copia de seguridad se puede restaurar'],
  },
  automatizacion: {
    must: ['Descripción del proceso actual paso a paso', 'Qué dispara la automatización y qué resultado deja', 'Registro de cada ejecución', 'Aviso si algo falla', 'Modo de prueba sin efectos reales'],
    later: ['Panel de seguimiento', 'Más procesos'],
    architecture: ['Script o flujo programado con las herramientas oficiales del cliente', 'Credenciales del cliente guardadas fuera del código', 'Reintentos y registro de errores'],
    tests: ['El modo de prueba no envía ni modifica nada real', 'Un fallo se registra y avisa', 'Ejecutar dos veces no duplica resultados', 'Tiempo ahorrado medido antes y después'],
  },
};

const list = (items: string[]) => items.map((i) => `- [ ] ${i}`).join('\n');

/** Escribe los documentos de la plantilla en la carpeta de la demo (sin sobrescribir nada existente). */
export function applyTemplate(folder: string, template: SolutionTemplate, info: { company: string; opportunity: string; need: string }): string[] {
  if (template === 'none') return [];
  const t = SOLUTION_TEMPLATES[template];
  const s = SCOPE[template];
  const files: Record<string, string> = {
    'README.md': [
      `# Demo privada: ${info.opportunity}`,
      '',
      `**Cliente:** ${info.company} · **Tipo de solución:** ${t.label}`,
      '',
      `> DEMO PRIVADA. No se publica ni se envía sin autorización. Usa solo datos de ejemplo identificados (ver \`datos-demo/LEEME.md\`). No es un producto listo para producción hasta completar \`docs/CHECKLIST-ENTREGA.md\`.`,
      '',
      '## Qué resuelve',
      info.need || '(Describe aquí la necesidad del cliente con sus palabras.)',
      '',
      '## Cómo ejecutar la demo',
      '(Completa al construirla: requisitos, comando de inicio y dirección local.)',
      '',
      '## Documentos',
      '- `docs/REQUISITOS.md`: alcance, lo que queda fuera y arquitectura sugerida.',
      '- `docs/CHECKLIST-ENTREGA.md`: lo que falta para pasar de demo a entrega.',
      '',
    ].join('\n'),
    'docs/REQUISITOS.md': [
      `# Requisitos · ${t.label}`,
      '',
      t.summary,
      '',
      '## Imprescindible para la demo',
      list(s.must),
      '',
      '## Fuera del alcance inicial (posibles mejoras, se cotizan aparte)',
      list(s.later),
      '',
      '## Arquitectura sugerida (ajústala al caso)',
      s.architecture.map((a) => `- ${a}`).join('\n'),
      '',
      '## Pruebas mínimas',
      list(s.tests),
      '',
    ].join('\n'),
    'docs/CHECKLIST-ENTREGA.md': [
      '# De demo a entrega',
      '',
      'La demo sirve para mostrar la idea. Antes de entregar o publicar:',
      '',
      list([
        'Alcance y precio aceptados por el cliente (cotización aceptada en SpookyWorkspace)',
        'Datos de ejemplo reemplazados por datos reales que el cliente entregó y autorizó',
        'Pruebas de docs/REQUISITOS.md superadas',
        'Revisión de seguridad: sin claves en el código, accesos con contraseña, HTTPS',
        'Textos legales: privacidad (Ley 29733) y condiciones, si aplican',
        'Derechos de imágenes, textos y librerías verificados (licencias)',
        'Documentación de uso y de mantenimiento',
        'Copia de seguridad y forma de restaurarla',
        'Accesos (hosting, dominio, cuentas) a nombre del cliente',
        'Publicación autorizada por escrito por el cliente',
      ]),
      '',
    ].join('\n'),
    'datos-demo/LEEME.md': [
      '# Datos de ejemplo',
      '',
      'Todo lo que haya en esta carpeta es **inventado y está marcado como ejemplo** (nombres como «Cliente de ejemplo 1», precios con la etiqueta «ejemplo»).',
      'No se copian al CRM ni a Finanzas de SpookyWorkspace y no contienen datos personales reales.',
      '',
    ].join('\n'),
  };
  const written: string[] = [];
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(folder, rel);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx' });
    written.push(rel);
  }
  return written;
}

export function templateInstructions(template: SolutionTemplate): string {
  if (template === 'none') return '';
  return `Plantilla: ${SOLUTION_TEMPLATES[template].label}. Sigue docs/REQUISITOS.md (alcance imprescindible y pruebas mínimas) y marca en docs/CHECKLIST-ENTREGA.md lo que completes. Usa solo datos de ejemplo identificados en datos-demo/.`;
}
