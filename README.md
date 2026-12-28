# Björn Fit PWA v0.6.4 (iPhone, coste cero)

PWA estática sin cuentas ni servidor: HTML/CSS/JS vanilla, datos en `localStorage`
del propio iPhone. Incluye Hoy, Nutrición (plan semanal y lista de la compra),
Recetas, Entreno (días editables, biblioteca de 26 ejercicios, sesión guiada con
temporizador), Progreso y Perfil (foto local, modelo masculino/femenino,
exportar/importar copia JSON). v0.6.4: 8 recetas predefinidas nuevas (salmón a la plancha, salmón al horno con quinoa, atún a la plancha, tataki de atún, pulpo a la brasa, hamburguesa en brioche y pasta boloñesa para comida/cena, y tostada de aguacate con huevos para desayuno; con fibra, imagen y tags de dieta, «pescado» en salmón/atún/pulpo para marcarlas en la ficha y excluirlas si «pescado» está en ingredientes a evitar) y foto empaquetada para la tortita de avena y el batido de proteína de Ivan, asignada una sola vez (`seededIvanImagesV064`) solo si no tienen foto propia, sin pisar ediciones ni resucitarlas si las borró. Service worker `bjornfit-v0.6.4`. v0.6.3: tarjeta «Balance calórico del día»
en Hoy bajo «Calorías gastadas» (consumidas registradas − gastadas hasta
ahora, comparación con el objetivo y restante, proyección a día completo
suponiendo comer hasta el objetivo —o lo ya consumido si se superó— frente
al gasto estimado del día completo; signo/color déficit/superávit y nota de
estimación); histórico persistente por día en `localStorage`
(`S.history[fecha]`: objetivo, consumidas, gastadas con desglose
basal/fuerza/running/otra actividad, balance y peso si existe; hoy se
actualiza al usar la app y al cambiar datos, al pasar de día se cierra con
el basal completo y queda congelado; consulta con selector de fecha, lista
de 30 días con «sin datos» y totales/medias de 7 y 30 días sobre días con
registro; viaja en la copia JSON y una copia antigua sin histórico restaura
sin borrar el actual); programación semanal de recetas desde la ficha
(«Programar») y el editor (sin programar = automática como antes, N días
por semana 1-7 repartidos sin seguidos si es posible, o días concretos
L-D; se aplica al generar/regenerar el plan, las programadas no salen por
azar fuera de sus días, choque en la misma comida/día con prioridad de días
concretos y orden alfabético y aviso en Nutrición, cambio manual siempre
posible; la de las predefinidas vive en `S.recipeSchedules` y la de las
propias en `recipe.schedule`); campo fibra opcional en recetas (ficha,
editor, selector y copia JSON; recetas antiguas sin fibra restauran igual);
y dos recetas de Ivan sembradas una sola vez con flag
(`seededIvanRecipesV063`, IDs `ivan-tortita-avena` e `ivan-batido-proteina`,
desayuno y snack todos los días, editables/adaptables/borrables sin que la
siembra las resucite ni pise ediciones; el batido lleva macros estimadas
editables con nota en la ficha). v0.6.2: editor de recetas con ingredientes como filas editables
(cantidad + nombre, añadir/quitar/reordenar con ↑/↓; se guardan como las
mismas líneas de siempre, sin romper la lista de la compra ni recetas
antiguas); detalle de carrera al tocarla en el historial (mapa OSM, fecha/
hora, distancia, tiempo total y en movimiento, velocidad y ritmo medios,
parciales por km, calorías, desnivel positivo/negativo con histéresis de
3 m si hay altitud —la grabación GPS la captura si iOS la entrega—, FC
media/máxima si hay dato, origen app/manual/Strava y pausas estimadas);
tarjeta «Calorías gastadas» en Hoy bajo el objetivo (basal prorrateado +
fuerza + running + otra actividad/pasos, estimación a día completo, con
deduplicación: una sesión registrada en la app y en Salud/Strava a la vez
se cuenta una sola vez, con kcal de Salud > Strava > estimación neta);
importación desde Strava por archivo GPX/TCX en Perfil y en Running (sin
credenciales; FIT no se acepta, exportar GPX/TCX desde Strava web; la API
automática requiere registrar una app de desarrollador en Strava, pendiente
de Ivan), con deduplicación al importar (enriquece la existente sin
duplicar); instrucciones del Atajo de iOS actualizadas para incluir
`workouts[]` con inicio/duración/distancia/kcal/FC (así Björn Fit sabe si
hubo sesiones y no duplica calorías; archivos antiguos sin `workouts`
siguen importando) y `salud-ejemplo.json` con sesión de ejemplo con FC.
La copia JSON incluye los campos nuevos y las copias antiguas restauran
con valores por defecto. v0.6.1: al pulsar «Cambiar» en una comida del
plan se abre un selector con todas las recetas adecuadas para esa comida
(desayuno/comida/cena/snack) —las 21 predefinidas y las propias/adaptadas— con
foto, kcal/macros, buscador y opción aleatoria; al elegir se recalculan ración
y kcal/macros del día. Nueva pestaña «Recetas» agrupada/filtrable por comida
del día (y «Mías») con ficha completa, crear recetas propias (nombre, comida(s),
ingredientes con cantidades, kcal/macros editables con cálculo desde macros y
foto opcional reducida antes de guardarla en `localStorage`), adaptar una
existente como copia editable sin tocar el original, y editar/borrar las
propias (las predefinidas no se borran; si una propia borrada estaba en el
plan, esas comidas se sustituyen por otra receta de la misma comida). Las
propias/adaptadas entran en el selector, en la generación automática del plan
y en la lista de la compra cuando están en el plan, y viajan en la copia JSON
(las copias antiguas sin recetas propias siguen restaurando). v0.5.1: sesiones de running con GPS integradas en el plan semanal junto al gym (día de la semana + objetivo opcional en km/min), grabación con mapa OpenStreetMap en canvas propio (© OpenStreetMap contributors; teselas sin precachear, caché HTTP normal), distancia/tiempo/ritmo medio y actual, pausa/reanudar, historial con mapa del recorrido y km de la semana en Progreso, registro manual si no hay GPS y nota de privacidad en Perfil. Los recorridos viven solo en el móvil; la copia JSON los incluye. v0.6.0: salud desde Apple Salud mediante archivo JSON/CSV generado por un
Atajo de iOS (iOS no deja a una PWA leer HealthKit directamente): importación
en Perfil → Salud con instrucciones paso a paso para crear el atajo, fusión
sin duplicar por fecha/tipo, tarjeta de salud en Hoy y Perfil (pasos, sueño,
FC en reposo/reciente, calorías activas, peso) y datos incluidos en la copia
JSON. Formato documentado en `salud-ejemplo.json`; también acepta CSV con
cabeceras equivalentes (fecha,pasos,suenoHoras,fcReposo,caloriasActivas,peso).
v0.5: splash con la imagen promocional ~2 s al cargar (tocar para saltar) y visor a pantalla completa al tocar cualquier foto de ejercicio (pinza/doble toque para ampliar, X o toque para cerrar).

## Probar en local

```bash
cd ~/workspace/fitness-app/pwa
python3 -m http.server 8080
# Abrir http://localhost:8080
```

El service worker solo funciona en `localhost` o HTTPS.

Tests Node (lógica real con stubs de DOM/localStorage):

```bash
node ~/workspace/fitness-app/tools/test-pwa-recipes-v0.6.1.js  # 53 comprobaciones
node ~/workspace/fitness-app/tools/test-pwa-v0.6.3.js          # 73 comprobaciones
node ~/workspace/fitness-app/tools/test-pwa-v0.6.4.js          # 53 comprobaciones
```

## Desplegar gratis (elegir uno, no hecho aún)

**Cloudflare Pages (recomendado):** cuenta gratuita → Workers & Pages → Create →
Pages → Upload assets → subir el contenido de esta carpeta (o `BjornFit-PWA-v0.6.4.zip`
descomprimido). Queda en `https://<proyecto>.pages.dev` con HTTPS, necesario para
instalar la PWA y para el modo offline.

**GitHub Pages:** repositorio → Settings → Pages → Deploy from branch; subir estos
archivos a la raíz o a `/docs`. Queda en `https://<usuario>.github.io/<repo>/`.
Ojo: todas las rutas de la app son relativas, así que funciona en subcarpeta.

Ninguna de las dos opciones requiere tarjeta para este uso estático básico
(verificar límites vigentes al crear la cuenta).

## Instalar en el iPhone (beta tester)

1. Abrir la URL HTTPS en **Safari** (no Chrome: en iOS solo Safari instala PWAs).
2. Botón **Compartir** → **Añadir a pantalla de inicio** → Añadir.
3. Abrir Björn Fit desde el icono: se ve a pantalla completa y funciona offline
   tras la primera carga.

## Límites de una PWA en iOS (importante)

- **Los datos viven en ese iPhone y ese navegador.** No hay sincronización con
  Android ni copia en la nube. Exportar la copia JSON desde Perfil con regularidad.
- iOS puede borrar datos de sitios web poco usados; al estar añadida a pantalla
  de inicio el riesgo baja, pero la copia JSON sigue siendo el respaldo real.
- Sin notificaciones push fiables como una app nativa (iOS las permite solo en
  PWAs instaladas y con limitaciones), sin acceso directo a Salud/HealthKit ni al Apple Watch (v0.6.0 importa desde Salud con un Atajo de iOS).
- La cámara/galería funciona mediante el selector del sistema al subir la foto.
- **Running con GPS (v0.5.1): en iPhone hay que mantener Björn Fit abierta en
  pantalla durante la grabación.** Si se bloquea el móvil o se cambia de app,
  iOS puede pausar el GPS de la PWA y el recorrido quedará incompleto (la app
  intenta mantener la pantalla encendida con Wake Lock donde está disponible
  y guarda un borrador local para recuperar la grabación en pausa si iOS la
  cierra). El mapa descarga teselas de OpenStreetMap (necesita conexión; sin
  conexión se dibuja solo la polilínea del recorrido).
- Para actualizar: publicar archivos nuevos subiendo `VERSION` en `sw.js`;
  la tester cierra y reabre la app para recibir la versión nueva.

## Imágenes de ejercicios por modelo

Estructura preparada para la v0.4 fotorrealista:

- `assets/exercises/common/<id>.webp` — ilustraciones actuales (todos los ejercicios).
- `assets/exercises/male/<id>.webp` y `assets/exercises/female/<id>.webp` —
  fotos por modelo; de momento solo `sentadilla.webp` en ambas.
- `exerciseImage()` en `js/app.js` ya elige según el modelo del perfil para la
  sentadilla; al completar el set, basta ampliar esa función y regenerar la caché.
