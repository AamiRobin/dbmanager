# Security Policy

Because **DB Manager** connects to databases and stores encrypted credentials, security reports are taken seriously.

## Supported Versions

Security fixes are provided for the latest commit on the `main` branch.

| Version | Supported |
| --- | --- |
| `main` (latest) | Yes |
| Older commits | No |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues or pull requests.**

Report vulnerabilities privately using [GitHub Private Vulnerability Reporting](https://github.com/AamiRobin/dbmanager/security/advisories/new).

Please include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Affected engine(s), route(s), or configuration (e.g., Read-Only Safe Mode, Dokploy proxy settings)
- Any suggested fix, if available

### Response Timeline

- **Acknowledgment**: Aim within **72 hours**
- **Triage & fix**: Verified vulnerabilities are prioritized and patched directly on `main`, with credit given in the advisory if desired

## Safe Deployment Reminders

- Keep DB Manager inside `dokploy-network` with **zero public database ports exposed**.
- Always serve over **HTTPS** with `COOKIE_SECURE=true` in production.
- Store `ENCRYPTION_KEY`, `SESSION_SECRET`, and `ADMIN_PASSWORD_HASH` securely and back up `ENCRYPTION_KEY` separately from `/app/data`.
- Enable **Read-Only Safe Mode** on production connections where mutations aren't needed.
