/**
 * login.js — "Entrar como editor" para la versión publicada en GitHub Pages.
 *
 * La "contraseña" es un token personal de GitHub de la cuenta dueña del
 * repositorio. Se verifica contra GitHub (no contra esta página) y se guarda
 * solo en este navegador.
 */
import { html, $ } from '../utils/dom.js';
import { openModal } from './components.js';
import { GitHubAdapter } from '../storage/github.js';

const KEY = 'raices.githubToken';

function store(remember) {
  try {
    return remember ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}

export function getSavedToken() {
  try {
    return sessionStorage.getItem(KEY) || localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function clearToken() {
  try {
    sessionStorage.removeItem(KEY);
    localStorage.removeItem(KEY);
  } catch { /* sin almacenamiento */ }
}

/** Abre el diálogo de acceso. Al validar, guarda el token y llama a onSuccess(login). */
export function openLoginDialog(cfg, onSuccess) {
  const tokenUrl = 'https://github.com/settings/personal-access-tokens/new';
  const m = openModal({
    title: 'Entrar como editor',
    size: 'md',
    content: html`<form class="login-form" novalidate>
      <p class="muted small">Solo la persona dueña del repositorio <b>${cfg.owner}/${cfg.repo}</b> puede modificar el árbol. Quien visita la página lo ve en modo solo lectura.</p>
      <label class="field">
        <span class="field-label">Clave de acceso (token de GitHub)</span>
        <input class="input" name="token" type="password" autocomplete="current-password" placeholder="github_pat_…" required>
      </label>
      <label class="field field-check"><input type="checkbox" name="remember" checked> Recordar en este dispositivo</label>
      <details class="login-help">
        <summary>¿Cómo consigo mi clave?</summary>
        <ol class="small">
          <li>Con tu cuenta de GitHub, abre <a href="${tokenUrl}" target="_blank" rel="noopener">Settings → Developer settings → Fine-grained tokens</a>.</li>
          <li>Pulsa <b>Generate new token</b>, ponle un nombre y una fecha de caducidad.</li>
          <li>En <b>Repository access</b> elige <b>Only select repositories</b> → <b>${cfg.repo}</b>.</li>
          <li>En <b>Permissions → Contents</b> elige <b>Read and write</b>.</li>
          <li>Genera el token, cópialo y pégalo aquí. No lo compartas con nadie.</li>
        </ol>
      </details>
      <div class="form-error" role="alert" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-cancel>Cancelar</button>
        <button type="submit" class="btn btn-primary">Entrar</button>
      </div>
    </form>`,
  });
  const form = $('form', m.body);
  const err = $('.form-error', form);
  $('[data-cancel]', form).addEventListener('click', () => m.close());
  setTimeout(() => form.token.focus(), 50);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Quita espacios, saltos de línea y caracteres invisibles que se cuelan al copiar.
    const token = form.token.value.replace(/[^\x21-\x7E]/g, '');
    if (!token) return;
    if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token)) {
      err.innerHTML = String(html`Eso no parece un token de GitHub. <b>No es tu contraseña de GitHub</b>: es una clave larga que empieza por <code>github_pat_</code> (o <code>ghp_</code>) y que GitHub te muestra <b>una sola vez</b> al crearla. Abre «¿Cómo consigo mi clave?» más abajo.`);
      err.hidden = false;
      $('.login-help', form).open = true;
      return;
    }
    const btn = $('[type=submit]', form);
    btn.disabled = true;
    btn.textContent = 'Verificando…';
    err.hidden = true;
    try {
      const login = await GitHubAdapter.verifyToken(cfg, token);
      clearToken();
      store(form.remember.checked)?.setItem(KEY, token);
      m.close();
      onSuccess(login, token);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Entrar';
    }
  });
  return m;
}
