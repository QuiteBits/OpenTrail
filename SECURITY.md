# Security Policy

## Supported versions

OpenTrail is currently in its early development stage. Security fixes are made against the current default branch. No formal release or supported-version policy has been established yet.

## Reporting a vulnerability

Please do not disclose suspected vulnerabilities in a public issue or pull request.

Use GitHub's **Report a vulnerability** option on the repository's Security tab if private vulnerability reporting is enabled. If it is not available, contact the repository maintainer privately through GitHub before sharing technical details publicly.

Include, where possible:

- A concise description of the suspected vulnerability.
- Affected files, components, commits, or configurations.
- Steps to reproduce and the expected security impact.
- A proof of concept that does not access, alter, or expose other people's data.
- Any suggested mitigation.

Please allow maintainers reasonable time to investigate and coordinate a fix before public disclosure. Do not perform testing against systems or data that you do not own or have permission to test.

## Secrets

If a credential or secret is accidentally committed, treat it as compromised: revoke or rotate it immediately. Removing it from a later commit does not make the exposed credential safe.
