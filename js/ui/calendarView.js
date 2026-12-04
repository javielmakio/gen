/**
 * calendarView.js — Calendario familiar: cumpleaños, natalicios (de quienes
 * ya fallecieron) y aniversarios de fallecimiento, mes a mes.
 *
 * Solo aparecen las personas con día y mes conocidos. Respeta el filtro de
 * etiquetas. Permite descargar todas las fechas como archivo .ics (se repiten
 * cada año) para añadirlas a Google Calendar, Outlook o el calendario del móvil.
 */
import { html } from '../utils/dom.js';
import { icon } from './icons.js';
import { avatarHTML, toast } from './components.js';
import { fullName, MONTHS } from '../core/model.js';
import { BRAND } from '../config.js';

const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y, m) => new Date(y, m, 0).getDate(); // m: 1-12

/**
 * Fechas de una persona en un año dado.
 * @returns {Array<{type:'birth'|'death', month, day, years:number|null, person}>}
 */
export function personEvents(p, year) {
  const out = [];
  const add = (type, month, day, since) => {
    if (!month || !day) return;
    if (since && year < since) return; // aún no había ocurrido
    // 29 de febrero en años no bisiestos: se recuerda el 28.
    const d = month === 2 && day === 29 && !isLeap(year) ? 28 : day;
    out.push({ type, month, day: d, years: since ? year - since : null, person: p });
  };
  add('birth', p.birthMonth, p.birthDay, p.birthYear);
  if (p.deceased) add('death', p.deathMonth, p.deathDay, p.deathYear);
  return out;
}

/** Texto de un evento: "Cumple 34 años", "Habría cumplido 90", "20 años de su fallecimiento"… */
export function eventLabel(e) {
  const p = e.person;
  if (e.type === 'birth') {
    if (p.deceased) return e.years ? `Natalicio · habría cumplido ${e.years}` : 'Natalicio';
    if (e.years === 0) return 'Nació este día';
    return e.years ? `Cumple ${e.years} años` : 'Cumpleaños';
  }
  if (e.years === 0) return 'Falleció este día';
  return e.years ? `${e.years} ${e.years === 1 ? 'año' : 'años'} de su fallecimiento` : 'Aniversario de fallecimiento';
}

export class CalendarView {
  constructor(container, app) {
    this.container = container;
    this.app = app;
    const now = new Date();
    this.year = now.getFullYear();
    this.month = now.getMonth() + 1;
    container.addEventListener('click', (e) => {
      const nav = e.target.closest('[data-cal]');
      if (nav) return this._nav(nav.dataset.cal);
      const open = e.target.closest('[data-cal-open]');
      if (open) {
        this.app.select(open.dataset.calOpen);
        this.app.openPerson(open.dataset.calOpen);
        return;
      }
      const day = e.target.closest('[data-cal-day]');
      if (day) {
        const item = this.container.querySelector(`.cal-agenda [data-day="${day.dataset.calDay}"]`);
        item?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        item?.classList.add('flash');
        setTimeout(() => item?.classList.remove('flash'), 1200);
      }
    });
  }

  persons() {
    const all = this.app.store.graph.persons;
    return this.app.tagsActive() ? all.filter((p) => this.app.ui.tagMatches.has(p.id)) : all;
  }

  _nav(action) {
    if (action === 'prev') this.month === 1 ? ((this.month = 12), this.year--) : this.month--;
    else if (action === 'next') this.month === 12 ? ((this.month = 1), this.year++) : this.month++;
    else if (action === 'today') {
      const now = new Date();
      this.year = now.getFullYear();
      this.month = now.getMonth() + 1;
    } else if (action === 'ics') return this.downloadICS();
    this.render();
  }

  monthEvents(year, month) {
    const out = [];
    for (const p of this.persons()) for (const e of personEvents(p, year)) if (e.month === month) out.push(e);
    return out.sort((a, b) => a.day - b.day || (a.type === b.type ? 0 : a.type === 'birth' ? -1 : 1) || fullName(a.person).localeCompare(fullName(b.person), 'es'));
  }

  /** Próximas fechas (hoy incluido) en los siguientes `days` días. */
  upcoming(days = 30) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const out = [];
    const cache = new Map();
    for (let i = 0; i < days; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() + i);
      const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
      if (!cache.has(key)) cache.set(key, this.monthEvents(d.getFullYear(), d.getMonth() + 1));
      for (const e of cache.get(key)) if (e.day === d.getDate()) out.push({ ...e, inDays: i, date: d });
    }
    return out;
  }

  show() {
    this.render();
  }

  update() {
    this.render();
  }

  render() {
    const { year, month } = this;
    const events = this.monthEvents(year, month);
    const byDay = new Map();
    for (const e of events) {
      if (!byDay.has(e.day)) byDay.set(e.day, []);
      byDay.get(e.day).push(e);
    }
    const now = new Date();
    const isThisMonth = now.getFullYear() === year && now.getMonth() + 1 === month;
    const first = (new Date(year, month - 1, 1).getDay() + 6) % 7; // lunes = 0
    const total = daysIn(year, month);
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(html`<div class="cal-cell empty"></div>`);
    for (let d = 1; d <= total; d++) {
      const evs = byDay.get(d) || [];
      const today = isThisMonth && now.getDate() === d;
      cells.push(html`<div class="cal-cell ${today ? 'today' : ''} ${evs.length ? 'has' : ''}" ${evs.length ? html`data-cal-day="${d}" role="button" tabindex="0"` : ''}>
        <span class="cal-num">${d}</span>
        <div class="cal-evs">${evs.slice(0, 3).map((e) => html`<span class="cal-ev ${e.type}" title="${fullName(e.person)}: ${eventLabel(e)}">${e.type === 'birth' ? '🎂' : '✝'} ${e.person.firstName || fullName(e.person)}</span>`)}${evs.length > 3 ? html`<span class="cal-more">+${evs.length - 3} más</span>` : ''}</div>
        <div class="cal-dots">${evs.slice(0, 4).map((e) => html`<i class="${e.type}"></i>`)}</div>
      </div>`);
    }
    const row = (e, extra = '') => html`<button type="button" class="cal-item ${e.type}" data-cal-open="${e.person.id}" data-day="${e.day}">
      <span class="ci-date"><b>${e.day}</b><small>${MONTHS[e.month - 1].slice(0, 3)}</small></span>
      ${avatarHTML(e.person, this.app.photoUrl, 34)}
      <span class="ci-text"><b>${fullName(e.person)}</b><small>${e.type === 'birth' ? '🎂' : '✝'} ${eventLabel(e)}${extra}</small></span>
    </button>`;
    const up = this.upcoming(30);
    const when = (e) => (e.inDays === 0 ? ' · ¡hoy!' : e.inDays === 1 ? ' · mañana' : ` · en ${e.inDays} días`);
    const all = this.persons();
    const noDate = all.filter((p) => !(p.birthMonth && p.birthDay)).length;
    this.container.innerHTML = String(html`<div class="cal">
      <section class="cal-main">
        <header class="cal-head">
          <div class="cal-nav">
            <button type="button" class="icon-btn" data-cal="prev" aria-label="Mes anterior">${icon('chevronLeft', 18)}</button>
            <h2>${MONTHS[month - 1]} <span>${year}</span></h2>
            <button type="button" class="icon-btn" data-cal="next" aria-label="Mes siguiente">${icon('chevronRight', 18)}</button>
          </div>
          <div class="cal-actions">
            ${isThisMonth ? '' : html`<button type="button" class="btn btn-ghost btn-sm" data-cal="today">Hoy</button>`}
            <button type="button" class="btn btn-ghost btn-sm" data-cal="ics" title="Añadir a Google Calendar o al calendario del celular">${icon('download', 15)}<span class="hide-xs">Descargar calendario</span></button>
          </div>
        </header>
        <div class="cal-legend"><span><i class="birth"></i>Cumpleaños / natalicio</span><span><i class="death"></i>Aniversario de fallecimiento</span></div>
        <div class="cal-grid">${WEEKDAYS.map((w) => html`<div class="cal-wd">${w}</div>`)}${cells}</div>
        <div class="cal-agenda">
          <h3>${events.length ? `${events.length} ${events.length === 1 ? 'fecha' : 'fechas'} en ${MONTHS[month - 1]}` : `Sin fechas en ${MONTHS[month - 1]}`}</h3>
          ${events.map((e) => row(e))}
        </div>
      </section>
      <aside class="cal-side">
        <h3>${icon('calendar', 15)} Próximos 30 días</h3>
        ${up.length ? up.map((e) => row(e, when(e))) : html`<p class="muted small">No hay fechas en los próximos 30 días.</p>`}
        ${noDate ? html`<p class="cal-note muted small">${icon('info', 13)} ${noDate} ${noDate === 1 ? 'persona no tiene' : 'personas no tienen'} día y mes de nacimiento. ${this.app.canEdit ? 'Complétalo en su ficha para verla aquí.' : ''}</p>` : ''}
      </aside>
    </div>`);
  }

  /** Archivo iCalendar con todas las fechas, repetidas cada año. */
  downloadICS() {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Arbol genealogico//ES', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${icsText(`Cumpleaños · ${this.app.meta.name || BRAND.name}`)}`];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const pad = (n) => String(n).padStart(2, '0');
    let n = 0;
    for (const p of this.persons()) {
      const items = [];
      if (p.birthMonth && p.birthDay) items.push(['birth', p.birthYear, p.birthMonth, p.birthDay]);
      if (p.deceased && p.deathMonth && p.deathDay) items.push(['death', p.deathYear, p.deathMonth, p.deathDay]);
      for (const [type, y, m, d] of items) {
        // Año de inicio: el real si se conoce (a partir de 1900 para no romper calendarios).
        const start = Math.max(y || 2000, 1900);
        const day = m === 2 && d === 29 ? 28 : d;
        const summary = type === 'birth' ? `🎂 ${p.deceased ? 'Natalicio de' : 'Cumpleaños de'} ${fullName(p)}` : `✝ Aniversario de ${fullName(p)}`;
        const desc = y ? (type === 'birth' ? `Nació en ${y}.` : `Falleció en ${y}.`) : '';
        lines.push('BEGIN:VEVENT', `UID:${type}-${p.id}@arbol-genealogico`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${start}${pad(m)}${pad(day)}`, 'RRULE:FREQ=YEARLY', `SUMMARY:${icsText(summary)}`, ...(desc ? [`DESCRIPTION:${icsText(desc)}`] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
        n++;
      }
    }
    lines.push('END:VCALENDAR');
    if (!n) return toast('No hay fechas con día y mes para descargar.', { type: 'error' });
    const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
    Promise.resolve(this.app.saveFile(blob, 'cumpleanos-familia.ics'))
      .then(() => toast(`Calendario descargado (${n} fechas). Ábrelo para añadirlo a tu calendario.`, { type: 'success', duration: 6000 }))
      .catch(() => {});
  }
}

const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
