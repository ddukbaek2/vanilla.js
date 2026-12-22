//==============================================================================
// 점광 그림자의 면 경계 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/pointshadowfaceedgechrome.test.mjs)
// - 점광 (0, 2.4, 0) 바로 위 0.1 을 판(2.4 x 2.4)으로 막고, 그 위 y 3.2 의 천장을 아래에서 직교로 올려다본다. (240 x 240, 월드 2.4 x 2.4)
//   천장은 다 그림자다. 위 면과 옆 면 넷이 만나는 네 줄(x, z 가 -0.8, 0.8)에서도 밝은 화소가 없어야 한다.
//   (예전에는 노멀로 밀기 전의 자리로 면을 고르고 민 자리로 읽어, 면 끝의 점이 판 밖으로 나가 그림자 없음이 되었다)
// - 판을 드리우지 않으면 천장이 밝은지도 본다. (아무것도 그리지 않은 화면끼리 견주지 않게)
// - 러스트 판(vanilla-engine) 짝 시험 tests/pointshadowfaceedge.rs 는 같은 값과 같은 장면을 기대한다.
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
		response.end("<!doctype html><title>pointshadowfaceedge</title><body><canvas id=\"canvas\" width=\"240\" height=\"240\"></canvas></body>");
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
		const { ToonRenderer, MeshBuilder, createBoxGeometry, ShadowAtlas, Matrix4, Vector3 } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const width = 240;
		const height = 240;
		const renderer = new ToonRenderer(gl);
		const ceilingBuilder = new MeshBuilder();
		ceilingBuilder.addPart(createBoxGeometry(6, 0.02, 6), Matrix4.createTranslation(0, 3.21, 0), "#c0c0c0", { hasOutline: false });
		const ceilingMesh = renderer.createMesh(ceilingBuilder.readArrays());
		const blockerBuilder = new MeshBuilder();
		blockerBuilder.addPart(createBoxGeometry(2.4, 0.01, 2.4), Matrix4.createTranslation(0, 2.5, 0), "#ffffff", { hasOutline: false });
		const blockerMesh = renderer.createMesh(blockerBuilder.readArrays());
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 0), Vector3.create(0, 1, 0), Vector3.create(0, 0, 1));
		const projectionMatrix = Matrix4.createOrthographic(-1.2, 1.2, -1.2, 1.2, 0.1, 10);
		const shadowAtlas = new ShadowAtlas(gl, 1024);
		const drawOptions = { hasOutline: false };
		renderer.setLight([0, -1, 0], [0, 0, 0], [0.15, 0.15, 0.15], [0.1, 0.1, 0.1]);
		renderer.setPointLights([{ position: [0, 2.4, 0], color: [1, 1, 1], intensity: 1, range: 8, decay: 0, castsShadow: true }]);
		const renderScene = (isBlockerDrawn) => {
			shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
			renderer.beginShadowAtlasPass(shadowAtlas);
			for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
				renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
				if (isBlockerDrawn) {
					renderer.drawMesh(blockerMesh, Matrix4.createIdentity(), drawOptions);
				}
			}
			renderer.endShadowPass();
			renderer.setLocalShadows(shadowAtlas, 1);
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			gl.viewport(0, 0, width, height);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(ceilingMesh, Matrix4.createIdentity(), drawOptions);
			renderer.endFrame();
			const pixels = new Uint8Array(width * height * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			const sumList = [];
			for (let index = 0; index < pixels.length; index += 4) {
				sumList.push(pixels[index] + pixels[index + 1] + pixels[index + 2]);
			}
			return sumList;
		};
		const plainSumList = renderScene(false);
		const shadowSumList = renderScene(true);
		const shadowCenterSum = shadowSumList[(height / 2) * width + width / 2];
		const litCount = plainSumList.filter((sum) => sum - shadowCenterSum > 60).length;
		const leakCount = shadowSumList.filter((sum) => sum - shadowCenterSum > 10).length;
		const error = gl.getError();
		shadowAtlas.destroy();
		renderer.destroy();
		return { pixelCount: width * height, litCount, leakCount, error };
	});
}
finally {
	await browser.close();
	server.close();
}
console.log("pointshadowfaceedgechrome 화소 수: 판 없이 밝은 " + result.litCount + ", 그림자 안에 새는 " + result.leakCount);
checkEqual(result.error, 0, "GL 오류 없음");
checkEqual(result.litCount, result.pixelCount, "판이 없으면 점광이 천장을 다 비춘다");
checkEqual(result.leakCount, 0, "판에 가린 천장의 면 경계에 빛이 새지 않는다");
finish("pointshadowfaceedgechrome");
