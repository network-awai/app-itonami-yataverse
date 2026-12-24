# Security

- Secrets (`sa-token`, `auth`) are read only from 0600 files or the environment, and are never
  printed, logged or returned by the CLI, `status`, or any MCP tool. `yataverse token` prints a
  short-lived Authorization value on purpose (for another tool's `auth-cmd`); treat its output as a secret.
- Writes never follow redirects; reads follow only same-parent-domain https redirects.
- The service-account secret is sent only to an allow-listed Authn host (`auth.kotoba.cloud`) over https.
- The auth command is executed as an argv array without a shell.
- A Biscuit is cached in memory only, for the secret it was exchanged for, and dropped on the first `401`.
  After `sa revoke`, a Biscuit that is still unexpired is refused by the service or by Authn, never re-offered.
  `yataverse.com` itself accepts no Biscuit (see the write schemes in the README).

## Keys in operation, and who may change them

No key value belongs in this repository, a log or an issue. Every production change below (creating, replacing
or revoking a real key, and the deploy that carries it) is an owner-approved step; the tests use throwaway keys.

| Key | Where it lives | Replace | Revoke |
|---|---|---|---|
| Admin / CACAO writer key (Ed25519 `did:key`) | `~/.config/yataverse/admin.key`, 0600 | Make the new key in a second `YATAVERSE_CONFIG_DIR` with `yataverse admin keygen`, add its DID to `CACAO_WRITER_DIDS`, deploy, check one write, then remove the old DID and deploy again | Remove the DID from `CACAO_WRITER_DIDS` and deploy. A header signed earlier dies with its nonce (120 s) |
| `CACAO_NONCE_SECRET` | Worker secret | Put a new random value; nonces issued before it stop verifying at once | Same; deleting it turns CACAO writes off with `503 cacao-not-configured`, it never opens them |
| Service-account secret (`kb_sa_...`) | `~/.config/yataverse/sa-token`, 0600 | `yataverse sa rotate` | `yataverse sa revoke` |
| B2 gateway key (`B2_KEY_ID`, `B2_APP_KEY`) | Worker secrets | Both values in one `wrangler secret bulk`; scope and checks in [docs/gateway-b2-key.md](docs/gateway-b2-key.md) | Delete the key at B2 after the replacement is live |
| Receipt signing key | Worker secret, public half in `RECEIPT_PUBLIC_KEYS` | New `keyEpoch`, `notAfter` on the old one ([docs/storage-receipt-design.md](docs/storage-receipt-design.md) §5) | Set `revokedAt` |

Report issues privately to the maintainers of kotoba-lang.
