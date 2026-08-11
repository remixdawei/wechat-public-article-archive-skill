# Contributing

1. Keep the public scope to known public article URLs and offline user-saved HTML.
2. Do not add login, browser-profile, cookie, proxy, CAPTCHA, discovery, history-enumeration, or hidden-API behavior.
3. Never commit real article pages, images, account names, archive folders, browser exports, credentials, or tokens.
4. Add or update a focused test before changing behavior, then run `npm run check`.
5. Use synthetic fixtures and verify that new errors are stable codes rather than raw network, file-system, or credential details.

Please keep pull requests small and explain changes to URL validation, redirects,
asset policy, output format, and user-visible status values.
