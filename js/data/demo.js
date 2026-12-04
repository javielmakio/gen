/**
 * demo.js — Familia de demostración (6 generaciones, ~46 personas) que
 * ejercita todos los casos: segundas parejas, divorcios, medios hermanos,
 * hermanastros, adopción, fallecidos, datos incompletos y primos.
 */
import { emptyState } from '../core/model.js';
import { Draft } from '../core/store.js';
import { addPerson, connectPartner, connectChild, connectSibling } from '../core/relations.js';

export function buildDemo() {
  const d = new Draft(emptyState());
  // "Apellido1 Apellido2" → dos casillas; "Ciudad, País" → lugar + país (España por defecto).
  const P = (firstName, lastNames, gender, birthYear, extra = {}) => {
    const [lastName = '', ...rest] = lastNames.split(' ');
    const [place = '', country] = (extra.birthPlace || '').split(',').map((x) => x.trim());
    // Fechas de ejemplo (día y mes) para el calendario, fijas para cada nombre.
    const h = [...`${firstName}${lastNames}`].reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) >>> 0, 7);
    const dates = firstName && birthYear ? { birthMonth: (h % 12) + 1, birthDay: ((h >>> 4) % 28) + 1 } : {};
    if (extra.deathYear) Object.assign(dates, { deathMonth: ((h >>> 8) % 12) + 1, deathDay: ((h >>> 12) % 28) + 1 });
    // Dónde vive (solo vivos): "Ciudad, País"; si no se indica, donde nació.
    const alive = firstName && !extra.deathYear && !extra.deceased;
    const [lp = place, lc] = (extra.livePlace || '').split(',').map((x) => x.trim()).filter(Boolean);
    const live = alive && lp ? { livePlace: lp, liveCountry: lc || (extra.livePlace ? 'España' : country || 'España') } : { livePlace: '', liveCountry: '' };
    return addPerson(d, { firstName, lastName, lastName2: rest.join(' '), gender, birthYear, ...dates, ...extra, birthPlace: place, birthCountry: place ? country || 'España' : '', ...live });
  };
  const couple = (a, b, status = 'married', startYear = null, endYear = null) => connectPartner(d, a, b, { status, startYear, endYear });
  const kids = (a, b, list, kind) => list.forEach((c) => connectChild(d, a, c, { otherParentId: b, kind }));

  // ── Generación 1: tatarabuelos ──
  const antonio = P('Antonio', 'Fernández Gil', 'M', 1862, { deathYear: 1931, birthPlace: 'Toledo', occupation: 'Agricultor', description: 'Cultivaba olivos en la finca familiar de Los Yébenes.' });
  const carmen = P('Carmen', 'López Vidal', 'F', 1866, { deathYear: 1940, birthPlace: 'Toledo', description: 'Conocida por sus recetas de mazapán.' });
  const ramon = P('Ramón', 'Navarro Soler', 'M', 1860, { deathYear: 1925, birthPlace: 'Zaragoza', occupation: 'Herrero' });
  const tataraDesconocida = P('', '', 'F', null, { deceased: true, description: 'Esposa de Ramón. Pendiente de investigar en el archivo parroquial.' });
  const joaquin = P('Joaquín', 'Ruiz Blanco', 'M', 1865, { deathYear: 1938, birthPlace: 'Sevilla', occupation: 'Tonelero' });
  const teresa = P('Teresa', 'Ortega Ramos', 'F', 1870, { deathYear: 1952, birthPlace: 'Sevilla' });
  couple(antonio, carmen, 'married', 1890);
  couple(ramon, tataraDesconocida, 'married');
  couple(joaquin, teresa, 'married', 1896);

  // ── Generación 2: bisabuelos ──
  const manuel = P('Manuel', 'Fernández López', 'M', 1895, { deathYear: 1962, birthPlace: 'Toledo', occupation: 'Maestro', description: 'Fundó la primera escuela del pueblo.' });
  const josefa = P('Josefa', 'Fernández López', 'F', 1898, { deathYear: 1980, birthPlace: 'Toledo', nickname: 'Pepa', description: 'Emigró a Buenos Aires en 1925.' });
  const rosa = P('Rosa', 'García Peña', 'F', 1899, { deathYear: 1975, birthPlace: 'Ciudad Real' });
  const luis = P('Luis', 'Navarro', 'M', 1898, { deathYear: 1970, birthPlace: 'Zaragoza' });
  const amparo = P('Amparo', 'Díaz Ferrer', 'F', 1902, { deathYear: 1988, birthPlace: 'Valencia' });
  const francisco = P('Francisco', 'Ruiz Ortega', 'M', 1900, { deathYear: 1971, birthPlace: 'Sevilla', nickname: 'Paco' });
  const anaT = P('Ana', 'Torres Rey', 'F', 1904, { deathYear: 1990, birthPlace: 'Huelva' });
  kids(antonio, carmen, [manuel, josefa]);
  connectChild(d, ramon, luis, { otherParentId: tataraDesconocida });
  kids(joaquin, teresa, [francisco]);
  couple(manuel, rosa, 'married', 1925);
  couple(luis, amparo, 'married', 1928);
  couple(francisco, anaT, 'married', 1927);

  // ── Generación 3: abuelos ──
  const jose = P('José', 'Fernández García', 'M', 1928, { deathYear: 2010, birthPlace: 'Toledo', occupation: 'Ferroviario', team: 'Atlético de Madrid', description: 'Trabajó 40 años en RENFE. Gran contador de historias.' });
  const isabel = P('Isabel', 'Fernández García', 'F', 1931, { deathYear: 2015, birthPlace: 'Toledo' });
  const tomas = P('Tomás', 'Herrera Gil', 'M', 1929, { deathYear: 2001, birthPlace: 'Madrid' });
  const mercedes = P('Mercedes', 'Navarro Díaz', 'F', 1932, { deathYear: 2019, birthPlace: 'Zaragoza', nickname: 'Merche', description: 'Costurera. Bordó el ajuar de toda la familia.' });
  const pedro = P('Pedro', 'Ruiz Torres', 'M', 1929, { deathYear: 1975, birthPlace: 'Sevilla', occupation: 'Pescador', team: 'Real Betis' });
  const elena = P('Elena', 'Castillo Vega', 'F', 1936, { birthPlace: 'Cádiz', livePlace: 'Sevilla', description: 'La abuela de la familia. Enviudó joven y volvió a casarse.' });
  const ricardo = P('Ricardo', 'Molina Sanz', 'M', 1934, { deathYear: 2012, birthPlace: 'Málaga' });
  kids(manuel, rosa, [jose, isabel]);
  kids(luis, amparo, [mercedes]);
  kids(francisco, anaT, [pedro]);
  couple(jose, mercedes, 'married', 1956);
  couple(isabel, tomas, 'married', 1955);
  couple(pedro, elena, 'widowed', 1958, 1975);
  couple(elena, ricardo, 'married', 1978);

  // ── Generación 4: padres y tíos ──
  const javierH = P('Javier', 'Herrera Fernández', 'M', 1958, { birthPlace: 'Madrid', livePlace: 'Miami, Estados Unidos', occupation: 'Arquitecto' });
  const carlos = P('Carlos', 'Fernández Navarro', 'M', 1958, { birthPlace: 'Madrid', occupation: 'Ingeniero', team: 'Atlético de Madrid', description: 'Apasionado de la fotografía; digitalizó el archivo familiar.', books: [{ title: 'Álbum de la familia Fernández', year: 2015, description: 'Fotografías y recuerdos de cinco generaciones.' }] });
  const anaF = P('Ana', 'Fernández Navarro', 'F', 1961, { birthPlace: 'Madrid', occupation: 'Médica', team: 'Real Madrid' });
  const miguel = P('Miguel', 'Ortiz Sanz', 'M', 1959, { birthPlace: 'Valladolid' });
  const jorge = P('Jorge', 'Fernández Navarro', 'M', 1965, { birthPlace: 'Madrid', livePlace: 'Buenos Aires, Argentina', nickname: 'Coque', occupation: 'Músico' });
  const laura = P('Laura', 'Ruiz Castillo', 'F', 1962, { birthPlace: 'Cádiz', livePlace: 'Madrid', occupation: 'Profesora', team: 'Real Betis', books: [{ title: 'Cuentos de la Bahía', year: 2009, description: 'Relatos para niños inspirados en su infancia en Cádiz.' }] });
  const raul = P('Raúl', 'Ruiz Castillo', 'M', 1960, { deathYear: 2001, birthPlace: 'Cádiz' });
  const sergio = P('Sergio', 'Molina Castillo', 'M', 1979, { birthPlace: 'Málaga', description: 'Medio hermano de Laura (hijo del segundo matrimonio de Elena).' });
  const nuria = P('Nuria', 'Prats Coll', 'F', 1981, { birthPlace: 'Barcelona' });
  const andres = P('Andrés', 'Vidal Romero', 'M', 1960, { birthPlace: 'Valencia', description: 'Segundo esposo de Laura.' });
  const beatriz = P('Beatriz', 'Soto Lima', 'F', 1970, { birthPlace: 'Lima, Perú', livePlace: 'Madrid' });
  connectChild(d, isabel, javierH, { otherParentId: tomas });
  kids(jose, mercedes, [carlos, anaF, jorge]);
  kids(pedro, elena, [raul, laura]);
  kids(elena, ricardo, [sergio]);
  couple(anaF, miguel, 'married', 1987);
  couple(sergio, nuria, 'partner', 2008);
  couple(carlos, laura, 'divorced', 1986, 1999);
  couple(laura, andres, 'married', 2001);
  couple(carlos, beatriz, 'partner', 2005);

  // ── Generación 5: hijos, hermanos y primos ──
  const diego = P('Diego', 'Fernández Ruiz', 'M', 1989, { birthPlace: 'Madrid', livePlace: 'Londres, Reino Unido', occupation: 'Chef', team: 'Atlético de Madrid' });
  const lucia = P('Lucía', 'Fernández Ruiz', 'F', 1992, { birthPlace: 'Madrid', occupation: 'Diseñadora', team: 'Real Madrid', description: 'Creadora de este árbol genealógico.' });
  const clara = P('Clara', 'Méndez Ríos', 'F', 1990, { birthPlace: 'Oviedo', livePlace: 'Londres, Reino Unido' });
  const alvaro = P('Álvaro', 'Gómez Prieto', 'M', 1990, { birthPlace: 'Salamanca' });
  const hugo = P('Hugo', 'Vidal', 'M', 1990, { birthPlace: 'Valencia', description: 'Hijo de Andrés de una relación anterior; hermanastro de Lucía.' });
  const sofia = P('Sofía', 'Vidal Ruiz', 'F', 2003, { birthPlace: 'Madrid' });
  const mateo = P('Mateo', 'Fernández Soto', 'M', 2008, { birthPlace: 'Madrid' });
  const pablo = P('Pablo', 'Ortiz Fernández', 'M', 1990, { birthPlace: 'Madrid' });
  const marta = P('Marta', 'Ortiz Fernández', 'F', 1994, { birthPlace: 'Madrid' });
  const daniel = P('Daniel', 'Fernández', 'M', 2005, { birthPlace: 'Bogotá, Colombia', livePlace: 'Buenos Aires, Argentina', description: 'Adoptado por Jorge en 2009.' });
  const leo = P('Leo', 'Molina Prats', 'M', 2012, { birthPlace: 'Barcelona' });
  kids(carlos, laura, [diego, lucia]);
  connectChild(d, andres, hugo);
  connectChild(d, laura, sofia, { otherParentId: andres });
  connectChild(d, carlos, mateo, { otherParentId: beatriz });
  kids(anaF, miguel, [pablo, marta]);
  connectChild(d, jorge, daniel, { kind: 'adopted' });
  connectChild(d, sergio, leo, { otherParentId: nuria });
  couple(diego, clara, 'married', 2016);
  couple(lucia, alvaro, 'married', 2020);

  // ── Generación 6: descendientes ──
  const martina = P('Martina', 'Fernández Méndez', 'F', 2018, { birthPlace: 'Madrid', livePlace: 'Londres, Reino Unido' });
  const bruno = P('Bruno', 'Fernández Méndez', 'M', 2021, { birthPlace: 'Londres, Reino Unido', livePlace: 'Londres, Reino Unido' });
  const valeria = P('Valeria', 'Gómez Fernández', 'F', 2022, { birthPlace: 'Madrid' });
  kids(diego, clara, [martina]);
  connectSibling(d, martina, bruno);
  connectChild(d, lucia, valeria, { otherParentId: alvaro });

  return { state: d.state(), homeId: lucia, name: 'Familia Fernández Ruiz (demostración)' };
}
