//==============================================================================
// WebGL 컨텍스트를 잃었다 되살린 뒤 GL 자원을 스스로 쥔 것들의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/contextlosteffectschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 ScreenEffect, HeatHazeEffect, ToonView3D(렌더 배율 0.5, 스스로 지은 렌더러)를 그리다가 WEBGL_lose_context 로 잃게 하고 되살린다.
// - 잃기 앞의 화면과 되살린 뒤의 화면이 바이트까지 같고, 화면이 한 가지 색이 아니고(효과와 3D 가 실제로 그려짐), 콘솔 오류와 GL 오류가 없다.
// - 잃을 때 지우지 않고 버린 렌더러가 있어도, 되살린 뒤 새 렌더러를 지울 때 GL 오류가 없다.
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
		response.end("<!doctype html><title>contextlosteffects</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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
try {
	for (const sceneName of ["screenEffect", "heatHaze", "toonView"]) {
		const errorMessageList = []; // 콘솔 오류와 페이지 예외.
		const page = await browser.newPage();
		await page.setViewport({ width: 320, height: 200, deviceScaleFactor: 1 });
		page.on("console", (message) => {
			if (message.type() === "error") {
				errorMessageList.push(message.text());
			}
		});
		page.on("pageerror", (error) => {
			errorMessageList.push("pageerror: " + error.message);
		});
		await gotoPage(page, "http://127.0.0.1:" + port + "/");
		const result = await page.evaluate(async (sceneName) => {
			const { Engine, EngineConfiguration, Scene, Vector2, Rect, WorldNode, ScreenEffect, ScreenEffectType, HeatHazeEffect, ToonView3D, ToonRenderer, ToonDrawQueue, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } = await import("/import.js");
			const sleepFrames = (frameCount) => new Promise((resolve) => {
				let remaining = frameCount;
				const step = () => {
					if (--remaining <= 0) {
						resolve();
					}
					else {
						requestAnimationFrame(step);
					}
				};
				requestAnimationFrame(step);
			});
			let captureResolver = null; // 다음 프레임의 화면을 받을 함수.
			class MainScene extends Scene {
				initialize(engine) {
					super.initialize(engine);
					this.screenEffect = null;
					const node = new WorldNode();
					node.setLocalPosition(Vector2.create(160, 100));
					node.setContentSize(Vector2.create(200, 160));
					if (sceneName === "screenEffect") {
						// 반쪽 판까지 쓰는 것(bloom)과 한 번에 끝나는 것(invert)을 같이 켠다.
						this.screenEffect = new ScreenEffect();
						this.screenEffect.setEnabled(ScreenEffectType.bloom, true);
						this.screenEffect.setEnabled(ScreenEffectType.invert, true);
						return;
					}
					this.getRoot().addChild(node);
					if (sceneName === "heatHaze") {
						const heatHazeEffect = node.addComponent(HeatHazeEffect);
						heatHazeEffect.setAmplitude(6);
						heatHazeEffect.setSpeed(0);
						return;
					}
					const view = node.addComponent(ToonView3D);
					view.setRenderScale(0.5);
					view.getCamera().setPerspective(0.8, 0.1, 100);
					view.getCamera().lookAt(Vector3.create(0, 1.5, 3), Vector3.create(0, 0.5, 0), Vector3.create(0, 1, 0));
					const builder = new MeshBuilder();
					builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.5, 0), "#f0b080");
					const arrays = builder.readArrays();
					const queue = new ToonDrawQueue();
					// 메시는 게임이 지은 것이라 게임이 다시 짓는다. (렌더러가 바뀐 것으로 안다)
					let mesh = null;
					let meshRenderer = null;
					view.setDrawCallback((renderer, camera) => {
						if (meshRenderer !== renderer) {
							mesh = renderer.createMesh(arrays);
							meshRenderer = renderer;
						}
						queue.clear();
						queue.addMesh(mesh, Matrix4.createIdentity());
						queue.draw(renderer, camera);
					});
				}
				preDraw(graphic) {
					super.preDraw(graphic);
					if (this.screenEffect !== null) {
						this.screenEffect.begin(graphic);
					}
					graphic.setFillColor("#2040a0");
					graphic.drawRect(Rect.create(0, 0, 320, 200));
					graphic.setFillColor("#ffe080");
					graphic.drawRect(Rect.create(90, 60, 60, 80));
					graphic.setFillColor("#c02030");
					graphic.drawRect(Rect.create(170, 40, 50, 50));
				}
				postDraw(graphic) {
					super.postDraw(graphic);
					if (this.screenEffect !== null) {
						this.screenEffect.end(graphic);
					}
					if (captureResolver !== null) {
						graphic.flushBatch();
						const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
						const pixels = new Uint8Array(320 * 200 * 4);
						webGL2RenderingContext.readPixels(0, 0, 320, 200, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
						const resolve = captureResolver;
						captureResolver = null;
						resolve(pixels);
					}
				}
			}
			const engineConfiguration = new EngineConfiguration();
			engineConfiguration.canvasId = "gameCanvas";
			engineConfiguration.referenceResolutionSize = Vector2.create(320, 200);
			engineConfiguration.defaultFontUrl = "";
			engineConfiguration.useDevTools = false;
			const engine = new Engine(engineConfiguration);
			engine.run(new MainScene());
			const capture = () => new Promise((resolve) => {
				captureResolver = resolve;
			});
			await sleepFrames(10);
			const webGL2RenderingContext = engine.getGraphic().getWebGL2RenderingContext();
			const canvas = engine.getCanvas();
			const waitEvent = (eventName) => new Promise((resolve) => {
				canvas.addEventListener(eventName, resolve, { once: true });
			});
			const extension = webGL2RenderingContext.getExtension("WEBGL_lose_context");
			const beforePixels = await capture();
			// 지우지 않고 버리는 렌더러. (되살린 뒤 새 렌더러를 지울 때 이것의 뼈 행렬 버퍼를 묶지 않는지 아래에서 본다)
			const abandonedRenderer = sceneName === "screenEffect" ? new ToonRenderer(webGL2RenderingContext) : null;
			const differentCountList = [];
			// 두 번 잃는다. (한 번 새로 지은 뒤에도 다시 짓는지)
			for (let round = 0; round < 2; ++round) {
				const lostPromise = waitEvent("webglcontextlost");
				extension.loseContext();
				await lostPromise;
				await sleepFrames(3);
				const restoredPromise = waitEvent("webglcontextrestored");
				extension.restoreContext();
				await restoredPromise;
				await sleepFrames(5);
				const afterPixels = await capture();
				let differentCount = 0;
				for (let index = 0; index < beforePixels.length; index += 4) {
					if (beforePixels[index] !== afterPixels[index] || beforePixels[index + 1] !== afterPixels[index + 1] || beforePixels[index + 2] !== afterPixels[index + 2]) {
						differentCount++;
					}
				}
				differentCountList.push(differentCount);
			}
			if (abandonedRenderer !== null) {
				new ToonRenderer(webGL2RenderingContext).destroy();
			}
			const colorSet = new Set();
			for (let index = 0; index < beforePixels.length; index += 4) {
				colorSet.add(beforePixels[index] << 16 | beforePixels[index + 1] << 8 | beforePixels[index + 2]);
			}
			return { differentCountList, colorCount: colorSet.size, graphicError: webGL2RenderingContext.getError() };
		}, sceneName);
		await page.close();
		const otherErrorList = errorMessageList.filter((message) => !message.includes("WebGL2 context lost") && !message.includes("Failed to load resource"));
		console.log("  " + sceneName + ": 되살린 뒤 다른 화소 " + result.differentCountList.join(", ") + ", 색의 수 " + result.colorCount + ", 예외 " + otherErrorList.length + ", GL 오류 " + result.graphicError);
		for (const message of otherErrorList.slice(0, 3)) {
			console.log("  예외: " + message.split("\n")[0]);
		}
		check(result.colorCount >= 3, sceneName + " 의 화면에 그린 것이 있음 (색 " + result.colorCount + ")");
		check(result.differentCountList.every((differentCount) => differentCount === 0), sceneName + " 의 되살린 뒤 화면이 앞과 같음 (다른 화소 " + result.differentCountList.join(", ") + ")");
		check(otherErrorList.length === 0, sceneName + " 의 예외 " + otherErrorList.length + " 개 (0 이어야)");
		check(result.graphicError === 0, sceneName + " 의 GL 오류 " + result.graphicError);
	}
}
finally {
	await browser.close();
	server.close();
}
console.log("되살린 뒤 효과와 3D 뷰 크롬 시험 통과 (" + checkCount + " 검사)");
