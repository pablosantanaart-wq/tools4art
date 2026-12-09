# RefPad para iPhone

App web instalable (se abre como una app más desde la pantalla de inicio) para practicar gestos y ver tus libros en el
iPhone. Funciona **sin internet**: no se conecta a nada, y tus libros y fotos se guardan solo en el iPhone.

## Qué tiene

- **Biblioteca** con tus libros (portada, páginas, en qué página ibas) y tus fotos.
- **Práctica**: tiempo por pose (30 s a 10 min, **Relax** o uno escrito: `7`, `2.5`, `1:30`, `90s`, `1h`), sonido,
  modo memoria, **espejo**, blanco y negro, **pellizcar o doble toque para zoom**, deslizar para cambiar de pose,
  barajar (ahora o siempre). La pantalla no se apaga mientras corre el tiempo.
- **Lector**: todas las páginas en cuadrícula; toca una para verla grande, desliza para pasar y
  *Practicar desde aquí*.
- **Añadir fotos** del carrete o de Archivos directamente en el iPhone.

## Pasar tus libros desde el PC

1. En RefPad (PC): menú **☰** → **Export to iPhone…**, marca los libros (y fotos) y guarda el archivo
   `RefPad iPhone.zip`. RefPad convierte cada página en imagen (un libro de 129 páginas: ~44 MB, ~20 s).
2. Lleva el archivo al iPhone por donde te sea cómodo: iCloud Drive (en el PC o en icloud.com), OneDrive,
   Google Drive o cable. Debe quedar visible en la app **Archivos**.
3. En RefPad del iPhone: **Importar desde el PC** → elige el archivo. La lista de práctica queda igual que en el PC
   (mismo orden, misma pose y tiempo por pose). Importar otra vez actualiza los libros sin duplicarlos.

## Instalarla en el iPhone (una sola vez)

El iPhone solo instala apps web que estén en una dirección segura (`https://…`). Esta carpeta se publica tal cual en
cualquier hosting estático, por ejemplo **GitHub Pages** (gratis):

1. En github.com crea un repositorio (por ejemplo `refpad-iphone`) y sube **el contenido de esta carpeta**
   (`index.html`, `app.js`, `app.css`, `zip.js`, `db.js`, `sw.js`, `manifest.webmanifest`, `icon-*.png`).
2. En el repositorio: **Settings → Pages → Deploy from a branch → main / (root)**. Te da una dirección como
   `https://tu-usuario.github.io/refpad-iphone/`.
3. En el iPhone abre esa dirección en **Safari** → **Compartir** → **Añadir a pantalla de inicio**.
4. Abre RefPad **desde el ícono** e importa ahí tus libros (Safari y la app instalada guardan cosas por separado).

Lo que se publica es solo el código de la app. Tus libros nunca se suben: van del PC al iPhone por tu nube o cable y
se quedan en el teléfono.

## Notas

- Si cambias algún archivo de la app, sube la versión en `sw.js` (`VERSION`) para que el iPhone tome la nueva.
- Espacio: cada libro ocupa en el iPhone más o menos lo mismo que el archivo exportado. Para liberar espacio, abre el
  libro y toca **Borrar este libro del iPhone** (en el PC no se toca nada).
- iOS puede borrar los datos de una app web que no abres en muchas semanas si el teléfono se queda sin espacio; si
  pasa, vuelve a importar el archivo.
