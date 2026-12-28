//==============================================================================
// LodGroup 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/lodgroupchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 본다. 러스트 판 짝: src/graphics3d/lodgroup.rs 의 GL 시험.
//   1. 카메라를 밀고 당기며(거리 1.5, 3, 8, 40, 8, 3, 1.5) 고른 단계, 켜진 노드, 툰 렌더러의 그린 수와 드로 콜 수를 본다.
//      끔(거리 40)은 아무것도 그리지 않고, 단계마다 그 단계의 모형 하나만 그린다.
//   2. 같은 카메라에서 강제 단계 0, 1, 2 는 서로 다른 모형을 그린다. (화면이 다르다)
//   3. LodGroup 으로 고른 단계 0 의 화면은 LodGroup 없이 같은 모형을 그린 화면과 바이트까지 같다.
//   4. LOD 교차 페이드 디더: 화면을 다 덮는 상자를 lodFade f 와 -f 로 따로 그리면 두 화소 묶음이 겹치지도 비지도 않고(f 0.3, 0.5, 0.8),
//      남는 화소가 4x4 바이어 문턱 (번호 + 0.5) / 16 그대로다. (러스트 판과 같은 셈이라 두 엔진의 화소가 같다) lodFade 1 은 주지 않은 것과 같은 화면, 0 은 아무것도 남기지 않는다.
//      해 그림자: 상자의 그림자가 바닥에 남긴 화소 수는 lodFade 0.5 면 1 의 것보다 적고 0 보다 많다. (그림자 깊이도 디더로 지운다)
//   5. 밉맵이 있는 알파 시험 그림(줄무늬)을 멀리서 lodFade f 와 -f 로 그린 것을 겹치면 주지 않은 것과 같은 화소다. (디더가 텍스처를 읽기 전에 버리면 먼 밉이 읽혀 화소가 빠진다)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

const SIZE = 96;
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(`<!doctype html><title>lodgroup</title><body><canvas id="mainCanvas" width="${SIZE}" height="${SIZE}"></canvas></body>`);
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let result = null;
try {
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (size) => {
		const System = globalThis;
		const { LodGroup, UnlitMaterial, createCrossPlaneArrays, ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3, WorldNode, ShadowMap, ShadowUpdateMode } = await import("/import.js");
		const gl = document.getElementById("mainCanvas").getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(gl);
		const createMesh = (geometry, color) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), color);
			return renderer.createMesh(builder.readArrays());
		};
		const meshList = [createMesh(createSphereGeometry(1, 32, 24), "#e0a070"), createMesh(createSphereGeometry(1, 10, 6), "#e0a070"), createMesh(createBoxGeometry(1.6, 1.6, 1.6), "#e0a070")];
		const nodeList = [new WorldNode(), new WorldNode(), new WorldNode()];
		const modelMatrix = Matrix4.createIdentity();
		const lodGroup = new LodGroup();
		lodGroup.setLevels([{ screenRelativeHeight: 0.5, nodes: [nodeList[0]] }, { screenRelativeHeight: 0.2, nodes: [nodeList[1]] }, { screenRelativeHeight: 0.05, nodes: [nodeList[2]] }]);
		lodGroup.setBoundsFromMesh(meshList[0], modelMatrix);
		const camera = new Camera3D();
		camera.setPerspective(Math.PI / 2, 0.1, 100);
		const queue = new ToonDrawQueue();
		const readHash = () => {
			const pixels = new Uint8Array(size * size * 4);
			gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			let hash = 2166136261;
			for (let index = 0; index < pixels.length; ++index) {
				hash = Math.imul(hash ^ pixels[index], 16777619);
			}
			return (hash >>> 0).toString(16);
		};
		const drawMeshes = (selectedMeshList) => {
			gl.clearColor(0.1, 0.1, 0.1, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.clear();
			for (const mesh of selectedMeshList) {
				queue.addMesh(mesh, modelMatrix);
			}
			queue.draw(renderer, camera);
			const statistics = renderer.getFrameStatistics();
			return { drawCallCount: statistics.drawCallCount, drawnObjectCount: statistics.drawnObjectCount, hash: readHash() };
		};
		const drawLevel = () => {
			const level = lodGroup.update(camera);
			const drawn = drawMeshes(level < meshList.length ? [meshList[level]] : []);
			drawn.level = level;
			drawn.visibleNodes = nodeList.map((node) => (node.isVisible() ? 1 : 0)).join("");
			drawn.screenRelativeHeight = lodGroup.getScreenRelativeHeight();
			return drawn;
		};
		const moveCamera = (distance) => {
			camera.lookAt(Vector3.create(0, 0, distance), Vector3.create(0, 0, 0), Vector3.up());
		};

		// 1. 밀고 당기기.
		const dollyList = [];
		for (const distance of [1.5, 3, 8, 40, 8, 3, 1.5]) {
			moveCamera(distance);
			dollyList.push(drawLevel());
		}

		// 2. 같은 카메라의 강제 단계.
		moveCamera(3);
		const forcedList = [];
		for (const levelIndex of [0, 1, 2, 3]) {
			lodGroup.forceLevel(levelIndex);
			forcedList.push(drawLevel());
		}
		lodGroup.forceLevel(-1);

		// 3. LodGroup 없이 같은 모형을 그린 화면.
		moveCamera(1.5);
		const lodDrawn = drawLevel();
		const directDrawn = drawMeshes([meshList[0]]);
		const size0 = lodGroup.getSize();

		// 4. LOD 교차 페이드 디더.
		const wallMesh = createMesh(createBoxGeometry(40, 40, 1), "#e0a070");
		const readCover = (options) => {
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.clear();
			queue.addMesh(wallMesh, modelMatrix, options);
			queue.draw(renderer, camera);
			const pixels = new Uint8Array(size * size * 4);
			gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const cover = new Uint8Array(size * size);
			for (let index = 0; index < cover.length; ++index) {
				cover[index] = pixels[index * 4] !== 0 || pixels[index * 4 + 1] !== 0 || pixels[index * 4 + 2] !== 0 ? 1 : 0;
			}
			return { cover: cover, hash: readHash() };
		};
		const readBayerThreshold = (x, y) => {
			const crossed = (x ^ y) & 3;
			const ditherIndex = ((crossed & 1) << 3) | ((y & 1) << 2) | (crossed & 2) | ((y >> 1) & 1);
			return (ditherIndex + 0.5) / 16;
		};
		moveCamera(3);
		const fullCover = readCover({});
		const oneCover = readCover({ lodFade: 1 });
		const zeroCover = readCover({ lodFade: 0 });
		const ditherList = [];
		for (const fade of [0.3, 0.5, 0.8]) {
			const fadeIn = readCover({ lodFade: fade });
			const fadeOut = readCover({ lodFade: -fade });
			let fullCount = 0;
			let inCount = 0;
			let overlapCount = 0;
			let holeCount = 0;
			let patternMissCount = 0;
			for (let y = 0; y < size; ++y) {
				for (let x = 0; x < size; ++x) {
					const index = y * size + x;
					fullCount += fullCover.cover[index];
					inCount += fadeIn.cover[index];
					overlapCount += fadeIn.cover[index] & fadeOut.cover[index];
					holeCount += fullCover.cover[index] & (1 - (fadeIn.cover[index] | fadeOut.cover[index]));
					const isKept = readBayerThreshold(x, y) < fade ? 1 : 0;
					patternMissCount += fadeIn.cover[index] !== (fullCover.cover[index] & isKept) ? 1 : 0;
				}
			}
			ditherList.push({ fade: fade, fullCount: fullCount, inCount: inCount, overlapCount: overlapCount, holeCount: holeCount, patternMissCount: patternMissCount });
		}

		// 5. 밉맵이 있는 알파 시험 그림.
		const stripePixels = new Uint8Array(128 * 128 * 4);
		for (let index = 0; index < 128 * 128; ++index) {
			stripePixels.set([200, 200, 200, index % 8 < 3 ? 255 : 0], index * 4);
		}
		const stripeMaterial = new UnlitMaterial({ baseColorTexture: renderer.createTexture({ width: 128, height: 128, data: stripePixels }) });
		stripeMaterial.setAlphaCutoff(0.5);
		const stripeMesh = renderer.createMesh(createCrossPlaneArrays({ width: 6, height: 7 }));
		const readStripeCover = (options) => {
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.clear();
			queue.addMesh(stripeMesh, modelMatrix, { material: stripeMaterial, ...options });
			queue.draw(renderer, camera);
			const pixels = new Uint8Array(size * size * 4);
			gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return System.Array.from({ length: size * size }, (_, index) => pixels[index * 4] !== 0 ? 1 : 0);
		};
		camera.lookAt(Vector3.create(0, 0.7, 5), Vector3.create(0, 0.7, 0), Vector3.up());
		const stripeCover = readStripeCover({});
		const stripeList = [0.3, 0.5, 0.8].map((fade) => {
			const fadeIn = readStripeCover({ lodFade: fade });
			const fadeOut = readStripeCover({ lodFade: -fade });
			return { fade: fade, fullCount: stripeCover.reduce((sum, value) => sum + value, 0), missCount: stripeCover.filter((value, index) => value !== (fadeIn[index] | fadeOut[index])).length };
		});

		// 해 그림자. (해가 비스듬히 비추는 바닥 위 상자, 그림자 드리우기를 끈 같은 그리기와 다른 화소 = 그림자)
		const groundMesh = createMesh(createBoxGeometry(12, 0.2, 12), "#d0d0d0");
		const casterMesh = createMesh(createBoxGeometry(1, 1, 1), "#e0a070");
		const shadowMap = new ShadowMap(gl, 512);
		shadowMap.setUpdateMode(ShadowUpdateMode.everyFrame);
		shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-1, -1, 0), 8, 0.5, 40.5);
		renderer.setSunDirection([-1, -1, 0]);
		const shadowCamera = new Camera3D();
		shadowCamera.setPerspective(Math.PI / 2, 0.1, 100);
		shadowCamera.lookAt(Vector3.create(0, 8, 0.01), Vector3.create(0, 0, 0), Vector3.up());
		const readShadowPixels = (lodFade, castsShadow) => {
			queue.clear();
			queue.addMesh(groundMesh, Matrix4.createTranslation(0, -0.1, 0), {});
			queue.addMesh(casterMesh, Matrix4.createTranslation(0, 2, 0), { lodFade: lodFade, castsShadow: castsShadow });
			queue.drawShadows(renderer, shadowMap);
			renderer.setShadow(shadowMap, 0.8);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, size, size);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, shadowCamera);
			const pixels = new Uint8Array(size * size * 4);
			gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels;
		};
		const countShadow = (lodFade) => {
			const shadowed = readShadowPixels(lodFade, true);
			const unshadowed = readShadowPixels(lodFade, false);
			let count = 0;
			for (let index = 0; index < shadowed.length; index += 4) {
				count += shadowed[index] !== unshadowed[index] || shadowed[index + 1] !== unshadowed[index + 1] || shadowed[index + 2] !== unshadowed[index + 2] ? 1 : 0;
			}
			return count;
		};
		const shadowCountList = [1, 0.5, 0].map((lodFade) => countShadow(lodFade));
		shadowMap.destroy();
		for (const mesh of meshList.concat([wallMesh, groundMesh, casterMesh])) {
			renderer.deleteMesh(mesh);
		}
		renderer.destroy();
		const fadeHashList = [fullCover.hash, oneCover.hash];
		return { dollyList: dollyList, forcedList: forcedList, lodDrawn: lodDrawn, directDrawn: directDrawn, size: size0, ditherList: ditherList, stripeList: stripeList, fadeHashList: fadeHashList, zeroCount: zeroCover.cover.reduce((sum, value) => sum + value, 0), shadowCountList: shadowCountList, error: gl.getError() };
	}, SIZE);
	check(pageErrorList.length === 0, "페이지 오류 없음 (" + pageErrorList.join(", ") + ")");
}
finally {
	await browser.close();
	server.close();
}

const { dollyList, forcedList, lodDrawn, directDrawn } = result;
check(result.size > 0.99 && result.size < 1.01, "모형 경계로 기준 크기 (" + result.size + ")");
check(dollyList.map((drawn) => drawn.level).join(",") === "0,1,2,3,2,1,0", "밀고 당기며 고른 단계 (" + dollyList.map((drawn) => drawn.level).join(",") + ")");
check(dollyList.map((drawn) => drawn.visibleNodes).join(",") === "100,010,001,000,001,010,100", "켜진 노드 (" + dollyList.map((drawn) => drawn.visibleNodes).join(",") + ")");
for (const drawn of dollyList) {
	if (drawn.level === 3) {
		check(drawn.drawnObjectCount === 0 && drawn.drawCallCount === 0, "끔은 그리지 않음 (그린 수 " + drawn.drawnObjectCount + ", 드로 콜 " + drawn.drawCallCount + ")");
	}
	else {
		check(drawn.drawnObjectCount === 1 && drawn.drawCallCount > 0, "단계 " + drawn.level + " 는 모형 하나 (그린 수 " + drawn.drawnObjectCount + ", 드로 콜 " + drawn.drawCallCount + ")");
	}
}
check(dollyList[0].hash === dollyList[6].hash && dollyList[1].hash === dollyList[5].hash, "같은 거리의 같은 단계는 같은 화면");
const forcedHashList = forcedList.slice(0, 3).map((drawn) => drawn.hash);
check(new System.Set(forcedHashList).size === 3, "같은 카메라의 강제 단계 0, 1, 2 는 서로 다른 모형 (" + forcedHashList.join(",") + ")");
check(forcedList.map((drawn) => drawn.level).join(",") === "0,1,2,3" && forcedList[3].drawnObjectCount === 0, "강제 단계와 강제 끔");
check(forcedList[1].hash === dollyList[1].hash, "강제 단계 1 은 카메라로 고른 단계 1 과 같은 화면");
check(lodDrawn.level === 0 && lodDrawn.hash === directDrawn.hash, "LodGroup 으로 고른 화면은 LodGroup 없이 그린 화면과 바이트까지 같음");
for (const dither of result.ditherList) {
	const label = "lodFade " + dither.fade + " 와 " + (-dither.fade);
	check(dither.fullCount === SIZE * SIZE, label + ": 상자가 화면을 다 덮음 (" + dither.fullCount + ")");
	check(dither.overlapCount === 0 && dither.holeCount === 0, label + ": 겹치지도 비지도 않음 (겹침 " + dither.overlapCount + ", 빔 " + dither.holeCount + ")");
	check(dither.patternMissCount === 0, label + ": 남는 화소가 바이어 문턱 그대로 (다른 화소 " + dither.patternMissCount + ")");
	const keptCellCount = [...Array(16).keys()].filter((ditherIndex) => (ditherIndex + 0.5) / 16 < dither.fade).length;
	check(dither.inCount === SIZE * SIZE * keptCellCount / 16, label + ": 남는 몫 " + keptCellCount + "/16 (" + dither.inCount + ")");
}
for (const stripe of result.stripeList) {
	check(stripe.fullCount > 100 && stripe.missCount === 0, "알파 시험 그림의 lodFade " + stripe.fade + ": 빠지는 화소 없음 (빠짐 " + stripe.missCount + ", 모두 " + stripe.fullCount + ")");
}
check(result.fadeHashList[0] === result.fadeHashList[1], "lodFade 1 은 주지 않은 것과 같은 화면");
check(result.zeroCount === 0, "lodFade 0 은 아무것도 남기지 않음 (" + result.zeroCount + ")");
const [fullShadowCount, halfShadowCount, zeroShadowCount] = result.shadowCountList;
check(fullShadowCount > 0 && halfShadowCount > 0 && halfShadowCount < fullShadowCount && zeroShadowCount === 0, "그림자도 디더로 줄어듦 (lodFade 1, 0.5, 0 의 그림자 화소 " + result.shadowCountList.join(", ") + ")");
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("LodGroup 크롬 시험 통과 (" + checkCount + " 개 확인, 그림자 화소 " + result.shadowCountList.join(", ") + ")");
