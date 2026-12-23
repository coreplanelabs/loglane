# Loglane CLI

Query logs, traces and metrics from the terminal, and self-host [Loglane](https://loglane.dev), OpenTelemetry-native observability, on your own Cloudflare account.

## Install

```sh
bun install -g @coreplane/loglane   # or: npm install -g @coreplane/loglane
```

It needs Node.js 22 or later.

## Use it

```sh
loglane login --url https://logs.example.com
loglane events --service api --level error --last 30m
loglane query --calc count --group-by '$metadata.service' --last 24h
```

`loglane --help` lists every command. The [CLI docs](https://docs.loglane.dev/agents/cli) cover profiles, CI and deploy markers.

## Self-host Loglane

```sh
bunx @coreplane/loglane install
```

The installer downloads Loglane into `./loglane`, creates the storage and deploys the workers. It needs git, [bun](https://bun.sh), Docker and a Cloudflare account on the Workers Paid plan. Read the [deploy guide](https://docs.loglane.dev/get-started/deploy) first.

## License

[PolyForm Noncommercial 1.0.0](https://github.com/coreplanelabs/loglane/blob/main/LICENSE)
