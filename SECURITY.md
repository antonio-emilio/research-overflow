# Reporting a vulnerability

Please use [Report a vulnerability](https://github.com/antonio-emilio/research-studio/security/advisories/new) if available. If the form is unavailable, open an issue asking for a private contact channel. Leave all details out of that issue.

In private, include the app version, Linux distribution, impact and steps to reproduce using a fictional workspace. Remove credentials, personal paths and research data from logs and screenshots.

## Protecting your research

- Open Git repositories only from sources you trust. Review staged files and your Git author email before sharing history.
- Keep your workspace private and back up hidden folders too. DOI lookups send the requested DOI to Crossref.
- Install updates from the project releases. Download the matching checksum alongside the AppImage and run `sha256sum -c *.AppImage.sha256` in a folder containing only that release before launching it.
