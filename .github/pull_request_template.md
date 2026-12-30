## Summary

<!-- Briefly describe what changed and why. -->

## Related Issue

<!-- e.g., Fixes #123 -->

## Checklist

- [ ] `npm run typecheck` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes (with new tests if applicable)
- [ ] `npm run build` succeeds
- [ ] No secrets, `.env.local`, `.data/`, or database dumps are included
- [ ] New API routes call `requireSession()` and respect Read-Only Safe Mode where applicable
