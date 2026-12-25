// Lista de pedido: junta varios productos y los envía en un solo mensaje de WhatsApp.
(() => {
  const numero = document.body.dataset.whatsapp;
  const botones = document.querySelectorAll('.pedir');
  if (!numero) return;

  let pedido = [];
  try {
    pedido = JSON.parse(sessionStorage.getItem('pedido')) || [];
  } catch {
    pedido = [];
  }

  const crear = (tag, clase, texto) => {
    const e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto) e.textContent = texto;
    return e;
  };
  const monto = (n) => n.toLocaleString('es-PE', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const barra = crear('aside', 'pedido');
  barra.setAttribute('aria-label', 'Tu pedido');
  const lista = crear('details');
  const resumen = crear('summary');
  resumen.setAttribute('aria-live', 'polite');
  const filas = crear('ul');
  const enviar = crear('a', 'boton', 'Enviar pedido por WhatsApp');
  enviar.rel = 'noopener';
  const resumenBarra = crear('p');
  resumenBarra.setAttribute('aria-live', 'polite');
  lista.append(resumen, filas);
  barra.append(lista, enviar);

  // Con entrega: distrito, día y dedicatoria se piden antes de abrir WhatsApp.
  const entrega = document.body.dataset.entrega;
  let datos = {};
  try {
    datos = JSON.parse(sessionStorage.getItem('entrega')) || {};
  } catch {
    datos = {};
  }
  const ahora = new Date();
  const hoy = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
  if (!(datos.fecha >= hoy)) delete datos.fecha;
  const campo = (e) => {
    if (e.type === 'date') e.min = hoy;
    e.value = datos[e.dataset.dato] || '';
    e.addEventListener('input', () => {
      datos[e.dataset.dato] = e.value.trim();
      e.setCustomValidity('');
      try {
        sessionStorage.setItem('entrega', JSON.stringify(datos));
      } catch {
        /* sin almacenamiento, los datos duran lo que dura la página */
      }
      for (const otro of document.querySelectorAll(`[data-dato="${e.dataset.dato}"]`)) if (otro !== e) otro.value = e.value;
      if (pedido.length) enlazar();
    });
    return e;
  };
  const portada = document.querySelector('[data-entrega-portada]');
  if (portada) {
    portada.hidden = false;
    portada.querySelectorAll('[data-dato]').forEach(campo);
  }
  const ventana = crear('dialog', 'ventana');
  const ver = crear('button', 'boton', 'Completar pedido');
  if (entrega) {
    ventana.setAttribute('aria-label', 'Tu pedido');
    const cerrar = crear('button', 'cerrar', 'Seguir viendo');
    ver.type = cerrar.type = 'button';
    const etiqueta = (texto, dato, tipo) => {
      const l = crear('label', '', `${texto} `);
      const e = crear(tipo === 'texto' ? 'textarea' : 'input');
      if (tipo === 'fecha') e.type = 'date';
      else e.maxLength = tipo === 'texto' ? 200 : 60;
      if (tipo === 'texto') e.rows = 2;
      e.dataset.dato = dato;
      l.append(campo(e));
      return l;
    };
    const caja = crear('div', 'datos-entrega');
    caja.append(etiqueta('Distrito de entrega', 'distrito'), etiqueta('Día de entrega', 'fecha', 'fecha'));
    if (entrega === 'dedicatoria') caja.append(etiqueta('Dedicatoria (opcional)', 'dedicatoria', 'texto'));
    ventana.append(cerrar, crear('h2', '', 'Tu pedido'), filas, crear('p', 'suma'), caja, enviar);
    lista.remove();
    barra.replaceChildren(resumenBarra, ver);
    document.body.append(ventana);
    ver.addEventListener('click', () => ventana.showModal());
    cerrar.addEventListener('click', () => ventana.close());
    ventana.addEventListener('click', (e) => e.target === ventana && ventana.close());
    enviar.addEventListener('click', (e) => {
      const falta = [...caja.querySelectorAll('input')].find((x) => !x.value.trim() || !x.checkValidity());
      if (!falta) return;
      e.preventDefault();
      if (!falta.value.trim()) falta.setCustomValidity(falta.type === 'date' ? 'Elige el día de entrega.' : 'Escribe el distrito de entrega.');
      falta.reportValidity();
    });
  }

  const total = () => {
    const monedas = new Set(pedido.map((p) => p.moneda));
    if (monedas.size !== 1 || pedido.some((p) => p.precio === null)) return '';
    return `${[...monedas][0]} ${monto(pedido.reduce((s, p) => s + p.precio * p.cantidad, 0))}`;
  };

  function enlazar() {
    const dia = datos.fecha ? datos.fecha.split('-').reverse().join('/') : '';
    const texto = [
      'Hola, quiero hacer este pedido:',
      ...pedido.map((p) => `${p.cantidad} x ${p.nombre}${p.precio === null ? '' : ` (${p.moneda} ${monto(p.precio)})`}`),
      total() ? `Total: ${total()}${entrega ? ', sin contar el envío' : ''}` : '',
      ...(entrega ? [datos.distrito && `Distrito: ${datos.distrito}`, dia && `Día: ${dia}`, entrega === 'dedicatoria' && datos.dedicatoria && `Dedicatoria: ${datos.dedicatoria}`] : []),
    ];
    enviar.href = `https://wa.me/${numero}?text=${encodeURIComponent(texto.filter(Boolean).join('\n'))}`;
  }

  function pintar() {
    try {
      sessionStorage.setItem('pedido', JSON.stringify(pedido));
    } catch {
      /* sin almacenamiento, la lista dura lo que dura la página */
    }
    if (!pedido.length) {
      barra.remove();
      if (ventana.open) ventana.close();
      document.body.classList.remove('con-pedido');
      return;
    }
    const cantidad = pedido.reduce((s, p) => s + p.cantidad, 0);
    resumen.textContent = `${cantidad} ${cantidad === 1 ? 'producto' : 'productos'}${total() ? `, ${total()}` : ''}`;
    if (entrega) {
      resumenBarra.textContent = resumen.textContent;
      ventana.querySelector('.suma').textContent = total() ? `Total ${total()}, sin contar el envío` : '';
    }
    filas.replaceChildren(
      ...pedido.map((p) => {
        const fila = crear('li');
        const quitar = crear('button', '', 'Quitar');
        quitar.type = 'button';
        quitar.setAttribute('aria-label', `Quitar ${p.nombre}`);
        quitar.addEventListener('click', () => {
          pedido = pedido.filter((x) => x !== p);
          pintar();
        });
        fila.append(crear('span', '', `${p.cantidad} x ${p.nombre}`), quitar);
        return fila;
      }),
    );
    enlazar();
    if (!barra.isConnected) document.body.append(barra);
    document.body.classList.add('con-pedido');
  }

  for (const b of botones) {
    b.textContent = 'Agregar';
    b.setAttribute('role', 'button');
    b.setAttribute('aria-label', `Agregar ${b.dataset.nombre} al pedido`);
    const agregar = (e) => {
      e.preventDefault();
      const ya = pedido.find((p) => p.nombre === b.dataset.nombre);
      if (ya) ya.cantidad += 1;
      else pedido.push({ nombre: b.dataset.nombre, precio: b.dataset.precio ? Number(b.dataset.precio) : null, moneda: b.dataset.moneda, cantidad: 1 });
      b.textContent = 'Agregado';
      b.classList.add('listo');
      setTimeout(() => {
        b.textContent = 'Agregar';
        b.classList.remove('listo');
      }, 1200);
      pintar();
    };
    b.addEventListener('click', agregar);
    b.addEventListener('keydown', (e) => e.key === ' ' && agregar(e));
  }
  pintar();
})();
