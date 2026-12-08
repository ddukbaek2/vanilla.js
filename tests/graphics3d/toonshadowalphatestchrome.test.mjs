//==============================================================================
// 알파 시험(alphaCutoff) 재질의 그림자 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonshadowalphatestchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 ToonRenderer 를 바로 써서, 판 하나(2 x 2, 높이 1)를 그림자 판에만 그리고 바닥(받기)만 화면에 그린다.
//   판의 바탕 텍스처는 u < 0.5 가 알파 0, 나머지가 알파 1 이다. (판의 u 는 x 를 따른다, 바닥 x < 0 쪽이 오려진다)
// - 해 그림자(ShadowMap, 해는 바로 위)와 점광 그림자(ShadowAtlas, 점광은 높이 3 의 판 위)를 같은 틀로 본다.
//   그림자 화소는 같은 바닥을 판 없이 그린 화면보다 RGB 합이 30 넘게 어두운 화소다. 화면은 160 x 120, 월드 1 이 40 화소다.
// - 1. alphaCutoff 0 (지금 그림자 깊이 프로그램 그대로) 이면 텍스처 알파와 상관없이 판 모양 그대로 네모난 그림자다. (해 80 x 80, 점광 120 x 120)
// - 2. alphaCutoff 0.5 면 그림자가 오린 모양을 따른다. 해: 화소 수가 1 의 절반 둘레, 왼쪽 끝이 판 가운데(x 0)다. 점광도 같다. (오린 쪽에 그림자 화소 0)
//   유니티 URP ShadowCaster 의 _ALPHATEST_ON 처럼 바탕 텍스처 알파 x 틴트 알파(alpha, tintColor, 인스턴스 틴트)를 alphaCutoff 로 버린다.
// - 3. 텍스처 없이 틴트 알파만: tintColor 알파 0.4 에 alphaCutoff 0.5 면 그림자가 없고, 0.6 이면 판 전체가 그림자다.
// - 4. alphaCutoff 0 그리기의 그림자 깊이 조각 셰이더에는 discard 가 없다. (ToonRenderer.readProgramSources 의 셋째, 비용과 화면 그대로)
// - 러스트 판(vanilla-engine) 짝 시험은 같은 장면, 같은 문턱으로 같은 화소 수를 기대한다. (값은 이 파일 끝의 찍은 줄)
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
		response.end("<!doctype html><title>toonshadowalphatest</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
		const { ToonRenderer, MeshBuilder, createBoxGeometry, ShadowMap, ShadowAtlas, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(gl);
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(8, 0.2, 8), Matrix4.createTranslation(0, -0.1, 0), "#c0c0c0", { hasOutline: false });
		const groundMesh = renderer.createMesh(groundBuilder.readArrays());
		// 위를 보는 판 하나. (u 는 x 를 따라 0 ~ 1)
		const plateBuilder = new MeshBuilder();
		plateBuilder.addPart({ positions: [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], indices: [0, 2, 1, 0, 3, 2], uvs: [0, 0, 1, 0, 1, 1, 0, 1] }, Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const plateMesh = renderer.createMesh(plateBuilder.readArrays());
		const cutTexture = renderer.createTexture({ width: 4, height: 1, data: new Uint8Array([255, 255, 255, 0, 255, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255, 255]) }, { isMipmapped: false });
		const plateMatrix = Matrix4.createTranslation(0, 1, 0);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 6, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const projectionMatrix = Matrix4.createOrthographic(-2, 2, -1.5, 1.5, 0.1, 20);
		const shadowMap = new ShadowMap(gl, 1024);
		const shadowAtlas = new ShadowAtlas(gl, 1024);
		const pixels = new Uint8Array(160 * 120 * 4);
		const groundOptions = { hasOutline: false };
		// 화면 그리기. (바닥만, 해 그림자나 점광 그림자를 받는다)
		const renderGround = () => {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, 160, 120);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(groundMesh, Matrix4.createIdentity(), groundOptions);
			renderer.endFrame();
			gl.readPixels(0, 0, 160, 120, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			return pixels.slice();
		};
		// 해 그림자 판 그리기. (plateOptions 가 null 이면 판 없이 비우기만)
		const drawSunShadow = (plateOptions) => {
			renderer.setLight([0, -1, 0], [1, 1, 1], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
			renderer.setPointLights([]);
			renderer.setLocalShadows(null, 1);
			shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(0, -1, 0), 3, 0.1, 20);
			renderer.beginShadowPass(shadowMap);
			if (plateOptions !== null) {
				renderer.drawMesh(plateMesh, plateMatrix, plateOptions);
			}
			renderer.endShadowPass();
			renderer.setShadow(shadowMap, 1);
		};
		// 점광 그림자 판 그리기. (해는 끄고 점광 하나)
		const drawPointShadow = (plateOptions) => {
			renderer.setShadow(null, 1);
			renderer.setLight([0, -1, 0], [0, 0, 0], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
			renderer.setPointLights([{ position: [0, 3, 0], color: [1, 1, 1], intensity: 1, range: 8, decay: 0, castsShadow: true }]);
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			renderer.beginShadowAtlasPass(shadowAtlas);
			for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
				renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
				if (plateOptions !== null) {
					renderer.drawMesh(plateMesh, plateMatrix, plateOptions);
				}
			}
			renderer.endShadowPass();
			renderer.setLocalShadows(shadowAtlas, 1);
		};
		// 그림자 화소 세기. (판 없이 그린 화면보다 RGB 합이 30 넘게 어두운 화소, 월드 x 범위도)
		const measure = (drawShadow, plateOptions) => {
			drawShadow(null);
			const plainPixels = renderGround();
			drawShadow(plateOptions);
			const shadowPixels = renderGround();
			let count = 0;
			let minimumX = 1000;
			let maximumX = -1000;
			for (let y = 0; y < 120; ++y) {
				for (let x = 0; x < 160; ++x) {
					const offset = (y * 160 + x) * 4;
					const plainSum = plainPixels[offset] + plainPixels[offset + 1] + plainPixels[offset + 2];
					const shadowSum = shadowPixels[offset] + shadowPixels[offset + 1] + shadowPixels[offset + 2];
					if (plainSum - shadowSum > 30) {
						count += 1;
						minimumX = Math.min(minimumX, x);
						maximumX = Math.max(maximumX, x);
					}
				}
			}
			return { count: count, minimumX: count > 0 ? (minimumX - 80) / 40 : null, maximumX: count > 0 ? (maximumX + 1 - 80) / 40 : null };
		};
		const sunFull = measure(drawSunShadow, { hasOutline: false, baseColorTexture: cutTexture });
		const sunCut = measure(drawSunShadow, { hasOutline: false, baseColorTexture: cutTexture, alphaCutoff: 0.5 });
		const sunTintLow = measure(drawSunShadow, { hasOutline: false, tintColor: [1, 1, 1, 0.4], alphaCutoff: 0.5 });
		const sunTintHigh = measure(drawSunShadow, { hasOutline: false, tintColor: [1, 1, 1, 0.6], alphaCutoff: 0.5 });
		const pointFull = measure(drawPointShadow, { hasOutline: false, baseColorTexture: cutTexture });
		const pointCut = measure(drawPointShadow, { hasOutline: false, baseColorTexture: cutTexture, alphaCutoff: 0.5 });
		const depthFragmentShader = ToonRenderer.readProgramSources()[2].fragmentShader;
		const error = gl.getError();
		shadowMap.destroy();
		shadowAtlas.destroy();
		renderer.destroy();
		return { sunFull, sunCut, sunTintLow, sunTintHigh, pointFull, pointCut, hasDepthDiscard: depthFragmentShader.includes("discard"), error };
	});
}
finally {
	await browser.close();
	server.close();
}
const { sunFull, sunCut, sunTintLow, sunTintHigh, pointFull, pointCut } = result;
checkEqual(result.error, 0, "GL 오류 없음");
// 1. alphaCutoff 0 은 판 모양 그대로. (해 2 x 2 = 80 x 80 화소, 점광은 높이 3 에서 판 높이 1 을 바닥에 1.5 배로 3 x 3 = 120 x 120 화소)
check(sunFull.count >= 6400 * 0.9 && sunFull.count <= 6400 * 1.1, "해 그림자: alphaCutoff 0 이면 판 전체가 그림자 (" + sunFull.count + " 화소, 기대 6400 둘레)");
checkEqual(sunFull.minimumX, -1, "해 그림자: alphaCutoff 0 이면 왼쪽 끝이 판 왼쪽 끝 x -1");
check(pointFull.count >= 14400 * 0.9 && pointFull.count <= 14400 * 1.1, "점광 그림자: alphaCutoff 0 이면 판 전체가 그림자 (" + pointFull.count + " 화소, 기대 14400 둘레)");
// 2. alphaCutoff 0.5 는 오린 모양. (왼쪽 절반이 빠지고 왼쪽 끝이 가운데)
check(sunCut.count >= sunFull.count * 0.45 && sunCut.count <= sunFull.count * 0.55, "해 그림자: alphaCutoff 0.5 면 오린 절반만 그림자 (" + sunCut.count + " / " + sunFull.count + " 화소)");
check(sunCut.minimumX !== null && Math.abs(sunCut.minimumX) <= 0.05, "해 그림자: 오린 그림자의 왼쪽 끝이 판 가운데 x 0 (" + sunCut.minimumX + ")");
checkEqual(sunCut.maximumX, sunFull.maximumX, "해 그림자: 오린 그림자의 오른쪽 끝은 판 그대로");
check(pointCut.count >= pointFull.count * 0.45 && pointCut.count <= pointFull.count * 0.55, "점광 그림자: alphaCutoff 0.5 면 오린 절반만 그림자 (" + pointCut.count + " / " + pointFull.count + " 화소)");
check(pointCut.minimumX !== null && Math.abs(pointCut.minimumX) <= 0.05, "점광 그림자: 오린 그림자의 왼쪽 끝이 x 0 (" + pointCut.minimumX + ")");
// 3. 틴트 알파만.
checkEqual(sunTintLow.count, 0, "해 그림자: 틴트 알파 0.4 < alphaCutoff 0.5 면 그림자 없음");
check(sunTintHigh.count >= sunFull.count * 0.98 && sunTintHigh.count <= sunFull.count * 1.02, "해 그림자: 틴트 알파 0.6 >= alphaCutoff 0.5 면 판 전체 (" + sunTintHigh.count + " / " + sunFull.count + ")");
// 4. 알파 시험 없는 그림자 깊이 프로그램은 그대로.
checkEqual(result.hasDepthDiscard, false, "alphaCutoff 0 의 그림자 깊이 조각 셰이더에 discard 없음");
console.log("toonshadowalphatestchrome 화소 수: sunFull " + sunFull.count + ", sunCut " + sunCut.count + " (x " + sunCut.minimumX + " ~ " + sunCut.maximumX + "), sunTintLow " + sunTintLow.count + ", sunTintHigh " + sunTintHigh.count + ", pointFull " + pointFull.count + ", pointCut " + pointCut.count + " (x " + pointCut.minimumX + " ~ " + pointCut.maximumX + ")");
finish("toonshadowalphatestchrome");
