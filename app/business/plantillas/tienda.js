// Portada que cambia, carruseles, aparición al bajar y filtro por presupuesto.
(() => {
  const quieto = matchMedia('(prefers-reduced-motion: reduce)');
  const crear = (tag, clase, texto) => {
    const e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto) e.textContent = texto;
    return e;
  };
  const icono = (trazo) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', trazo);
    s.append(p);
    return s;
  };
  const boton = (nombre, clase, trazo) => {
    const b = crear('button', clase);
    b.type = 'button';
    b.setAttribute('aria-label', nombre);
    if (trazo) b.append(icono(trazo));
    return b;
  };

  const escena = document.querySelector('[data-escena]');
  const tomas = escena ? [...escena.querySelectorAll('.toma')] : [];
  if (escena && (tomas.length > 1 || !quieto.matches)) {
    const portada = escena.closest('.portada');
    const mandos = crear('div', 'mandos');
    const puntos = tomas.length > 1 ? tomas.map((toma, n) => boton(`Ver ${toma.querySelector('img').alt || `foto ${n + 1}`}`, 'punto')) : [];
    let actual = 0;
    let pausado = quieto.matches;
    const ir = (n) => {
      actual = n;
      tomas.forEach((x, i) => x.classList.toggle('activa', i === n));
      puntos.forEach((x, i) => x.setAttribute('aria-current', String(i === n)));
      portada.dataset.tono = n;
    };
    const pausa = boton('', '');
    const pintar = () => {
      pausa.replaceChildren(icono(pausado ? 'M8 5l11 7-11 7z' : 'M9 5v14M15 5v14'));
      pausa.setAttribute('aria-label', pausado ? 'Reanudar movimiento' : 'Pausar movimiento');
      document.body.classList.toggle('quieto', pausado);
    };
    pausa.addEventListener('click', () => {
      pausado = !pausado;
      pintar();
    });
    puntos.forEach((x, n) => x.addEventListener('click', () => ir(n)));
    mandos.append(...puntos);
    if (!quieto.matches) mandos.append(pausa);
    escena.append(mandos);
    ir(0);
    pintar();
    setInterval(() => {
      if (tomas.length > 1 && !pausado && !document.hidden && !quieto.matches && !escena.matches(':hover, :focus-within')) ir((actual + 1) % tomas.length);
    }, 5000);
  }

  for (const lista of document.querySelectorAll('[data-carrusel]')) {
    const avance = crear('div', 'avance');
    const barra = crear('div', 'barra');
    const flechas = crear('div', 'flechas');
    const antes = boton('Ver anteriores', '', 'M15 5l-7 7 7 7');
    const luego = boton('Ver siguientes', '', 'M9 5l7 7-7 7');
    flechas.append(antes, luego);
    avance.append(barra, flechas);
    lista.after(avance);
    lista.tabIndex = 0;
    lista.setAttribute('role', 'group');
    lista.setAttribute('aria-label', 'Productos, se desplaza a los lados');
    const mover = (s) => lista.scrollBy({ left: s * lista.clientWidth * 0.7, behavior: quieto.matches ? 'auto' : 'smooth' });
    antes.addEventListener('click', () => mover(-1));
    luego.addEventListener('click', () => mover(1));
    const medir = () => {
      const resto = lista.scrollWidth - lista.clientWidth;
      avance.hidden = resto < 8;
      avance.style.display = resto < 8 ? 'none' : '';
      barra.style.setProperty('--parte', `${(lista.clientWidth / lista.scrollWidth) * 100}%`);
      barra.style.setProperty('--lugar', `${(lista.scrollLeft / lista.scrollWidth) * 100}%`);
      antes.disabled = lista.scrollLeft < 8;
      luego.disabled = lista.scrollLeft > resto - 8;
    };
    lista.addEventListener('scroll', medir, { passive: true });
    new ResizeObserver(medir).observe(lista);
  }

  // Lo de condolencias no se anima.
  if (!quieto.matches && 'IntersectionObserver' in window) {
    const visor = new IntersectionObserver(
      (l) => {
        for (const e of l.filter((x) => x.isIntersecting)) {
          e.target.classList.add('visto');
          e.target.classList.remove('espera');
          visor.unobserve(e.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    const grupos = ['.ocasion', '.fila .producto', '.camino', '.mensaje', '.mensaje p', '.historia > *'];
    for (const g of grupos) {
      document.querySelectorAll(g).forEach((e, n) => {
        if (e.getBoundingClientRect().top < innerHeight) return;
        e.style.setProperty('--turno', `${g === '.mensaje p' ? 0.3 + n * 0.35 : Math.min(n, 4) * 0.09}s`);
        e.classList.add('espera');
        visor.observe(e);
      });
    }
  }

  const filtros = document.querySelector('[data-filtros]');
  const tarjetas = [...document.querySelectorAll('.todos .producto')].map((e) => ({ e, precio: Number(e.querySelector('[data-precio]')?.dataset.precio), moneda: e.querySelector('.pedir')?.dataset.moneda }));
  const precios = tarjetas.map((x) => x.precio).filter(Boolean).sort((a, b) => a - b);
  if (filtros && precios.length >= 12 && new Set(tarjetas.map((x) => x.moneda)).size === 1) {
    const corte = (p) => Math.round(precios[Math.floor(precios.length * p)] / 10) * 10;
    const [bajo, alto] = [corte(0.33), corte(0.75)];
    const m = tarjetas[0].moneda;
    if (bajo > 0 && alto > bajo) {
      const caja = crear('div', 'categorias');
      caja.setAttribute('role', 'group');
      caja.setAttribute('aria-label', 'Presupuesto');
      const opciones = [['Todos los precios', 0, Infinity], [`Hasta ${m} ${bajo}`, 0, bajo], [`De ${m} ${bajo} a ${m} ${alto}`, bajo, alto], [`Desde ${m} ${alto}`, alto, Infinity]];
      const botones = opciones.map(([nombre, min, max], n) => {
        const b = crear('button', '', nombre);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(n === 0));
        b.addEventListener('click', () => {
          botones.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
          for (const x of tarjetas) x.e.hidden = n > 0 && !(x.precio >= min && x.precio <= max);
          for (const s of document.querySelectorAll('.todos')) s.hidden = !s.querySelector('.producto:not([hidden])');
        });
        return b;
      });
      caja.append(...botones);
      filtros.after(caja);
    }
  }
})();
