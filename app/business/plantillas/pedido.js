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
  lista.append(resumen, filas);
  barra.append(lista, enviar);

  const total = () => {
    const monedas = new Set(pedido.map((p) => p.moneda));
    if (monedas.size !== 1 || pedido.some((p) => p.precio === null)) return '';
    return `${[...monedas][0]} ${monto(pedido.reduce((s, p) => s + p.precio * p.cantidad, 0))}`;
  };

  function pintar() {
    try {
      sessionStorage.setItem('pedido', JSON.stringify(pedido));
    } catch {
      /* sin almacenamiento, la lista dura lo que dura la página */
    }
    if (!pedido.length) {
      barra.remove();
      document.body.classList.remove('con-pedido');
      return;
    }
    const cantidad = pedido.reduce((s, p) => s + p.cantidad, 0);
    resumen.textContent = `${cantidad} ${cantidad === 1 ? 'producto' : 'productos'}${total() ? `, ${total()}` : ''}`;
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
    const texto = ['Hola, quiero hacer este pedido:', ...pedido.map((p) => `${p.cantidad} x ${p.nombre}${p.precio === null ? '' : ` (${p.moneda} ${monto(p.precio)})`}`), total() ? `Total: ${total()}` : ''];
    enviar.href = `https://wa.me/${numero}?text=${encodeURIComponent(texto.filter(Boolean).join('\n'))}`;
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
      setTimeout(() => (b.textContent = 'Agregar'), 1200);
      pintar();
    };
    b.addEventListener('click', agregar);
    b.addEventListener('keydown', (e) => e.key === ' ' && agregar(e));
  }
  pintar();
})();
