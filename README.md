# Pizarra Mate

Pizarra para dar tutorías de matemáticas transmitiendo la pantalla por Google Meet.
Hecha para **Xiaomi Redmi Note 13 Pro** con lápiz capacitivo universal (JEDOUBAL).

## Instalar en el teléfono

1. Cada vez que se sube un cambio a la rama `main`, GitHub Actions compila el APK solo (tarda unos 5 minutos).
2. En el teléfono abre: `https://github.com/<tu-usuario>/<este-repo>/releases/latest`
3. Descarga **PizarraMate.apk** y ábrelo. La primera vez Android pedirá permitir "instalar apps desconocidas" para el navegador o para Archivos.
4. Las versiones nuevas se instalan **encima** de la anterior y conservan tus pizarras (todas van firmadas con la misma llave, `android/app/pizarra.keystore`).

> Si el repositorio es público, cualquiera podría firmar un APK con esa llave. Para una app personal no es grave, pero lo ideal es dejar el repositorio **privado**.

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
