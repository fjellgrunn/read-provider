import assert from "node:assert/strict";
import { createProvider } from "@fjell/read-provider";
import f from "../fixtures/build-84.json" with { type: "json" };

// Synthetic single-principal host. Resolve a live grant on every call in an application.
for (const optimize of [false, true]) {
	const { scope, owners, view } = f;
	const p = createProvider({ scope, owners, authorize: () => true, optimize });
	const read = p.read;
	for (const { send, required, expected, name } of f.steps) {
		for (const message of send) p.accept(message.shard, [message]);
		const page = read(view, scope, required, "ids");
		assert.deepEqual(page.answer, expected);
		console.log({ optimize, name, answer: page.answer });
	}
	p.close();
}
