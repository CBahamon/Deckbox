# Deckbox

Controla el **Ulanzi D200** sin Ulanzi Studio y lo coordina con **PhoneBox** (el Moto G6 como panel).
Las teclas y el celular cambian solos según lo que estés haciendo.

## Momentos

| Momento | Ulanzi | Celular (PhoneBox) |
|---|---|---|
| Escritorio | Página principal: apps, música, volumen, Steam, captura | `home` |
| Música | Now Bar en la pantallita | `musica` (canción + letra) |
| Juego en pantalla completa | Página **Juego** con mezclador (PC / Juego / Música / Discord) | `juego` o `juego-musica` |
| Juego + llamada de Discord | Mic DC, ensordecer y quién habla | `juego-discord` |

- **Mezclador:** toca un sonido para elegirlo, `−` / `+` lo ajustan, mantenerlo presionado lo silencia.
- **Pantallita:** tocar = Música/Reloj ↔ PC; mantener = estilo (Dark / Neon / Flat).
- **Apps:** un toque abre o trae al frente; otro toque, si ya está al frente, la minimiza.

## Instalación

```powershell
npm install
node tools/setup-phonebox.js       # páginas y atajos en PhoneBox (se puede repetir)
powershell -ExecutionPolicy Bypass -File tools\install-autostart.ps1   # arrancar con Windows
```

`install-autostart.ps1` crea el acceso `Deckbox` en la carpeta Inicio y desactiva el arranque de Ulanzi Studio
(los dos no pueden manejar el Ulanzi a la vez). `-Uninstall` lo revierte.

## Archivos

| | |
|---|---|
| `%APPDATA%\Deckbox\deckbox.log` | Registro (lo escribe `tools/deckbox-launcher.vbs`) |
| `%APPDATA%\Deckbox\prefs.json` | Estilo, modo de la pantallita, brillo |
| `%APPDATA%\Deckbox\covers\` | Portadas de juegos. Pon `<exe>.jpg` (ej. `fl_2026.jpg`) para usar la tuya |

## Control local

`http://127.0.0.1:8791` (solo este PC): `POST /page/main|game`, `POST /theme/next`, `POST /brightness/next`,
`GET /state`. Los atajos "Ulanzi …" de PhoneBox lo usan mediante `tools/deckbox-cmd.vbs`.

## Herramientas

- `tools/screenshot.js`: captura de la pantalla del Ulanzi (por adb).
- `tools/preview.js`: vista previa de los estilos de teclas sin el aparato.
- `tools/try-cover.js`: probar la búsqueda de portada de un juego.

## Pendiente

- Al tocar la pantallita, el firmware del Ulanzi dibuja su propio reloj/estadísticas encima un momento
  (`SmallWindow::slotClick` del firmware).

Protocolo del D200 basado en [companion-surface-d200](https://github.com/jcalado/companion-surface-d200) y
[strmdck](https://github.com/redphx/strmdck) (MIT). Ver `THIRD-PARTY-NOTICES.md`.
