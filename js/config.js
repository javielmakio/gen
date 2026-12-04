/**
 * config.js — Configuración de la publicación en GitHub Pages.
 *
 * En GitHub Pages el árbol se guarda como archivos del propio repositorio:
 *   data/arbol.json        personas, familias y vínculos
 *   data/fotos/<id>.jpg    fotografías
 *
 * Cualquiera puede VER la página. Solo quien tenga permiso de escritura en
 * el repositorio (y entre con su token de GitHub) puede guardar cambios:
 * lo impone GitHub, no esta página.
 */
/** Identidad del árbol publicado. */
export const BRAND = {
  name: 'FAMILIA GIRALDO PEREZ',
  author: 'Javier Velasquez',
  logo: 'assets/logo.svg',
};

export const GITHUB = {
  // Se deducen de la dirección <usuario>.github.io/<repositorio>/ cuando es posible.
  owner: 'javielmakio',
  repo: 'gen',
  // Rama desde la que GitHub Pages publica la página (Settings → Pages).
  branch: 'claude/brave-johnson-ch0ck8',
  dataPath: 'data/arbol.json',
  photoDir: 'data/fotos',
  bookDir: 'data/libros',
};

/** ¿Estamos en GitHub Pages (o forzado con ?github para pruebas)? */
export function isGitHubPages() {
  return location.hostname.endsWith('.github.io') || new URLSearchParams(location.search).has('github');
}

/** Repositorio efectivo: el de la URL de GitHub Pages si se puede deducir. */
export function githubRepo() {
  const cfg = { ...GITHUB };
  const m = location.hostname.match(/^([^.]+)\.github\.io$/i);
  if (m) {
    cfg.owner = m[1];
    const first = location.pathname.split('/').filter(Boolean)[0];
    cfg.repo = first || `${m[1]}.github.io`;
  }
  return cfg;
}
