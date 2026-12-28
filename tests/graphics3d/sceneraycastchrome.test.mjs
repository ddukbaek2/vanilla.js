//==============================================================================
// Scene3D 의 광선 고르기(raycast)와 Camera3D.unprojectToRay 의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneraycastchrome.test.mjs)
// - 1. 손으로 셈한 자리: 도형, 돌고 커진 부모, 거리, 숨긴 물체, 거르기, 프리팹 안의 물체, 0 인 방향, 카메라의 시선.
// - 2. 지금 자세의 모형: 클립이 도는 여우와 게임이 꺼내 간 여우를 모든 세모를 다 본 것과 견준다. 숨긴 드로어블은 맞지 않는다.
// - 3. 두 엔진 공통 자료: testdata/sceneraycast.json 의 씬(지형, 뿌리기, 프리팹, 모형, 도형)에 쏜 광선의 결과가 적힌 그대로다.
//   러스트 판 tests/scene3d.rs 가 같은 파일(tests/assets/sceneraycast.json)을 읽는다. 다시 지을 때는 끝에 --write 를 주고 러스트에도 옮긴다.
// - 4. 물체 수천 개: 광선 하나가 넉넉히 빠르다.
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
const fixturePath = path.join(repositoryPath, "tests/graphics3d/testdata/sceneraycast.json");

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	const filePath = path.join(repositoryPath, requestPath);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>raycast</title><canvas id=\"canvas\" width=\"320\" height=\"200\"></canvas>");
		return;
	}
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = "http://127.0.0.1:" + server.address().port + "/";
const executablePath = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
].find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });

//==============================================================================
// 페이지 하나에서 돌리기. (콘솔 오류는 실패)
//==============================================================================
async function runInPage(callback, argument) {
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			pageErrorList.push(message.text());
		}
	});
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, address);
	await page.evaluate(installHelpers);
	const result = await page.evaluate(callback, argument);
	await page.close();
	checkEqual(pageErrorList.join("\n"), "", "페이지 오류");
	return result;
}

async function installHelpers() {
	const vanilla = await import("/import.js");
	const gl = document.getElementById("canvas").getContext("webgl2");
	const readFile = async (filePath, fileTable = {}) => {
		if (fileTable[filePath] !== undefined) {
			return typeof fileTable[filePath] === "string" ? readFile(fileTable[filePath]) : new TextEncoder().encode(JSON.stringify(fileTable[filePath]));
		}
		const response = await fetch("/" + filePath);
		if (!response.ok) {
			throw new Error("missing file " + filePath);
		}
		return new Uint8Array(await response.arrayBuffer());
	};
	const createScene = (data, fileTable = {}) => vanilla.Scene3D.createFromFiles(gl, JSON.stringify({ kind: "scene3d", version: 1, ...data }), (filePath) => readFile(filePath, fileTable));
	const cast = (scene, origin, direction, maximumDistance, options) => {
		const hit = scene.raycast(vanilla.Vector3.create(...origin), vanilla.Vector3.create(...direction), maximumDistance, options);
		return hit !== null ? {
			object: hit.object.getName(), prefabObject: hit.prefabObject !== null ? hit.prefabObject.getName() : null, distance: hit.distance, position: hit.position.toArray(), normal: hit.normal.toArray(), foliageInstanceId: hit.foliageInstanceId,
		} : null;
	};
	window.helpers = { vanilla, gl, readFile, createScene, cast };
}

const round = (value) => Math.round(value * 1000) / 1000 + 0;
const writeHit = (hit) => hit === null ? "-" : [hit.object, hit.prefabObject ?? "", round(hit.distance), hit.position.map(round).join(","), hit.normal.map(round).join(","), hit.foliageInstanceId ?? ""].join("|");

try {
	//==============================================================================
	// 1. 손으로 셈한 자리.
	//==============================================================================
	const placed = await runInPage(async () => {
		const { vanilla, createScene, cast } = window.helpers;
		const box = { type: "box", width: 1, height: 1, depth: 1 };
		const scene = await createScene({
			cameras: [{ name: "main", eyePosition: [0, 0, 10], targetPosition: [0, 0, 0], fieldOfView: 0.8, nearDistance: 0.5, farDistance: 100 }],
			objects: [
				{ name: "near", tag: "wall", mesh: box, position: [0, 0, 2] },
				{ name: "far", mesh: box, position: [0, 0, -2] },
				{ name: "ghost", mesh: box, position: [0, 0, 5], isVisible: false },
				{ name: "holder", position: [10, 0, 0], rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2], scale: [2, 4, -3] },
				{ name: "held", parent: "holder", mesh: box, position: [1, 0.5, 0] },
				{ name: "lamps", prefab: "lamp.scene3d.json", position: [0, 20, 0] },
				{ name: "empty", position: [0, 0, 8] },
			],
		}, { "lamp.scene3d.json": { kind: "scene3d", version: 1, objects: [{ name: "pole", mesh: box }, { name: "bulb", parent: "pole", mesh: { type: "sphere", radius: 0.25 }, position: [0, 0.75, 0] }] } });
		const isNamed = (name) => (object) => object.getName() === name;
		const passedList = [];
		const result = {
			hitList: [
				cast(scene, [0, 0, 20], [0, 0, -3]), // 숨긴 것을 지나 앞의 것.
				cast(scene, [0, 0, 20], [0, 0, -1], 17.4), // 닿기 전까지만.
				cast(scene, [0, 0, 20], [0, 0, -1], 17.5),
				cast(scene, [0, 0, 20], [0, 0, -1], undefined, { includesHidden: true }),
				cast(scene, [0, 0, 20], [0, 0, -1], undefined, { filter: isNamed("far") }),
				cast(scene, [0, 0, 20], [0, 0, -1], undefined, { filter: isNamed("nothing") }),
				cast(scene, [0, 0, 2], [0, 0, 1]), // 안에서 쏘면 안쪽 면.
				cast(scene, [8, 10, 0.6], [0, -1, 0]), // 돌고 커지고 뒤집힌 부모.
				cast(scene, [0, 30, 0], [0, -1, 0], undefined, { filter: (object, prefabObject) => {
					passedList.push(object.getName() + "/" + (prefabObject !== null ? prefabObject.getName() : "-"));
					return true;
				} }),
				cast(scene, [0, 0, 20], [0, 0, 0]),
				cast(scene, [0, 0, 20], [0, 0, 1]),
			],
			passedText: passedList.join(),
		};
		scene.draw(null, [0, 0, 320, 200]);
		const viewRect = vanilla.Rect.create(100, 50, 320, 200);
		const readRay = (x, y) => scene.getCamera().unprojectToRay(vanilla.Vector2.create(x, y), viewRect);
		const center = readRay(260, 150);
		const corner = readRay(100, 50);
		result.rays = [center.origin.toArray(), center.direction.toArray(), corner.direction.toArray()].flat();
		result.isEmptyRectNull = scene.getCamera().unprojectToRay(vanilla.Vector2.create(0, 0), vanilla.Rect.create(0, 0, 0, 10)) === null;
		const orthographicCamera = new vanilla.Camera3D();
		orthographicCamera.setOrthographic(4, 1, 50);
		orthographicCamera.setAspectRatio(1.6);
		orthographicCamera.lookAt(vanilla.Vector3.create(0, 0, 10), vanilla.Vector3.create(0, 0, 0));
		const parallel = orthographicCamera.unprojectToRay(vanilla.Vector2.create(420, 50), viewRect);
		result.parallelRay = [...parallel.origin.toArray(), ...parallel.direction.toArray()];
		// 옮기고 숨기면 바로 따른다.
		scene.findObject("near").setSettings({ position: [0, 5, 2] });
		result.hitList.push(cast(scene, [0, 0, 20], [0, 0, -1]), cast(scene, [0, 5, 20], [0, 0, -1]));
		scene.findObject("far").setSettings({ isVisible: false });
		result.hitList.push(cast(scene, [0, 0, 20], [0, 0, -1]));
		scene.destroy();
		return result;
	});
	const expectedList = [
		"near||17.5|0,0,2.5|0,0,1|", "-", "near||17.5|0,0,2.5|0,0,1|", "ghost||14.5|0,0,5.5|0,0,1|", "far||21.5|0,0,-1.5|0,0,1|", "-", "near||0.5|0,0,2.5|0,0,-1|",
		"held||7|8,3,0.6|0,1,0|", "lamps|lamps/bulb|9|0,21,0|0,1,0|", "-", "-", "far||21.5|0,0,-1.5|0,0,1|", "near||17.5|0,5,2.5|0,0,1|", "-",
	];
	placed.hitList.forEach((hit, index) => {
		const text = writeHit(hit);
		const isBulb = index === 8; // 공의 꼭대기는 세모라 노멀이 조금 기운다.
		checkEqual(isBulb ? text.split("|").slice(0, 4).join("|") : text, isBulb ? expectedList[index].split("|").slice(0, 4).join("|") : expectedList[index], `손으로 셈한 자리 ${index}`);
	});
	checkEqual(placed.passedText, "lamps/lamps/bulb", "거르는 함수가 받는 물체 (맞은 것보다 뒤의 것은 보지 않는다)");
	const tangent = Math.tan(0.4);
	const cornerLength = Math.hypot(tangent * 1.6, tangent, 1);
	[0, 0, 9.5, 0, 0, -1, -tangent * 1.6 / cornerLength, tangent / cornerLength, -1 / cornerLength].forEach((value, index) => checkNear(placed.rays[index], value, 0.0005, `카메라의 시선 ${index}`));
	[3.2, 2, 9, 0, 0, -1].forEach((value, index) => checkNear(placed.parallelRay[index], value, 0.0005, `직교 카메라의 시선 ${index}`));
	check(placed.isEmptyRectNull, "빈 사각형은 null");

	//==============================================================================
	// 2. 지금 자세의 모형. (모든 세모를 다 본 것과 견준다)
	//==============================================================================
	const posed = await runInPage(async () => {
		const { vanilla, gl, readFile, createScene, cast } = window.helpers;
		const model = "examples/ancientmountain/assets/fox.glb";
		const scene = await createScene({ objects: [{ name: "fox", model: model, scale: [0.01, 0.01, 0.01], animation: { clip: "Run" } }, { name: "still", model: model, scale: [0.01, 0.01, 0.01], position: [5, 0, 0] }] });
		const twin = await vanilla.SkinnedModel.loadFromBytes(gl, (await readFile(model)).buffer);
		const castAll = (origin, direction) => {
			let nearest = Infinity;
			for (const drawable of twin.getDrawableList()) {
				const { positions } = vanilla.Foliage3D.bakeVertices(drawable.meshDescription, twin.getSkinList()[drawable.skinIndex].jointMatrixArray, twin);
				const indices = drawable.meshDescription.indices ?? Array.from({ length: positions.length / 3 }, (item, index) => index);
				for (let index = 0; index < indices.length; index += 3) {
					const [a, b, c] = [0, 1, 2].map((corner) => [0, 1, 2].map((axis) => positions[indices[index + corner] * 3 + axis] * 0.01));
					const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
					const subtract = (p, q) => p.map((value, axis) => value - q[axis]);
					const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
					const normal = cross(subtract(b, a), subtract(c, a));
					const distance = dot(subtract(a, origin), normal) / dot(direction, normal);
					const point = origin.map((value, axis) => value + direction[axis] * distance);
					const sideList = [[a, b], [b, c], [c, a]].map(([p, q]) => dot(cross(subtract(q, p), subtract(point, p)), normal));
					if (distance >= 0 && sideList.every((side) => side >= -1e-14)) {
						nearest = Math.min(nearest, distance);
					}
				}
			}
			return nearest;
		};
		const compare = () => {
			let hitCount = 0;
			let worst = 0;
			for (let row = 0; row < 12; ++row) {
				for (let column = 0; column < 16; ++column) {
					const origin = [3, 0.05 + row * 0.075, -0.95 + column * 0.12];
					const hit = cast(scene, origin, [-1, 0, 0], undefined, { filter: (object) => object.getName() === "fox" });
					const distance = castAll(origin, [-1, 0, 0]);
					hitCount += hit !== null ? 1 : 0;
					worst = Math.max(worst, hit !== null || distance < Infinity ? Math.abs((hit !== null ? hit.distance : Infinity) - distance) : 0);
				}
			}
			return [hitCount, worst];
		};
		const resultList = [];
		for (const time of [0, 0.31]) {
			scene.findObject("fox").setSettings({ animation: { clip: "Run", time: time } });
			twin.playAnimation("Run", 0);
			twin.setAnimationTime(time);
			twin.update(0);
			resultList.push(compare());
		}
		// 게임이 꺼내 가 멀리 옮긴 자세. (경계 상자가 아니라 지금 자세로 거른다)
		const taken = scene.findObject("still").getModel();
		taken.playAnimation("Walk", 0);
		taken.setAnimationTime(0.2);
		taken.update(0);
		const jointMatrices = taken.getSkinList()[0].jointMatrixArray;
		const before = cast(scene, [20, 0.4, 0], [-1, 0, 0], undefined, { filter: (object) => object.getName() === "still" });
		const stillText = JSON.stringify(cast(scene, [20, 0.4, 0], [-1, 0, 0], undefined, { filter: (object) => object.getName() === "still" })) === JSON.stringify(before);
		scene.findObject("still").setSettings({ drawableMaterials: [{ drawable: 0, isVisible: false }] });
		await scene.waitUntilReady();
		const hidden = cast(scene, [20, 0.4, 0], [-1, 0, 0], undefined, { filter: (object) => object.getName() === "still" });
		scene.destroy();
		return { resultList, before, isSame: stillText, hidden, jointCount: jointMatrices.length / 16 };
	});
	posed.resultList.forEach(([hitCount, worst], index) => {
		check(hitCount > 25 && hitCount < 190, `여우에 맞은 광선 ${index}: ${hitCount}`);
		check(worst < 0.0001, `모든 세모를 다 본 것과의 차이 ${index}: ${worst}`);
	});
	check(posed.before !== null && Math.abs(posed.before.position[0] - 5) < 0.4, "게임이 꺼내 간 모형: " + JSON.stringify(posed.before));
	check(posed.isSame, "같은 광선은 같은 답");
	checkEqual(posed.hidden, null, "숨긴 드로어블");

	//==============================================================================
	// 3. 두 엔진 공통 자료.
	//==============================================================================
	const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
	const fileTable = {
		"post.scene3d.json": fixture.prefab, "field.terrain": "tests/graphics3d/testdata/terraindata.bin", "field.foliage": "tests/graphics3d/testdata/foliagedata.bin", "fox.glb": "examples/ancientmountain/assets/fox.glb",
	};
	const sharedHitList = await runInPage(async ({ fixture, fileTable }) => {
		const { createScene, cast } = window.helpers;
		const scene = await createScene(fixture.scene, fileTable);
		const hitList = fixture.rays.map((ray) => cast(scene, ray.origin, ray.direction, ray.maximumDistance, { includesHidden: ray.includesHidden === true, ...(ray.ignoredObject !== undefined ? { filter: (object) => object.getName() !== ray.ignoredObject } : {}) }));
		scene.destroy();
		return hitList;
	}, { fixture, fileTable });
	if (process.argv.includes("--write")) {
		fixture.hits = sharedHitList.map((hit) => hit !== null ? [hit.object, hit.prefabObject, round(hit.distance), hit.position.map(round), hit.normal.map(round), hit.foliageInstanceId] : null);
		const writeList = (name) => `\t${JSON.stringify(name)}: [\n${fixture[name].map((entry) => "\t\t" + JSON.stringify(entry)).join(",\n")}\n\t]`;
		fs.writeFileSync(fixturePath, `{\n\t"scene": ${JSON.stringify(fixture.scene)},\n\t"prefab": ${JSON.stringify(fixture.prefab)},\n${writeList("rays")},\n${writeList("hits")}\n}\n`);
	}
	const countTable = {};
	sharedHitList.forEach((hit, index) => {
		const expected = fixture.hits[index];
		if (hit === null || expected === null) {
			checkEqual(hit, expected, `공통 자료 ${index}`);
			return;
		}
		countTable[hit.prefabObject ?? hit.object] = (countTable[hit.prefabObject ?? hit.object] ?? 0) + 1;
		checkEqual([hit.object, hit.prefabObject, hit.foliageInstanceId].join(), [expected[0], expected[1], expected[5]].join(), `공통 자료 ${index}`);
		checkNear(hit.distance, expected[2], 0.002, `공통 자료 ${index} 의 거리`);
		[...hit.position, ...hit.normal].forEach((value, axis) => checkNear(value, [...expected[3], ...expected[4]][axis], 0.002, `공통 자료 ${index} 의 자리와 노멀 ${axis}`));
	});
	["field", "meadow", "fox", "ball", "post/pole", "post/cap", "secret"].forEach((name) => check(countTable[name] > 0, `공통 자료가 ${name} 을 맞힌다: ${JSON.stringify(countTable)}`));

	//==============================================================================
	// 4. 물체 수천 개.
	//==============================================================================
	const crowded = await runInPage(async () => {
		const { createScene, cast } = window.helpers;
		const meshList = [{ type: "box" }, { type: "sphere", radius: 0.5, widthSegments: 48, heightSegments: 32 }, { type: "torus" }];
		const scene = await createScene({ objects: Array.from({ length: 5000 }, (item, index) => ({ name: "object" + index, mesh: meshList[index % 3], position: [index % 71 * 2, Math.floor(index / 71) % 7 * 2, Math.floor(index / 497) * 2] })) });
		cast(scene, [-5, 5, -5], [1, 0, 1]);
		const start = performance.now();
		let hitCount = 0;
		for (let index = 0; index < 400; ++index) {
			hitCount += cast(scene, [-5, index % 20, -5], [1, 0, index / 400]) !== null ? 1 : 0;
		}
		const milliseconds = (performance.now() - start) / 400;
		scene.destroy();
		return { hitCount, milliseconds };
	});
	console.log(`물체 5000 개에 광선 하나: ${crowded.milliseconds.toFixed(3)} ms (맞은 것 ${crowded.hitCount} / 400)`);
	check(crowded.hitCount > 50, "물체 수천 개를 맞힌다: " + crowded.hitCount);
	check(crowded.milliseconds < 10, "물체 수천 개의 시간: " + crowded.milliseconds);
}
finally {
	await browser.close();
	server.close();
}

finish("씬의 광선 고르기");
