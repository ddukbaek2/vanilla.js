//==============================================================================
// 모프 타깃 장면의 프로그램 미리 짓기 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonmorphprewarmchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 모프 타깃이 있는 모형을 몸, 껍데기 바깥선, 그림자, 깊이 먼저 그리는 비치는 몸, 껍데기와 그림자만(몸 없이), 화면 공간 바깥선으로 그리는 그리기 줄을 짓는다.
// - 가중치가 0 인 채로 담은 장면을 미리 짓고, 장면 중간에 가중치를 0 → 1 → 0.5 → 0 으로 바꾸며 프레임마다 프로그램 짓기(compileShader) 수를 센다. (이슈 2 의 꼴)
//   미리 짓기 뒤에는 모든 프레임이 0 번이다. 미리 짓기 없이는 모프가 켜지는 프레임에 짓는다. 화면 바이트는 두 갈래가 같다.
// - KHR_parallel_shader_compile 이 있는 컨텍스트(맡기고 프레임마다 묻는 길)와, 확장을 숨긴 컨텍스트(호출 안에서 짓는 길) 둘 다 본다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
// - 깃허브 액션의 리눅스와 윈도우 크롬(SwiftShader)에는 그 확장이 없다. 기계의 사정이라 확장이 없으면 병렬 컴파일 길의 확인만 건너뛰고 줄을 찍는다.
//   확장이 없는 기계는 VANILLA_TEST_HIDE_PARALLEL_COMPILE=1 로 흉내 낸다. (모든 컨텍스트에서 getExtension 이 그 이름에 null)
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>morphprewarm</title><body><canvas id=\"parallelCanvas\" width=\"240\" height=\"200\"></canvas><canvas id=\"serialCanvas\" width=\"240\" height=\"200\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let result = null;
const errorMessageList = [];
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		if (message.type() === "error") {
			errorMessageList.push(message.text());
		}
	});
	page.on("pageerror", (error) => {
		errorMessageList.push("pageerror: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (isAllHidden) => {
		const { ToonRenderer, ToonDrawQueue, ToonScreenOutline, ToonOutlineWidthUnit, MeshBuilder, createSphereGeometry, createBoxGeometry, ShadowMap, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		// 캔버스 하나에 컨텍스트 하나. (serial 은 병렬 컴파일 확장을 숨겨 미리 짓기가 호출 안에서 짓는 길을 탄다)
		const createContext = (canvasId, isParallelHidden) => {
			const gl = document.getElementById(canvasId).getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
			if (isParallelHidden || isAllHidden) {
				const getExtension = gl.getExtension.bind(gl);
				gl.getExtension = (name) => name === "KHR_parallel_shader_compile" ? null : getExtension(name);
			}
			const counts = { compile: 0, link: 0 };
			const compileShader = gl.compileShader.bind(gl);
			const linkProgram = gl.linkProgram.bind(gl);
			gl.compileShader = (shader) => {
				counts.compile += 1;
				compileShader(shader);
			};
			gl.linkProgram = (program) => {
				counts.link += 1;
				linkProgram(program);
			};
			return { gl, counts };
		};
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 1.6, 3.2), Vector3.create(0, 0.45, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.75, 240 / 200, 0.1, 30);
		const identity = Matrix4.createIdentity();
		const sunDirection = [-0.3, -1, -0.5];
		// 장면 하나. (렌더러, 그리기 줄, 화면 공간 바깥선, 그림자 판, 가중치 배열)
		const createScene = (context) => {
			const gl = context.gl;
			const renderer = new ToonRenderer(gl);
			renderer.setAsyncProgramBuild(false); // 장면 중간 짓기를 그 프레임에 세게. (기본 몸으로 그리지 않는다)
			renderer.setSunDirection(sunDirection);
			const screenOutline = new ToonScreenOutline(gl);
			screenOutline.setWidth(2, ToonOutlineWidthUnit.pixel);
			const shadowMap = new ShadowMap(gl, 256);
			const sphere = createSphereGeometry(0.3, 24, 14);
			const builder = new MeshBuilder();
			const firstVertex = builder.getVertexCount();
			const firstOutlineVertex = builder.getOutlineVertexCount();
			builder.addPart(sphere, identity, "#f0d0b0", { outlineWidth: 0.03 });
			const vertexCount = builder.getVertexCount() - firstVertex;
			const outlineCount = builder.getOutlineVertexCount() - firstOutlineVertex;
			const positionDeltas = new Float32Array(vertexCount * 3);
			for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
				positionDeltas[vertexIndex * 3 + 1] = 0.2;
			}
			const outlineDeltas = new Float32Array(outlineCount * 3);
			for (let vertexIndex = 0; vertexIndex < outlineCount; ++vertexIndex) {
				outlineDeltas[vertexIndex * 3 + 1] = 0.2;
			}
			builder.addMorphTargets(firstVertex, [{ name: "lift", positionDeltas: positionDeltas, normalDeltas: null }], identity);
			builder.addOutlineMorphTargets(firstOutlineVertex, [{ name: "lift", positionDeltas: outlineDeltas }], identity);
			const morphMesh = renderer.createMesh(builder.readArrays());
			const floorBuilder = new MeshBuilder();
			floorBuilder.addPart(createBoxGeometry(4, 0.1, 4), Matrix4.createTranslation(0, -0.05, 0), "#a8b8a0", { hasOutline: false });
			const floorMesh = renderer.createMesh(floorBuilder.readArrays());
			const pebbleBuilder = new MeshBuilder();
			pebbleBuilder.addPart(createSphereGeometry(0.12, 12, 8), identity, "#b0a090", { hasOutline: false });
			const pebbleMesh = renderer.createMesh(pebbleBuilder.readArrays());
			const weights = new Float32Array([0]);
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(screenOutline);
			queue.addMesh(floorMesh, identity, { hasScreenOutline: false });
			// 모프 없는 같은 모형 둘. (선의 판에서 한 묶음, 한 모형뿐인 바닥 묶음 뒤라 묶음 자리에 빈 칸이 생긴다, 지우기가 그것을 건너뛴다)
			queue.addMesh(pebbleMesh, Matrix4.createTranslation(-1.2, 0.12, 0.8));
			queue.addMesh(pebbleMesh, Matrix4.createTranslation(1.2, 0.12, 0.8));
			queue.addMesh(morphMesh, Matrix4.createTranslation(-0.7, 0.4, 0), { morphWeights: weights }); // 몸, 껍데기, 그림자, 선의 판.
			queue.addMesh(morphMesh, Matrix4.createTranslation(0.7, 0.4, -0.4), { morphWeights: weights, isBodyDrawn: false }); // 껍데기와 그림자만.
			queue.addMesh(morphMesh, Matrix4.createTranslation(0, 0.4, 0.5), { morphWeights: weights, alpha: 0.6, isDepthPrepassed: true, castsShadow: false }); // 깊이 먼저 그리는 비치는 몸.
			const camera = new Camera3D();
			camera.setMatrices(viewMatrix, projectionMatrix);
			return { context, renderer, screenOutline, shadowMap, queue, camera, weights, morphMesh, floorMesh, pebbleMesh };
		};
		const drawFrame = (scene) => {
			const gl = scene.context.gl;
			const counts = scene.context.counts;
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 240, 200);
			gl.clearColor(0.85, 0.88, 0.92, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			counts.compile = 0;
			counts.link = 0;
			scene.shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(sunDirection[0], sunDirection[1], sunDirection[2]), 2.5, 0.5, 20);
			scene.queue.drawShadows(scene.renderer, scene.shadowMap);
			scene.renderer.setShadow(scene.shadowMap, 0.8);
			scene.queue.draw(scene.renderer, scene.camera);
			const built = { compile: counts.compile, link: counts.link };
			const pixels = new Uint8Array(240 * 200 * 4);
			gl.readPixels(0, 0, 240, 200, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			let hash = 2166136261;
			for (let index = 0; index < pixels.length; ++index) {
				hash = Math.imul(hash ^ pixels[index], 16777619) >>> 0;
			}
			return { built, hash, error: gl.getError() };
		};
		const weightSteps = [0, 1, 0.5, 0];
		const runSteps = (scene) => {
			const frameList = [];
			for (const weight of weightSteps) {
				scene.weights[0] = weight;
				frameList.push(drawFrame(scene));
			}
			return frameList;
		};
		const destroyScene = (scene) => {
			scene.renderer.deleteMesh(scene.morphMesh);
			scene.renderer.deleteMesh(scene.floorMesh);
			scene.renderer.deleteMesh(scene.pebbleMesh);
			scene.screenOutline.destroy();
		};
		const resultTable = {};
		for (const [canvasId, isParallelHidden] of [["parallelCanvas", false], ["serialCanvas", true]]) {
			const context = createContext(canvasId, isParallelHidden);
			const isParallel = context.gl.getExtension("KHR_parallel_shader_compile") !== null;
			// 1. 미리 짓기 없이. (첫 프레임과 모프가 켜지는 프레임에 짓는다)
			const plainScene = createScene(context);
			const plainFrameList = runSteps(plainScene);
			// 2. 가중치 0 인 채로 미리 짓고 그린다. (모든 프레임 짓기 0)
			const warmedScene = createScene(context);
			context.counts.compile = 0;
			context.counts.link = 0;
			const prewarm = warmedScene.renderer.prewarmDrawQueue(warmedScene.queue);
			await prewarm.wait();
			const prewarmBuilt = { compile: context.counts.compile, link: context.counts.link };
			const warmedFrameList = runSteps(warmedScene);
			destroyScene(plainScene);
			destroyScene(warmedScene);
			resultTable[canvasId] = { isParallel, plainFrameList, warmedFrameList, prewarmBuilt, isReady: prewarm.isReady() };
		}
		return resultTable;
	}, process.env.VANILLA_TEST_HIDE_PARALLEL_COMPILE === "1");
}
finally {
	await browser.close();
	server.close();
}

const builtList = (frameList) => frameList.map((frame) => frame.built.compile);
for (const [canvasId, entry] of Object.entries(result)) {
	const label = canvasId === "parallelCanvas" ? "병렬 컴파일 길" : "호출 안에서 짓는 길";
	console.log("  " + label + " (확장 " + entry.isParallel + "): 가중치 [0, 1, 0.5, 0] 프레임별 짓기(컴파일) 수 미리 짓기 없이 " + JSON.stringify(builtList(entry.plainFrameList)) + ", 미리 짓기 뒤 " + JSON.stringify(builtList(entry.warmedFrameList)) + ", 미리 짓기가 지은 것 " + JSON.stringify(entry.prewarmBuilt));
	if (canvasId === "parallelCanvas" && !entry.isParallel) {
		console.log("[건너뜀] 병렬 컴파일 확장이 없어 이 길은 보지 않음");
		continue;
	}
	check(entry.isParallel === (canvasId === "parallelCanvas"), label + ": 확장 있음과 숨김이 맞음");
	check(entry.isReady === true, label + ": 미리 짓기가 끝남");
	check(entry.prewarmBuilt.compile > 0 && entry.prewarmBuilt.link > 0, label + ": 미리 짓기가 프로그램을 지음");
	check(builtList(entry.plainFrameList)[1] > 0, label + ": 미리 짓기 없이는 모프가 켜지는 프레임에 짓는다 (" + JSON.stringify(builtList(entry.plainFrameList)) + ")");
	check(builtList(entry.warmedFrameList).every((count) => count === 0) && entry.warmedFrameList.every((frame) => frame.built.link === 0), label + ": 미리 짓기 뒤 장면 중간 짓기 0 번 (" + JSON.stringify(builtList(entry.warmedFrameList)) + ")");
	const hashList = (frameList) => frameList.map((frame) => frame.hash).join(",");
	check(hashList(entry.warmedFrameList) === hashList(entry.plainFrameList), label + ": 미리 지은 화면이 미리 짓기 없는 화면과 바이트까지 같음");
	check(entry.plainFrameList[1].hash !== entry.plainFrameList[0].hash && entry.plainFrameList[3].hash === entry.plainFrameList[0].hash, label + ": 가중치 1 은 화면이 바뀌고 0 으로 돌리면 처음과 같음");
	check(entry.plainFrameList.concat(entry.warmedFrameList).every((frame) => frame.error === 0), label + ": GL 오류 없음");
}
const scriptErrorList = errorMessageList.filter((message) => message.startsWith("pageerror") || message.includes("ToonRenderer") || message.includes("ToonScreenOutline"));
check(scriptErrorList.length === 0, "스크립트 오류 없음: " + scriptErrorList.join(" | "));
console.log("모프 장면 프로그램 미리 짓기 크롬 시험 통과 (" + checkCount + " 검사)");
