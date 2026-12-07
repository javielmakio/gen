# Raíces · Árbol genealógico interactivo

Aplicación web para construir y visualizar el árbol genealógico de una familia:
hasta 5 generaciones (y más), relaciones complejas sin duplicar personas,
fotos, búsqueda, exportación a PNG/SVG/PDF, impresión y copias de seguridad en JSON.

HTML + CSS + JavaScript (módulos ES) **sin dependencias ni compilación**.

## Cómo usarla

```bash
npm start            # http://localhost:8080
```

Sirve también desde cualquier hosting estático (GitHub Pages, Netlify…).
Los módulos ES necesitan un servidor: abrir `index.html` con doble clic (`file://`) no funciona.

Atajo: `http://localhost:8080/?demo` crea directamente el árbol de demostración.

## Página pública en GitHub Pages

Dirección: **https://javielmakio.github.io/gen/**

**Activarla (una sola vez):**

1. En GitHub, abre el repositorio y entra en **Settings → Pages**.
2. En **Source** elige **Deploy from a branch**.
3. Selecciona la rama `claude/brave-johnson-ch0ck8` y la carpeta `/ (root)`, y guarda.

**Cómo funciona:**

- Cualquiera que abra la dirección ve el árbol en **solo lectura**. No necesita cuenta.
- El árbol vive en el repositorio: `data/arbol.json`, `data/fotos/<id>.jpg` y los libros en `data/libros/<id>.pdf`.
- **Editor:** pulsa el candado 🔒 y pega un *fine-grained token* de GitHub. El token debe tener acceso solo a este repositorio y el permiso **Contents: Read and write**.
- GitHub verifica el token. Sin permiso de escritura en el repositorio no se puede guardar nada.
- Cada tanda de cambios se guarda como **un commit**. La página publicada se actualiza en aproximadamente 1 minuto.
- La configuración (repositorio y rama) está en `js/config.js`.

## Modo publicado en claude.ai (vitrina)

Publicada como artefacto de claude.ai, la app usa un único árbol compartido
en la nube (`js/storage/claudeDb.js`):

- **Solo la persona dueña del artefacto edita.** Lo impone el servidor con la
  regla `{ path: "", read: "view", write: "owner" }`; no depende del código
  de la página.
- **Todos los demás lo ven en solo lectura**, sin controles de edición, y
  reciben los cambios en vivo.
- Para verlo hay que tener sesión iniciada en claude.ai.

## Etiquetas, mapa y generaciones

- **Dos casillas de apellido** (primero y segundo) y **lugar de nacimiento** en dos casillas: pueblo, ciudad o municipio, y país.
- **Filtrar:** cada apellido, lugar y país es una etiqueta (`js/core/tags.js`).
  - Dentro de un mismo tipo basta con cumplir una etiqueta; entre tipos distintos hay que cumplirlas todas.
  - El árbol atenúa a quien no cumple el filtro, y el mapa solo muestra a quien lo cumple.
- **Dónde vive:** la ficha de cada persona viva tiene "Vive en" (pueblo o ciudad, y país). La casilla se oculta si la persona falleció.
- **Recortar la foto** (`js/ui/cropper.js`): al subir una foto se abre un recorte cuadrado con un círculo guía. Se arrastra para mover, se acerca con la barra, la rueda o pellizcando, y se puede girar 90°.
- **Tarjetas verticales:** foto arriba (84 px) sobre una banda con el color de la generación, y los datos debajo, centrados. Paleta viva y contrastada por generación, también en el fondo de cada fila.
- **Fotos grandes:** en las tarjetas y 120 px en la ficha y el panel lateral. Al tocarlas se ven en grande. Se guardan a 800 px para que se vean nítidas.
- **Equipo de fútbol:** se escribe o se elige de una lista (equipos colombianos, españoles y otros, más los ya usados en el árbol). Aparece con ⚽ en la ficha y como etiqueta en **Filtrar**.
- **Número de contacto** (solo personas vivas): en la ficha se puede pulsar para llamar, o usar el botón **WhatsApp** (necesita el indicativo del país, p. ej. +57). Es visible para cualquiera que abra la página.
- **Mapa** (`js/ui/mapView.js`): con Leaflet y OpenStreetMap. Tiene dos mapas que se cambian con un selector arriba:
  - **Dónde nacieron** (marcadores azules): agrupa a las personas por lugar de nacimiento.
  - **Dónde viven** (marcadores verdes): agrupa a las personas vivas por lugar de residencia actual.
  - Las coordenadas se buscan en Nominatim, como mucho una consulta por segundo, y se recuerdan.
  - El editor las guarda en la ficha (`birthGeo` y `liveGeo`), así nadie más tiene que buscarlas.
- **Libros** (`js/ui/books.js`): en la ficha (pestaña Información) se listan los libros de cada persona con título, año, descripción y un botón **Abrir PDF**, que abre el libro en una pestaña nueva.
  - El editor sube el PDF (hasta 40 MB) o pone un enlace `https://`, por ejemplo de Google Drive.
  - Las tarjetas del árbol muestran 📖 con el número de libros.
  - **Biblioteca familiar** (menú ⋯) reúne todos los libros del árbol.
- **Generaciones:** se numeran desde la más antigua registrada (Gen 1).
- **Calendario** (`js/ui/calendarView.js`): muestra cumpleaños, natalicios y aniversarios de fallecimiento.
  - Necesita día y mes en la ficha; ambos son opcionales.
  - Incluye la vista por mes y la lista de los próximos 30 días.
  - Al abrir, avisa de las fechas de hoy.
  - Se puede descargar como `.ics` con fechas que se repiten cada año.

## Funciones

- **Bienvenida**: crear árbol (con la primera persona), importar copia, continuar un árbol guardado, demostración (46 personas, 6 generaciones).
- **Agregar familiar**: padre/madre, pareja, hijo/a, hermano/a o sin conexión. Se puede elegir una **persona existente** para conectarla sin duplicarla. El formulario avisa de posibles duplicados y explica dónde quedará la persona antes de guardar.
- **Relaciones representadas**: parejas y matrimonios (y separaciones/divorcios), segundas parejas, hijos de cada pareja, hermanos, medios hermanos, hermanastros, primos, familias ensambladas, adopción y acogida, fallecidos, personas con datos incompletos o desconocidas, hermanos con padres aún desconocidos.
- **Ficha (modal)**: información completa, edición, foto, agregar padre/madre/pareja/hijo/hermano, relaciones agrupadas (padres, parejas, hijos, hermanos, abuelos, tíos, primos, sobrinos, nietos), cambiar el tipo de filiación o el estado de la pareja, quitar relaciones, archivar/restaurar, eliminar y persona principal.
- **Lienzo**: zoom (rueda/pellizco/botones), desplazamiento, ajustar a pantalla, centrar, arrastrar tarjetas (Mayús+arrastrar mueve también a los descendientes), contraer/expandir ramas, resaltar línea familiar / antepasados / descendientes, filtros y navegación por generación, teclado (↑↓←→, Enter, /, N, +, −, 0, Ctrl+Z).
- **Paneles**: buscador (sin tener en cuenta tildes), contador de integrantes, indicador de generaciones registradas y completas (p. ej. 3/4 abuelos), panel lateral de la persona seleccionada, botón "Volver a la vista general".
- **Parentescos calculados** en español respecto a la persona principal: tío abuelo, primo segundo, media hermana, hermanastro, padrastro, suegra, cuñado, tío político…
- **Almacenamiento**: IndexedDB (varios árboles, fotos reducidas a 400 px), deshacer/rehacer, copia de seguridad completa en JSON (con fotos) y restauración. Exportación PNG, SVG y PDF, e impresión.

## Pruebas

```bash
npm test             # pruebas unitarias del núcleo (node:test)
npm run test:e2e     # escenarios de extremo a extremo en Chromium (Playwright): app, funciones, vitrina y GitHub Pages
```

## Estructura

```
index.html · css/styles.css
js/core/      modelo, grafo de consultas, operaciones de parentesco, nombres de parentesco, layout, store
js/storage/   contrato del adaptador, IndexedDB, copias de seguridad
js/ui/        app (controlador), lienzo SVG, renderizador, ficha, formularios, paneles, componentes
js/export/    PNG/SVG/PDF (generador de PDF propio) e impresión
js/data/      familia de demostración
tests/        unitarias y e2e
docs/ARCHITECTURE.md   arquitectura de datos y lógica de parentescos
```
