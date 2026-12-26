//==============================================================================
// 2D 묶음 셰이더의 유니폼 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/batchuniformchrome.test.mjs)
// - 투영 행렬, 드로잉 버퍼의 높이, 자르기 사각형은 바뀔 때만 올린다. 그래도 프로그램에 남은 값(getUniform)이 묶음마다 지금 값인지 본다.
//   자르기 사각형이 늘고 줄고 바뀔 때, 프레임을 새로 열 때, 밖에서 그 프로그램의 유니폼을 바꿨을 때(다음 프레임에 바로잡힌다).
// - 섞기 모드가 번갈아 바뀌어 끊긴 묶음 300 번에 투영 행렬과 자르기 사각형을 한 프레임에 한 번씩만 올린다.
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
		response.end("<!doctype html><title>batchuniform</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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
const errorMessageList = []; // 콘솔 오류와 페이지 예외.
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 320, height: 200, deviceScaleFactor: 1 });
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().includes("Failed to load resource")) {
			errorMessageList.push(message.text());
		}
	});
	page.on("pageerror", (error) => {
		errorMessageList.push("pageerror: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	const result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, Scene, Vector2, Rect } = await import("/import.js");
		// 그리는 일 하나를 다음 프레임의 draw 에서 돌리고 답을 받는다.
		let task = null;
		const runInDraw = (callback) => new Promise((resolve, reject) => {
			task = (graphic) => {
				try {
					resolve(callback(graphic));
				}
				catch (error) {
					reject(error);
				}
			};
		});
		class MainScene extends Scene {
			draw(graphic) {
				super.draw(graphic);
				if (task !== null) {
					const currentTask = task;
					task = null;
					currentTask(graphic);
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
		const readUniforms = (graphic, clipCount) => {
			graphic.flushBatch();
			const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
			// 묶음을 그린 뒤 프로그램은 묶음 셰이더로 남는다.
			const program = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			const readValue = (name) => {
				const value = webGL2RenderingContext.getUniform(program, webGL2RenderingContext.getUniformLocation(program, name));
				return typeof value === "number" ? value : Array.from(value);
			};
			const clipList = [];
			for (let index = 1; index <= clipCount; ++index) {
				clipList.push(readValue(`clipRectList[${index}]`));
			}
			return { height: readValue("framebufferHeight"), scale: readValue("projectionMatrix")[0], clipList };
		};
		const drawClipped = (graphic, x, y, width, height) => {
			graphic.beginClipRect(Rect.create(x, y, width, height), 0);
			graphic.setFillColor("#ff8040");
			graphic.drawRect(Rect.create(0, 0, 320, 200));
			graphic.endClipRect();
		};
		const checkList = [];
		await runInDraw((graphic) => {
			drawClipped(graphic, 1, 2, 3, 4);
			checkList.push({ name: "하나", expected: [[1, 2, 4, 6]], actual: readUniforms(graphic, 1) });
			drawClipped(graphic, 1, 2, 3, 4);
			drawClipped(graphic, 5, 6, 7, 8);
			checkList.push({ name: "둘로 는다", expected: [[1, 2, 4, 6], [5, 6, 12, 14]], actual: readUniforms(graphic, 2) });
			drawClipped(graphic, 3, 3, 3, 3);
			checkList.push({ name: "하나로 줄며 바뀐다", expected: [[3, 3, 6, 6]], actual: readUniforms(graphic, 1) });
			drawClipped(graphic, 3, 3, 3, 3);
			drawClipped(graphic, 1, 1, 1, 1);
			checkList.push({ name: "다시 둘", expected: [[3, 3, 6, 6], [1, 1, 2, 2]], actual: readUniforms(graphic, 2) });
			// 이 프로그램의 유니폼을 밖에서 바꾼다.
			const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
			const program = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
			webGL2RenderingContext.uniform1f(webGL2RenderingContext.getUniformLocation(program, "framebufferHeight"), 99);
		});
		await runInDraw((graphic) => {
			drawClipped(graphic, 3, 3, 3, 3);
			checkList.push({ name: "다음 프레임", expected: [[3, 3, 6, 6]], actual: readUniforms(graphic, 1) });
		});
		// 끊긴 묶음.
		const countList = await runInDraw((graphic) => {
			graphic.flushBatch();
			const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
			const originalTable = {};
			const countTable = {};
			for (const name of ["uniformMatrix3fv", "uniform4fv", "drawArrays"]) {
				originalTable[name] = webGL2RenderingContext[name];
				countTable[name] = 0;
				webGL2RenderingContext[name] = function (...argumentList) {
					countTable[name] += 1;
					return originalTable[name].apply(this, argumentList);
				};
			}
			for (let index = 0; index < 300; ++index) {
				graphic.setBlendMode(index % 2 === 0 ? "source-over" : "lighter");
				graphic.setFillColor("#204060");
				graphic.drawRect(Rect.create(index, 10, 8, 8));
			}
			graphic.flushBatch();
			graphic.setBlendMode("source-over");
			for (const name of Object.keys(originalTable)) {
				webGL2RenderingContext[name] = originalTable[name];
			}
			return countTable;
		});
		return { checkList, countList, graphicError: engine.getGraphic().getWebGL2RenderingContext().getError() };
	});
	for (const { name, expected, actual } of result.checkList) {
		check(actual.height === 200 && System.Math.abs(actual.scale - 2 / 320) < 1e-7, name + ": 높이 " + actual.height + ", 투영 행렬 " + actual.scale);
		check(JSON.stringify(actual.clipList) === JSON.stringify(expected), name + ": 자르기 사각형 " + JSON.stringify(actual.clipList) + " (바란 것 " + JSON.stringify(expected) + ")");
	}
	console.log("  끊긴 묶음 " + result.countList.drawArrays + " 번에 투영 행렬 " + result.countList.uniformMatrix3fv + " 번, 자르기 사각형 " + result.countList.uniform4fv + " 번");
	check(result.countList.drawArrays === 300, "묶음이 300 번 끊김 (실제 " + result.countList.drawArrays + ")");
	check(result.countList.uniformMatrix3fv <= 1 && result.countList.uniform4fv <= 1, "같은 값은 한 번까지만 올림");
	check(result.graphicError === 0, "GL 오류 " + result.graphicError);
	check(errorMessageList.length === 0, "예외 " + errorMessageList.length + " 개: " + errorMessageList.slice(0, 2).join(" / "));
}
finally {
	await browser.close();
	server.close();
}
console.log("2D 묶음 셰이더의 유니폼 크롬 시험 통과 (" + checkCount + " 검사)");
