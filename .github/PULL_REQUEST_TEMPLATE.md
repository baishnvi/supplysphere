## Summary

<!-- What changed and why? Link the assessment or issue. -->

## Domain impact

- [ ] Procurement / supplier
- [ ] Inventory / stock ledger
- [ ] Production / BOM / work order
- [ ] Quality
- [ ] Dispatch
- [ ] Analytics / planning
- [ ] Platform / CI / infrastructure
- [ ] Documentation only

## Data and migration checklist

- [ ] No schema change
- [ ] Schema change is a new numbered migration (never edit an applied migration)
- [ ] Migration was applied twice locally to confirm idempotency
- [ ] Backfill or rollback plan is documented for destructive changes
- [ ] Inventory/ledger changes include a transaction boundary and concurrency note

## Testing evidence

- [ ] API integration tests added/updated (success, invalid input, authorization, failure)
- [ ] Web unit tests added/updated
- [ ] `npm run typecheck` passes
- [ ] `npm run test` passes
- [ ] `pytest` passes in `services/analytics`
- [ ] Compose stack starts and `/ready` is green (when infrastructure changed)

Paste the relevant test output or CI link:

```
```

## Security review

- [ ] No secrets, tokens or production credentials committed
- [ ] Server-side authorization enforced for new endpoints
- [ ] User input validated with the shared schema layer
- [ ] Errors do not leak stack traces or internal identifiers
- [ ] Logs redact credentials and personal data

## Screenshots / recordings

<!-- Attach UI or API evidence for the assessment. -->
