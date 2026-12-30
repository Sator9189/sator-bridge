# Contributing

Bug reports and small focused pull requests are welcome.

## Design constraints

- **Zero runtime dependencies.** Everything in `src/`, `bin/` and `dashboard/` uses built-in Node.js modules (Node 22+) and plain browser APIs. The optional macOS app compiles locally with Xcode Command Line Tools (`swiftc`).
- **Official CLIs only.** Adapters invoke the user's installed `claude`, `codex` and `agy` binaries. Do not add OAuth token extraction, credential scraping, undocumented HTTP endpoints or proxy servers.
- **Offline UI.** `dashboard/` must work from `file://` under `default-src 'none'` without network requests, external fonts or `innerHTML` on model output.
- **Privacy.** Never commit real session logs, personal paths, email addresses or project names into code or `test/fixtures/`.

## Running tests

```bash
npm test
```

All unit and protocol tests run in isolated temporary directories and do not call real models unless `SATOR_BRIDGE_REAL_CLIS=1` is set explicitly.
