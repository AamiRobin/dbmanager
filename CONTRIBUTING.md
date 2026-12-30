# Contributing to DB Manager

Thank you for helping improve **DB Manager**! Bug reports, security fixes, documentation updates, and feature PRs are all welcome.

## Development Setup

1. Fork and clone the repository:
   ```bash
   git clone https://github.com/AamiRobin/dbmanager.git
   cd dbmanager
   npm ci
   ```
2. Copy the environment template and populate local development values:
   ```bash
   cp .env.example .env.local
   ```
   - Generate a `$`-free `scrypt` password hash, `SESSION_SECRET`, and `ENCRYPTION_KEY` using the commands in [README.md](README.md#1-generate-secrets).
   - Set `COOKIE_SECURE=false` and `DATA_DIR=.data` for local plain-HTTP development at `http://localhost:3000`.
3. Optionally start local PostgreSQL, MariaDB, MongoDB, and Redis containers:
   ```bash
   docker compose --profile databases up -d
   ```
4. Start the dev server:
   ```bash
   npm run dev
   ```

## Before Opening a Pull Request

All checks below run automatically in [GitHub Actions CI](.github/workflows/ci.yml) and must pass:

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm run lint        # ESLint
npm test            # Vitest test suite
npm run build       # Production Next.js standalone build
```

### Guidelines

- **Keep UI engine-agnostic**: Check adapter capability flags in `src/lib/adapters/types.ts` instead of hardcoding engine names in React components.
- **Security first**:
  - Call `requireSession()` at the top of every new API route handler and Server Action.
  - Validate non-parameterizable SQL identifiers with `validateDdlIdentifier()` and quote them with `quoteIdentifier()`.
  - Never return decrypted server passwords, tokens, or connection URIs in responses or logs — use `sanitizeErrorMessage()`.
  - Respect `assertServerWritable()` / `assertQueryAllowedForServer()` for Read-Only Safe Mode.
- **Never commit secrets or local data**: Ensure `.env.local`, `.data/`, `/backups/`, and database dumps stay ignored by `.gitignore`.
- **Add tests**: Include unit or regression tests in `src/__tests__/` for new features, adapter fixes, or security patches.

## Reporting Bugs & Suggesting Features

- **Bugs**: Use the [Bug Report](.github/ISSUE_TEMPLATE/bug_report.yml) template with your DB engine, Dokploy/Docker version, and reproduction steps (redact credentials!).
- **Features**: Use the [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) template.
- **Security vulnerabilities**: Please follow [SECURITY.md](SECURITY.md) — **do not** open a public issue.
