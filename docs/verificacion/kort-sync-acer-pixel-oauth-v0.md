# Kort — Sync privado cifrado Acer ↔ Pixel y preparación OAuth (v0)

Repositorio **público**: solo fixtures sintéticas. Sin credenciales, tokens, rutas locales ni datos personales.

## Alcance

| Componente | Ruta |
|------------|------|
| Sync E2E cifrado | `src/personal-assistant/sync/` |
| OAuth humano (preparación) | `src/personal-assistant/oauth/` + `scripts/setup-personal-oauth.mjs` |
| Contrato existente | `security/credential-store.mjs`, `adapters/gmail/oauth-config.mjs` |

## 1. Emparejar Acer ↔ Pixel (red privada)

### Requisitos

- Ambos dispositivos en la misma red de confianza: **loopback**, LAN doméstica o **Tailscale** (sin relay público de terceros para el payload sync).
- Ningún dato personal en el repositorio ni en CDN pública.

### Pasos (Acer como anfitrión)

1. En el cliente de escritorio Acer, inicie el nodo sync (`createSyncNode({ role: "acer" })`).
2. Llame a `beginPairingOffer()` y muestre al humano el **secreto hexadecimal efímero** (válido ~10 min).
3. `listen({ host: "127.0.0.1", port })` o interfaz LAN/Tailscale con `allowLan: true` solo cuando el humano lo configure explícitamente.
4. En el Pixel, `createPixelSyncNode()`, `connectClient({ baseUrl, pairingSecret })`, luego `pair()`.
5. Ejecute ciclos `push` / `pull` cifrados (AES-256-GCM + secuencia + nonce anti-replay).
6. Verifique en UI que **personal** y **professional** no se mezclan (`partitionByContext()` / `store.byContext()`).

### Seguridad del transporte

- Clave de sesión: HKDF-SHA256 sobre secreto de emparejamiento + `sessionId`.
- Integridad: tag GCM autenticado.
- Anti-replay: secuencia estrictamente creciente por `peerNodeId` y nonce único.
- Reposo: `sealAtRest()` sobre el almacén local del nodo.

## 2. Autorizar OAuth (cuando el humano decida)

**No ejecutar en CI ni commitear secretos.**

```bash
node scripts/setup-personal-oauth.mjs              # dry-run + guía
node scripts/setup-personal-oauth.mjs --synthetic-callback   # prueba local sin red
# En máquina del usuario, tras configurar KORT_GMAIL_CLIENT_ID:
node scripts/setup-personal-oauth.mjs --apply
```

### Scopes mínimos

- `gmail.readonly` (sin `gmail.compose`; borradores de respuesta solo en disco local)
- `calendar.readonly` (**sin** insert/update/delete)

### Almacenamiento

- Tokens solo vía `createSystemCredentialStoreInterface()` (Credential Manager / Keychain / Secret Service).
- En tests: `createInMemoryCredentialStore()` cifrado con `seal.mjs`.

### Bloqueos por defecto (fail-closed)

Hasta autorización humana + recibo verificable permanecen bloqueados:

- `gmail.send`, `gmail.delete`
- `calendar.insert`, `calendar.update`, `calendar.delete`

## 3. Pruebas

```bash
node --test tests/personal-assistant/*.test.mjs
node --test tests/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node scripts/demo-finance.mjs
```

## Checklist de seguridad (v0 sync + OAuth)

- [x] Sin secretos ni tokens en el repositorio
- [x] Fixtures 100 % ficticias
- [x] Sync sin nube pública; emparejamiento por secreto efímero local
- [x] Cifrado en tránsito (GCM) y en reposo (sensitive-memory)
- [x] Anti-manipulación (tag GCM) y anti-replay (seq/nonce)
- [x] Contextos `personal` / `professional` separados en merge
- [x] OAuth documentado; CLI redacta tokens en logs
- [x] Mutaciones externas bloqueadas por defecto