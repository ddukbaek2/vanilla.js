//==============================================================================
// 이어진 전각 부호가 줄어드는 글의 글자 자리 시험. (NODE_PATH=$(npm root -g) node tests/core/textpunctuationtrimchrome.test.mjs)
// - 크롬은 이어진 전각 부호를 반 칸 줄이는데(text-spacing-trim) 글꼴에 따라 두 글자만 재면 줄이지 않는다. 그때 짝으로 쌓은 자리가 글 전체 너비를 넘어 끝 글자가 잘렸다.
// - 그런 글꼴을 저장소에 두지 않고, 측정 함수를 감싸 그 글꼴처럼 셋 넘게 이어질 때만 줄어들게 한다. (IBM Plex Sans JP 에서 잰 것과 같은 규칙)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 돌린다.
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

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>textpunctuationtrim</title><link rel=\"icon\" href=\"data:,\"><style>body{margin:0}</style>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let result = null;
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 640, height: 360 });
	page.on("pageerror", (error) => {
		console.log("페이지 오류: " + error.message);
	});
	// 씬 로드는 오류를 console.error 로만 남긴다. (SceneManager.loadScene 의 catch) 그것도 보이게 한다.
	page.on("console", (message) => {
		if (message.type() === "error") {
			console.log("콘솔 오류: " + message.text() + (message.location()?.url ? " (" + message.location().url + ")" : ""));
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, UIScene, Vector2 } = await import("/import.js");
		const output = {};
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
		engineConfiguration.useDevTools = false;
		engineConfiguration.defaultFontUrl = "";
		const engine = new Engine(engineConfiguration);
		engine.run(new UIScene());

		// 앞에 글자가 붙은 '닫는 괄호 + 마침표' 를 반 칸 줄인다. (둘만 재면 줄이지 않는다)
		const fontSize = 40;
		const trimPattern = /[^）]）。/gu;
		let measuredTextList = null;
		const originalMeasureText = CanvasRenderingContext2D.prototype.measureText;
		CanvasRenderingContext2D.prototype.measureText = function (text) {
			const textMetrics = originalMeasureText.call(this, text);
			if (measuredTextList !== null) {
				measuredTextList.push(text);
			}
			const trimCount = (text.match(trimPattern) ?? []).length;
			const trimWidth = trimCount * fontSize / 2;
			return new Proxy(textMetrics, {
				get: (target, name) => {
					const value = target[name];
					return name === "width" || name === "actualBoundingBoxRight" ? value - trimWidth : value;
				}
			});
		};
		const cache = engine.getGraphic().getTextStringTextureCache();
		const fontString = fontSize + "px sans-serif";
		const measure = (text) => {
			cache.getEntry("fill", text, fontString, "#ffffff", 0, 1, "ltr");
			const context = document.createElement("canvas").getContext("2d");
			context.font = fontString;
			const textWidth = context.measureText(text).width;
			const chunks = cache.splitTextChunks(text, fontString, "ltr");
			measuredTextList = [];
			cache.measureChunkPositions(text, chunks, fontString, textWidth);
			const prefixMeasureCount = measuredTextList.filter((measuredText) => Array.from(measuredText).length > 2).length;
			measuredTextList = null;
			const positions = chunks.flatMap((chunk) => chunk.positions);
			const letterList = Array.from(text);
			let maximumError = 0;
			let prefixText = "";
			for (let index = 0; index < letterList.length; ++index) {
				prefixText += letterList[index];
				const expectedPosition = context.measureText(prefixText).width - context.measureText(letterList[index]).width;
				maximumError = Math.max(maximumError, Math.abs(positions[index] - expectedPosition));
			}
			return {
				endError: positions[positions.length - 1] + context.measureText(letterList[letterList.length - 1]).width - textWidth,
				maximumError: maximumError,
				positionCount: positions.length,
				letterCount: letterList.length,
				prefixMeasureCount: prefixMeasureCount
			};
		};
		output.trimmed = measure("故障：配電盤（エンジン室）。行って");
		output.twice = measure("（次）。（室）。行");
		output.plain = measure("故障した配電盤を見て行って");
		CanvasRenderingContext2D.prototype.measureText = originalMeasureText;
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

for (const name of ["trimmed", "twice", "plain"]) {
	const measured = result[name];
	checkEqual(measured.positionCount, measured.letterCount, name + ": 글자마다 자리 하나");
	check(Math.abs(measured.endError) < 0.01, name + ": 마지막 글자의 끝이 글 전체 너비와 같음 " + measured.endError);
	check(measured.maximumError < 0.01, name + ": 자리가 앞에서부터 잰 것과 같음 " + measured.maximumError);
}
check(result.trimmed.prefixMeasureCount > 0, "어긋난 글은 앞에서부터 다시 잼");
checkEqual(result.plain.prefixMeasureCount, 0, "어긋나지 않는 글은 짝만 잼");
finish("이어진 전각 부호의 글자 자리 (크롬)");
