# V1 f52 business candidate

Apply/review identity:

- Base: `f52b306bb74bd7b91f38eb08b6cdc613bb2d518b`
- Reviewed candidate: `1b58735c507d0c6b6f897d3e2af43d43f99c3994`
- Review findings: #208 comment `7338534324`
- Revised patch: `v1-f52-business-candidate-r2.patch`
- SHA-256: `b68f9648394d2a9d7befd05077fb05ff7e9770de72eab3dfde07e9542d9aa459`

The R2 patch applies cleanly to the exact base and contains 62 business-code/test files. It intentionally contains no migration, food 0044–0049 implementation path, release tooling, deployment configuration, secret, private AppID, or acceptance artifact.

Review command (read-only):

```sh
git apply --stat docs/release-candidates/v1-f52-business-candidate-r2.patch
git apply --check docs/release-candidates/v1-f52-business-candidate-r2.patch
```

Do not apply it to another base without regenerating and independently reviewing the resulting diff.
