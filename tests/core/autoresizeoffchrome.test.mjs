//==============================================================================
// autoResizeOnWindowResize 를 끈 캔버스 크기의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/autoresizeoffchrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다, 기기 픽셀 배율 2)에서 엔진을 띄우고 창 크기를 여러 번 바꾸며, 바꿀 때마다 캔버스의 보이는 크기와 화소 수를 읽는다.
//   - 끄고 CSS 크기 없음: 보이는 크기는 처음 읽은 크기 그대로이고(화면 배율만큼 자라지 않는다) 화소 수는 그 두 배다.
//   - 끄고 스타일시트로 CSS 크기를 줌: 캔버스가 페이지 CSS 대로 창을 따라가고, 엔진은 style 의 width, height 를 건드리지 않는다.
//   - 켬: 캔버스가 창 안쪽을 따라간다.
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
const pageHtmlTable = {
	"/unsized": "<!doctype html><title>autoresizeoff</title><style>html,body{margin:0}</style><body><canvas id=\"gameCanvas\"></canvas></body>",
	"/stylesheet": "<!doctype html><title>autoresizeoff</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>",
	"/auto": "<!doctype html><title>autoresizeoff</title><style>html,body{margin:0}</style><body><canvas id=\"gameCanvas\"></canvas></body>",
};
const viewportSizeList = [[800, 450], [1000, 600], [640, 480], [1200, 700], [900, 500]];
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
	if (pageHtmlTable[requestPath] !== undefined) {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(pageHtmlTable[requestPath]);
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

//==============================================================================
// 한 페이지를 열어 엔진을 띄우고, 창 크기를 차례로 바꾸며 캔버스 크기를 모은다.
//==============================================================================
async function measurePage(browser, pagePath, isAutoResize) {
	const page = await browser.newPage();
	const [firstWidth, firstHeight] = viewportSizeList[0];
	await page.setViewport({ width: firstWidth, height: firstHeight, deviceScaleFactor: 2 });
	await gotoPage(page, "http://127.0.0.1:" + port + pagePath);
	await page.evaluate(async (isAutoResize) => {
		const { Engine, EngineConfiguration, Scene, Vector2 } = await import("/import.js");
		await new Promise((resolve) => {
			let tickCount = 0;
			class MainScene extends Scene {
				tick(timeDelta) {
					super.tick(timeDelta);
					tickCount++;
					if (tickCount === 3) {
						resolve();
					}
				}
			}
			const engineConfiguration = new EngineConfiguration();
			engineConfiguration.canvasId = "gameCanvas";
			engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
			engineConfiguration.autoResizeOnWindowResize = isAutoResize;
			engineConfiguration.defaultFontUrl = "";
			engineConfiguration.useDevTools = false;
			const engine = new Engine(engineConfiguration);
			engine.run(new MainScene());
		});
	}, isAutoResize);
	const sampleList = [];
	for (const [viewportWidth, viewportHeight] of viewportSizeList) {
		await page.setViewport({ width: viewportWidth, height: viewportHeight, deviceScaleFactor: 2 });
		// 크기 바뀜 알림이 엔진에 닿도록 두 프레임 기다리고, 엔진의 resize 도 한 번 더 직접 부른다. (몇 번을 맞춰도 같은 크기여야 한다)
		const sample = await page.evaluate(async () => {
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			globalThis.vanillaEngine.resize();
			const canvas = document.getElementById("gameCanvas");
			const canvasRect = canvas.getBoundingClientRect();
			return {
				shownWidth: Math.round(canvasRect.width),
				shownHeight: Math.round(canvasRect.height),
				pixelWidth: canvas.width,
				pixelHeight: canvas.height,
				styleWidth: canvas.style.width,
				styleHeight: canvas.style.height,
				innerWidth: window.innerWidth,
				innerHeight: window.innerHeight,
			};
		});
		sampleList.push(sample);
	}
	await page.close();
	return sampleList;
}

const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });
let unsizedSampleList = null;
let stylesheetSampleList = null;
let autoSampleList = null;
try {
	unsizedSampleList = await measurePage(browser, "/unsized", false);
	stylesheetSampleList = await measurePage(browser, "/stylesheet", false);
	autoSampleList = await measurePage(browser, "/auto", true);
}
finally {
	await browser.close();
	server.close();
}

// 끄고 CSS 크기 없음: 처음 읽은 크기(캔버스 기본 300x150)로 고정, 화소 수는 배율 2 만큼.
for (const sample of unsizedSampleList) {
	const label = "CSS 없음 창 " + sample.innerWidth + "x" + sample.innerHeight + ": 보임 " + sample.shownWidth + "x" + sample.shownHeight + ", 화소 " + sample.pixelWidth + "x" + sample.pixelHeight;
	check(sample.shownWidth === 300 && sample.shownHeight === 150, label + " (보이는 크기가 300x150 이 아님)");
	check(sample.pixelWidth === 600 && sample.pixelHeight === 300, label + " (화소 수가 600x300 이 아님)");
}

// 끄고 스타일시트로 CSS 크기를 줌: 창을 따라가고 style 은 비어 있다.
for (const sample of stylesheetSampleList) {
	const label = "스타일시트 창 " + sample.innerWidth + "x" + sample.innerHeight + ": 보임 " + sample.shownWidth + "x" + sample.shownHeight + ", 화소 " + sample.pixelWidth + "x" + sample.pixelHeight + ", style " + sample.styleWidth + "x" + sample.styleHeight;
	check(sample.shownWidth === sample.innerWidth && sample.shownHeight === sample.innerHeight, label + " (창을 따라가지 않음)");
	check(sample.pixelWidth === sample.innerWidth * 2 && sample.pixelHeight === sample.innerHeight * 2, label + " (화소 수가 배율 2 가 아님)");
	check(sample.styleWidth === "" && sample.styleHeight === "", label + " (엔진이 style 을 건드림)");
}

// 켬: 창 안쪽을 따라간다.
for (const sample of autoSampleList) {
	const label = "켬 창 " + sample.innerWidth + "x" + sample.innerHeight + ": 보임 " + sample.shownWidth + "x" + sample.shownHeight + ", 화소 " + sample.pixelWidth + "x" + sample.pixelHeight;
	check(sample.shownWidth === sample.innerWidth && sample.shownHeight === sample.innerHeight, label + " (창을 따라가지 않음)");
	check(sample.pixelWidth === sample.innerWidth * 2 && sample.pixelHeight === sample.innerHeight * 2, label + " (화소 수가 배율 2 가 아님)");
}
console.log("autoResizeOnWindowResize 끈 캔버스 크기 크롬 시험 통과 (" + checkCount + " 검사)");
