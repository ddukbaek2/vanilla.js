//==============================================================================
// 툰 프레임 시각의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonframetimechrome.test.mjs)
// - ToonRenderer.setFrameTime(초, 기본 0)이 프레임 블록 ToonFrame 의 frameTime 으로 셰이더에 닿는지 머티리얼 조각이 그 값을 색으로 내어 본다.
// - ToonDrawQueue 의 그리기는 엔진 시각(TimeManager.getTime)을 렌더러에 넘긴다. 엔진이 없으면 렌더러 값 그대로다.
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
		response.end("<!doctype html><title>frametime</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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
	await page.setViewport({ width: 320, height: 200, deviceScaleFactor: 1 });
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, Scene, Vector2, ToonRenderer, ToonMaterial, ToonDrawQueue, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } = await import("/import.js");
		const width = 32;
		const height = 32;
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
		const renderer = new ToonRenderer(gl);
		const builder = new MeshBuilder();
		builder.addPart(createBoxGeometry(4, 4, 0.2), Matrix4.createIdentity(), "#ffffff", { hasOutline: false });
		const mesh = renderer.createMesh(builder.readArrays());
		// 빛을 받지 않는 몸에 fract(frameTime) 을 회색으로 낸다.
		const material = new ToonMaterial({ name: "frameTimeProbe", surfaceChunk: "void applySurface(inout ToonSurface surface) { surface.isUnlit = true; surface.baseColor = vec3(fract(frameTime)); }" });
		const viewMatrix = Matrix4.createLookAt(Vector3.create(0, 0, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const projectionMatrix = Matrix4.createPerspective(0.8, 1, 0.1, 10);
		const readCenter = () => {
			const pixel = new Uint8Array(4);
			gl.readPixels(width >> 1, height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
			return pixel[0];
		};
		const drawWithRenderer = () => {
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
			renderer.beginFrameWithMatrices(viewMatrix, projectionMatrix);
			renderer.drawMesh(mesh, Matrix4.createIdentity(), { material: material, receivesShadow: false });
			renderer.endFrame();
			return readCenter();
		};
		const defaultTime = renderer.getFrameTime();
		const atZero = drawWithRenderer();
		renderer.setFrameTime(12.25);
		const atQuarter = drawWithRenderer();
		renderer.setFrameTime(7.75);
		const atThreeQuarter = drawWithRenderer();
		renderer.setFrameTime(3.5);
		const atHalf = drawWithRenderer();
		renderer.setFrameTime(Number.NaN);
		const notNumber = renderer.getFrameTime();
		// 엔진이 없으면 그리기 줄은 렌더러 값을 그대로 둔다.
		const queue = new ToonDrawQueue();
		queue.addMesh(mesh, Matrix4.createIdentity(), { material: material, receivesShadow: false });
		renderer.setFrameTime(3.5);
		gl.clearColor(0, 0, 0, 1);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		const queueWithoutEngine = { time: renderer.getFrameTime(), center: readCenter() };
		// 엔진이 있으면 그리기 줄이 엔진 시각을 넘긴다.
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.canvasId = "gameCanvas";
		engineConfiguration.referenceResolutionSize = Vector2.create(320, 200);
		engineConfiguration.defaultFontUrl = "";
		engineConfiguration.useDevTools = false;
		const engine = new Engine(engineConfiguration);
		engine.run(new Scene());
		await new Promise((resolve) => setTimeout(resolve, 300));
		queue.drawWithMatrices(renderer, viewMatrix, projectionMatrix);
		const engineTime = engine.getTimeManager().getTime();
		const queueWithEngine = { time: renderer.getFrameTime(), engineTime: engineTime };
		return { defaultTime, atZero, atQuarter, atThreeQuarter, atHalf, notNumber, queueWithoutEngine, queueWithEngine, error: gl.getError() };
	});
}
finally {
	await browser.close();
	server.close();
}
console.log("  frameTime 0, 12.25, 7.75 의 가운데 화소 " + result.atZero + ", " + result.atQuarter + ", " + result.atThreeQuarter + ", 그리기 줄(엔진 없음) " + JSON.stringify(result.queueWithoutEngine) + ", 엔진 있음 " + JSON.stringify(result.queueWithEngine));
check(result.defaultTime === 0 && result.atZero === 0, "기본 프레임 시각 0");
check(result.atQuarter > result.atZero && result.atHalf > result.atQuarter && result.atThreeQuarter > result.atHalf, "frameTime 이 셰이더에 닿음 (fract 0, 0.25, 0.5, 0.75 차례로 밝아짐: " + result.atZero + ", " + result.atQuarter + ", " + result.atHalf + ", " + result.atThreeQuarter + ")");
check(result.notNumber === 0, "수가 아니면 0");
check(result.queueWithoutEngine.time === 3.5 && result.queueWithoutEngine.center === result.atHalf, "엔진이 없으면 그리기 줄이 렌더러 값을 그대로 씀");
check(result.queueWithEngine.engineTime > 0 && Math.abs(result.queueWithEngine.time - result.queueWithEngine.engineTime) < 1e-9, "엔진이 있으면 그리기 줄이 엔진 시각을 넘김");
check(result.error === 0, "GL 오류 없음 (" + result.error + ")");
console.log("툰 프레임 시각 크롬 시험 통과 (" + checkCount + " 검사)");
