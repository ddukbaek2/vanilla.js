//==============================================================================
// 몸 셰이더의 버리기 문, 점광 고리, 반사광 변형 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonfeaturevariantchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 같은 장면을 렌더러 둘로 한 프레임씩 그려 화면을 바이트까지 견준다.
//   하나는 처음 보는 변형을 맡기고 모든 갈래를 켠 기본 몸으로 그리는 렌더러(setAsyncProgramBuild(true), 첫 프레임은 기본 몸), 하나는 그 자리에서 변형을 짓는 렌더러다.
//   변형은 셈을 빼는 것이라 화면이 같아야 한다.
// - 장면 셋: 점광 없고 하이라이트 0 인 빛 묶음(버리기 문, 점광 고리, 반사광을 모두 지운 몸), 점광 둘(스포트라이트 하나)과 하이라이트를 켠 빛 묶음(버리기 문만 지운 몸),
//   alphaCutoff 를 준 판과 불투명한 상자(판만 버리기 문을 가진 몸). 그릴 때 쓴 몸 프로그램의 소스로 갈래를 확인한다. (useProgram 과 그리기 호출을 가로챈다)
// - 그리기 차례: alphaCutoff 를 준 것을 먼저 담아도 몸은 순 불투명한 것을 다 그린 뒤에 그린다. (유니티 렌더 큐 AlphaTest 2450 이 Geometry 2000 다음)
// - 점광이 나타나는 프레임: 점광 없는 장면을 prewarmDrawQueue 로 미리 지은 뒤 점광을 켜고 그리면 linkProgram 이 0 번이고,
//   그 화면은 점광을 켠 장면을 처음부터 그린 렌더러의 화면과 바이트까지 같다. (미리 짓기가 지은 넓은 변형으로 그린다)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>toonfeaturevariant</title><body><canvas id=\"canvas\" width=\"128\" height=\"96\"></canvas></body>");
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
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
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
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonDrawQueue, MeshBuilder, createBoxGeometry, createSphereGeometry, ShadowMap, Matrix4, Vector3, Camera3D } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const width = canvas.width;
		const height = canvas.height;
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		// 프로그램마다 조각 셰이더 소스. (linkProgram 을 가로채 붙은 셰이더에서 읽는다)
		const fragmentSourceTable = new WeakMap();
		let linkCount = 0;
		const originalLinkProgram = gl.linkProgram.bind(gl);
		gl.linkProgram = (program) => {
			for (const shader of gl.getAttachedShaders(program)) {
				if (gl.getShaderParameter(shader, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER) {
					fragmentSourceTable.set(program, gl.getShaderSource(shader));
				}
			}
			linkCount += 1;
			return originalLinkProgram(program);
		};
		// 그리기마다 쓴 몸 프로그램의 소스. (몸 조각 셰이더만, readLighting 을 부르는 것)
		let currentProgram = null;
		let bodySourceList = [];
		const originalUseProgram = gl.useProgram.bind(gl);
		gl.useProgram = (program) => {
			currentProgram = program;
			return originalUseProgram(program);
		};
		const recordDraw = () => {
			const source = currentProgram !== null ? fragmentSourceTable.get(currentProgram) : undefined;
			if (source !== undefined && source.includes("ToonLighting lighting = readLighting(surface);")) {
				bodySourceList.push(source);
			}
		};
		for (const name of ["drawElements", "drawElementsInstanced", "drawArrays", "drawArraysInstanced"]) {
			const original = gl[name].bind(gl);
			gl[name] = (...argumentList) => {
				recordDraw();
				return original(...argumentList);
			};
		}
		const cutData = new Uint8Array(8 * 8 * 4);
		for (let index = 0; index < 64; ++index) {
			const isOpen = (Math.floor(index / 8) + index) % 2 === 0;
			cutData.set([240, 200, 120, isOpen ? 0 : 255], index * 4);
		}
		const camera = new Camera3D();
		camera.setPerspective(0.9, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(0, 2.4, 5), Vector3.create(0, 0.3, 0), Vector3.create(0, 1, 0));
		const pointLightList = [
			{ position: [-1.2, 1.4, 1.2], color: [1, 0.6, 0.3], intensity: 2.5, range: 5 },
			{ position: [1.2, 2.4, 0.8], color: [0.4, 0.7, 1], intensity: 3, range: 6, decay: 2, direction: [-0.3, -1, -0.2], innerConeAngle: 0.3, outerConeAngle: 0.6 },
		];
		// 점광이 나타나는 시험의 빛. (스포트라이트가 없어 좁은 변형은 스포트라이트 갈래를 지운다)
		const roundLightList = [
			{ position: [-1.2, 1.4, 1.2], color: [1, 0.6, 0.3], intensity: 2.5, range: 5 },
			{ position: [1.4, 1.6, 0.6], color: [0.4, 0.7, 1], intensity: 2, range: 4 },
		];
		const floorMatrix = Matrix4.createTranslation(0, -0.05, 0);
		floorMatrix.multiply(Matrix4.createScale(6, 0.1, 5));
		// 장면 하나 그리기. (렌더러를 새로 짓고 한 프레임 그린 화면과 그 프레임의 몸 소스를 돌려준다)
		const drawScene = async (sceneName, isAsync, isPrewarmedBeforeLights) => {
			const renderer = new ToonRenderer(gl);
			renderer.setAsyncProgramBuild(isAsync);
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c0a080", { hasOutline: false });
			const boxMesh = renderer.createMesh(builder.readArrays());
			const sphereBuilder = new MeshBuilder();
			sphereBuilder.addPart(createSphereGeometry(0.6, 20, 14), Matrix4.createIdentity(), "#8090c0", { hasOutline: false });
			const sphereMesh = renderer.createMesh(sphereBuilder.readArrays());
			const cardBuilder = new MeshBuilder();
			cardBuilder.addPart(createBoxGeometry(1.8, 1.4, 0.02), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
			const cardMesh = renderer.createMesh(cardBuilder.readArrays());
			const cutTexture = renderer.createTexture({ width: 8, height: 8, data: cutData }, { isMipmapped: false });
			const queue = new ToonDrawQueue();
			if (sceneName === "alphaTest") {
				// 판을 먼저 담는다. (그리기는 상자 뒤에 해야 한다)
				queue.addMesh(cardMesh, Matrix4.createTranslation(0, 0.5, 1.2), { baseColorTexture: cutTexture, alphaCutoff: 0.5 });
			}
			queue.addMesh(boxMesh, Matrix4.createTranslation(-0.9, 0.5, 0), {});
			queue.addMesh(sphereMesh, Matrix4.createTranslation(0.9, 0.6, 0), {});
			queue.addMesh(boxMesh, floorMatrix, {});
			if (sceneName === "lit") {
				renderer.setSpecular(0.5, 32, 0);
				renderer.setPointLights(pointLightList);
			}
			if (sceneName === "round") {
				renderer.setSpecular(0.5, 32, 0);
				renderer.setPointLights(roundLightList);
			}
			if (isPrewarmedBeforeLights) {
				renderer.setSpecular(0.5, 32, 0);
				const prewarm = renderer.prewarmDrawQueue(queue);
				await prewarm.wait();
				renderer.setPointLights(roundLightList);
			}
			const shadowMap = new ShadowMap(gl, 256);
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(-0.4, -1, -0.3), 4, 0.1, 20);
			const linkCountBefore = linkCount;
			bodySourceList = [];
			queue.drawShadows(renderer, shadowMap);
			renderer.setShadow(shadowMap, 0.7);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, camera);
			const drawLinkCount = linkCount - linkCountBefore;
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const sourceList = bodySourceList;
			bodySourceList = [];
			shadowMap.destroy();
			renderer.destroy();
			return { pixels: pixels, sourceList: sourceList, drawLinkCount: drawLinkCount };
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; ++index) {
				if (first[index] !== second[index]) {
					count += 1;
				}
			}
			return count;
		};
		const countDrawn = (pixels) => {
			let count = 0;
			for (let index = 0; index < pixels.length; index += 4) {
				if (pixels[index] !== 26 || pixels[index + 1] !== 26 || pixels[index + 2] !== 31) {
					count += 1;
				}
			}
			return count;
		};
		const has = (source, name) => source.includes("#define " + name + "\n");
		const sceneResultTable = {};
		for (const sceneName of ["plain", "lit", "alphaTest"]) {
			const base = await drawScene(sceneName, true, false);
			const variant = await drawScene(sceneName, false, false);
			sceneResultTable[sceneName] = {
				different: countDifferent(base.pixels, variant.pixels),
				drawn: countDrawn(variant.pixels),
				baseVariantCount: base.sourceList.filter((source) => source.includes("#define TOON_NO_")).length,
				baseDrawCount: base.sourceList.length,
				noAlphaTest: variant.sourceList.map((source) => has(source, "TOON_NO_ALPHA_TEST") ? 1 : 0).join(""),
				noPointLights: variant.sourceList.map((source) => has(source, "TOON_NO_POINT_LIGHTS") ? 1 : 0).join(""),
				noSpecular: variant.sourceList.map((source) => has(source, "TOON_NO_SPECULAR") ? 1 : 0).join(""),
			};
		}
		// 점광이 나타나는 프레임. (점광 없이 미리 지은 렌더러와 점광을 켜고 처음부터 그린 렌더러)
		const appeared = await drawScene("plain", false, true);
		const fresh = await drawScene("round", false, false);
		return {
			sceneResultTable: sceneResultTable,
			appearLinkCount: appeared.drawLinkCount,
			appearDifferent: countDifferent(appeared.pixels, fresh.pixels),
			appearNoPointSpot: appeared.sourceList.map((source) => has(source, "TOON_NO_POINT_SPOT") ? 1 : 0).join(""),
			freshNoPointSpot: fresh.sourceList.map((source) => has(source, "TOON_NO_POINT_SPOT") ? 1 : 0).join(""),
			freshNoPointRange: fresh.sourceList.map((source) => has(source, "TOON_NO_POINT_RANGE") ? 1 : 0).join(""),
			isParallelCompile: gl.getExtension("KHR_parallel_shader_compile") !== null,
			error: gl.getError(),
		};
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(result.error, 0, "GL 오류 없음");
// 병렬 컴파일 확장이 없는 크롬(GPU 가 없는 기계의 소프트웨어 렌더러)에서는 엔진이 맡기지 않고 그 자리에서 변형을 지어 첫 프레임부터 변형으로 그린다.
if (!result.isParallelCompile) {
	console.log("건너뜀: 이 크롬은 KHR_parallel_shader_compile 을 주지 않아 맡기는 렌더러의 첫 프레임은 보지 않음 (소프트웨어 렌더러)");
}
for (const [sceneName, sceneResult] of Object.entries(result.sceneResultTable)) {
	console.log("  " + sceneName + ": 다른 바이트 " + sceneResult.different + ", 그린 화소 " + sceneResult.drawn + ", 몸 그리기 " + sceneResult.baseDrawCount + " (버리기 문 지움 " + sceneResult.noAlphaTest + ", 점광 고리 지움 " + sceneResult.noPointLights + ", 반사광 지움 " + sceneResult.noSpecular + ")");
	if (result.isParallelCompile) {
		checkEqual(sceneResult.baseVariantCount, 0, sceneName + ": 맡기는 렌더러의 첫 프레임은 모든 갈래를 켠 기본 몸으로 그린다");
	}
	check(sceneResult.drawn > 2000, sceneName + ": 무엇인가 그렸다 (" + sceneResult.drawn + ")");
	checkEqual(sceneResult.different, 0, sceneName + ": 변형으로 그린 화면이 기본 몸으로 그린 화면과 바이트까지 같다");
}
// 상자와 바닥은 같은 모형이라 자동 인스턴싱으로 한 번에 그린다. (몸 그리기 둘, 판이 있으면 셋)
check(/^1{2,}$/.test(result.sceneResultTable.plain.noAlphaTest), "점광 없는 장면: 몸 모두 버리기 문을 지운 변형 (" + result.sceneResultTable.plain.noAlphaTest + ")");
check(/^1{2,}$/.test(result.sceneResultTable.plain.noPointLights), "점광 없는 장면: 몸 모두 점광 고리를 지운 변형 (" + result.sceneResultTable.plain.noPointLights + ")");
check(/^1{2,}$/.test(result.sceneResultTable.plain.noSpecular), "하이라이트 0 인 장면: 몸 모두 반사광을 지운 변형 (" + result.sceneResultTable.plain.noSpecular + ")");
check(/^1{2,}$/.test(result.sceneResultTable.lit.noAlphaTest), "점광 장면: 몸 모두 버리기 문을 지운 변형 (" + result.sceneResultTable.lit.noAlphaTest + ")");
check(/^0{2,}$/.test(result.sceneResultTable.lit.noPointLights), "점광 장면: 점광 고리는 그대로 (" + result.sceneResultTable.lit.noPointLights + ")");
check(/^0{2,}$/.test(result.sceneResultTable.lit.noSpecular), "하이라이트를 켠 장면: 반사광은 그대로 (" + result.sceneResultTable.lit.noSpecular + ")");
check(/^1{2,}0$/.test(result.sceneResultTable.alphaTest.noAlphaTest), "알파 시험 장면: 먼저 담은 판(alphaCutoff)을 순 불투명한 것 뒤에 그리고 그것만 버리기 문을 가진다 (" + result.sceneResultTable.alphaTest.noAlphaTest + ")");
checkEqual(result.appearLinkCount, 0, "점광 없이 미리 지은 뒤 점광이 나타난 프레임에 linkProgram 0 번");
check(/^0{2,}$/.test(result.appearNoPointSpot), "점광이 나타난 프레임은 미리 지은 넓은 변형(점광 세 갈래를 모두 켠 것)으로 그린다 (" + result.appearNoPointSpot + ")");
check(/^1{2,}\/0{2,}$/.test(result.freshNoPointSpot + "/" + result.freshNoPointRange), "처음부터 그린 렌더러는 스포트라이트 갈래만 지운 좁은 변형 (" + result.freshNoPointSpot + "/" + result.freshNoPointRange + ")");
checkEqual(result.appearDifferent, 0, "점광이 나타난 프레임의 화면이 처음부터 그린 화면과 바이트까지 같다");
finish("toonfeaturevariantchrome");
