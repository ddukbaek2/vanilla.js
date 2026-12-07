//==============================================================================
// 점광 그림자의 가까운 면과 먼 면 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/pointshadowrangechrome.test.mjs)
// - 가까운 면(shadowNear)의 하한은 0.001 과 빛이 닿는 거리(range, 0 이면 30) x 0.01 가운데 작은 쪽이다. (유니티 빛의 그림자 Near Plane 이 0.1 과 Range 의 1% 가운데 작은 쪽으로 묶이는 꼴)
//   shadowNear 를 주지 않으면 0.05 와 range x 0.05 가운데 작은 쪽이다. (range 1 넘는 보통 장면은 예전 그대로 0.05)
//   먼 면은 range 와 가까운 면 + range x 0.01 가운데 큰 쪽이다. (가까운 면이 range 에 닿아도 판이 남는다, range 0.06 넘는 보통 장면은 예전 그대로 range)
// - 1. 보통 장면의 값은 예전 그대로: range 8, 3.5, 1, 0(끝없음 30) 의 기본 가까운 면 0.05, 먼 면 range, shadowNear 0.2 와 0.0001(하한 0.001).
//   ToonLightSet.setPointLights 가 담는 shadowNear 도 같다. (ShadowAtlas.updateLights 가 다시 셈해도 같은 값)
// - 2. range 0.0025 빛: 기본 가까운 면 0.000125, 먼 면 0.0025, shadowNear 0.00001 은 하한 0.000025.
// - 3. range 0.0025 빛에서 0.0005 둘레의 작은 상자(0.0002)가 바닥에 그림자를 드리운다. (예전에는 가까운 면 0.05 가 빛 둘레를 다 잘라 그림자 화소 0)
//   그림자 화소는 상자 없이 그린 화면보다 RGB 합이 30 넘게 어두운 화소다. 화면 160 x 120 에 월드 0.004 x 0.003 을 직교로 내려다본다.
// - 러스트 판(vanilla-engine) 짝 시험은 같은 값과 같은 장면을 기대한다. (그림자 화소 수는 이 파일 끝의 찍은 줄)
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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

//==============================================================================
// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>pointshadowrange</title><body><canvas id=\"canvas\" width=\"160\" height=\"120\"></canvas></body>");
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
		const { ToonRenderer, ToonLightSet, MeshBuilder, createBoxGeometry, ShadowAtlas, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		// 1, 2. 가까운 면과 먼 면. (빛 묶음이 담는 값과 아틀라스가 셈한 값)
		const lightCaseList = [
			{ range: 8 },
			{ range: 3.5 },
			{ range: 1 },
			{ range: 0 },
			{ range: 8, shadowNear: 0.2 },
			{ range: 8, shadowNear: 0.0001 },
			{ range: 0.0025 },
			{ range: 0.0025, shadowNear: 0.00001 },
		];
		const rangeList = [];
		const rangeAtlas = new ShadowAtlas(gl, 512);
		for (const lightCase of lightCaseList) {
			const pointLight = { position: [0, 1, 0], castsShadow: true, range: lightCase.range };
			if (lightCase.shadowNear !== undefined) {
				pointLight.shadowNear = lightCase.shadowNear;
			}
			const lightSet = new ToonLightSet();
			lightSet.setPointLights([pointLight]);
			rangeAtlas.updateLights([pointLight]);
			const rawLight = rangeAtlas.getLights()[0];
			rangeAtlas.updateLights(lightSet.getPointLights());
			const storedLight = rangeAtlas.getLights()[0];
			rangeList.push({ storedNear: lightSet.getPointLights()[0].shadowNear, rawNear: rawLight.near, rawFar: rawLight.far, near: storedLight.near, far: storedLight.far });
		}
		rangeAtlas.destroy();
		// 3. 아주 작은 빛의 그림자.
		const renderer = new ToonRenderer(gl);
		const groundBuilder = new MeshBuilder();
		groundBuilder.addPart(createBoxGeometry(0.01, 0.0002, 0.01), Matrix4.createTranslation(0, -0.0001, 0), "#c0c0c0", { hasOutline: false });
		const groundMesh = renderer.createMesh(groundBuilder.readArrays());
		const casterBuilder = new MeshBuilder();
		casterBuilder.addPart(createBoxGeometry(0.0002, 0.0002, 0.0002), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const casterMesh = renderer.createMesh(casterBuilder.readArrays());
		const casterMatrix = Matrix4.createTranslation(0, 0.0015, 0);
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0.01, 0), Vector3.create(0, 0, 0), Vector3.create(0, 0, -1));
		const projectionMatrix = Matrix4.createOrthographic(-0.002, 0.002, -0.0015, 0.0015, 0.001, 1);
		const shadowAtlas = new ShadowAtlas(gl, 1024);
		const pixels = new Uint8Array(160 * 120 * 4);
		const groundOptions = { hasOutline: false };
		const casterOptions = { hasOutline: false };
		renderer.setLight([0, -1, 0], [0, 0, 0], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
		renderer.setPointLights([{ position: [0, 0.002, 0], color: [1, 1, 1], intensity: 1, range: 0.0025, decay: 0, castsShadow: true }]);
		const renderScene = (isCasterDrawn) => {
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			renderer.beginShadowAtlasPass(shadowAtlas);
			for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
				renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
				if (isCasterDrawn) {
					renderer.drawMesh(casterMesh, casterMatrix, casterOptions);
				}
			}
			renderer.endShadowPass();
			renderer.setLocalShadows(shadowAtlas, 1);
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
		const plainPixels = renderScene(false);
		const shadowPixels = renderScene(true);
		let shadowCount = 0;
		let centerSum = 0;
		let litCount = 0;
		for (let index = 0; index < plainPixels.length; index += 4) {
			const plainSum = plainPixels[index] + plainPixels[index + 1] + plainPixels[index + 2];
			const shadowSum = shadowPixels[index] + shadowPixels[index + 1] + shadowPixels[index + 2];
			shadowCount += plainSum - shadowSum > 30 ? 1 : 0;
			litCount += plainSum > 200 ? 1 : 0;
		}
		const centerOffset = (60 * 160 + 80) * 4;
		centerSum = shadowPixels[centerOffset] + shadowPixels[centerOffset + 1] + shadowPixels[centerOffset + 2];
		const plainCenterSum = plainPixels[centerOffset] + plainPixels[centerOffset + 1] + plainPixels[centerOffset + 2];
		const error = gl.getError();
		shadowAtlas.destroy();
		renderer.destroy();
		return { rangeList, shadowCount, litCount, centerSum, plainCenterSum, error };
	});
}
finally {
	await browser.close();
	server.close();
}
checkEqual(result.error, 0, "GL 오류 없음");
const expectedList = [
	{ near: 0.05, far: 8 },
	{ near: 0.05, far: 3.5 },
	{ near: 0.05, far: 1 },
	{ near: 0.05, far: 30 },
	{ near: 0.2, far: 8 },
	{ near: 0.001, far: 8 },
	{ near: 0.000125, far: 0.0025 },
	{ near: 0.000025, far: 0.0025 },
];
for (let caseIndex = 0; caseIndex < expectedList.length; ++caseIndex) {
	const actual = result.rangeList[caseIndex];
	const expected = expectedList[caseIndex];
	// 보통 장면 넷과 shadowNear 둘은 예전 셈과 비트까지 같아야 한다. (화면이 화소 하나도 바뀌지 않게)
	const isExact = caseIndex < 6;
	for (const [name, value] of [["storedNear", actual.storedNear], ["rawNear", actual.rawNear], ["near", actual.near]]) {
		if (isExact) {
			checkEqual(value, expected.near, "빛 " + caseIndex + " 가까운 면 " + name);
		}
		else {
			checkNear(value, expected.near, 1e-12, "빛 " + caseIndex + " 가까운 면 " + name);
		}
	}
	for (const [name, value] of [["rawFar", actual.rawFar], ["far", actual.far]]) {
		if (isExact) {
			checkEqual(value, expected.far, "빛 " + caseIndex + " 먼 면 " + name);
		}
		else {
			checkNear(value, expected.far, 1e-12, "빛 " + caseIndex + " 먼 면 " + name);
		}
	}
}
check(result.litCount > 1000, "작은 점광이 바닥을 비춘다 (밝은 화소 " + result.litCount + ")");
check(result.shadowCount > 400, "range 0.0025 빛 둘레 0.0005 의 상자가 그림자를 드리운다 (그림자 화소 " + result.shadowCount + ")");
check(result.plainCenterSum - result.centerSum > 30, "상자 바로 아래 바닥 가운데가 그림자 (" + result.plainCenterSum + " → " + result.centerSum + ")");
console.log("pointshadowrangechrome 화소 수: shadow " + result.shadowCount + ", lit " + result.litCount + ", center " + result.plainCenterSum + " → " + result.centerSum);
finish("pointshadowrangechrome");
