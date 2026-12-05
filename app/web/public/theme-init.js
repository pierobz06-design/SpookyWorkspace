// Se ejecuta antes de pintar la página: aplica el último tema y el estado del menú conocidos.
// La fuente de verdad es el servidor; esto es solo una caché local para que no haya parpadeo.
(function () {
  var root = document.documentElement;
  try {
    var theme = localStorage.getItem('sw.theme');
    if (theme === 'light' || theme === 'dark' || theme === 'mixed' || theme === 'system') root.dataset.theme = theme;
    if (localStorage.getItem('sw.sidebarCollapsed') === 'true') root.dataset.sidebar = 'collapsed';
  } catch (e) {
    /* almacenamiento no disponible: se usa el tema del sistema */
  }
})();
