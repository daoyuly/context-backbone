import { COMPILE_ERROR_CODES, createMemoryContext } from "../src/core/index.js";
import type { CompileOptions, CompileOutcome, CompileRequest, ContextItem, MemoryContext } from "../src/core/index.js";
import type { Context } from "../src/context/index.js";
import type { EventAppendInput, EventReader, EventStore } from "../src/memory/index.js";
import type { SnapshotLoadOptions } from "../src/snapshot/index.js";
import type { CompileRequest as ExportedCompileRequest } from "context-backbone";
import type { StateSnapshot as ExportedStateSnapshot } from "context-backbone/state";
import type { SnapshotLoadOptions as ExportedSnapshotOptions } from "context-backbone/snapshot";
import { projectCompileCompleted } from "context-backbone/observability";

declare const request: CompileRequest;
declare const options: CompileOptions;
declare const context: Context;
declare const eventStore: EventStore;
declare const eventReader: EventReader;
declare const snapshotOptions: SnapshotLoadOptions;
declare const appendInput: EventAppendInput;
declare const item: ContextItem;
declare const sealedOutcome: Extract<CompileOutcome, { readonly ok: true }>;
declare const exportedRequest: ExportedCompileRequest;
declare const exportedState: ExportedStateSnapshot;
declare const exportedSnapshotOptions: ExportedSnapshotOptions;
const observationProjection = projectCompileCompleted(sealedOutcome, { runRef: "consumer-ref", elapsedMs: 1 });
const memoryContext: MemoryContext = createMemoryContext([item]);
const compileCall: [CompileRequest, CompileOptions] = [request, options];
const contextBuild = context.build({ goal: "compile this task", tools: [] });
const contextAdd = context.add({ role: "user", content: "hello" }, { expectedRevision: "rev-1" });
const append = eventStore.append(appendInput);
const read = eventReader.read({ scope: request.scope, until: request.snapshot.eventRevision });
const snapshotLoad = snapshotOptions.mapEvent;
const errorCodes: readonly string[] = COMPILE_ERROR_CODES;
// @ts-expect-error Tool execution is not exposed through the Context facade.
context.build({ goal: "x", tools: [{ name: "shell" }] });
// @ts-expect-error Writes require an expected revision string when supplied.
context.add({ role: "user", content: "x" }, { expectedRevision: 1 });
void [compileCall, contextBuild, contextAdd, append, read, snapshotLoad, errorCodes, memoryContext, exportedRequest, exportedState, exportedSnapshotOptions, observationProjection];
