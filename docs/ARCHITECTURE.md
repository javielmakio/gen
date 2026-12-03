# Arquitectura

## 1. Modelo de datos

Tres entidades, todas con id UUID, `createdAt`, `updatedAt` y `rev`:

| Entidad | Campos clave | Significado |
|---|---|---|
| **Person** | nombre, apellidos, apodo, género, años y lugares, fallecido, ocupación, descripción, `photoId`, `archived`, `pos` | Un individuo. **Existe una sola vez**. |
| **Union** | `partners: [id?, id?]`, `status`, años | Una "familia". 2 partners = pareja; 1 = progenitor con el otro desconocido; 0 = hermanos con padres desconocidos. |
| **Link** | `unionId`, `childId`, `kind` (biológico, adoptivo, acogida) | Un hijo pertenece a una familia. |

Por qué este modelo (inspirado en GEDCOM, que usa INDI/FAM):

- Una persona puede estar en **varias Union como partner** (segundas parejas) y en **varias como hijo** (familia biológica y adoptiva), sin duplicarse.
- **Medios hermanos** = hijos de Union distintas que comparten un partner. **Hermanastros** = hijos de la pareja de un progenitor sin progenitor común. Ninguno se guarda: se **derivan**.
- Primos, tíos, cuñados, etc. también se derivan; nunca quedan desincronizados.

## 2. Reglas de integridad (`js/core/relations.js`)

- Sin ciclos: nadie puede ser antepasado de sí mismo.
- No se repite la misma pareja ni el mismo hijo en la misma familia.
- **Ubicación automática**: al agregar un progenitor se completa la familia que tenga un hueco (o se usa la pareja existente de ese otro progenitor); si un hijo ya tenía una familia cuyos progenitores son un subconjunto de la nueva, el vínculo se mueve en vez de duplicarse.
- Las uniones vacías se eliminan solas (`cleanupUnion`).
- Archivar oculta a la persona conservando sus vínculos; eliminar limpia todo.

## 3. Estado y persistencia

`FamilyStore` guarda Maps inmutables por registro. Cada `transact()` trabaja en un borrador copy-on-write; si lanza, no se aplica nada. Comparando estados por identidad se obtiene un **diff** (entidades cambiadas y borradas), que:

- se guarda en IndexedDB en una sola transacción,
- alimenta deshacer/rehacer (pila de estados anteriores, sin coste de serialización).

`FamilyGraph` construye índices (uniones por persona, hijos por unión, familias por hijo) una vez por versión, para consultas O(grado).

### Preparado para la nube

La app solo conoce el contrato `StorageAdapter` (`js/storage/adapter.js`). Para colaborar entre familiares basta con un adaptador remoto (REST, Firestore, Supabase…) que reciba los mismos diffs. Los UUID evitan colisiones al crear registros en paralelo y `rev`/`updatedAt` permiten resolver conflictos por entidad. Las fotos ya están separadas de los datos (store `photos`), listas para un almacenamiento de objetos.

## 4. Layout (`js/core/layout.js`)

1. Nivel generacional por BFS desde la persona principal (pareja = mismo nivel, padres −1, hijos +1).
2. Las parejas del mismo nivel forman **bloques rígidos** (A–B–C si B tuvo dos parejas).
3. Orden inicial por recorrido de familias y barridos de baricentro; se **conserva el orden con menos cruces** y luego se transponen bloques vecinos.
4. Coordenada X por **regresión isotónica (PAV)** sobre bloques: cada familia quiere estar bajo sus padres y sobre sus hijos; el óptimo respeta orden y separaciones, sin solapes.
5. Componentes sin conexión, a la derecha. Posiciones manuales (arrastre) prevalecen.

Unas 400 personas se distribuyen en ~20 ms.

## 5. Renderizado

`treeRenderer.js` genera el SVG como texto (tarjetas, conexiones ortogonales con esquinas redondeadas, bandas de generación) con estilos embebidos, para que el mismo código sirva para el lienzo y para exportar PNG/SVG/PDF/impresión. El lienzo cambia clases (resaltado, búsqueda, filtros) sin volver a generar el SVG.
