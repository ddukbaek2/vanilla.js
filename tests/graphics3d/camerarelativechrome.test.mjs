//==============================================================================
// 카메라 상대 렌더링(ToonRenderer.setCameraRelativeRendering)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/camerarelativechrome.test.mjs)
// - 러스트 판 짝: tests/camera_relative.rs. (옮길 때 같은 장면과 같은 값을 본다)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 같은 장면(모형, 바깥선 껍데기, 화면 공간 바깥선, 인스턴스 묶음, 인스턴스 버퍼, 점광, 해 그림자, 점광 그림자)을
//   원점, 10^6, 10^7 에 두고 그린다. 켜면 셋의 화소가 바이트까지 같아야 하고, 끄고 행렬에 큰 자리를 그대로 두면 원점 장면과 달라진다.
// - 끄고 0.05 씩 옮긴 프레임은 32 비트 걸음(10^6 은 0.0625, 10^7 은 1)에 묶여 같은 그림이 되풀이된다. (떨림을 수로 본다)
// - 원점 장면에서 켠 것과 끈 것이 바이트까지 같은지 적는다. (기본 값을 가르는 근거)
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>camerarelative</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { ToonRenderer, ToonDrawQueue, ToonScreenOutline, MeshBuilder, createBoxGeometry, createOctahedronGeometry, ShadowMap, ShadowAtlas, ShadowUpdateMode, Matrix4, Vector3, Camera3D } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const createMesh = (renderer, geometry, color, hasOutline) => {
			const builder = new MeshBuilder();
			builder.addPart(geometry, Matrix4.createIdentity(), color, { hasOutline: hasOutline });
			return renderer.createMesh(builder.readArrays());
		};
		const pixels = new Uint8Array(160 * 120 * 4);
		// 장면 하나 그리기. (mode: "relative" 켜고 worldOffset, "plain" 끄고 행렬에 큰 자리, "offset" 끄고 worldOffset)
		// - 렌더러와 그리기 줄, 그림자 판은 장면마다 새로 지어 앞의 장면이 남긴 캐시가 섞이지 않게 한다.
		// - isGeneric 이면 눈, 보는 곳, 해, 상자 돌림을 2 진 소수가 아닌 값으로 둔다. (원점 둘레에서 켠 것과 끈 것을 견주는 데만)
		const renderScene = (baseDistance, mode, boxShift = 0, isGeneric = false) => {
			const renderer = new ToonRenderer(gl);
			renderer.setCameraRelativeRendering(mode === "relative");
			const isPlain = mode === "plain";
			const worldOffset = isPlain ? undefined : [baseDistance, 0, baseDistance];
			const local = isPlain ? baseDistance : 0;
			const translate = (x, y, z) => Matrix4.createTranslation(local + x, y, local + z);
			const groundMesh = createMesh(renderer, createBoxGeometry(12, 0.2, 12), "#a0a8b0", false);
			const boxMesh = createMesh(renderer, createBoxGeometry(1, 1, 1), "#e0a070", true);
			const rockMesh = createMesh(renderer, createOctahedronGeometry(0.25), "#90b0e0", true);
			const camera = new Camera3D();
			camera.setPerspective(0.9, 0.1, 60);
			camera.setAspectRatio(160 / 120);
			const eyeShift = isGeneric ? [-0.129, -0.087, -0.163] : [0, 0, 0];
			const targetShift = isGeneric ? [0.013, 0.017, -0.029] : [0, 0, 0];
			camera.lookAt(Vector3.create(baseDistance + 0.5 + eyeShift[0], 3 + eyeShift[1], baseDistance + 6 + eyeShift[2]), Vector3.create(baseDistance + targetShift[0], 0.5 + targetShift[1], baseDistance + targetShift[2]));
			renderer.setLight([0, -1, 0], [1, 0.95, 0.9], [0.35, 0.4, 0.5], [0.2, 0.18, 0.15]);
			renderer.setPointLights([{ position: [baseDistance + 1.5, 2, baseDistance + 1], color: [1, 0.8, 0.6], intensity: 3, range: 6, castsShadow: true }]);
			const shadowMap = new ShadowMap(gl, 1024);
			shadowMap.setUpdateMode(ShadowUpdateMode.everyFrame);
			shadowMap.updateLightMatrix(Vector3.create(baseDistance, 0, baseDistance), isGeneric ? Vector3.create(-0.4, -1, -0.3) : Vector3.create(0, -1, 0), 8, 0.5, 40.5);
			const shadowAtlas = new ShadowAtlas(gl, 1024, 256);
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			const screenOutline = new ToonScreenOutline(gl);
			const queue = new ToonDrawQueue();
			queue.setScreenOutline(screenOutline);
			const options = (extra) => Object.assign(worldOffset !== undefined ? { worldOffset: worldOffset } : {}, extra);
			queue.addMesh(groundMesh, translate(0, -0.1, 0), options({}));
			const boxMatrix = translate(-0.75 + boxShift, 0.5, 0);
			if (isGeneric) {
				boxMatrix.multiply(Matrix4.createRotationY(0.37));
			}
			queue.addMesh(boxMesh, boxMatrix, options({}));
			queue.addMesh(boxMesh, translate(1, 0.5, -1.25), options({}));
			queue.addMeshInstanced(rockMesh, [0, 1, 2].map((index) => ({ modelMatrix: translate(-1.5 + index * 0.75, 0.25, 1.5), tintColor: [1, 1, 1, 1] })), options({}));
			const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
			const data = new Float32Array(20 * 3);
			for (let index = 0; index < 3; ++index) {
				data.set(translate(1.5, 0.25, 0.25 + index * 0.75).getElements(), index * 20);
				data.set([0.8, 1, 0.8, 1], index * 20 + 16);
			}
			const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
			queue.addMeshInstanceBuffer(rockMesh, instanceBuffer, 3, options({}));
			queue.drawShadows(renderer, shadowMap);
			queue.drawLocalShadows(renderer, shadowAtlas);
			renderer.setShadow(shadowMap, 0.7);
			renderer.setLocalShadows(shadowAtlas, 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 160, 120);
			gl.clearColor(0.1, 0.1, 0.12, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			queue.draw(renderer, camera);
			gl.readPixels(0, 0, 160, 120, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const error = gl.getError();
			screenOutline.destroy();
			shadowMap.destroy();
			shadowAtlas.destroy();
			renderer.destroy();
			return { pixels: pixels.slice(), error: error };
		};
		const countDifferent = (first, second) => {
			let count = 0;
			for (let index = 0; index < first.length; index += 4) {
				count += first[index] !== second[index] || first[index + 1] !== second[index + 1] || first[index + 2] !== second[index + 2] ? 1 : 0;
			}
			return count;
		};
		const countLit = (values) => {
			let count = 0;
			for (let index = 0; index < values.length; index += 4) {
				count += values[index] + values[index + 1] + values[index + 2] > 90 ? 1 : 0;
			}
			return count;
		};
		const plainOrigin = renderScene(0, "plain");
		const offsetOrigin = renderScene(0, "offset");
		const relativeOrigin = renderScene(0, "relative");
		const relativeMillion = renderScene(1000000, "relative");
		const relativeTenMillion = renderScene(10000000, "relative");
		const plainMillion = renderScene(1000000, "plain");
		const plainTenMillion = renderScene(10000000, "plain");
		const genericPlain = renderScene(0, "plain", 0, true);
		const genericRelative = renderScene(0, "relative", 0, true);
		// 0.05 씩 옮긴 여덟 프레임의 서로 다른 그림 수. (켜면 여덟, 끄면 32 비트 걸음에 묶인다)
		const countDistinctSteps = (baseDistance, mode) => {
			const keyList = [];
			for (let step = 0; step < 8; ++step) {
				const frame = renderScene(baseDistance, mode, step * 0.05).pixels;
				let hash = 0;
				for (let index = 0; index < frame.length; ++index) {
					hash = (hash * 31 + frame[index]) >>> 0;
				}
				keyList.push(hash);
			}
			return new Set(keyList).size;
		};
		return {
			errors: [plainOrigin.error, offsetOrigin.error, relativeOrigin.error, relativeMillion.error, relativeTenMillion.error, plainMillion.error, plainTenMillion.error],
			litCount: countLit(relativeOrigin.pixels),
			offsetVsPlain: countDifferent(offsetOrigin.pixels, plainOrigin.pixels),
			relativeVsPlainAtOrigin: countDifferent(relativeOrigin.pixels, plainOrigin.pixels),
			genericRelativeVsPlain: countDifferent(genericRelative.pixels, genericPlain.pixels),
			relativeMillionVsOrigin: countDifferent(relativeMillion.pixels, relativeOrigin.pixels),
			relativeTenMillionVsOrigin: countDifferent(relativeTenMillion.pixels, relativeOrigin.pixels),
			plainMillionVsOrigin: countDifferent(plainMillion.pixels, plainOrigin.pixels),
			plainTenMillionVsOrigin: countDifferent(plainTenMillion.pixels, plainOrigin.pixels),
			relativeSteps: countDistinctSteps(1000000, "relative"),
			plainMillionSteps: countDistinctSteps(1000000, "plain"),
			plainTenMillionSteps: countDistinctSteps(10000000, "plain"),
			originSteps: countDistinctSteps(0, "plain"),
			clipControl: gl.getExtension("EXT_clip_control") !== null,
			floatDepth: gl.getParameter(gl.DEPTH_BITS),
		};
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

System.console.log(JSON.stringify(result));
check(result.errors.every((error) => error === 0), "GL 오류 없음");
check(result.litCount > 3000, "장면이 그려짐 (" + result.litCount + ")");
check(result.offsetVsPlain === 0, "끄고 worldOffset [0, 0, 0] 은 행렬만 준 것과 같음 (" + result.offsetVsPlain + ")");
check(result.relativeMillionVsOrigin === 0, "켜면 10^6 이 원점과 바이트까지 같음 (" + result.relativeMillionVsOrigin + ")");
check(result.relativeTenMillionVsOrigin === 0, "켜면 10^7 이 원점과 바이트까지 같음 (" + result.relativeTenMillionVsOrigin + ")");
check(result.plainMillionVsOrigin > 50, "끄면 10^6 이 원점과 다름 (" + result.plainMillionVsOrigin + ")");
check(result.plainTenMillionVsOrigin > 500, "끄면 10^7 이 원점과 크게 다름 (" + result.plainTenMillionVsOrigin + ")");
check(result.originSteps === 8 && result.relativeSteps === 8, "원점과 켠 10^6 은 0.05 걸음마다 그림이 바뀜 (" + result.originSteps + ", " + result.relativeSteps + ")");
check(result.plainMillionSteps < 8, "끈 10^6 은 32 비트 걸음에 묶임 (" + result.plainMillionSteps + ")");
check(result.plainTenMillionSteps <= 2, "끈 10^7 은 거의 움직이지 않음 (" + result.plainTenMillionSteps + ")");
check(result.genericRelativeVsPlain < 40, "원점 둘레에서 켠 것과 끈 것은 행렬 셈 차례로 갈리는 몇 화소만 다름 (" + result.genericRelativeVsPlain + ")");
System.console.log("원점 장면 켠 것과 끈 것의 다른 화소 수: " + result.relativeVsPlainAtOrigin + " (2 진 소수 장면), " + result.genericRelativeVsPlain + " (아닌 장면), EXT_clip_control: " + result.clipControl);
System.console.log("camerarelativechrome 통과 (" + checkCount + " 건 확인)");
