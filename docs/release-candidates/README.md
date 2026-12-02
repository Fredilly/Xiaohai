# V1 f52 business candidate

Apply/review identity:

- Base: `f52b306bb74bd7b91f38eb08b6cdc613bb2d518b`
- Source evidence: `8a19f5105b03c994b7617a9c5ffa62ec87b3cf84`
- Patch: `v1-f52-business-candidate.patch`
- SHA-256: `7f1c5cc4bb2426d814168107f027666c4db2170aaee94c1e030073a22bc84492`

The patch applies cleanly to the exact base and contains 58 reviewed business-code/test files. It intentionally contains no migration, food 0044–0049, release tooling, deployment configuration, secret, private AppID, or acceptance artifact.

Review command (read-only):

```sh
git apply --stat docs/release-candidates/v1-f52-business-candidate.patch
git apply --check docs/release-candidates/v1-f52-business-candidate.patch
```

Do not apply it to another base without regenerating and independently reviewing the resulting diff.
