# Pizarra Mate

Pizarra para dar tutorías de matemáticas transmitiendo la pantalla por Google Meet.
Hecha para **Xiaomi Redmi Note 13 Pro** con lápiz capacitivo universal (JEDOUBAL).

## Instalar en el teléfono

1. Cada vez que se sube un cambio a la rama `main`, GitHub Actions compila el APK solo (tarda unos 5 minutos).
2. En el teléfono abre: `https://github.com/<tu-usuario>/<este-repo>/releases/latest`
3. Descarga **PizarraMate.apk** y ábrelo. La primera vez Android pedirá permitir "instalar apps desconocidas" para el navegador o para Archivos.
4. Las versiones nuevas se instalan **encima** de la anterior y conservan tus pizarras (todas van firmadas con la misma llave, `android/app/pizarra.keystore`).

> Si el repositorio es público, cualquiera podría firmar un APK con esa llave. Para una app personal no es grave, pero lo ideal es dejar el repositorio **privado**.

## Novedades de la app

- **Inicio** con todas tus pizarras (por ejemplo, una por alumno), con miniaturas, renombrar, duplicar y eliminar.
- **Editor visual de ecuaciones** con teclado de símbolos (fracciones, raíces, potencias, trigonometría, conjuntos…).
- **Elementos arrastrables**: plano cartesiano (las gráficas viven dentro y se mueven con él), recta numérica, Venn de 2 y 3, círculo unitario y tabla de valores.
- **Gráficas** de funciones `y = …` y de ecuaciones como `x² + y² = 25` o `x = 3`.
- **Conectar con PC**: activa la opción en el inicio, abre en el navegador de la PC la dirección que muestra la app, escribe el PIN y arrastra imágenes o PDF (o pega capturas con Ctrl+V). Llegan a la **bandeja**; los PDF se pueden añadir como páginas.
- **Actualizaciones**: al abrir, la app revisa si hay versión nueva en GitHub y la instala con un toque (requiere que el repositorio sea público).

## Precisión del lápiz

La calibración (Inicio → Calibrar lápiz) tiene 5 pasos: puntería en 9 zonas, líneas diagonales guiadas,
guiones rápidos, dedo y resultado. Con eso la app:
- corrige el desfase de la punta **por zonas** de la pantalla;
- mide y corrige la **ondulación** que producen los electrodos de la pantalla en las diagonales;
- ajusta un filtro de suavizado que no retrasa el trazo;
- aprende el tamaño de la punta y de tus dedos: si los distingue, **solo el lápiz dibuja** (un dedo mueve la hoja, dos hacen zoom) y la palma se ignora.

## Pizarra en la PC

Activa **Conectar con PC** en el teléfono y abre en el navegador de la PC la dirección que aparece (misma red Wi-Fi).
Tendrás la pizarra completa, sincronizada en vivo con el teléfono: dibujar con el ratón, pegar imágenes con Ctrl+V,
arrastrar imágenes o PDF, fórmulas, gráficas y elementos. Atajos: P lápiz, E borrador, L láser, S seleccionar,
← → páginas, Ctrl+Z / Ctrl+Y, Ctrl+rueda zoom, rueda para desplazar.

## Uso rápido

| Qué | Cómo |
|---|---|
| Escribir | Lápiz (toca otra vez el icono para colores, grosor, resaltador y ajuste fino de la mira) |
| Borrar sin cambiar de herramienta | Mantén presionado el botón redondo con el pulgar izquierdo mientras escribes |
| Mover / zoom | Siempre con **dos dedos a la vez**. Un dedo o la palma nunca mueven la hoja |
| Zoom rápido | Botón `1×` arriba a la derecha (1× → 2× → 3×) |
| Forma perfecta | Dibuja una línea, círculo, triángulo o rectángulo y **deja el lápiz quieto medio segundo** antes de levantarlo |
| Fórmulas | Insertar → Fórmula (LaTeX con botones rápidos). Para editarla: Seleccionar → tócala → Editar |
| Gráficas | Insertar → Gráfica. Acepta `x^2-2x-3`, `sen(x)`, `1/(x-2)`, `raiz(x+4)`, `|x|` |
| Imágenes de ejercicios | Insertar → Imagen. Luego Seleccionar → Recortar |
| PDF de la clase | Menú → Exportar PDF (abre el menú Compartir de Android: WhatsApp, Drive, etc.) |
| Calibrar | Menú → Calibrar lápiz. Toca las 5 cruces con la inclinación con la que escribes |

## Desarrollo

```bash
npm install
npm run build          # genera www/app.js y copia MathJax
cd www && python3 -m http.server 8000   # probar en el navegador
```

El código está en `src/` (JavaScript sin frameworks) y la parte nativa en
`android/app/src/main/java/com/tutoria/pizarramate/MainActivity.java`
(pantalla completa inmersiva, horizontal fija, botón Atrás bloqueado y pantalla siempre encendida).
