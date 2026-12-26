import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createRegistry } from "@fjell/lib";
import * as Fjell from "@fjell/lib-sequelize";
import { DataTypes, Sequelize } from "sequelize";
import { createProvider } from "../dist/index.js";
import f from "../fixtures/build-84.json" with { type: "json" };

test("unchanged Fjell read across SQL index creation, rollback and cache replacement", async () => {
	const url = new URL(process.env.FJELL_TEST_DSN);
	assert.equal(url.protocol, "postgresql:");
	assert.equal(url.hostname, "127.0.0.1");
	assert.equal(url.pathname, "/provider");
	assert.equal(url.search, "");
	const db = new Sequelize(url.href, { logging: false });
	const tableName = `provider_${randomUUID().replaceAll("-", "")}`;
	const Row = db.define(
		"shard",
		{
			id: { type: DataTypes.STRING, primaryKey: true },
			buildId: DataTypes.INTEGER,
			tenant: DataTypes.STRING,
			rev: DataTypes.INTEGER,
			ids: DataTypes.JSONB,
		},
		{ tableName },
	);
	const { operations } = Fjell.createSequelizeLibrary(
		createRegistry(),
		Fjell.createCoordinate(["shard", "build"]),
		[Row],
		Fjell.createOptions({}),
	);
	const { view, scope, owners, steps } = f;
	const cut = steps[2].required;
	const query = () =>
		operations.all(
			{
				compoundCondition: {
					compoundType: "AND",
					conditions: [{ column: "tenant", operator: "==", value: "test-1" }],
				},
				orderBy: [{ field: "id", direction: "asc" }],
			},
			[{ kt: "build", lk: 84 }],
		);
	let created = false;
	try {
		await Row.sync();
		created = true;
		await Row.bulkCreate([
			{ id: "linux", buildId: 84, tenant: "test-1", rev: 2, ids: [1] },
			{ id: "mac", buildId: 84, tenant: "test-1", rev: 2, ids: [2] },
			{ id: "win", buildId: 84, tenant: "test-1", rev: 1, ids: [] },
			{ id: "private", buildId: 84, tenant: "other", rev: 1, ids: [0] },
			{ id: "unrelated", buildId: 0, tenant: "test-1", rev: 1, ids: [0] },
		]);
		const first = await query();
		assert.deepEqual(
			first.items.map((x) => x.key.pk),
			owners,
		);
		const index = `${tableName}_read`;
		for (const optimize of [false, true, false]) {
			if (optimize)
				await db
					.getQueryInterface()
					.addIndex(tableName, ["buildId", "tenant", "id"], { name: index });
			const p = createProvider({
				scope,
				owners,
				authorize: () => true,
				optimize,
			});
			const result = await query();
			assert.deepEqual(result, first);
			for (const r of result.items) {
				assert.deepEqual(r.key.loc, [{ kt: "build", lk: 84 }]);
				assert.equal(r.tenant, scope.audience);
				p.accept(r.key.pk, [
					{
						shard: r.key.pk,
						rev: r.rev,
						total: 3,
						failed: r.ids.length,
						ids: r.ids,
					},
				]);
			}
			for (let i = 0; i < 2; i++)
				assert.deepEqual(
					p.read(view, scope, cut, "ids").answer,
					steps[2].expected,
				);
			p.close();
			if (optimize) await db.getQueryInterface().removeIndex(tableName, index);
		}
	} finally {
		try {
			if (created) await Row.drop();
		} finally {
			await db.close();
		}
	}
});
