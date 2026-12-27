# Contributing

A useful bug report includes the package version, runtime, configured provider order, timing options and expected outcome. Use a fake request and a local test server. Keep API keys, tokens, private URLs and production logs out of public issues.

## Local checks

Use Node.js 20 or newer. The runtime has no dependencies. Only the TypeScript check needs a development package.

```sh
npm ci --ignore-scripts
npm test
npm run check:types
npm run check:package
npm run demo:http
npm run demo:browser
```

The package check installs the generated tarball in a disposable directory and imports it as a separate application. The browser command builds a standalone playground from the same source as the package. Open playground.html locally and exercise the primary, backup and restricted routes.

## Pull requests

1. Describe the routing problem and provide a minimal test.
2. Add a regression test for any bug fix. Use the injected clock for cooldowns and a loopback server for HTTP. Tests must run without credentials.
3. Keep the public declarations and examples in sync with the implementation.
4. Explain any change that could send data to an additional provider, repeat a request or increase cost. Unknown failures must stop by default.

For a suspected security problem, use GitHub's private reporting option if it is available. Otherwise open an issue asking for a private contact without posting the details.
