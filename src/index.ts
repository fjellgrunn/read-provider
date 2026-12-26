import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";

export const profile = "fjell-adaptive-v1/read-1";
export const viewName = "failed-tests/1";
type Id = number | string;
export interface Scope {
	audience: string;
	policy: string;
	schema: string;
	key: { kt: "build"; pk: Id; loc?: { kt: string; lk: Id }[] };
	filters: Record<string, never>;
	order: ["shard", "id"];
}
export type RequiredCut = Record<string, number>;
export type Detail = "ids" | "count";
export type Snapshot = {
	shard: string;
	rev: number;
	failed: number;
	total: number;
	ids?: number[];
};
export type Gap =
	| "missing"
	| "outdated"
	| "disputed"
	| "unavailable-history"
	| "insufficient-detail";
export interface Answer {
	observedCount: number;
	confirmedCount: number | null;
	confirmedTotal: number | null;
	ids?: [string, number][];
	gaps: [string, Gap][];
}
export interface Binding {
	profile: typeof profile;
	view: typeof viewName;
	scope: Scope;
	required: RequiredCut;
	detail: Detail;
}
export interface Page {
	binding: Binding;
	answer: Answer;
	next?: string;
}
export interface Options {
	scope: Scope;
	owners: string[];
	/** Trusted callback must check the current principal and live grant on every invocation. */
	authorize: () => boolean;
	pageSize?: number;
	optimize?: boolean;
}
function valid(rule: unknown): asserts rule {
	if (!rule) throw new Error("Invalid read-1 data");
}
function allowed(rule: unknown): asserts rule {
	if (!rule) throw new Error("Access denied");
}
function plain(x: unknown, fields: string[]) {
	return (
		x !== null &&
		typeof x === "object" &&
		Object.getPrototypeOf(x) === Object.prototype &&
		equal(Object.keys(x).sort(), fields.sort())
	);
}
const label = (x: unknown) =>
	typeof x === "string" &&
	x.length > 0 &&
	x.length <= 512 &&
	!x.includes("\0") &&
	!/[\uD800-\uDFFF]/u.test(x) &&
	Array.from(x).length <= 256;
const natural = (x: number) => Number.isSafeInteger(x) && x >= 0;
const identity = (x: Id) => label(x) || Number.isSafeInteger(x);
const forbidden = new Set([
	"constructor",
	"prototype",
	"toString",
	"toLocaleString",
	"valueOf",
	"isPrototypeOf",
	"propertyIsEnumerable",
	"hasOwnProperty",
]);
function canonicalScope(input: Scope) {
	const s = structuredClone(input);
	validateScope(s);
	if (s.key.pk === 0) s.key.pk = 0;
	for (const p of s.key.loc ?? []) if (p.lk === 0) p.lk = 0;
	return s;
}
function matches(scope: Scope, requested: Scope) {
	try {
		return equal(scope, canonicalScope(requested));
	} catch {
		return false;
	}
}
const limit = 4096;
function validateScope(s: Scope) {
	valid(
		plain(s, ["audience", "policy", "schema", "key", "filters", "order"]) &&
			label(s.audience) &&
			label(s.policy) &&
			label(s.schema),
	);
	valid(equal(s.filters, {}) && equal(s.order, ["shard", "id"]));
	const k = s.key;
	valid(plain(k, ["kt", "pk"]) || plain(k, ["kt", "pk", "loc"]));
	valid(k.kt === "build" && identity(k.pk));
	if ("loc" in k) {
		valid(Array.isArray(k.loc) && k.loc.length > 0 && k.loc.length <= 5);
		const kinds = new Set<string>(["build"]);
		for (const p of k.loc) {
			valid(
				plain(p, ["kt", "lk"]) &&
					typeof p.kt === "string" &&
					/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(p.kt) &&
					!forbidden.has(p.kt) &&
					!kinds.has(p.kt) &&
					identity(p.lk),
			);
			kinds.add(p.kt);
		}
	}
}
function validateRow(r: Snapshot) {
	const fields = ["shard", "rev", "failed", "total"];
	valid(plain(r, fields) || plain(r, [...fields, "ids"]));
	valid(
		natural(r.rev) &&
			r.rev > 0 &&
			natural(r.failed) &&
			natural(r.total) &&
			r.failed <= r.total &&
			r.total <= limit,
	);
	if (r.failed === 0) r.failed = 0;
	if (r.total === 0) r.total = 0;
	if ("ids" in r) {
		valid(Array.isArray(r.ids) && r.ids.length === r.failed);
		if (r.ids[0] === 0) r.ids[0] = 0;
		let last = -1;
		for (const id of r.ids) {
			valid(natural(id) && id > last && id < r.total);
			last = id;
		}
	}
}
type Entry = { row: Snapshot; disputed: boolean };
function merge(old: Entry | undefined, row: Snapshot): Entry {
	if (!old || row.rev > old.row.rev) return { row, disputed: false };
	const prev = old.row;
	if (row.rev < prev.rev || old.disputed) return old;
	if (
		row.failed !== prev.failed ||
		row.total !== prev.total ||
		(row.ids && prev.ids && !equal(row.ids, prev.ids))
	) {
		return { row: prev, disputed: true };
	}
	return row.ids && !prev.ids ? { row, disputed: false } : old;
}
type Summary = { answer: Answer; groups: [string, number[]][]; length: number };
function evaluate(
	owners: string[],
	state: Map<string, Entry>,
	required: RequiredCut,
	detail: Detail,
): Summary {
	const gaps: Answer["gaps"] = [];
	const groups: [string, number[]][] = [];
	let length = 0;
	let observedCount = 0,
		total = 0,
		complete = true;
	for (const owner of owners) {
		const e = state.get(owner);
		const revision = required[owner] as number;
		let reason: Gap | undefined;
		if (!e) reason = "missing";
		else if (e.row.rev > revision) reason = "unavailable-history";
		else if (e.disputed) reason = "disputed";
		else {
			const row = e.row;
			observedCount += row.failed;
			if (row.rev < revision) reason = "outdated";
			else {
				total += row.total;
				if (detail === "ids") {
					if (!row.ids) reason = "insufficient-detail";
					else {
						groups.push([owner, row.ids]);
						length += row.ids.length;
					}
				}
			}
		}
		if (reason) {
			gaps.push([owner, reason]);
			if (reason !== "insufficient-detail") complete = false;
		}
	}
	return {
		groups,
		length,
		answer: {
			observedCount,
			confirmedCount: complete ? observedCount : null,
			confirmedTotal: complete ? total : null,
			gaps,
		},
	};
}

/** Construct once per live grant. Only the host receives ingestion and control methods. */
export function createProvider(options: Options) {
	const { authorize, pageSize = 256, optimize = false } = options;
	const scope = canonicalScope(options.scope);
	valid(
		natural(pageSize) &&
			pageSize > 0 &&
			pageSize <= limit &&
			typeof authorize === "function" &&
			typeof optimize === "boolean",
	);
	valid(
		Array.isArray(options.owners) &&
			options.owners.length > 0 &&
			options.owners.length <= 64,
	);
	const owners = [...options.owners].sort();
	valid(new Set(owners).size === owners.length);
	for (const owner of owners)
		valid(
			typeof owner === "string" &&
				/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(owner),
		);
	let state = new Map<string, Entry>();
	const cursors = new Map<string, { binding: Binding; offset: number }>();
	let cached: { binding: Binding; summary: Summary } | undefined;
	let active = true,
		enabled = optimize;
	function invalidate() {
		cached = undefined;
		cursors.clear();
	}
	function check() {
		allowed(active);
		let granted = false;
		try {
			granted = authorize() === true;
		} catch {
			/* Never propagate policy diagnostics. */
		}
		allowed(granted && active);
	}
	function accept(issuer: string, batch: readonly Snapshot[]) {
		check();
		allowed(owners.includes(issuer));
		valid(Array.isArray(batch) && batch.length <= 256);
		const next = new Map(state);
		for (const message of batch) {
			const row = structuredClone(message);
			validateRow(row);
			allowed(row.shard === issuer);
			next.set(issuer, merge(next.get(issuer), row));
		}
		if (next.get(issuer) !== state.get(issuer)) {
			state = next;
			invalidate();
		}
	}
	function read(
		view: string,
		requested: Scope,
		required: RequiredCut,
		detail: Detail,
		cursor?: string,
	): Page {
		check();
		allowed(
			view === viewName &&
				matches(scope, requested) &&
				plain(required, [...owners]),
		);
		valid(detail === "ids" || detail === "count");
		for (const n of Object.values(required)) valid(natural(n) && n > 0);
		const binding: Binding = {
			profile,
			view,
			scope,
			required: structuredClone(required),
			detail,
		};
		let offset = 0;
		if (cursor !== undefined) {
			const resume = cursors.get(cursor);
			allowed(resume && equal(resume.binding, binding));
			offset = resume.offset;
		}
		const summary =
			cached && equal(cached.binding, binding)
				? cached.summary
				: evaluate(owners, state, binding.required, detail);
		if (enabled) cached = { binding, summary };
		const page: Page = { binding, answer: { ...summary.answer } };
		if (detail === "ids") {
			const end = offset + pageSize;
			const ids: [string, number][] = [];
			// Snapshot arrays are private and immutable. Materialize only this page.
			let start = 0;
			for (const [owner, group] of summary.groups) {
				const stop = Math.min(group.length, end - start);
				for (let i = Math.max(0, offset - start); i < stop; i++)
					ids.push([owner, group[i] as number]);
				start += group.length;
				if (start >= end) break;
			}
			page.answer.ids = ids;
			if (end < summary.length) {
				const token = randomUUID();
				if (cursors.size >= 128)
					cursors.delete(cursors.keys().next().value as string);
				cursors.set(token, { binding, offset: end });
				page.next = token;
			}
		}
		return structuredClone(page);
	}
	return {
		accept,
		read,
		disableOptimization() {
			enabled = false;
			cached = undefined;
		},
		close() {
			active = false;
			state.clear();
			invalidate();
		},
	};
}
