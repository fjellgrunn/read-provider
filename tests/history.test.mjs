import assert from "node:assert/strict";
import { createProvider } from "../dist/index.js";
import fixture from "../fixtures/build-84.json" with { type: "json" };

const { scope, view, profile } = fixture;
let seed = 821220;
function next(max) {
	seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
	return Math.floor((seed * max) / 4294967296);
}
// Independently reduce the entire history for each owner at read time.
function expected(owners, history, cut, detail) {
	const answer = {
		observedCount: 0,
		confirmedCount: 0,
		confirmedTotal: 0,
		gaps: [],
	};
	const ids = [];
	for (const name of owners.toSorted()) {
		const updates = history.filter((row) => row.shard === name);
		const rev = Math.max(...updates.map((row) => row.rev));
		const heads = updates.filter((row) => row.rev === rev);
		const lists = heads.filter((row) => row.ids !== undefined);
		const uniqueCounts = new Set(
			heads.map((row) => `${row.failed}/${row.total}`),
		);
		const uniqueLists = new Set(lists.map((row) => JSON.stringify(row.ids)));
		if (!heads.length) answer.gaps.push([name, "missing"]);
		else if (rev > cut[name]) answer.gaps.push([name, "unavailable-history"]);
		else if (uniqueCounts.size > 1 || uniqueLists.size > 1)
			answer.gaps.push([name, "disputed"]);
		else {
			const last = heads[0];
			answer.observedCount += last.failed;
			if (rev < cut[name]) answer.gaps.push([name, "outdated"]);
			else {
				answer.confirmedCount += last.failed;
				answer.confirmedTotal += last.total;
				if (detail === "ids") {
					if (!lists.length) answer.gaps.push([name, "insufficient-detail"]);
					else ids.push(...lists[0].ids.map((n) => [name, n]));
				}
			}
		}
	}
	if (detail === "ids") answer.ids = ids;
	if (answer.gaps.some(([, g]) => g !== "insufficient-detail")) {
		answer.confirmedCount = answer.confirmedTotal = null;
	}
	return answer;
}
let checks = 0,
	pages = 0;
const owners = ["3", "A", "omega", "b", "constructor"];
for (let i = 0; i < 40; i++) {
	const policy = {
		...scope,
		key: {
			kt: "build",
			pk: i % 2 === 0 ? 0 : "0",
			loc: [
				{ kt: "series", lk: i },
				{ kt: "team", lk: "0" },
			],
		},
	};
	let auth = true;
	const pageSize = 1 + next(8);
	const paths = [false, true].map((optimize) =>
		createProvider({
			scope: policy,
			owners,
			authorize: () => auth,
			optimize,
			pageSize,
		}),
	);
	const history = [];
	for (let round = 0; round < 50; round++) {
		const shard = owners[next(owners.length)];
		const rev = 1 + next(Math.floor(round / 4) + 1);
		const total = next(13);
		const ids = Array.from({ length: total }, (_, j) => j).filter(
			() => next(2) === 1,
		);
		const msg = {
			shard,
			rev,
			total,
			failed: ids.length,
			...(next(4) ? { ids } : {}),
		};
		const current = history.filter((row) => row.shard === shard).at(-1);
		const batch = current && next(3) === 1 ? [msg, current] : [msg, msg];
		history.push(...batch);
		for (const p of paths) p.accept(shard, batch);
		const cut = Object.fromEntries(
			owners.map((owner) => {
				const peak = Math.max(
					1,
					...history.filter((r) => r.shard === owner).map((r) => r.rev),
				);
				return [owner, next(4) > 0 ? peak : 1 + next(peak + 2)];
			}),
		);
		for (const detail of ["count", "ids"]) {
			const expectedAnswer = expected(owners, history, cut, detail);
			for (const p of paths) {
				let token;
				let idsRead = 0;
				do {
					const page = p.read(view, policy, cut, detail, token);
					assert.deepEqual(page.binding, {
						profile,
						view,
						scope: policy,
						required: cut,
						detail,
					});
					const expectedPage = { ...expectedAnswer };
					if (detail === "ids") {
						expectedPage.ids = expectedAnswer.ids.slice(
							idsRead,
							idsRead + pageSize,
						);
						idsRead += expectedPage.ids.length;
					}
					assert.deepEqual(page.answer, expectedPage);
					token = page.next;
					assert.equal(
						!!token,
						detail === "ids" && idsRead < expectedAnswer.ids.length,
					);
					pages++;
				} while (token);
				auth = false;
				assert.throws(() => p.read(view, policy, cut, detail), /Access denied/);
				auth = true;
				checks++;
			}
		}
	}
	for (const p of paths) p.close();
}
console.log(
	JSON.stringify({
		status: "passed",
		seed: 821220,
		checks,
		pages,
		paths: 2,
		revocations: checks,
	}),
);
