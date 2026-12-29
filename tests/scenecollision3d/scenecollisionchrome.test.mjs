//==============================================================================
// 씬의 충돌과 길 찾기. (크롬)
// - 저절로 고른 모양이 그려지는 면과 맞는지(세모 하나하나에 쏜 광선과 견줌, 뒤집힘과 기울임과 fit 까지), 고친 뒤 맞추기, 끈 충돌과 센서와 비트,
//   구운 파일을 씬과 함께 저장했다 읽기와 낡음, 깨진 파일, 심은 것 2 천 그루를 짓는 시간까지 본다.
// - 두 엔진이 비트까지 같은지는 tools/scenecollision3dcompare.mjs 와 러스트의 시험이 본다.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { runCollisionPage } from "./scenecollisionpage.mjs";

const result = await runCollisionPage(async () => {
	const E = await import("/import.js");
	const { createLevelScene, readFixtureFile, writeSceneCollisionDump } = await import("/tests/scenecollision3d/scenecollisiondump.js");
	const { createSceneGeometry } = await import("/src/graphics3d/scene3dsettings.js");
	const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	const vector = (x, y, z) => E.Vector3.create(x, y, z);
	const down = vector(0, -30, 0);
	const createWorld = () => new E.PhysicsWorld3D(new E.WorldDefinition3D());
	const output = {};

	// 그려지는 세모에 직접 쏜 광선.
	const scene = await createLevelScene(E, webGL2RenderingContext);
	const readTriangles = (record) => {
		const geometry = record.modelKey !== "" ? scene.readCollisionModel(record.modelKey) : createSceneGeometry(record.data.mesh);
		let matrix = record.worldMatrix;
		if (record.data.fit !== undefined) {
			const minimum = [0, 1, 2].map((axis) => geometry.positions.reduce((value, position, index) => (index % 3 === axis ? Math.min(value, position) : value), Infinity));
			const maximum = [0, 1, 2].map((axis) => geometry.positions.reduce((value, position, index) => (index % 3 === axis ? Math.max(value, position) : value), -Infinity));
			const extents = maximum.map((value, axis) => value - minimum[axis]);
			const scale = record.data.fit.size / (record.data.fit.axis === "height" ? extents[1] : Math.max(...extents));
			matrix = matrix.clone();
			matrix.translate(-(minimum[0] + maximum[0]) / 2 * scale, -minimum[1] * scale, -(minimum[2] + maximum[2]) / 2 * scale);
			matrix.scale(scale, scale, scale);
		}
		return Array.from(geometry.indices, (index) => matrix.transformPoint(geometry.positions[index * 3], geometry.positions[index * 3 + 1], geometry.positions[index * 3 + 2]));
	};
	const findTop = (points, x, z) => {
		let top = null;
		for (let index = 0; index + 2 < points.length; index += 3) {
			const [a, b, c] = [points[index], points[index + 1], points[index + 2]];
			const area = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
			const u = ((x - a.x) * (c.z - a.z) - (z - a.z) * (c.x - a.x)) / area;
			const v = ((b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x)) / area;
			if (u >= 0 && v >= 0 && u + v <= 1) {
				const y = a.y + (b.y - a.y) * u + (c.y - a.y) * v;
				top = top === null ? y : Math.max(top, y);
			}
		}
		return top;
	};
	output.surfaceList = [];
	for (const record of scene.readCollisionRecords()) {
		const isSource = record.modelKey !== "" || record.data.mesh !== undefined;
		if (!isSource || record.data.collider === undefined || record.data.collider.type !== undefined || record.data.name.startsWith("hutGhost")) {
			continue;
		}
		const world = createWorld();
		const alone = new E.ScenePhysics3D(scene, world);
		const bodyId = alone.getBodyId(record.data.name);
		const filterHit = (x, z) => {
			let closest = null;
			world.castRay(vector(x, 25, z), down, new E.QueryFilter3D(), (shapeId, point, normal, fraction) => {
				if (world.getShape(shapeId).getBodyId().equals(bodyId) && (closest === null || point.y > closest)) {
					closest = point.y;
				}
				return -1;
			});
			return closest;
		};
		const points = readTriangles(record);
		const bounds = points.reduce((value, point) => [Math.min(value[0], point.x), Math.min(value[1], point.z), Math.max(value[2], point.x), Math.max(value[3], point.z)], [Infinity, Infinity, -Infinity, -Infinity]);
		let [largestGap, matchCount, mismatchCount] = [0, 0, 0];
		for (let step = 0; step < 400; ++step) {
			const x = bounds[0] + (bounds[2] - bounds[0]) * ((step % 20) + 0.47) / 20;
			const z = bounds[1] + (bounds[3] - bounds[1]) * (Math.floor(step / 20) + 0.53) / 20;
			const [expected, actual] = [findTop(points, x, z), filterHit(x, z)];
			if (expected === null || actual === null) {
				mismatchCount += expected === actual ? 0 : 1;
				continue;
			}
			matchCount += 1;
			largestGap = Math.max(largestGap, Math.abs(expected - actual));
		}
		output.surfaceList.push({ name: record.data.name, type: world.getShape(world.getBody(bodyId).getShapeIds()[0]).getType(), gap: largestGap, matchCount: matchCount, mismatchCount: mismatchCount });
		alone.destroy();
	}

	// 끈 충돌, 센서, 비트.
	const world = createWorld();
	const scenePhysics = new E.ScenePhysics3D(scene, world);
	const readShape = (name) => {
		const bodyId = scenePhysics.getBodyId(name);
		return bodyId !== null ? world.getShape(world.getBody(bodyId).getShapeIds()[0]) : null;
	};
	output.missingList = ["off", "plain", "hutGhost/base", "hutGhost/wall", "hutA/lamp", "woods", "stretch"].map((name) => scenePhysics.getBodyId(name));
	const triggerFilter = readShape("trigger").getFilter();
	output.trigger = [readShape("trigger").isSensor(), triggerFilter.categoryBits, triggerFilter.maskBits, triggerFilter.groupIndex];
	output.defaultMask = readShape("floor").getFilter().maskBits;

	// 옮기기만 하면 모양의 번호가 그대로고, 게임이 넣은 몸은 그대로다.
	const ownBodyId = world.createBody(new E.BodyDefinition3D());
	const previousShapeId = world.getBody(scenePhysics.getBodyId("ball")).getShapeIds()[0];
	await scene.findObject("ball").setSettings({ position: [-20, 12, 5] });
	output.move = [scenePhysics.synchronize(), world.getBody(scenePhysics.getBodyId("ball")).getShapeIds()[0].equals(previousShapeId), world.castRayClosest(vector(-20, 20, 5), vector(0, -10, 0), new E.QueryFilter3D()).point.y, scenePhysics.findObject(previousShapeId).getName()];
	await scene.findObject("ball").setSettings({ scale: [2, 2, 2] });
	output.scale = [scenePhysics.synchronize(), scenePhysics.findObject(previousShapeId), world.castRayClosest(vector(-20, 20, 5), vector(0, -10, 0), new E.QueryFilter3D()).point.y];
	// 이름과 모양이 그대로여도 다른 물체면 임자가 바뀐다. (이름 맞바꾸기, 빼고 다시 넣기)
	const twinScene = new E.Scene3D(webGL2RenderingContext);
	const createTwin = (name, x) => ({ name: name, mesh: { type: "box" }, collider: {}, position: [x, 0, 0] });
	await twinScene.addObjectList([createTwin("a", 0), createTwin("b", 3)]);
	const twinWorld = createWorld();
	const twinPhysics = new E.ScenePhysics3D(twinScene, twinWorld);
	const findTwin = (x) => twinPhysics.findObject(twinWorld.castRayClosest(vector(x, 5, 0), vector(0, -10, 0), new E.QueryFilter3D()).shapeId);
	twinScene.renameObject("a", "c");
	twinScene.renameObject("b", "a");
	twinScene.renameObject("c", "b");
	twinPhysics.synchronize();
	output.swapped = [findTwin(0).getName(), findTwin(0) === twinScene.findObject("b"), findTwin(3).getName(), findTwin(3) === twinScene.findObject("a")];
	twinScene.removeObject("a");
	const freshObject = await twinScene.addObject(createTwin("a", 3));
	output.replaced = [twinPhysics.synchronize(), findTwin(3) === freshObject];
	twinPhysics.destroy();
	twinScene.destroy();
	scenePhysics.destroy();
	output.own = [world.getBodyIds().length, world.getBody(ownBodyId) !== null];

	// 구운 것을 씬과 함께 저장했다 읽기.
	const navigation = new E.SceneNavigation3D(scene);
	const hasNoFile = await navigation.loadBaked();
	const bytes = navigation.storeBaked(navigation.build(), "maps/level.navigation");
	const savedText = scene.toJsonText();
	const reopened = await E.Scene3D.createFromFiles(webGL2RenderingContext, savedText, async (path) => (path === "maps/level.navigation" ? bytes : readFixtureFile(path)));
	const reopenedNavigation = new E.SceneNavigation3D(reopened);
	const loaded = await reopenedNavigation.loadBaked();
	const staleList = [reopenedNavigation.isStale()];
	const checkStale = async (change) => {
		await change();
		staleList.push(reopenedNavigation.isStale());
	};
	await checkStale(() => reopened.findObject("plain").setSettings({ position: [0, 0, 0] })); // 충돌이 없는 물체.
	await checkStale(() => reopened.findObject("floor").setSettings({ collider: { friction: 0.2 } })); // 메시와 상관없는 값.
	await checkStale(() => reopened.setNavigationSettings({ areas: [{ index: 2, cost: 9 }] }));
	await checkStale(() => reopened.moveObject?.("floor", 0) ?? null);
	await checkStale(() => reopened.setNavigationSettings({ agentRadius: 0.5 }));
	await checkStale(() => reopened.setNavigationSettings({ agentRadius: 0.4 }));
	await checkStale(() => reopened.findObject("mud").setSettings({ navigationVolume: { area: 3 } }));
	await checkStale(() => reopened.findObject("mud").setSettings({ navigationVolume: { area: 2 } }));
	await checkStale(() => reopened.findObject("floor").setSettings({ position: [-30, 9.6, 0] }));
	output.baked = [hasNoFile, loaded.getPolygonCount() > 0, loaded.toBytes().length === bytes.length, staleList];
	const readError = async (callback) => {
		try {
			await callback();
			return "";
		}
		catch (error) {
			return error.message;
		}
	};
	reopened.setFileBytes("maps/level.navigation", bytes.slice(0, 100));
	output.brokenError = await readError(() => reopenedNavigation.loadBaked());
	reopened.setNavigationSettings(null);
	output.noPathError = await readError(() => reopenedNavigation.storeBaked(loaded));
	output.settingError = await readError(() => reopened.setNavigationSettings({ cellSize: -1 }));
	output.isNavigationKept = reopened.getNavigationSettings();
	reopened.destroy();
	scene.destroy();

	// 심은 것 2 천 그루.
	const forest = new E.Scene3D(webGL2RenderingContext);
	const terrainData = E.TerrainData.create({ resolution: 129, width: 128, depth: 128 });
	const foliageData = E.FoliageData.create();
	foliageData.addType({ name: "tree", density: 1 });
	for (let index = 0; index < 2000; ++index) {
		foliageData.addInstance(0, { position: [(index % 50) * 2.5 + 1, 0, Math.floor(index / 50) * 3 + 1] });
	}
	forest.setFileBytes("ground.terrain", terrainData.writeBytes());
	forest.setFileBytes("trees.foliage", foliageData.writeBytes());
	await forest.addObject({ name: "ground", terrain: { file: "ground.terrain" }, collider: {} });
	await forest.addObject({ name: "trees", parent: "ground", foliage: { file: "trees.foliage", types: [{ levels: [{ mesh: { type: "crossPlane" } }], collider: { type: "capsule", radius: 0.3, height: 5 } }] } });
	const forestWorld = createWorld();
	const measure = (callback) => {
		const start = performance.now();
		callback();
		return performance.now() - start;
	};
	let forestPhysics = null;
	const createTime = measure(() => {
		forestPhysics = new E.ScenePhysics3D(forest, forestWorld);
	});
	const idleTime = measure(() => forestPhysics.synchronize());
	const trees = forest.findObject("trees");
	const hit = forestWorld.castRayClosest(vector(3.5, 2, -5), vector(0, 0, 20), new E.QueryFilter3D());
	const instanceId = forestPhysics.findFoliageInstance(hit.shapeId);
	trees.getFoliageData().removeInstances([instanceId]);
	trees.updateFoliage();
	let changeCount = 0;
	const cutTime = measure(() => {
		changeCount = forestPhysics.synchronize();
	});
	const nextHit = forestWorld.castRayClosest(vector(3.5, 2, -5), vector(0, 0, 20), new E.QueryFilter3D());
	output.forest = { shapeCount: forestPhysics.getShapeCount(), bodyCount: forestPhysics.getBodyCount(), instanceId: instanceId, changeCount: changeCount, firstDistance: hit.point.z, nextDistance: nextHit.point.z, createTime: createTime, idleTime: idleTime, cutTime: cutTime };
	forest.destroy();

	// 예제 scenewalk 의 맵. (구워 둔 파일이 지금 엔진이 굽는 것과 같고, 도는 자리끼리 모두 이어진다)
	const ruins = await E.Scene3D.loadFromUrl(webGL2RenderingContext, "/examples/scenewalk/ruins.scene3d.json");
	const ruinsNavigation = new E.SceneNavigation3D(ruins);
	const ruinsMesh = await ruinsNavigation.loadBaked();
	const ruinsBytes = new Uint8Array(await (await fetch("/examples/scenewalk/walk.navigation")).arrayBuffer());
	const tourList = ruins.findObjectsByTag("tour").map((object) => object.getSettings().position).map(([x, y, z]) => vector(x, y, z));
	const nextBytes = ruinsNavigation.build().toBytes();
	output.ruins = {
		isStale: ruinsNavigation.isStale(),
		isSame: nextBytes.length === ruinsBytes.length && nextBytes.every((value, index) => value === ruinsBytes[index]),
		tourCount: tourList.length,
		statusList: tourList.map((point, index) => ruinsMesh.findPath(point, tourList[(index + 1) % tourList.length], ruinsNavigation.createQueryFilter()).status === E.NavigationPathStatus3D.complete),
		pondStatus: ruinsMesh.findPath(tourList[0], vector(15, -0.3, 15), ruinsNavigation.createQueryFilter()).status === E.NavigationPathStatus3D.complete,
	};
	ruins.destroy();

	output.lineCount = (await writeSceneCollisionDump(E, webGL2RenderingContext)).length;
	return output;
});

const SHAPE_NAME_LIST = ["sphere", "capsule", "box", "convexHull", "triangleMesh", "heightField"];
// 모양마다 그려지는 면과 떨어져도 되는 거리. (공과 캡슐은 그려지는 면이 잘게 나눈 것이고 세로로 늘린 캡슐도 두 끝은 둥글다, 볼록 다면체는 꼭짓점 서른둘로 줄인 것)
const GAP_TABLE = { box: 0.0005, triangleMesh: 0.0005, sphere: 0.1, capsule: 0.25, convexHull: 0.7 };
const EXPECTED_TYPE_TABLE = { floor: "box", ramp: "box", ball: "sphere", egg: "convexHull", pill: "capsule", column: "convexHull", ring: "triangleMesh", skewed: "convexHull", statue: "triangleMesh", "hutA/wall": "box", canopy: "box" };
check(result.surfaceList.length >= 14, `견준 물체의 수 (${result.surfaceList.length})`);
for (const { name, type, gap, matchCount, mismatchCount } of result.surfaceList) {
	const typeName = SHAPE_NAME_LIST[type];
	if (EXPECTED_TYPE_TABLE[name] !== undefined) {
		checkEqual(typeName, EXPECTED_TYPE_TABLE[name], `${name} 의 모양`);
	}
	const limit = name === "skewed" ? 0.0005 : GAP_TABLE[typeName];
	check(matchCount > 20 && gap <= limit && mismatchCount <= (typeName === "convexHull" || typeName === "sphere" || typeName === "capsule" ? 40 : 4), `${name} (${typeName}) 의 면이 그려지는 면과 맞음 (맞은 광선 ${matchCount}, 가장자리 ${mismatchCount}, 틈 ${gap.toFixed(5)})`);
}
check(result.missingList.every((bodyId) => bodyId === null), "충돌을 적지 않은 것과 끈 것은 몸이 없음");
checkEqual(JSON.stringify(result.trigger), JSON.stringify([true, 4, 3, -2]), "센서와 분류 비트");
checkEqual(result.defaultMask, 0xffffffff, "적지 않은 비트는 모두");
checkEqual(result.swapped.join(), "b,true,a,true", "이름을 맞바꾼 물체");
checkEqual(result.replaced.join(), "0,true", "빼고 다시 넣은 물체");
check(result.move[0] === 1 && result.move[1] === true && Math.abs(result.move[2] - 13.125) < 0.0001 && result.move[3] === "ball", `옮긴 물체 (${result.move})`);
check(result.scale[0] === 1 && result.scale[1] === null && Math.abs(result.scale[2] - 13.5) < 0.0001, `배율을 바꾼 물체 (${result.scale})`);
checkEqual(JSON.stringify(result.own), JSON.stringify([1, true]), "게임이 넣은 몸은 남음");
checkEqual(result.baked[0], null, "파일을 적지 않은 씬");
check(result.baked[1] && result.baked[2], "저장했다 읽은 메시");
checkEqual(JSON.stringify(result.baked[3]), JSON.stringify([false, false, false, false, false, true, false, true, false, true]), "낡음");
check(result.brokenError.includes("maps/level.navigation"), `깨진 파일의 오류 (${result.brokenError})`);
check(result.noPathError.includes("navigation.file"), `경로가 없는 오류 (${result.noPathError})`);
check(result.settingError.includes("cellSize"), `틀린 설정의 오류 (${result.settingError})`);
checkEqual(result.isNavigationKept, null, "틀린 설정은 걸리지 않음");
checkEqual(result.forest.shapeCount, 2000, "심은 것 2 천 그루에서 하나를 벤 것과 지형의 모양");
checkEqual(result.forest.changeCount, 1, "한 그루를 베면 그 칸만 다시 지음");
check(Math.abs(result.forest.firstDistance - 0.7) < 0.0001 && Math.abs(result.forest.nextDistance - 3.7) < 0.0001, `벤 나무 뒤의 나무 (${result.forest.firstDistance}, ${result.forest.nextDistance})`);
console.log(`심은 것 2 천 그루: 몸 ${result.forest.bodyCount}, 짓기 ${result.forest.createTime.toFixed(1)} ms, 바뀐 것 없이 맞추기 ${result.forest.idleTime.toFixed(2)} ms, 한 그루 베고 맞추기 ${result.forest.cutTime.toFixed(2)} ms`);
check(result.forest.createTime < 1000, "짓는 시간");
check(result.lineCount > 400, "덤프의 줄");
checkEqual(JSON.stringify([result.ruins.isStale, result.ruins.isSame, result.ruins.tourCount]), JSON.stringify([false, true, 6]), "예제 scenewalk 의 구운 파일이 낡지 않고 다시 구운 것과 바이트까지 같음");
check(result.ruins.statusList.every((isComplete) => isComplete), `도는 자리끼리 이어짐 (${result.ruins.statusList})`);
check(!result.ruins.pondStatus, "막은 구역(물) 가운데로는 가지 못함");
finish("씬의 충돌과 길 찾기");
