//==============================================================================
// 3D 씬(Scene3D)이 자원을 갈아 끼우고 놓는 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/scene3dresourcechrome.test.mjs)
// - 1. 툰 재질을 따르는 모형을 거듭 갈아 끼워도 셰이더 프로그램의 수가 늘지 않는다.
// - 2. 한 번에 고친 뿌리기에서 종류를 빼면 남은 종류만 그린다. (처음부터 그것만 심은 화면과 같다)
// - 3. 프리팹과 재질을 다시 읽는 동안 앞의 화면을 그대로 그리고 GL 오류가 없다. 읽지 못하면 앞의 화면으로 남는다.
// - 4. 알파가 작은 그림도 색이 그대로다. (지형 레이어, 반사 프로브의 면, 띠 그림의 색 표)
// - 5. 읽는 도중 어느 때에 지워도, 모형의 그림 하나를 풀지 못해도 GPU 자원이 남지 않는다.
// - 6. 컨텍스트를 잃은 동안 더한 물체 하나를 읽지 못해도 나머지는 되살아난다. 짓지 못한 것은 이름과 함께 알린다.
// - 7. 붓으로 고친 지형 자료는 물체를 빼도 남고, 파일을 바꾸면 놓는다.
// - 8. 화면 바깥선을 켜고 끄기를 되풀이해도 GPU 자원이 늘지 않는다.
// - 9. 나눠 읽기: 가까운 구역만 읽고 멀어지면 모형과 텍스처까지 놓는다. 오가기를 되풀이해도 GPU 자원이 늘지 않고, 읽지 못한 구역은 한 번만 알린다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";
import { createMtoonGlb, createMtoonMaterial, createPng } from "./buildmtoonglb.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");

//==============================================================================
// 시험 파일. (한 가지 색의 그림, 띠 그림, 툰 재질의 모형)
//==============================================================================
const createSolidPng = (red, green, blue, alpha) => createPng(16, 16, Array.from({ length: 256 }, () => [red, green, blue, alpha]).flat());
const createStripPng = (alpha) => createPng(16, 4, Array.from({ length: 64 }, (value, index) => [255 - Math.round((index % 16 % 4) * 85), Math.round(Math.floor(index / 16) * 85), Math.round(Math.floor(index % 16 / 4) * 85), alpha]).flat());
const solidImage = (red, green, blue) => ({ width: 2, height: 2, pixels: [0, 1, 2, 3].flatMap(() => [red, green, blue, 255]) });
const fileTable = {
	"red.png": createSolidPng(220, 40, 30, 255),
	"clearred.png": createSolidPng(220, 40, 30, 0),
	"faintred.png": createSolidPng(220, 40, 30, 8),
	"green.png": createSolidPng(30, 220, 40, 255),
	"strip.png": createStripPng(255),
	"clearstrip.png": createStripPng(0),
	"toon.vrm": createMtoonGlb({ isSkinned: true, plates: [{ center: [0, 0], size: 1, material: 0 }], materials: [createMtoonMaterial({ shadeColorFactor: [0.5, 0, 0], shadeMultiplyTexture: { index: 1 } }, { pbrMetallicRoughness: { baseColorTexture: { index: 0 } } })], images: [solidImage(255, 0, 0), solidImage(0, 255, 0)] }),
	"fox.glb": fs.readFileSync(path.join(repositoryPath, "examples/ancientmountain/assets/fox.glb")),
};

const typeTable = { ".js": "text/javascript", ".html": "text/html" };
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><link rel=\"icon\" href=\"data:,\"><body><canvas id=\"canvas\" width=\"320\" height=\"240\"></canvas></body>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": typeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

//==============================================================================
// 페이지에 도우미 심기.
//==============================================================================
async function installHelpers(encodedFileTable) {
	const vanilla = await import("/import.js");
	const canvas = document.getElementById("canvas");
	const gl = canvas.getContext("webgl2", { antialias: false, stencil: true, preserveDrawingBuffer: true });
	const liveTable = {};
	for (const kind of ["Texture", "Buffer", "Framebuffer", "Renderbuffer", "VertexArray", "Program"]) {
		liveTable[kind] = new Set();
		const createObject = gl["create" + kind].bind(gl);
		const deleteObject = gl["delete" + kind].bind(gl);
		gl["create" + kind] = (...argumentList) => {
			const value = createObject(...argumentList);
			liveTable[kind].add(value);
			return value;
		};
		gl["delete" + kind] = (value) => {
			liveTable[kind].delete(value);
			deleteObject(value);
		};
	}
	const files = Object.fromEntries(Object.entries(encodedFileTable).map(([name, text]) => [name, Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))]));
	const readFile = async (filePath) => {
		if (files[filePath] === undefined) {
			throw new Error("missing file " + filePath);
		}
		return files[filePath].slice();
	};
	const helpers = {
		vanilla: vanilla, gl: gl, liveTable: liveTable, files: files, readFile: readFile,
		wait: (time) => new Promise((resolve) => setTimeout(resolve, time)),
		encodeText: (value) => new TextEncoder().encode(JSON.stringify(value)),
		readCounts: () => Object.entries(liveTable).map(([kind, set]) => `${kind} ${set.size}`).join(", "),
		createData: (objects, values = {}) => ({
			kind: "scene3d", version: 1, colorSpace: "linear",
			cameras: [{ name: "main", fieldOfView: 0.8, farDistance: 200, eyePosition: [0, 12, 20], targetPosition: [0, 0, 0] }],
			light: { sunDirection: [-0.5, -1, -0.4], sunColor: [1, 0.95, 0.9], skyColor: [0.3, 0.35, 0.45], groundColor: [0.2, 0.18, 0.15] },
			objects: objects, ...values,
		}),
		createScene: async (data, readSceneFile = readFile) => {
			const scene = await vanilla.Scene3D.createFromFiles(gl, JSON.stringify(data), readSceneFile);
			scene.getRenderer().setAsyncProgramBuild(false);
			return scene;
		},
		drawScene: (scene) => {
			scene.draw();
			const pixels = new Uint8Array(canvas.width * canvas.height * 4);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		},
		readCenter: (pixels) => Array.from(pixels.subarray((120 * 320 + 160) * 4, (120 * 320 + 160) * 4 + 3)),
		countDifferences: (pixels, others, tolerance = 0) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				count += [0, 1, 2].some((channel) => Math.abs(pixels[index + channel] - others[index + channel]) > tolerance) ? 1 : 0;
			}
			return count;
		},
	};
	window.helpers = helpers;
}

const browser = await launchBrowser(puppeteer, { executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--mute-audio", "--js-flags=--expose-gc"] });
const messageList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (!/GL Driver Message \(OpenGL, Performance/.test(message.text())) { // 소프트웨어 렌더러가 화소를 읽을 때마다 찍는 성능 힌트다. 엔진의 GL 오류가 아니다.
			messageList.push(message.text());
		}
	});
	page.on("pageerror", (error) => messageList.push("pageerror " + error.message));
	await gotoPage(page, "http://127.0.0.1:" + server.address().port + "/");
	await page.evaluate(installHelpers, Object.fromEntries(Object.entries(fileTable).map(([name, bytes]) => [name, Buffer.from(bytes).toString("base64")])));

	// 1. 툰 재질을 따르는 모형 갈아 끼우기.
	const programCountList = await page.evaluate(async () => {
		const { createData, createScene, drawScene, files, liveTable } = window.helpers;
		const scene = await createScene(createData([{ name: "model", scale: [6, 6, 6], model: "toon.vrm", isMtoonFollowed: true }]));
		const countList = [];
		for (let index = 0; index < 4; ++index) {
			drawScene(scene);
			countList.push(liveTable.Program.size);
			await scene.findObject("model").setModel("toon.vrm", files["toon.vrm"].slice());
		}
		scene.destroy();
		return countList;
	});
	check(programCountList.every((count) => count === programCountList[0]), "모형을 갈아 끼워도 프로그램이 늘지 않음: " + programCountList.join(", "));

	// 2. 뿌리기의 종류 빼기.
	const foliageDifference = await page.evaluate(async () => {
		const { vanilla, createData, createScene, drawScene, countDifferences, files } = window.helpers;
		const data = vanilla.FoliageData.create({ cellSize: 32 });
		data.addType({});
		data.addType({});
		for (let index = 0; index < 6; ++index) {
			data.addInstance(0, { position: [2 + index, 0, 4] });
			data.addInstance(1, { position: [2 + index * 1.5, 0, 14] });
		}
		files["field.foliage"] = data.writeBytes();
		const type = { levels: [{ mesh: { type: "crossPlane", width: 1.5, height: 3, color: "#ff2020" } }] };
		const createObjects = (count) => [{ name: "field", position: [-8, 0, -8], foliage: { file: "field.foliage", types: Array(count).fill(type) } }];
		const scene = await createScene(createData(createObjects(2)));
		const field = scene.findObject("field");
		field.getFoliageData().snapToSurface(() => ({ height: 0.5, normal: { x: 0, y: 1, z: 0 } }));
		field.updateFoliage();
		drawScene(scene);
		field.getFoliageData().removeType(0);
		await field.setSettings({ foliage: { types: [type] } });
		field.updateFoliage();
		const pixels = drawScene(scene);
		files["field.foliage"] = field.getFoliageData().writeBytes();
		const freshScene = await createScene(createData(createObjects(1)));
		const difference = countDifferences(pixels, drawScene(freshScene));
		scene.destroy();
		freshScene.destroy();
		return difference;
	});
	checkEqual(foliageDifference, 0, "종류를 뺀 뒤 남은 종류만 그림");

	// 3. 다시 읽는 동안의 화면.
	const reloadResult = await page.evaluate(async () => {
		const { gl, createData, createScene, drawScene, countDifferences, encodeText, files, readCenter, readFile, wait } = window.helpers;
		const createPrefab = (texture, model) => encodeText({ kind: "scene3d", version: 1, colorSpace: "linear", materials: [{ name: "skin", type: "lit", baseColorTexture: texture }], objects: [{ name: "box", mesh: { type: "box" }, scale: [6, 1, 6], material: "skin" }, { name: "fox", position: [6, 0, 0], scale: [0.03, 0.03, 0.03], model: model }] });
		files["prefab.scene3d.json"] = createPrefab("red.png", "fox.glb");
		files["otherfox.glb"] = files["fox.glb"];
		let release = null;
		const readSlowFile = async (filePath) => {
			if (filePath.startsWith("other") || filePath.startsWith("missing")) {
				await new Promise((resolve) => {
					release = resolve;
				});
			}
			return readFile(filePath);
		};
		const scene = await createScene(createData([{ name: "prefab", prefab: "prefab.scene3d.json" }, { name: "side", mesh: { type: "box" }, position: [-6, 0, 0], scale: [3, 1, 3], material: "side" }], { materials: [{ name: "side", type: "lit", baseColorTexture: "green.png" }] }), readSlowFile);
		const measure = async (start) => {
			const before = drawScene(scene);
			release = null;
			const waiting = start().then(() => "", (error) => error.message);
			for (let index = 0; index < 400 && release === null; ++index) {
				await wait(5);
			}
			await wait(50);
			const during = drawScene(scene);
			const errorCode = gl.getError();
			release();
			const message = await waiting;
			const after = drawScene(scene);
			return { duringDifference: countDifferences(before, during), errorCode: errorCode, message: message, afterDifference: countDifferences(before, after), afterErrorCode: gl.getError(), center: readCenter(after) };
		};
		const result = {};
		result.failed = await measure(() => scene.reloadPrefab("prefab.scene3d.json", createPrefab("green.png", "missingfox.glb")));
		result.loaded = await measure(() => scene.reloadPrefab("prefab.scene3d.json", createPrefab("green.png", "otherfox.glb")));
		scene.destroy();
		return result;
	});
	console.log("다시 읽는 동안: " + JSON.stringify(reloadResult));
	checkEqual(reloadResult.loaded.duringDifference, 0, "프리팹을 다시 읽는 동안 앞의 화면");
	checkEqual(reloadResult.loaded.errorCode, 0, "프리팹을 다시 읽는 동안 GL 오류");
	check(reloadResult.loaded.message === "" && reloadResult.loaded.center[1] > 200 && reloadResult.loaded.center[0] < 80, "다시 읽은 재질: " + reloadResult.loaded.center.join(", "));
	checkEqual(reloadResult.failed.duringDifference, 0, "읽지 못할 프리팹을 읽는 동안 앞의 화면");
	checkEqual(reloadResult.failed.afterDifference, 0, "읽지 못하면 앞의 화면 그대로");
	check(reloadResult.failed.message.includes("missingfox.glb") && reloadResult.failed.errorCode === 0 && reloadResult.failed.afterErrorCode === 0, "읽지 못한 까닭: " + reloadResult.failed.message);

	// 3. 물체의 재질을 바꾸는 일이 줄에 서 있는 동안 앞 재질의 값이 바뀔 때.
	const materialResult = await page.evaluate(async () => {
		const { gl, createData, createScene, drawScene, readCenter, readFile, wait, files } = window.helpers;
		let release = null;
		const scene = await createScene(createData([{ name: "box", mesh: { type: "box" }, scale: [6, 1, 6], material: "first" }], { materials: [{ name: "first", type: "lit", baseColorTexture: "red.png" }] }), async (filePath) => {
			if (filePath === "slow.png") {
				await new Promise((resolve) => {
					release = resolve;
				});
				return files["green.png"].slice();
			}
			return readFile(filePath);
		});
		await scene.setMaterialSettings("second", { type: "lit", baseColorTexture: "slow.png" });
		const change = scene.setMaterialSettings("first", { baseColorTexture: "green.png" }); // 이 일이 돌 때는 문서로는 쓰는 물체가 없는 재질이다.
		const swap = scene.findObject("box").setSettings({ material: "second" });
		for (let index = 0; index < 400 && release === null; ++index) {
			await wait(5);
		}
		const color = readCenter(drawScene(scene));
		const errorCode = gl.getError();
		release();
		await Promise.all([change, swap]);
		const finalColor = readCenter(drawScene(scene));
		scene.destroy();
		return { color: color, errorCode: errorCode, finalColor: finalColor, finalErrorCode: gl.getError() };
	});
	check(materialResult.color[0] > 200 && materialResult.errorCode === 0, "재질을 바꾸는 동안 앞의 색: " + JSON.stringify(materialResult));
	check(materialResult.finalColor[1] > 200 && materialResult.finalErrorCode === 0, "바꾼 재질의 색: " + materialResult.finalColor.join(", "));

	// 4. 알파가 작은 그림.
	const alphaResult = await page.evaluate(async () => {
		const { vanilla, gl, createData, createScene, drawScene, countDifferences, readCenter, files } = window.helpers;
		files["ground.terrain"] = vanilla.TerrainData.create({ resolution: 33, width: 20, depth: 20, layerCount: 1 }).writeBytes();
		const drawTexture = async (createSceneData) => {
			const pixelsList = [];
			for (const name of ["red.png", "clearred.png", "faintred.png"]) {
				const scene = await createScene(createSceneData(name));
				pixelsList.push(drawScene(scene));
				scene.destroy();
			}
			return { center: readCenter(pixelsList[0]), differenceList: pixelsList.slice(1).map((pixels) => countDifferences(pixels, pixelsList[0])) };
		};
		const result = {};
		result.terrain = await drawTexture((name) => createData([{ name: "ground", position: [-10, 0, -10], terrain: { file: "ground.terrain", layers: [{ baseColorTexture: name }] } }]));
		result.probe = await drawTexture((name) => createData([{ name: "ball", mesh: { type: "sphere" }, scale: [8, 8, 8], material: "metal" }], { materials: [{ name: "metal", type: "lit", baseColorFactor: [1, 1, 1], metallicFactor: 1, roughnessFactor: 0.1 }], reflectionProbes: [{ name: "probe", faceFiles: Array(6).fill(name) }] }));
		const drawStrip = async (name) => {
			const scene = await createScene(createData([{ name: "box", mesh: { type: "box" }, scale: [6, 1, 6] }], { postProcess: { colorLookup: { file: name } } }));
			const pixels = drawScene(scene);
			scene.destroy();
			return pixels;
		};
		result.stripDifference = countDifferences(await drawStrip("strip.png"), await drawStrip("clearstrip.png"));
		result.errorCode = gl.getError();
		return result;
	});
	console.log("알파가 작은 그림: " + JSON.stringify(alphaResult));
	check(alphaResult.terrain.center[0] > 200, "지형 레이어의 색: " + alphaResult.terrain.center.join(", "));
	checkEqual(alphaResult.terrain.differenceList.join(), "0,0", "알파가 작은 지형 레이어의 색");
	checkEqual(alphaResult.probe.differenceList.join(), "0,0", "알파가 작은 반사 프로브 면의 색");
	check(alphaResult.probe.center[0] > alphaResult.probe.center[1] + 40, "반사 프로브가 보임: " + alphaResult.probe.center.join(", "));
	checkEqual(alphaResult.stripDifference, 0, "알파가 작은 띠 그림의 색 표");
	checkEqual(alphaResult.errorCode, 0, "그림을 읽은 뒤 GL 오류");

	// 5. 읽는 도중에 지우기. (파일을 읽는 차례마다)
	const destroyResult = await page.evaluate(async () => {
		const { vanilla, createData, files, gl, readCounts, readFile, wait } = window.helpers;
		const foliageData = vanilla.FoliageData.create({ cellSize: 8 });
		foliageData.addType({});
		foliageData.addInstance(0, { position: [0, 0, 0] });
		files["grass.foliage"] = foliageData.writeBytes();
		files["part.scene3d.json"] = window.helpers.encodeText({ kind: "scene3d", version: 1, colorSpace: "linear", objects: [{ name: "a", mesh: { type: "sphere" } }, { name: "b", model: "fox.glb", material: "toon" }], materials: [{ name: "toon", type: "toon", isMaterialFollowed: true }] });
		const objectTable = {
			model: { model: "fox.glb" },
			mesh: { mesh: { type: "box" } },
			mtoon: { model: "toon.vrm", isMtoonFollowed: true },
			terrain: { terrain: { file: "ground.terrain", layers: [{ baseColorTexture: "red.png" }] } },
			foliage: { foliage: { file: "grass.foliage", types: [{ levels: [{ model: "fox.glb" }] }] } },
			prefab: { prefab: "part.scene3d.json" },
		};
		const emptyCounts = readCounts();
		const leftTable = {};
		let stepCount = 0;
		for (const [label, object] of Object.entries(objectTable)) {
			for (const delay of [0, 1, 2, 4, 8, 16, 40]) {
				const scene = await vanilla.Scene3D.createFromFiles(gl, JSON.stringify(createData([])), async (filePath) => {
					if (filePath === "slow.glb") {
						await wait(60);
						return files["fox.glb"].slice();
					}
					return readFile(filePath);
				});
				scene.addObjectList([{ name: "a", ...object }, { name: "b", model: "slow.glb" }]).catch(() => {});
				await wait(delay);
				scene.destroy();
				await wait(delay < 40 ? 40 : 80);
				stepCount += 1;
				if (readCounts() !== emptyCounts) {
					leftTable[`${label} ${delay}`] = readCounts();
					Object.values(window.helpers.liveTable).forEach((set) => set.clear());
				}
			}
		}
		return { emptyCounts: emptyCounts, leftTable: leftTable, stepCount: stepCount };
	});
	checkEqual(destroyResult.emptyCounts.replace(/[^1-9]/g, ""), "", "앞 시험이 남긴 GPU 자원");
	checkEqual(JSON.stringify(destroyResult.leftTable), "{}", `읽는 도중 지운 ${destroyResult.stepCount} 번에 남은 GPU 자원`);

	const brokenResult = await page.evaluate(async () => {
		const { vanilla, gl, files, readCounts } = window.helpers;
		const previousCounts = readCounts();
		const createImage = (imageBytes) => ({ bytes: imageBytes, mimeType: "image/png", flipY: false });
		const model = vanilla.SkinnedModel.createWithoutShaderProgram(gl);
		const createDescription = (image) => Object.assign(vanilla.LitMaterial.createDefaultDescription(), { baseColorImage: image });
		let message = "";
		await model.uploadMeshesAndMaterials([], [createDescription(createImage(files["red.png"])), createDescription(createImage(new Uint8Array(16)))]).catch((error) => {
			message = String(error);
		});
		return { message: message, previousCounts: previousCounts, counts: readCounts() };
	});
	check(brokenResult.message !== "", "깨진 그림의 재질을 알림: " + JSON.stringify(brokenResult));
	checkEqual(brokenResult.counts, brokenResult.previousCounts, "그림 하나를 풀지 못한 모형이 남긴 GPU 자원");

	// 6. 컨텍스트를 잃은 동안 더한 것.
	checkEqual(messageList.join(" | "), "", "콘솔에 찍힌 것");
	messageList.length = 0;
	const lostResult = await page.evaluate(async () => {
		const { gl, createData, createScene, drawScene, countDifferences, wait } = window.helpers;
		const createBox = (name, x) => ({ name: name, position: [x, 0, 0], mesh: { type: "box", width: 2, height: 2, depth: 2 } });
		const scene = await createScene(createData([createBox("a", -4), createBox("b", 0)]));
		const loseExtension = gl.getExtension("WEBGL_lose_context");
		loseExtension.loseContext();
		await wait(50);
		await scene.addObject({ name: "broken", model: "none.glb" });
		await scene.addObject(createBox("c", 4));
		scene.setSettings("environment", { file: "nosky.hdr" });
		loseExtension.restoreContext();
		await wait(100);
		await scene.waitUntilReady();
		scene.getRenderer().setAsyncProgramBuild(false);
		scene.setSettings("environment", null);
		const pixels = drawScene(scene);
		const nameList = scene.getObjectNameList();
		scene.destroy();
		const freshScene = await createScene(createData([createBox("a", -4), createBox("b", 0), createBox("c", 4)]));
		const difference = countDifferences(pixels, drawScene(freshScene));
		freshScene.destroy();
		return { nameList: nameList, difference: difference };
	});
	const reportList = messageList.filter((text) => text.includes("Scene3D"));
	checkEqual(lostResult.difference, 0, "읽지 못한 물체 말고 모두 되살아난 화면");
	checkEqual(lostResult.nameList.join(), "a,b,broken,c", "되살린 뒤의 물체");
	check(reportList.length === 2 && reportList.some((text) => text.includes("broken") && text.includes("none.glb")) && reportList.some((text) => text.includes("environment")), "짓지 못한 것을 알림: " + reportList.join(" | "));
	messageList.length = 0;

	// 7. 붓으로 고친 자료.
	const fieldResult = await page.evaluate(async () => {
		const { vanilla, createData, createScene, wait } = window.helpers;
		const createBytes = (height) => {
			const data = vanilla.TerrainData.create({ resolution: 33, width: 20, depth: 20, layerCount: 1 });
			data.setHeight(0, 0, height);
			return data.writeBytes();
		};
		const object = { name: "ground", terrain: { file: "edited.terrain", layers: [{}] } };
		const scene = await createScene(createData([]));
		scene.setFileBytes("edited.terrain", createBytes(1));
		let ground = await scene.addObject(object);
		ground.updateTerrainHeights(ground.getTerrainData().setHeight(3, 3, 5));
		const reference = new WeakRef(ground.getTerrainData());
		scene.removeObject("ground");
		ground = await scene.addObject(object);
		const keptHeight = ground.getTerrainData().getHeight(3, 3);
		scene.removeObject("ground");
		ground = null;
		scene.setFileBytes("edited.terrain", createBytes(2));
		for (let index = 0; index < 10 && reference.deref() !== undefined; ++index) {
			await wait(20);
			gc();
		}
		const isReleased = reference.deref() === undefined;
		ground = await scene.addObject(object);
		const heights = [ground.getTerrainData().getHeight(0, 0), ground.getTerrainData().getHeight(3, 3)];
		scene.destroy();
		return { keptHeight: keptHeight, isReleased: isReleased, heights: heights };
	});
	checkEqual(fieldResult.keptHeight, 5, "물체를 빼도 고친 지형이 남음");
	check(fieldResult.isReleased, "파일을 바꾸면 고친 앞 자료를 놓음");
	checkEqual(fieldResult.heights.join(), "2,0", "바꾼 파일의 높이");

	// 8. 화면 바깥선 켜고 끄기.
	const outlineCountList = await page.evaluate(async () => {
		const { createData, createScene, drawScene, readCounts } = window.helpers;
		const scene = await createScene(createData([{ name: "box", mesh: { type: "box" }, scale: [4, 1, 4] }], { shadow: { resolution: 256 }, screenOutline: { width: 1 } }));
		const countList = [];
		for (let index = 0; index < 48; ++index) {
			scene.setSettings("screenOutline", null);
			drawScene(scene);
			scene.setSettings("screenOutline", { width: 1 });
			drawScene(scene);
			countList.push(readCounts());
		}
		scene.destroy();
		return countList;
	});
	checkEqual(outlineCountList[47], outlineCountList[23], "바깥선을 켜고 꺼도 GPU 자원이 늘지 않음");
	checkEqual(messageList.join(" | "), "", "콘솔에 찍힌 것");

	// 9. 나눠 읽기.
	const streamingResult = await page.evaluate(async () => {
		const { vanilla, gl, createData, createScene, drawScene, countDifferences, encodeText, files, readCounts, readFile, wait } = window.helpers;
		const { ScenePhysics3D, PhysicsWorld3D, WorldDefinition3D, Vector3 } = vanilla;
		const createSection = (texture) => encodeText({
			kind: "scene3d", version: 1, colorSpace: "linear", materials: [{ name: "skin", type: "lit", baseColorTexture: texture }],
			objects: [
				{ name: "floor", mesh: { type: "box", width: 8, height: 1, depth: 8 }, material: "skin", collider: {} },
				{ name: "ball", mesh: { type: "sphere" }, position: [0, 2, 0], collider: {} }, { name: "fox", model: "fox.glb", position: [2, 0.5, 0], scale: [0.02, 0.02, 0.02] },
			],
		});
		Object.assign(files, { "west.scene3d.json": createSection("red.png"), "east.scene3d.json": createSection("green.png") });
		const readList = [];
		const readRecorded = (filePath) => {
			readList.push(filePath);
			return readFile(filePath);
		};
		const streaming = { loadDistance: 30, unloadDistance: 50, size: [8, 4, 8] };
		const objects = [{ name: "west", prefab: "west.scene3d.json", streaming: streaming }, { name: "east", prefab: "east.scene3d.json", position: [100, 0, 0], streaming: streaming }];
		const scene = await createScene(createData(objects), readRecorded);
		const [west, east] = [scene.findObject("west"), scene.findObject("east")];
		const readState = () => `${west.isStreamedIn()} ${east.isStreamedIn()}`;
		const result = { firstState: readState(), firstReadList: readList.slice().sort(), isFirstStreamed: scene.isStreamed() };
		const plainScene = await createScene(createData([{ name: "west", prefab: "west.scene3d.json" }]));
		result.firstDifference = countDifferences(drawScene(scene), drawScene(plainScene));
		plainScene.destroy();
		const world = new PhysicsWorld3D(new WorldDefinition3D());
		const physics = new ScenePhysics3D(scene, world);
		result.firstBodyCount = physics.getBodyCount();
		const moveTo = async (x) => {
			scene.setStreamingOrigins([Vector3.create(x, 0, 0)]);
			scene.update(0.016);
			await scene.waitUntilStreamed();
			return readState();
		};
		result.nearState = await moveTo(50); // 두 구역 사이. (읽는 거리 밖이고 서쪽은 내려놓는 거리 안)
		// 프레임을 나눠 읽는 동안에도 그리고, 다른 고침은 update 없이도 끝난다.
		scene.setStreamingBudget(0);
		scene.setStreamingOrigins([Vector3.create(100, 0, 0)]);
		scene.update(0.016);
		result.isReadyWhileStreaming = `${scene.isReady()} ${scene.isStreamed()}`;
		const addPromise = scene.addObject({ name: "extra", mesh: { type: "box" } });
		drawScene(scene);
		await addPromise;
		scene.removeObject("extra");
		await scene.waitUntilStreamed();
		result.farState = readState();
		result.goneName = scene.findObject("west/ball") === null;
		physics.synchronize();
		result.farBodyIds = `${physics.getBodyId("west/ball") === null} ${physics.getBodyId("east/ball") !== null} ${physics.getBodyCount()}`;
		scene.setStreamingBudget(4);
		const countList = [];
		for (let index = 0; index < 20; ++index) { // 뼈대 버퍼를 돌려 쓰는 풀이 다 찰 때까지.
			await moveTo(index % 2 === 0 ? 0 : 100);
			drawScene(scene);
			countList.push(readCounts());
		}
		result.countList = countList;
		// 컨텍스트를 잃었다 되찾아도 가까운 구역만 읽는다.
		const loseContext = gl.getExtension("WEBGL_lose_context");
		loseContext.loseContext();
		await wait(50);
		loseContext.restoreContext();
		await wait(50);
		await scene.waitUntilReady();
		result.restoredState = readState();
		// 끄면 모두 읽고, 문서는 그대로다.
		scene.setStreamingEnabled(false);
		await scene.waitUntilStreamed();
		result.disabledState = readState();
		scene.setStreamingEnabled(true);
		result.isDocumentKept = JSON.stringify(JSON.parse(scene.toJsonText()).objects) === JSON.stringify(objects);
		result.errorCode = gl.getError();
		// 읽지 못하는 구역.
		const errorList = [];
		const consoleError = console.error;
		console.error = (...argumentList) => errorList.push(argumentList[0]);
		const broken = await scene.addObject({ name: "broken", prefab: "broken.scene3d.json", position: [0, 0, 200], streaming: { loadDistance: 10 } });
		scene.setStreamingOrigins([Vector3.create(0, 0, 200)]);
		for (let index = 0; index < 5; ++index) {
			scene.update(0.016);
			await scene.waitUntilStreamed();
		}
		console.error = consoleError;
		result.brokenText = `${errorList.length} ${broken.isStreamedIn()} ${scene.isStreamed()}`;
		scene.setFileBytes("broken.scene3d.json", files["west.scene3d.json"]);
		await scene.reloadPrefab("broken.scene3d.json");
		await scene.waitUntilStreamed();
		result.isRepaired = broken.isStreamedIn();
		try {
			await scene.addObject({ name: "wrong", mesh: { type: "box" }, streaming: { loadDistance: 1 } });
		}
		catch (error) {
			result.wrongCode = error.code;
		}
		// 읽는 도중 지우기.
		await moveTo(0);
		scene.setStreamingBudget(0);
		scene.setStreamingOrigins([Vector3.create(100, 0, 0)]);
		scene.update(0.016);
		await wait(5);
		physics.destroy();
		scene.destroy();
		await wait(200);
		result.leftCounts = readCounts().replace(/[^1-9]/g, "");
		return result;
	});
	checkEqual(streamingResult.firstState, "true false", "처음에 읽은 구역");
	checkEqual(streamingResult.firstReadList.join(), "fox.glb,red.png,west.scene3d.json", "처음에 읽은 파일");
	check(streamingResult.isFirstStreamed, "처음 읽으면 가까운 구역까지 끝남");
	checkEqual(streamingResult.firstDifference, 0, "나눠 읽은 구역과 그냥 놓은 프리팹의 다른 화소");
	checkEqual(streamingResult.firstBodyCount, 2, "읽은 구역의 충돌만");
	checkEqual(streamingResult.nearState, "true false", "내려놓는 거리 안에서는 그대로");
	checkEqual(streamingResult.isReadyWhileStreaming, "true false", "나눠 읽는 동안에도 isReady 는 참");
	checkEqual(streamingResult.farState, "false true", "옮겨 간 뒤의 구역");
	check(streamingResult.goneName, "내려놓은 구역의 물체는 찾아지지 않음");
	checkEqual(streamingResult.farBodyIds, "true true 2", "충돌이 구역을 따라감");
	checkEqual(streamingResult.countList[19], streamingResult.countList[17], "오가기를 되풀이해도 GPU 자원이 늘지 않음 (동쪽)");
	checkEqual(streamingResult.countList[18], streamingResult.countList[16], "오가기를 되풀이해도 GPU 자원이 늘지 않음 (서쪽)");
	checkEqual(streamingResult.restoredState, "false true", "컨텍스트를 되찾은 뒤의 구역");
	checkEqual(streamingResult.disabledState, "true true", "나눠 읽기를 끈 뒤의 구역");
	check(streamingResult.isDocumentKept, "저장하는 문서는 그대로");
	checkEqual(streamingResult.errorCode, 0, "나눠 읽는 동안 GL 오류");
	checkEqual(streamingResult.brokenText, "1 false true", "읽지 못한 구역은 한 번만 알림");
	check(streamingResult.isRepaired, "파일을 고쳐 주면 다시 읽음");
	checkEqual(streamingResult.wrongCode, "streamingWithoutPrefab", "프리팹이 아닌 물체의 streaming");
	checkEqual(streamingResult.leftCounts, "", "나눠 읽는 도중 지운 씬이 남긴 GPU 자원");
	checkEqual(messageList.join(" | "), "", "콘솔에 찍힌 것");

	// 10. 나눠 읽기의 차례. (더한 물체의 부모 자리, 장면에 맞춘 카메라, 잊은 프리팹의 안쪽, 못 읽은 구역의 텍스처)
	const orderResult = await page.evaluate(async () => {
		const { vanilla, createData, createScene, encodeText, files, readCounts } = window.helpers;
		const { Vector3 } = vanilla;
		files["torn.scene3d.json"] = encodeText({
			kind: "scene3d", version: 1, colorSpace: "linear", materials: [{ name: "skin", type: "lit", baseColorTexture: "green.png" }],
			objects: [{ name: "floor", mesh: { type: "box" }, material: "skin" }, { name: "gone", model: "missing.glb" }],
		});
		const result = {};
		const scene = await createScene(createData([]));
		scene.setStreamingOrigins([Vector3.create(200, 0, 0)]);
		const [, west, east] = await scene.addObjectList([
			{ name: "group", position: [200, 0, 0] },
			{ name: "west", parent: "group", prefab: "west.scene3d.json", streaming: { loadDistance: 30 } }, { name: "east", prefab: "east.scene3d.json", streaming: { loadDistance: 30 } },
		]);
		result.addedState = `${west.isStreamedIn()} ${east.isStreamedIn()}`;
		const plain = await scene.addObject({ name: "plain", prefab: "west.scene3d.json", position: [500, 0, 0] });
		const reloadPromise = scene.reloadPrefab("west.scene3d.json");
		await Promise.all([reloadPromise, plain.setSettings({ streaming: { loadDistance: 10 } })]);
		scene.update(0.016);
		await scene.waitUntilStreamed();
		result.isEmptied = scene.findObject("plain/floor") === null;
		scene.draw();
		const readTextureCount = () => readCounts().match(/Texture\D*(\d+)/)?.[1];
		const consoleError = console.error;
		console.error = () => {};
		await scene.addObject({ name: "torn", prefab: "torn.scene3d.json", position: [0, 0, 300], streaming: { loadDistance: 10 } });
		const textureCount = readTextureCount();
		scene.setStreamingOrigins([Vector3.create(0, 0, 300), Vector3.create(200, 0, 0)]);
		scene.update(0.016);
		await scene.waitUntilStreamed();
		scene.draw();
		console.error = consoleError;
		result.tornTextureText = `${textureCount !== undefined} ${readTextureCount() === textureCount}`;
		scene.destroy();
		// 안쪽이 구역 상자보다 넓어 읽으면 카메라가 물러난다.
		const fitData = createData([{ name: "center", mesh: { type: "box" } }, { name: "west", prefab: "west.scene3d.json", scale: [4, 4, 4], streaming: { loadDistance: 12, unloadDistance: 13, size: [0.2, 0.2, 0.2] } }]);
		const fitScene = await createScene({ ...fitData, cameras: [{ name: "main", eyePosition: [0, 0, 10], targetPosition: [0, 0, 0], fit: {} }] });
		result.fitStates = "";
		for (let index = 0; index < 12; ++index) {
			fitScene.update(0.016);
			fitScene.draw();
			await window.helpers.wait(10);
			result.fitStates += fitScene.findObject("west").isStreamedIn() ? "1" : "0";
		}
		result.isFitStreamed = fitScene.isStreamed();
		fitScene.destroy();
		return result;
	});
	checkEqual(orderResult.addedState, "true false", "부모와 함께 더한 구역");
	check(orderResult.isEmptied, "다시 읽는 사이 나눠 읽기를 켠 먼 물체의 안쪽");
	checkEqual(orderResult.tornTextureText, "true true", "못 읽은 구역이 남긴 텍스처");
	checkEqual(orderResult.fitStates, "111111111111", "장면에 맞춘 카메라의 구역");
	check(orderResult.isFitStreamed, "장면에 맞춘 카메라에서도 나눠 읽기가 끝남");
	checkEqual(messageList.join(" | "), "", "콘솔에 찍힌 것");
}
finally {
	await browser.close();
	server.close();
}

finish("3D 씬의 자원 갈아 끼우기");
