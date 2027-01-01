//==============================================================================
// 아주 큰 글자의 가장자리 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/textlargechrome.test.mjs)
// - 크롬의 GPU 캔버스는 256 픽셀부터 글자를 멀티샘플 네 표본의 윤곽으로 칠해 가장자리가 세 단계뿐이라 빗변에 계단이 보인다.
//   엔진이 그 크기부터 CPU 캔버스에 구워 가장자리의 단계가 고른지, CPU 캔버스에 통째로 쓴 글과 같은지 본다. (러스트 core::textstringtexturecache 의 large_text_edges_have_many_levels 와 같은 기준)
// - 그보다 작은 글자는 굽는 캔버스가 그대로인지(화소가 바뀌지 않는다), 안티앨리어싱을 끈 큰 글자에 반투명 화소가 없는지 본다.
// - 크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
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

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>textlarge</title><style>body{margin:0;background:#000}canvas{width:100vw;height:100vh;display:block}</style>");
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
	const page = await browser.newPage();
	const pageErrorList = [];
	page.on("pageerror", (error) => pageErrorList.push(error.message));
	await page.setViewport({ width: 800, height: 600, deviceScaleFactor: 1 });
	await gotoPage(page, `http://127.0.0.1:${port}/`);
	const result = await page.evaluate(async () => {
		const System = globalThis;
		const { DynamicFont, Engine, EngineConfiguration, Scene, ShadowText, TextRenderMode, Vector2, WorldNode } = await import("/import.js");
		let frame = 0;
		let drawPhase = null;
		class MainScene extends Scene {
			draw(graphic) {
				super.draw(graphic);
				frame += 1;
				graphic.flushBatch();
				const clearContext = graphic.getWebGL2RenderingContext();
				clearContext.clearColor(0, 0, 0, 1);
				clearContext.clear(clearContext.COLOR_BUFFER_BIT);
				if (drawPhase !== null) {
					graphic.pushState();
					drawPhase(graphic);
					graphic.popState();
				}
			}
		}
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(800, 600);
		engineConfiguration.preserveDrawingBuffer = true;
		const engine = new Engine(engineConfiguration);
		engine.run(new MainScene());
		const waitFrames = async (count) => {
			const target = frame + count;
			while (frame < target) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
		};
		await waitFrames(3);
		const graphic = engine.getGraphic();
		const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
		const textStringTextureCache = graphic.getTextStringTextureCache();
		const width = webGL2RenderingContext.drawingBufferWidth;
		const height = webGL2RenderingContext.drawingBufferHeight;
		// 그리고 화소 읽기. (위 줄부터, RGBA)
		const capture = async (draw) => {
			drawPhase = draw;
			await waitFrames(2);
			const pixels = new Uint8Array(width * height * 4);
			webGL2RenderingContext.readPixels(0, 0, width, height, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixels);
			const flipped = new Uint8Array(pixels.length);
			for (let row = 0; row < height; ++row) {
				flipped.set(pixels.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4);
			}
			return flipped;
		};
		// 글 하나를 그린 화면과, 그동안 큰 글자용 캔버스를 쓴 횟수.
		const cachePrototype = Object.getPrototypeOf(textStringTextureCache);
		const getSoftwareBakeCanvasRenderingContext = cachePrototype.getSoftwareBakeCanvasRenderingContext;
		let softwareBakeCount = 0;
		cachePrototype.getSoftwareBakeCanvasRenderingContext = function () {
			softwareBakeCount += 1;
			return getSoftwareBakeCanvasRenderingContext.call(this);
		};
		const drawLargeText = async (mode, fontString) => {
			softwareBakeCount = 0;
			const pixels = await capture((target) => {
				target.setTextRenderMode(TextRenderMode.bitmap);
				target.setFillColor("#ffffff");
				target.setStrokeColor("#ffffff");
				target.setTextAlign("left");
				target.setFontString(fontString);
				if (mode === "stroke") {
					target.drawStrokeText("AV", 40, 500);
				}
				else {
					target.drawFillText("AV", 40, 500);
				}
			});
			return { pixels, softwareBakeCount };
		};
		// 가장자리(0 과 255 사이)에 나온 값의 가짓수.
		const countEdgeLevels = (pixels) => {
			const isFound = new Array(256).fill(false);
			for (let index = 0; index < pixels.length; index += 4) {
				isFound[pixels[index]] = true;
			}
			return isFound.slice(1, 255).filter((value) => value).length;
		};
		const drawCanvasText = (fontString) => {
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const canvasRenderingContext = canvas.getContext("2d", { willReadFrequently: true });
			canvasRenderingContext.fillStyle = "#000000";
			canvasRenderingContext.fillRect(0, 0, width, height);
			canvasRenderingContext.font = fontString;
			canvasRenderingContext.fillStyle = "#ffffff";
			canvasRenderingContext.fillText("AV", 40, 500);
			return canvasRenderingContext.getImageData(0, 0, width, height).data;
		};
		const statistics = { sizeList: [] };
		for (const fontSize of [48, 255, 256, 257, 380]) {
			const fontString = `${fontSize}px sans-serif`;
			const fill = await drawLargeText("fill", fontString);
			const stroke = await drawLargeText("stroke", fontString);
			const canvasPixels = drawCanvasText(fontString);
			statistics.sizeList.push({
				fontSize: fontSize,
				fillLevelCount: countEdgeLevels(fill.pixels),
				strokeLevelCount: countEdgeLevels(stroke.pixels),
				softwareBakeCounts: [fill.softwareBakeCount, stroke.softwareBakeCount],
				canvasDifference: fill.pixels.reduce((maximum, value, index) => index % 4 === 0 ? System.Math.max(maximum, System.Math.abs(value - canvasPixels[index])) : maximum, 0),
			});
		}
		textStringTextureCache.setTextAntialiasEnabled(false);
		statistics.aliasedLevelCount = countEdgeLevels((await drawLargeText("fill", "380px serif")).pixels);
		textStringTextureCache.setTextAntialiasEnabled(true);
		// 그림자 글과 글자 아틀라스도 제 캔버스에 같은 크기부터 CPU 로 굽는다.
		const shadowNode = new WorldNode();
		shadowNode.setContentSize(Vector2.create(700, 500));
		const shadowText = shadowNode.addComponent(ShadowText);
		shadowText.setText("AV");
		shadowText.setTextStyle(380, false, "#ffffff");
		shadowText.setShadow("#000000", 1, 0, 0);
		const drawNode = (target) => shadowText.draw(target);
		statistics.shadowLevelCount = countEdgeLevels(await capture(drawNode));
		const dynamicFont = new DynamicFont();
		dynamicFont.setFontSize(380);
		dynamicFont.buildAtlas("AV");
		statistics.atlasLevelCount = countEdgeLevels(await capture((target) => dynamicFont.drawText("AV", Vector2.create(40, 500), target)));
		return statistics;
	});

	checkEqual(pageErrorList.length, 0, "페이지 오류 없음: " + pageErrorList.join(" / "));
	// 단계의 수는 운영체제의 글자 래스터라이저마다 다르다(맥은 100 을 넘고 윈도우는 54 도 나온다). 네 표본의 세 단계와 갈리는 만큼만 본다.
	const levelText = ` (채움 ${result.sizeList.map((size) => size.fillLevelCount).join()}, 바깥선 ${result.sizeList.map((size) => size.strokeLevelCount).join()}, 그림자 ${result.shadowLevelCount}, 아틀라스 ${result.atlasLevelCount}, 캔버스와의 차 ${result.sizeList.map((size) => size.canvasDifference).join()})`;
	const MINIMUM_LEVEL_COUNT = 32;
	console.log("가장자리 단계" + levelText);
	for (const size of result.sizeList) {
		const isLarge = size.fontSize >= 256;
		checkEqual(size.softwareBakeCounts.every((count) => count > 0), isLarge, size.fontSize + " 픽셀은 " + (isLarge ? "CPU 캔버스" : "보통 캔버스") + "에 굽기");
		checkEqual(size.softwareBakeCounts.some((count) => count > 0), isLarge, size.fontSize + " 픽셀의 채우기와 바깥선이 같은 캔버스");
		if (isLarge) {
			check(size.fillLevelCount >= MINIMUM_LEVEL_COUNT, size.fontSize + " 픽셀 채운 글자의 가장자리 단계 " + size.fillLevelCount + levelText);
			check(size.strokeLevelCount >= MINIMUM_LEVEL_COUNT, size.fontSize + " 픽셀 바깥선 글자의 가장자리 단계 " + size.strokeLevelCount);
			check(size.canvasDifference <= 2, size.fontSize + " 픽셀 글자가 CPU 캔버스에 쓴 글과 같음 " + size.canvasDifference);
		}
	}
	check(result.shadowLevelCount >= MINIMUM_LEVEL_COUNT, "380 픽셀 그림자 글의 가장자리 단계 " + result.shadowLevelCount);
	check(result.atlasLevelCount >= MINIMUM_LEVEL_COUNT, "380 픽셀 글자 아틀라스의 가장자리 단계 " + result.atlasLevelCount);
	checkEqual(result.aliasedLevelCount, 0, "안티앨리어싱을 끈 큰 글자에는 반투명 화소가 없음");
}
finally {
	await browser.close();
	server.close();
}
finish("textlargechrome");
