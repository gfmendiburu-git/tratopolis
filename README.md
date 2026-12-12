# Tratópolis

Juego móvil 3D casual de compraventa de calles y propiedades ambientado inicialmente en **Tudela (España)**, construido con **TypeScript + React + Three.js (WebGL2) + Capacitor (Android)** y plugins nativos Java para red local Wi-Fi y pantalla completa inmersiva.

## Arquitectura por capas

- `src/data/` — Datos separados del código: ciudad de Tudela (`cities/tudela.json`), barajas de 16+16 tarjetas (`decks/default-decks.json`), catálogo de recursos (`assets-catalog.json`), paleta y huella determinista de compatibilidad.
- `src/engine/` — Motor puro de reglas (sin DOM ni Three.js): PRNG determinista, 40 casillas, sorteo inicial con desempates, dobles y prisión, subastas, alquileres de calles/estaciones/compañías, construcción y venta uniforme (0–5), hipotecas con interés del 10 % redondeado al alza, impuestos (200 € o 10 % patrimonio), deudas, quiebras, negociación bilateral atómica, bote de Aparcamiento y fin por tiempo con empates explícitos.
- `src/net/` — Protocolo y gestor de sesión autoritativo (`GameSessionManager`), descubrimiento LAN de salas públicas, salas privadas por IP manual, validación de actores/secuencia e idempotencia, más modo offline de 2 jugadores.
- `src/assets/` — Capa de recursos con IDs estables, carga de GLB/glTF respetando rutas relativas, normalización por caja envolvente apoyada en `y = 0`, mapeo centralizado de animaciones (`idle`, `walk`, `run`, `jump`) en varios archivos y placeholders 3D de juguete.
- `src/scene/` — Escena 3D del tablero (40 casillas, plaza circular libre para dados, 4 rincones decorativos, franja exterior de casas/hoteles), biblioteca física determinista de 10 variantes de dados con pre-remapeo de caras (opuestas suman 7), movimiento `Andar` y `Saltar`, cámara de seguimiento dinámica (`FOV 40°`), ambientes `Día`/`Tarde`/`Noche`, tratamiento de color 3D compartido (`saturación 1,4`, `contraste 1,06`) y preview 3D persistente de personajes.
- `src/ui/` — Interfaz táctil vertical con fuente **Luckiest Guy Regular** (incluye licencia Apache 2.0 en `public/fonts/LICENSE-LuckiestGuy.txt`), escalado lógico `720 × 1350` sin bandas negras en 20:9 / 21:9, zonas seguras/notch, ruleta de 8 sectores, tarjetas modulares, subastas, gestión con scroll preservado y negociación bilateral.
- `android/` — Proyecto Android Capacitor listo para compilar APK con `TratoLanPlugin.java` (UDP broadcast + TCP JSON), `ImmersiveDisplayPlugin.java` (pantalla inmersiva + recorte de cámara), orientación vertical, permisos de red Wi-Fi e icono adaptativo provisional.

## Requisitos y ejecución en desarrollo

```bash
npm install
npm run dev
```

## Validaciones automáticas

```bash
npm run typecheck
npm test
npm run build
```

## Añadir recursos definitivos

Consulta [public/assets/custom/README.md](public/assets/custom/README.md). Basta colocar los modelos `.glb`/`.gltf`, texturas relativas, paquetes de animaciones compartidas y opcionalmente `public/assets/custom/manifest.json` sin tocar el código del motor ni la interfaz.

## Obtener la APK (solo bajo demanda)

El proyecto ya tiene configurados los permisos de red local (`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE`), el icono adaptativo y la versión (`0.1.0`). Para generar y verificar la APK:

```bash
npm run apk:debug
```

El script `scripts/build-apk.sh`:
1. Compila la web y sincroniza `android/`.
2. Ejecuta `./gradlew assembleDebug`.
3. Genera `release/tratopolis-<versión>-debug.apk`.
4. Verifica firma y metadatos con `apksigner` y `aapt2`.
5. Si existe `/home/gaizka/Google Drive/Tratopolis`, sustituye únicamente la APK anterior manteniendo intactos el resto de archivos.
