//==============================================================================
// LodGroup 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/lodgroupchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 본다. 러스트 판 짝: src/graphics3d/lodgroup.rs 의 GL 시험.
//   1. 카메라를 밀고 당기며(거리 1.5, 3, 8, 40, 8, 3, 1.5) 고른 단계, 켜진 노드, 툰 렌더러의 그린 수와 드로 콜 수를 본다.
//      끔(거리 40)은 아무것도 그리지 않고, 단계마다 그 단계의 모형 하나만 그린다.
//   2. 같은 카메라에서 강제 단계 0, 1, 2 는 서로 다른 모형을 그린다. (화면이 다르다)
//   3. LodGroup 으로 고른 단계 0 의 화면은 LodGroup 없이 같은 모형을 그린 화면과 바이트까지 같다.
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
		const { LodGroup, ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, createBoxGeometry, Camera3D, Matrix4, Vector3, WorldNode } = await import("/import.js");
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
		for (const mesh of meshList) {
			renderer.deleteMesh(mesh);
		}
		renderer.destroy();
		return { dollyList: dollyList, forcedList: forcedList, lodDrawn: lodDrawn, directDrawn: directDrawn, size: size0, error: gl.getError() };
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
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("LodGroup 크롬 시험 통과 (" + checkCount + " 개 확인)");
