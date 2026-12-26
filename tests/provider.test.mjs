import assert from "node:assert/strict";
import { test } from "node:test";
import { createProvider, profile } from "../dist/index.js";
import f from "../fixtures/build-84.json" with { type: "json" };

const { view, scope, owners } = f;
const opts = { scope, owners, authorize: () => true };
const linux = { shard: "linux", rev: 1, failed: 2, total: 3, ids: [0, 2] };
const single = { ...opts, owners: ["linux"], pageSize: 1, optimize: true };
const req = { linux: 1 };
const read = (p, cursor) => p.read(view, scope, req, "ids", cursor);
for (const optimize of [false, true])
	test(`all cuts, retry and count projections optimize=${optimize}`, () => {
		const p = createProvider({ ...opts, optimize });
		for (const { send, required, expected } of f.steps) {
			for (const r of send) p.accept(r.shard, [r, r]);
			for (let i = 0; i < 2; i++) {
				const result = p.read(view, scope, required, "ids");
				assert.deepEqual(result, {
					binding: { profile, view, scope, required, detail: "ids" },
					answer: expected,
				});
				result.answer.ids.push(["mutated", 1]);
				result.binding.scope.key.pk = 8;
			}
			const count = structuredClone(expected);
			delete count.ids;
			count.gaps = count.gaps.filter(
				([, why]) => why !== "insufficient-detail",
			);
			assert.deepEqual(p.read(view, scope, required, "count").answer, count);
		}
		p.accept("linux", [{ ...linux, rev: 4, total: 0, failed: 0, ids: [] }]);
		const cut = { linux: 4, mac: 2, win: 1 };
		assert.deepEqual(p.read(view, scope, cut, "ids").answer, {
			confirmedCount: 1,
			observedCount: 1,
			confirmedTotal: 6,
			ids: [["mac", 2]],
			gaps: [],
		});
	});
test("authorization is fresh on every page, including cache hits", () => {
	let granted = true;
	const p = createProvider({ ...single, authorize: () => granted });
	p.accept("linux", [linux]);
	const first = read(p);
	assert.deepEqual(first.answer.ids, [["linux", 0]]);
	assert.deepEqual(read(p, first.next).answer.ids, [["linux", 2]]);
	granted = false;
	assert.throws(() => read(p, first.next), /Access denied/);
	assert.throws(() => read(p), /Access denied/);
	assert.throws(() => p.accept("linux", []), /Access denied/);
	granted = true;
	assert.throws(
		() => p.read(view, scope, { linux: 2 }, "ids", first.next),
		/Access denied/,
	);
	assert.throws(
		() => p.read(view, scope, req, "count", first.next),
		/Access denied/,
	);
	for (const change of [
		{ audience: "other" },
		{ policy: "old" },
		{ schema: "ci/2" },
		{ filters: { hidden: true } },
		{ order: ["id", "shard"] },
		{ key: { kt: "build", pk: "84" } },
	]) {
		assert.throws(
			() => p.read(view, { ...scope, ...change }, req, "ids", first.next),
			/Access denied/,
		);
	}
	assert.throws(() => p.read("new", scope, req, "ids"), /Access denied/);
	assert.throws(
		() => p.read(view, scope, { ...req, secret: 1 }, "ids"),
		/Access denied/,
	);
	assert.throws(() => p.accept("secret", []), /Access denied/);
	assert.throws(
		() => p.accept("linux", [{ ...linux, shard: "mac" }]),
		/Access denied/,
	);
	const other = createProvider(single);
	assert.throws(() => read(other, first.next), /Access denied/);
	p.disableOptimization();
	assert.deepEqual(read(p, first.next).answer.ids, [["linux", 2]]);
	p.close();
	assert.throws(() => read(p, first.next), /Access denied/);
});
test("bounded continuation retention, restart, revision change and dispute", () => {
	const p = createProvider(single);
	p.accept("linux", [linux]);
	const old = read(p);
	for (let i = 0; i < 128; i++) read(p);
	assert.throws(() => read(p, old.next));
	const recent = read(p);
	p.accept("linux", [{ ...linux, rev: 2 }]);
	assert.throws(() => read(p, recent.next));
	const cur = p.read(view, scope, { linux: 2 }, "ids").next;
	p.accept("linux", [{ ...linux, rev: 2, failed: 0, ids: [] }]);
	assert.throws(() => p.read(view, scope, { linux: 2 }, "ids", cur));
	assert.deepEqual(p.read(view, scope, { linux: 2 }, "ids").answer.gaps, [
		["linux", "disputed"],
	]);
	p.close();
	assert.throws(() => read(createProvider(single), cur));
});
test("typed nested parents, numeric and string zero", () => {
	const loc = [
		{ kt: "season", lk: 0 },
		{ kt: "team", lk: "0" },
	];
	const s = { ...scope, key: { kt: "build", pk: 0, loc } };
	const p = createProvider({ ...single, scope: s });
	const call = (key) => p.read(view, { ...s, key }, req, "ids");
	assert.deepEqual(call(s.key).binding.scope, s);
	for (const key of [
		{ ...s.key, pk: "0" },
		{ ...s.key, loc: loc.toReversed() },
		{ ...s.key, loc: [{ kt: "season", lk: "0" }, loc[1]] },
	])
		assert.throws(() => call(key), /Access denied/);
});
test("malformed data is rejected atomically and input mutations cannot alter state", () => {
	const p = createProvider(single);
	for (const change of [
		{ rev: 0 },
		{ rev: null },
		{ rev: 2 ** 53 },
		{ total: 4097 },
		{ failed: 4 },
		{ failed: -1 },
		{ ids: [2, 0] },
		{ ids: [0, 0] },
		{ ids: [0, 3] },
		{ ids: ["0", 2] },
		{ ids: [] },
		{ ids: null },
		{ extra: 1 },
	]) {
		assert.throws(() => p.accept("linux", [linux, { ...linux, ...change }]));
		assert.deepEqual(read(p).answer.gaps, [["linux", "missing"]]);
	}
	const row = structuredClone(linux);
	p.accept("linux", [row]);
	row.ids[0] = 1;
	assert.deepEqual(read(p).answer.ids, [["linux", 0]]);
	assert.throws(() => p.accept("linux", Array(257).fill(linux)));
	assert.throws(() => p.read(view, scope, { linux: 0 }, "ids"));
	assert.throws(() => p.read(view, scope, req, "full"));
});
test("invalid profiles fail closed and aggregate overflow is impossible", () => {
	for (const change of [
		{ pageSize: 0 },
		{ owners: [] },
		{ owners: ["a", "a"] },
		{ owners: ["!"] },
		{ owners: Array.from({ length: 65 }, (_, i) => String(i)) },
		{ scope: { ...scope, filters: { x: 0 } } },
		{
			scope: {
				...scope,
				key: { kt: "build", pk: 0, loc: [{ kt: "season", lk: false }] },
			},
		},
	]) {
		assert.throws(() => createProvider({ ...opts, ...change }));
	}
	const p = createProvider(single);
	assert.throws(() =>
		p.accept("linux", [
			{ shard: "linux", rev: 1, failed: 0, total: Number.MAX_SAFE_INTEGER },
		]),
	);
	p.accept("linux", [{ shard: "linux", rev: 1, failed: 0, total: 0 }]);
	assert.deepEqual(read(p).answer.gaps, [["linux", "insufficient-detail"]]);
});
test("authorization errors are opaque on read and ingestion", () => {
	const p = createProvider({
		...single,
		authorize() {
			throw new Error("sensitive upstream diagnostic");
		},
	});
	for (const op of [() => read(p), () => p.accept("linux", [linux])])
		assert.throws(op, { message: "Access denied" });
});
test("a small page over maximum size arrays crosses owners exactly once", () => {
	const owners = Array.from({ length: 64 }, (_, i) =>
		String(i).padStart(2, "0"),
	);
	const required = Object.fromEntries(owners.map((o) => [o, 1]));
	const ids = Array.from({ length: 4096 }, (_, i) => i);
	for (const optimize of [false, true]) {
		const p = createProvider({ ...opts, owners, optimize, pageSize: 4095 });
		for (const shard of owners)
			p.accept(shard, [{ shard, total: 4096, failed: 4096, rev: 1, ids }]);
		const first = p.read(view, scope, required, "ids");
		assert.equal(first.answer.confirmedCount, 262144);
		const second = p.read(view, scope, required, "ids", first.next);
		assert.deepEqual(second.answer.ids.slice(0, 2), [
			["00", 4095],
			["01", 0],
		]);
		assert.deepEqual(second.answer.ids.at(-1), ["01", 4093]);
	}
});
test("portable keys use Unicode scalars, exact kind paths and canonical zero", () => {
	for (const id of ["🌄".repeat(256), "a".repeat(129), -0]) {
		const s = {
			...scope,
			key: { kt: "build", pk: id, loc: [{ kt: "team", lk: id }] },
		};
		const p = createProvider({ ...single, scope: s });
		p.accept("linux", [{ ...linux, ids: [-0, 2] }]);
		const normalized = JSON.parse(JSON.stringify(s));
		const result = p.read(view, normalized, req, "ids");
		assert.deepEqual(result.binding.scope, normalized);
		assert.deepEqual(result.answer.ids, [["linux", 0]]);
		assert.deepEqual(p.read(view, s, req, "ids", result.next).answer.ids, [
			["linux", 2],
		]);
	}
	for (const id of [
		"",
		"\x00",
		"\ud800",
		"\udfff",
		"a".repeat(257),
		false,
		null,
		1.1,
		2 ** 53,
	]) {
		for (const key of [
			{ kt: "build", pk: id },
			{ kt: "build", pk: 0, loc: [{ kt: "team", lk: id }] },
		]) {
			assert.throws(() =>
				createProvider({ ...single, scope: { ...scope, key } }),
			);
		}
	}
	for (const kinds of [
		["build"],
		["team", "team"],
		["constructor"],
		["1team"],
		["a", "b", "c", "d", "e", "f"],
	]) {
		const key = { kt: "build", pk: 0, loc: kinds.map((kt) => ({ kt, lk: 0 })) };
		assert.throws(() =>
			createProvider({ ...single, scope: { ...scope, key } }),
		);
	}
});
