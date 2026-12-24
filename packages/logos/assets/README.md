# Product icon sources

The `gcp_*.svg` assets come from Google's official console icon archive linked
from [Google Cloud's icon library](https://cloud.google.com/icons). SVG styles
are inlined and definition IDs are prefixed so icons can render together without
sharing CSS selectors or masks.

The `kubernetes_*.svg` assets use the official unlabeled resource and node icons
from [kubernetes/community](https://github.com/kubernetes/community/tree/main/icons).
They are distributed under Apache-2.0; see [the license](kubernetes-LICENSE.txt).

The `upstash-redis.svg`, `upstash-vector.svg` and `upstash-qstash.svg` assets
are the product icons Upstash publishes at
`https://upstash.com/logo/<product>-icon.svg`, linked from its
[brand page](https://upstash.com/brand).

The `azure_*.svg` assets are Microsoft's Azure Architecture Icons (V25),
downloaded from the [Azure Architecture Center icon page](https://learn.microsoft.com/en-us/azure/architecture/icons/).
Microsoft permits their use in architectural diagrams, training materials and
documentation, and reserves all other rights. Each icon represents only the
Azure service it was made for, and the topology map shows the service name next
to it. The artwork is unchanged: the build removed the root size attributes and
prefixed the definition IDs with `l-azure-<service>-` so that icons can render
together.

The `opentelemetry.svg` asset is the OpenTelemetry project icon from the
[CNCF artwork repository](https://github.com/cncf/artwork/tree/main/projects/opentelemetry),
with its style element removed and a 48 by 48 size set.

The `mcp.svg` asset is the Model Context Protocol mark from [Simple Icons](https://simpleicons.org) (CC0), drawn in `currentColor` so it takes the text colour around it.

The `baidu.svg`, `bytedance.svg`, `cerebras.svg`, `fireworks.svg`, `kimi.svg`,
`minimax.svg`, `nvidia.svg`, `qwen.svg`, `stepfun.svg`, `tencent.svg`,
`upstage.svg`, `xiaomimimo.svg` and `zai.svg` assets come from
[Lobe Icons](https://github.com/lobehub/lobe-icons) (`@lobehub/icons-static-svg`
1.107.0), drawn in `currentColor`. They are distributed under the MIT license;
see [the license](lobehub-LICENSE.txt).
