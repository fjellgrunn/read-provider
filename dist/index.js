import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
export const profile = "fjell-adaptive-v1/read-1";
export const viewName = "failed-tests/1";
function valid(rule) {
    if (!rule)
        throw new Error("Invalid read-1 data");
}
function allowed(rule) {
    if (!rule)
        throw new Error("Access denied");
}
function plain(x, fields) {
    return (x !== null &&
        typeof x === "object" &&
        Object.getPrototypeOf(x) === Object.prototype &&
        equal(Object.keys(x).sort(), fields.sort()));
}
const label = (x) => typeof x === "string" && x.length > 0 && x.length <= 128;
const natural = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
const identity = (x) => label(x) || (Number.isSafeInteger(x) && !Object.is(x, -0));
const limit = 4096;
function validateScope(s) {
    valid(plain(s, ["audience", "policy", "schema", "key", "filters", "order"]) &&
        label(s.audience) &&
        label(s.policy) &&
        label(s.schema));
    valid(equal(s.filters, {}) && equal(s.order, ["shard", "id"]));
    const k = s.key;
    valid(plain(k, ["kt", "pk"]) || plain(k, ["kt", "pk", "loc"]));
    valid(k.kt === "build" && identity(k.pk));
    if ("loc" in k) {
        valid(Array.isArray(k.loc) && k.loc.length > 0 && k.loc.length <= 16);
        for (const p of k.loc)
            valid(plain(p, ["kt", "lk"]) && label(p.kt) && identity(p.lk));
    }
}
function validateRow(r) {
    const fields = ["shard", "rev", "failed", "total"];
    valid(plain(r, fields) || plain(r, [...fields, "ids"]));
    valid(natural(r.rev) &&
        r.rev > 0 &&
        natural(r.failed) &&
        natural(r.total) &&
        r.failed <= r.total &&
        r.total <= limit);
    if ("ids" in r) {
        valid(Array.isArray(r.ids) && r.ids.length === r.failed);
        let last = -1;
        for (const id of r.ids) {
            valid(natural(id) && id > last && id < r.total);
            last = id;
        }
    }
}
function merge(old, row) {
    if (!old || row.rev > old.row.rev)
        return { row, disputed: false };
    const prev = old.row;
    if (row.rev < prev.rev || old.disputed)
        return old;
    if (row.failed !== prev.failed ||
        row.total !== prev.total ||
        (row.ids && prev.ids && !equal(row.ids, prev.ids))) {
        return { row: prev, disputed: true };
    }
    return row.ids && !prev.ids ? { row, disputed: false } : old;
}
function evaluate(owners, state, required, detail) {
    const gaps = [];
    const groups = [];
    let length = 0;
    let observedCount = 0, total = 0, complete = true;
    for (const owner of owners) {
        const e = state.get(owner);
        const revision = required[owner];
        let reason;
        if (!e)
            reason = "missing";
        else if (e.row.rev > revision)
            reason = "unavailable-history";
        else if (e.disputed)
            reason = "disputed";
        else {
            const row = e.row;
            observedCount += row.failed;
            if (row.rev < revision)
                reason = "outdated";
            else {
                total += row.total;
                if (detail === "ids") {
                    if (!row.ids)
                        reason = "insufficient-detail";
                    else {
                        groups.push([owner, row.ids]);
                        length += row.ids.length;
                    }
                }
            }
        }
        if (reason) {
            gaps.push([owner, reason]);
            if (reason !== "insufficient-detail")
                complete = false;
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
export function createProvider(options) {
    const { authorize, pageSize = 256, optimize = false } = options;
    const scope = structuredClone(options.scope);
    validateScope(scope);
    valid(natural(pageSize) &&
        pageSize > 0 &&
        pageSize <= limit &&
        typeof authorize === "function" &&
        typeof optimize === "boolean");
    valid(Array.isArray(options.owners) &&
        options.owners.length > 0 &&
        options.owners.length <= 64);
    const owners = [...options.owners].sort();
    valid(new Set(owners).size === owners.length);
    for (const owner of owners)
        valid(typeof owner === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(owner));
    let state = new Map();
    const cursors = new Map();
    let cached;
    let active = true, enabled = optimize;
    function invalidate() {
        cached = undefined;
        cursors.clear();
    }
    function check() {
        allowed(active);
        let granted = false;
        try {
            granted = authorize() === true;
        }
        catch {
            /* Never propagate policy diagnostics. */
        }
        allowed(granted && active);
    }
    function accept(issuer, batch) {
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
    function read(view, requested, required, detail, cursor) {
        check();
        allowed(view === viewName &&
            equal(scope, requested) &&
            plain(required, [...owners]));
        valid(detail === "ids" || detail === "count");
        for (const n of Object.values(required))
            valid(natural(n) && n > 0);
        const binding = {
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
        const summary = cached && equal(cached.binding, binding)
            ? cached.summary
            : evaluate(owners, state, binding.required, detail);
        if (enabled)
            cached = { binding, summary };
        const page = { binding, answer: { ...summary.answer } };
        if (detail === "ids") {
            const end = offset + pageSize;
            const ids = [];
            // Snapshot arrays are private and immutable. Materialize only this page.
            let start = 0;
            for (const [owner, group] of summary.groups) {
                const stop = Math.min(group.length, end - start);
                for (let i = Math.max(0, offset - start); i < stop; i++)
                    ids.push([owner, group[i]]);
                start += group.length;
                if (start >= end)
                    break;
            }
            page.answer.ids = ids;
            if (end < summary.length) {
                const token = randomUUID();
                if (cursors.size >= 128)
                    cursors.delete(cursors.keys().next().value);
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
