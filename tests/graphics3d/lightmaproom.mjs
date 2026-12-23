//==============================================================================
// 라이트맵 시험의 붉은 방과 푸른 방. (lightmapbakechrome.test.mjs 의 장면, 러스트 판 tests/lightmapbake.rs 가 같은 자료 room.json 으로 같은 장면을 짓는다)
// - 벽 하나를 사이에 둔 두 방이다. 바닥과 천장과 뒷벽은 두 방을 가로지르는 상자 하나씩이고, 왼쪽 방의 왼쪽 벽은 붉고 오른쪽 방의 오른쪽 벽은 푸르다. 방마다 천장 밑에 등(직접까지 굽는 점광)이 하나, 앞은 트여 어두운 하늘빛이 든다.
// - 다시 굽기: node tests/graphics3d/lightmaproom.mjs [낼 폴더]   장면 자료(scene.json, 러스트 판이 제 자료와 견준다)를 쓰고 tools/lightbaker.mjs 로 구운 결과와 자리마다의 답(points.json)을 쓴다. (기본 폴더는 testdata/lightmaproom)
//   굽는 도구의 셈을 고치면 다시 굽고, 러스트 저장소의 tests/assets/lightmaproom 에 같은 파일을 옮긴다.
//==============================================================================

//==============================================================================
// 물체마다의 모형 배열. (모두 월드 좌표라 모형 행렬은 단위 행렬이다)
//==============================================================================
export function createRoomArrays(vanilla, room) {
	const { MeshBuilder, Matrix4, createBoxGeometry, createSphereGeometry } = vanilla;
	return new Map(room.objects.map((object) => {
		const builder = new MeshBuilder();
		if (object.radius !== undefined) {
			builder.addPart(createSphereGeometry(object.radius, 48, 32), Matrix4.createTranslation(...object.center), "#ffffff", { hasOutline: false });
		}
		else {
			const center = [0, 1, 2].map((axis) => (object.minimum[axis] + object.maximum[axis]) / 2);
			const size = [0, 1, 2].map((axis) => object.maximum[axis] - object.minimum[axis]);
			builder.addPart(createBoxGeometry(...size), Matrix4.createTranslation(...center), "#ffffff", { hasOutline: false });
		}
		return [object.name, builder.readArrays()];
	}));
}

//==============================================================================
// 방의 빛 걸기. (해는 없고 하늘은 고르다, 등 둘은 직접까지 굽는다)
//==============================================================================
export function applyRoomLights(vanilla, room, lightEnvironment) {
	lightEnvironment.setLight([0, -1, 0], [0, 0, 0], room.skyColor, room.skyColor);
	lightEnvironment.setPointLights(room.lights.map((light) => ({ ...light, decay: 2, range: 0, bakeMode: vanilla.LightBakeMode.baked })));
}

//==============================================================================
// 구울 장면 자료.
//==============================================================================
export function createRoomScene(vanilla, room) {
	const { LightBakeScene, LightEnvironment, LitMaterial, Matrix4 } = vanilla;
	const scene = new LightBakeScene();
	const arraysTable = createRoomArrays(vanilla, room);
	for (const object of room.objects) {
		scene.addMesh(object.name, arraysTable.get(object.name));
		scene.addObject(object.name, object.name, Matrix4.createIdentity(), { isLightmapStatic: true, material: new LitMaterial({ baseColorFactor: object.color, metallicFactor: 0, roughnessFactor: 1 }) });
	}
	const lightEnvironment = new LightEnvironment();
	applyRoomLights(vanilla, room, lightEnvironment);
	scene.setLightEnvironment(lightEnvironment);
	scene.setSettings(room.settings);
	scene.setLightProbes(room.lightProbes);
	return scene;
}

if (typeof process !== "undefined" && process.argv[1] !== undefined && process.argv[1].endsWith("lightmaproom.mjs")) {
	const fs = await import("node:fs");
	const path = await import("node:path");
	const url = await import("node:url");
	const vanilla = await import("../../import.js");
	const { runLightBaker } = await import("../../tools/lightbaker.mjs");
	const dataPath = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "testdata/lightmaproom");
	const outputPath = process.argv[2] !== undefined ? path.resolve(process.argv[2]) : dataPath;
	const room = JSON.parse(fs.readFileSync(path.join(dataPath, "room.json"), "utf8"));
	fs.mkdirSync(outputPath, { recursive: true });
	const scenePath = path.join(outputPath, "scene.json");
	const pointsPath = path.join(outputPath, "roompoints.json");
	fs.writeFileSync(scenePath, createRoomScene(vanilla, room).toJsonText());
	fs.writeFileSync(pointsPath, JSON.stringify(room.points));
	runLightBaker(scenePath, outputPath, { argumentList: ["--points", pointsPath] });
	fs.unlinkSync(pointsPath);
}
