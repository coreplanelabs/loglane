# Security

Please don't open a public issue for a vulnerability. Report it [privately on GitHub](https://github.com/coreplanelabs/loglane/security/advisories/new), or email [security@polylane.com](mailto:security@polylane.com). We respond within two business days.

## Disclosure

We aim to fix a vulnerability and disclose it within 90 days of the report. When the fix is released, we publish a [security advisory](https://github.com/coreplanelabs/loglane/security/advisories) that credits you, unless you ask us not to. Fixes go into the latest release only.

## Verify a release

Each release after 1.2.0 carries the npm packages, a [cosign](https://github.com/sigstore/cosign) signature for each one (`.sigstore.json`) and their build provenance (`.intoto.jsonl`). To check a package you downloaded from the release:

```sh
cosign verify-blob loglane-<version>.tgz --bundle loglane-<version>.tgz.sigstore.json \
  --certificate-identity https://github.com/coreplanelabs/loglane/.github/workflows/release.yml@refs/heads/main \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
gh attestation verify loglane-<version>.tgz --repo coreplanelabs/loglane
```

`npm audit signatures` checks the packages you installed from npm.

## More

[loglane.dev/security](https://loglane.dev/security/) describes what Loglane stores, who can read it and where it lives.
