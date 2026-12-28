//==============================================================================
// 씬의 충돌과 길 찾기를 돌려 덤프 줄을 짓기. (브라우저가 여는 모듈, tools/scenecollision3dcompare.mjs 와 scenecollisionchrome.test.mjs 가 같이 쓴다)
// - 씬: testdata/level.scene3d.json. 지형과 심은 것, 기본 도형 모두, 고르지 않은 배율과 기울임과 뒤집힘, fit 을 건 스킨 모형, 프리팹(하나는 충돌을 끔), 센서, 구역 상자가 든다.
// - 줄: 물체마다 몸의 자리와 돌림, 위에서 쏜 광선이 맞은 물체와 점, 지문과 구운 바이트와 길. 이어서 물체를 옮기고 지우고 지형을 깎고 나무를 베고 프리팹을 바꾸며 다시 맞춘 것.
//   수는 f64 비트(16 진수)나 그 해시(FNV-1a)로 적는다.
// - 러스트 판 짝은 src/scenecollision3d/tests.rs 의 같은 장면이다.
//==============================================================================
const FILE_PATH_TABLE = {
	"level.scene3d.json": "tests/scenecollision3d/testdata/level.scene3d.json", "hut.scene3d.json": "tests/scenecollision3d/testdata/hut.scene3d.json",
	"terraindata.bin": "tests/graphics3d/testdata/terraindata.bin", "foliagedata.bin": "tests/graphics3d/testdata/foliagedata.bin", "skinnedqueue.glb": "tests/graphics3d/testdata/skinnedqueue.glb",
};
const RAY_COUNT = 40; // 한 변의 광선 수.

export async function readFixtureFile(path) {
	const response = await fetch("/" + FILE_PATH_TABLE[path]);
	if (!response.ok) {
		throw new Error("no file: " + path);
	}
	return new Uint8Array(await response.arrayBuffer());
}

export async function createLevelScene(E, webGL2RenderingContext) {
	const jsonText = new TextDecoder().decode(await readFixtureFile("level.scene3d.json"));
	return E.Scene3D.createFromFiles(webGL2RenderingContext, jsonText, readFixtureFile);
}

function toBits(value) {
	const dataView = new DataView(new ArrayBuffer(8));
	dataView.setFloat64(0, value + 0);
	return dataView.getBigUint64(0).toString(16).padStart(16, "0");
}

function vectorBits(vector) {
	return `${toBits(vector.x)} ${toBits(vector.y)} ${toBits(vector.z)}`;
}

function hashBytes(bytes) {
	let hash = 2166136261;
	for (let index = 0; index < bytes.length; ++index) {
		hash = Math.imul(hash ^ bytes[index], 16777619) >>> 0;
	}
	return hash.toString(16).padStart(8, "0");
}

// 위에서 아래로 쏜 광선의 줄. (한 줄에 z 하나, 맞은 물체의 이름과 심은 번호, 점과 노멀의 해시)
export function writeRays(E, lineList, name, world, scenePhysics) {
	const filter = new E.QueryFilter3D();
	for (const [area, minimumX, minimumZ, size] of [["floor", -43, -13, 26], ["ground", -5, -7, 42]]) {
		for (let row = 0; row < RAY_COUNT; ++row) {
			const hitList = [];
			let bits = "";
			for (let column = 0; column < RAY_COUNT; ++column) {
				const origin = E.Vector3.create(minimumX + size * (column + 0.37) / RAY_COUNT, 40, minimumZ + size * (row + 0.61) / RAY_COUNT);
				const hit = world.castRayClosest(origin, E.Vector3.create(0, -80, 0), filter);
				if (hit === null) {
					hitList.push("-");
					continue;
				}
				const instanceId = scenePhysics.findFoliageInstance(hit.shapeId);
				hitList.push(scenePhysics.findObject(hit.shapeId).getName() + (instanceId !== null ? "#" + instanceId : ""));
				bits += vectorBits(hit.point) + vectorBits(hit.normal);
			}
			lineList.push(`${name} ${area} ${row} ${hitList.join(",")} ${hashBytes(new TextEncoder().encode(bits))}`);
		}
	}
}

function writeBodies(lineList, name, scene, world, scenePhysics) {
	lineList.push(`${name} bodies ${scenePhysics.getBodyCount()} shapes ${scenePhysics.getShapeCount()}`);
	for (const object of scene.getObjectNameList().flatMap((objectName) => [scene.findObject(objectName), ...scene.findObject(objectName).getPrefabObjectList()])) {
		const bodyId = scenePhysics.getBodyId(object.getName());
		if (bodyId === null) {
			continue;
		}
		const body = world.getBody(bodyId);
		const rotation = body.getRotation();
		const shape = world.getShape(body.getShapeIds()[0]);
		lineList.push(`${name} body ${object.getName()} ${shape.getType()} ${vectorBits(body.getPosition())} ${toBits(rotation.x)} ${toBits(rotation.y)} ${toBits(rotation.z)} ${toBits(rotation.w)} ${toBits(shape.getFriction())} ${toBits(shape.getRestitution())}`);
	}
}

function writeNavigation(E, lineList, name, navigation) {
	const mesh = navigation.build();
	lineList.push(`${name} navigation ${navigation.computeSourceHash()} entries ${navigation.getSource().getCount()} tiles ${mesh.getTileCount()} polygons ${mesh.getPolygonCount()} bytes ${hashBytes(mesh.toBytes())}`);
	const filter = navigation.createQueryFilter();
	for (const [startX, startZ, endX, endZ] of [[-41, 0, -19, 5], [-39, -4, -24, -10], [-30, 10, -21, -4]]) {
		const path = mesh.findPath(E.Vector3.create(startX, 10, startZ), E.Vector3.create(endX, 10, endZ), filter);
		lineList.push(`${name} path ${path.status} ${path.points.map((point) => vectorBits(point.position)).join(" ")}`);
	}
	return mesh;
}

export async function writeSceneCollisionDump(E, webGL2RenderingContext) {
	const lineList = [];
	const scene = await createLevelScene(E, webGL2RenderingContext);
	const world = new E.PhysicsWorld3D(new E.WorldDefinition3D());
	const scenePhysics = new E.ScenePhysics3D(scene, world);
	const navigation = new E.SceneNavigation3D(scene);
	const synchronize = (name) => {
		lineList.push(`${name} changed ${scenePhysics.synchronize()} ${navigation.synchronize()} again ${scenePhysics.synchronize()} ${navigation.synchronize()}`);
		writeBodies(lineList, name, scene, world, scenePhysics);
		writeRays(E, lineList, name, world, scenePhysics);
	};
	synchronize("start");
	writeNavigation(E, lineList, "start", navigation);
	navigation.storeBaked(navigation.build(), "level.navigation");
	lineList.push(`start stale ${navigation.isStale()} ${scene.getNavigationSettings().sourceHash} ${hashBytes((await navigation.loadBaked()).toBytes())}`);

	// 물체 옮기기, 배율 바꾸기, 마찰 바꾸기, 지우기, 새로 넣기.
	await scene.findObject("hutA").setSettings({ position: [-27, 10, 7] });
	await scene.findObject("column").setSettings({ scale: [1.5, 1, 1.5] });
	await scene.findObject("floor").setSettings({ collider: { friction: 0.1 } });
	await scene.removeObject("ring");
	await scene.addObject({ name: "crate", mesh: { type: "roundedBox", width: 2 }, position: [-30, 10.5, 6], collider: { center: [0.25, 0, 0] } });
	synchronize("edited");

	// 지형 깎기와 심은 것 지우기.
	const ground = scene.findObject("ground");
	ground.updateTerrainHeights(ground.getTerrainData().raiseHeights({ x: 12, z: 12, radius: 6, strength: 3 }));
	const woods = scene.findObject("woods");
	woods.snapFoliage();
	woods.getFoliageData().erase({ x: 20, z: 12, radius: 6 });
	woods.updateFoliage();
	synchronize("sculpted");

	// 지형에 구멍 뚫기. (충돌과 길 찾기와 지문이 따라온다)
	ground.updateTerrainHoles(ground.getTerrainData().paintHoles({ x: 22, z: 14, radius: 4 }));
	synchronize("holed");
	writeNavigation(E, lineList, "holed", navigation);

	// 지형의 크기와 해상도 바꾸기. (모양과 구멍은 제자리, 심은 것은 새 땅에 붙는다)
	const terrainData = ground.getTerrainData();
	const wideData = terrainData.createResized({ resolution: (terrainData.getResolution() - 1) * 2 + 1, width: terrainData.getWidth() * 1.5, depth: terrainData.getDepth() * 1.5, isStretched: false, heightScale: 1.25 });
	lineList.push(`resized ${ground.setTerrainData(wideData)} ${ground.getTerrainData().getResolution()} ${ground.getTerrain().getTriangleCount()} ${ground.setTerrainData(E.TerrainData.create({ layerCount: 16 }))}`);
	woods.snapFoliage();
	synchronize("resized");

	// 프리팹의 원본 바꾸기.
	const hutText = new TextDecoder().decode(await readFixtureFile("hut.scene3d.json")).replace(`"width": 3,`, `"width": 4,`);
	await scene.reloadPrefab("hut.scene3d.json", new TextEncoder().encode(hutText));
	synchronize("reloaded");
	lineList.push(`reloaded stale ${navigation.isStale()}`);
	writeNavigation(E, lineList, "reloaded", navigation);

	// 하나씩 맞춘 것과 처음부터 지은 것이 같은 광선을 낸다.
	const freshWorld = new E.PhysicsWorld3D(new E.WorldDefinition3D());
	const freshPhysics = new E.ScenePhysics3D(scene, freshWorld);
	const [incrementalList, freshList] = [[], []];
	writeRays(E, incrementalList, "rays", world, scenePhysics);
	writeRays(E, freshList, "rays", freshWorld, freshPhysics);
	lineList.push(`fresh ${incrementalList.join("\n") === freshList.join("\n")} ${freshPhysics.getBodyCount()} ${freshPhysics.getShapeCount()} ${new E.SceneNavigation3D(scene).computeSourceHash() === navigation.computeSourceHash()}`);
	scenePhysics.destroy();
	lineList.push(`destroyed ${world.getBodyIds().length} ${scenePhysics.getShapeCount()}`);

	// 지을 수 없는 물체의 오류. (세계는 앞의 모습 그대로다)
	for (const settings of [{ mesh: {}, scale: [1, 0, 1], collider: {} }, { mesh: { type: "plane" }, collider: { type: "convexHull" } }, { mesh: { width: 1e39 }, collider: { type: "triangleMesh" } }]) {
		await scene.addObject({ name: "broken", ...settings });
		try {
			freshPhysics.synchronize();
			lineList.push("error none");
		}
		catch (error) {
			lineList.push(`error ${error.message} ${freshWorld.getBodyIds().length}`);
		}
		await scene.removeObject("broken");
	}
	scene.destroy();
	return lineList;
}
