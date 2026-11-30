# ContextBackbone examples

These examples explore [ContextBackbone's product direction](../../docs/context-backbone.md) and the proposed API in [the design document](../../docs/context-engineering-sdk-design.md): an extensible lifecycle for compiling, managing, and verifying agent context, with memory systems connected as sources and processors. They use a small in-memory prototype, not a production SDK, and do not call a model or require credentials. The prototype's `ContextEngine` class is an exploratory implementation name; the project name is ContextBackbone.

Run from the repository root:

```bash
npx tsx examples/context-engineering/01-working-view.ts
npx tsx examples/context-engineering/02-hooks.ts
npx tsx examples/context-engineering/03-branches.ts
```

1. `01-working-view` compiles state and evidence while excluding a planning-only instruction.
2. `02-hooks` changes a retrieval request and adds a policy item through pipeline hooks.
3. `03-branches` restores two branches from a shared snapshot and their subsequent events.

The output shows the resulting messages and, where applicable, inclusion decisions and source references. The prototype intentionally omits production authorization, persistence, token counting, cancellation, provider message conversion, and isolation. Its event store is in memory and snapshots must belong to the relevant branch ancestry. It must not be used as a security boundary.

For 20 additional design-oriented Agent, workflow, RAG, memory, and extension scenarios, see [lifecycle examples](../lifecycle/README.md).
