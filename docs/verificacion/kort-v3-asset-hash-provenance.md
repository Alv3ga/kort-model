# Procedencia de hashes — activos originales Kort V3

Fecha de comprobación: 2026-12-20.
Base: `cursor/kort-unificada-p52-p53-33b4` @ `78628ccc8962596821f0c977d5e183bd56aacb93`.
Handoff: `ASSETS-SHA256.txt` (rutas `reference-assets/kort-original/`).
Disco: `apps/desktop-windows/assets/kort-original/`.

No se recalcularon manifiestos ni se modificó ningún PNG/ICO.

## PNG e ICO (19 archivos; el mandato hablaba de 18 PNG/ICO)

Los 19 PNG/ICO presentes en disco coinciden **exactamente** con el handoff:

| Archivo | SHA-256 |
|---|---|
| `Kort-icon.png` | `cfb9f6432025618d542957da62d48ace47daecea95f2b6ff10411151b74f0dc6` |
| `Kort.ico` | `f94b55fd2d49303eba5acb199f168624b10605e58593414d39cbb7af8f3f8fc1` |
| `environment/casita.png` | `c4e12186ba857d2e873262ac2bab6229a89f30eda5d652fbecda3223ae30464a` |
| `motion/aparicion.png` | `e72df20080c7c1bb9f68406d27da22f1698409dfbffd4befd5f4ae8801cb1a19` |
| `motion/curiosidad.png` | `b19bc41a7cd38ed401ce6b45c430517520caa5b819162e982e30d408a857845a` |
| `motion/escucha.png` | `617be1c0cbb5ad7a83bc8841580811e44fee6fe42e97fcee7a97fb02606e28c0` |
| `motion/pensamiento.png` | `0ff267f274912c132972e6f2988545f0a85b0e9d9cef16519dffa3b93e1ea63e` |
| `motion/recepcion_documento.png` | `3a07043cb132372eb0b698da45b856d02cb989a9bdda31cc2f01c1c83704ac57` |
| `motion/regreso.png` | `fc0d1a08eeea723aa18138882eb9e373d68c51612e95bb4fe0b5657e030a7771` |
| `motion/reposo.png` | `cae375efa3a14de8363d1f06ffc682d046d2c187004ded3210dfd8155848d592` |
| `motion/respuesta.png` | `b19bc41a7cd38ed401ce6b45c430517520caa5b819162e982e30d408a857845a` |
| `sprites/aparicion-sheet.png` | `e72df20080c7c1bb9f68406d27da22f1698409dfbffd4befd5f4ae8801cb1a19` |
| `sprites/curiosidad.png` | `d32b25086cbed10676bad7d324813e4df73e3bea1e13544a1c274c19d8642316` |
| `sprites/escucha.png` | `d68c3d65a074acde038abc4e85b0757741ca3b31aff4944a8e188d3a54a1d9ce` |
| `sprites/pensamiento.png` | `5974ebc52a5d7c12befdfb3b0cf624d6c65a5d69bdf49a11b8a08dbae656ebd9` |
| `sprites/recepcion_documento.png` | `0812ffbfbe86fa150a32a7d82ff71ebccc156b2b32160514ce639ed398da2c16` |
| `sprites/reposo.png` | `3e8802526ce44408523d9388301313058c4d9b67a48b5ce2b006226017cee3f7` |
| `sprites/respuesta.png` | `d32b25086cbed10676bad7d324813e4df73e3bea1e13544a1c274c19d8642316` |
| `sprites/retirada-sheet.png` | `fc0d1a08eeea723aa18138882eb9e373d68c51612e95bb4fe0b5657e030a7771` |

`motion/respuesta.png` y `motion/curiosidad.png` comparten hash porque el handoff ya los listaba iguales. Igual ocurre con `sprites/aparicion-sheet.png` / `motion/aparicion.png` y `sprites/retirada-sheet.png` / `motion/regreso.png`.

## MANIFEST.json y motion/MOTION.json

| Archivo | SHA-256 en disco | SHA-256 handoff |
|---|---|---|
| `MANIFEST.json` | `50e3187272c675aafa87ae11f8dfaa341233c8045a32da686cf706c381f0d51e` | `d748f0230f10ad4e1473d859dbe2d2bd14e57b96a40ad636eabf3f4de65e4660` |
| `motion/MOTION.json` | `382ceb6b9865210c94bd237c53e0c8d869bba1068a2bf762ed59258ee77b8d0d` | `20192a17f3526504bdac691f0c54851dd7daa633f8a0cd9c21bd3dc079b331de` |

Causa verificada, sin reescribir los archivos:

- Ambos JSON en el repositorio usan UTF-8, LF, indentación de 2 espacios y **no terminan en salto de línea**.
- El hash del handoff coincide exactamente con el mismo contenido **más un LF final** (`pretty indent=2 + "\n"`).
- No hay CRLF, BOM ni diferencia de campos.
- `JSON.parse` produce el mismo objeto; solo cambia el byte final `0x0A`.

Por tanto la diferencia es de procedencia de serialización (LF final), no de contenido visual ni de contrato. Los manifiestos no se reescribieron.

`visualIdentityStatus` permanece `PENDING_HUMAN_APPROVAL`.
