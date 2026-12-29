//==============================================================================
// 창 방식(전체 화면), 창 크기, 모니터 크기, 캔버스 가로세로 비 하한의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/windowmodechrome.test.mjs)
// - 러스트 판 짝: src/core/engine.rs 의 WindowMode, set_window_mode, get_window_mode, set_window_size, read_monitor_size, set_exclusive_fullscreen, read_monitor_mode_list,
//   PageEvent::FullscreenEntered, PageEvent::FullscreenExited, EngineConfiguration.min_canvas_aspect_ratio.
// - 헤드리스 크롬(창을 띄우지 않는다)에서 돌린다. 헤드리스가 전체 화면을 받는지는 크롬 판마다 달라, 받은 뒤 상태는 실제 상태와 맞는지만 본다.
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
		response.end("<!doctype html><title>windowmode</title><link rel=\"icon\" href=\"data:,\"><style>body{margin:0}</style>");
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
const stepList = [];
let exclusiveResult = null;
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 360, height: 640 });
	page.on("pageerror", (error) => {
		console.log("페이지 오류: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const Vanilla = await import("/import.js");
		const { Engine, EngineConfiguration, Scene, PageEvent, WindowMode, Vector2 } = Vanilla;
		const output = {};
		const waitFrames = (count) => new Promise((resolve) => {
			let left = count;
			const step = () => {
				left -= 1;
				if (left <= 0) {
					resolve();
				}
				else {
					requestAnimationFrame(step);
				}
			};
			requestAnimationFrame(step);
		});
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
		engineConfiguration.useDevTools = false;
		engineConfiguration.defaultFontUrl = "";
		engineConfiguration.autoResizeOnWindowResize = true;
		engineConfiguration.minCanvasAspectRatio = 1;
		output.defaultMin = new EngineConfiguration().minCanvasAspectRatio;
		const engine = new Engine(engineConfiguration);
		engine.run(new Scene());
		await waitFrames(3);
		const canvas = engine.getCanvas();
		const readLayout = () => [canvas.style.width, canvas.style.height, canvas.style.marginLeft, canvas.style.marginTop].join(",");

		// 세로로 긴 창(360x640)에서 하한 1 이면 캔버스는 360x360 으로 줄어 세로 가운데에 선다.
		output.minLayout = readLayout();
		// 상한(긴 쪽 나누기 짧은 쪽 1.5)과 같이 걸면 상한이 세로를 540 으로 줄이고 하한이 360 으로 더 줄인다.
		engineConfiguration.maxCanvasAspectRatio = 1.5;
		engine.resize();
		output.bothLayout = readLayout();
		// 상한만 남기면 지금까지와 같다.
		engineConfiguration.minCanvasAspectRatio = 0;
		engine.resize();
		output.maxOnlyLayout = readLayout();
		// 둘 다 끄면 창을 가득 채우고 여백을 지운다.
		engineConfiguration.maxCanvasAspectRatio = 0;
		engine.resize();
		output.noneLayout = readLayout();

		// 창 방식 알림. (페이지 이벤트로 받고, getWindowMode 가 따라간다)
		const receivedList = [];
		window.vanillaWindowModeEvents = receivedList;
		window.vanillaEngine = engine;
		window.vanillaWindowMode = WindowMode;
		engine.addPageEventListener((pageEvent) => {
			if (pageEvent === PageEvent.fullscreenEntered || pageEvent === PageEvent.fullscreenExited) {
				receivedList.push(pageEvent);
			}
		});
		output.initialMode = engine.getWindowMode();
		engine.dispatchPageEvent(PageEvent.fullscreenEntered);
		output.modeByEnteredEvent = engine.getWindowMode();
		engine.dispatchPageEvent(PageEvent.fullscreenExited);
		output.modeByExitedEvent = engine.getWindowMode();
		output.dispatchedList = receivedList.splice(0);

		// 건 전체 화면은 받아들여졌든 거절됐든 실제 상태와 맞아야 한다. (퍼펫티어 evaluate 는 사용자 동작으로 쳐져 받아들여질 수 있다)
		// 바쁜 기계에서는 전환이 늦으므로 정해진 시간이 아니라 상태를 보고 기다린다. (안 되면 10 초 뒤 그대로 지나가 아래 검사가 실패한다)
		window.waitUntil = async (readCondition) => {
			const giveUpTime = performance.now() + 10000;
			while (!readCondition() && performance.now() < giveUpTime) {
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
		engine.setWindowMode(WindowMode.fullscreen);
		await new Promise((resolve) => setTimeout(resolve, 300));
		await window.waitUntil(() => (engine.getWindowMode() === WindowMode.fullscreen) === (document.fullscreenElement !== null));
		output.evaluateConsistent = (engine.getWindowMode() === WindowMode.fullscreen) === (document.fullscreenElement !== null);
		engine.setWindowMode(WindowMode.windowed);
		await window.waitUntil(() => engine.getWindowMode() === WindowMode.windowed && document.fullscreenElement === null);
		// 창일 때 창으로 바꾸는 것은 아무 일도 없다.
		engine.setWindowMode(WindowMode.windowed);
		await new Promise((resolve) => setTimeout(resolve, 100));
		output.windowedAfterEvaluate = engine.getWindowMode();
		output.eventCountBeforeKeys = receivedList.length;

		// 웹은 창 크기를 바꾸지 않는다.
		output.windowSizeAccepted = engine.setWindowSize(800, 600);
		output.monitorModeCount = engine.readMonitorModeList().length;
		// 모니터 크기는 screen 크기에 배율을 곱해 반올림한 물리 픽셀.
		const monitorSize = engine.readMonitorSize();
		output.monitorSize = monitorSize === null ? "null" : `${monitorSize.width}x${monitorSize.height}`;
		output.expectedMonitorSize = `${Math.round(screen.width * devicePixelRatio)}x${Math.round(screen.height * devicePixelRatio)}`;

		// F 키 처리기 안에서 전체 화면으로 바꾼다. (사용자 동작)
		window.addEventListener("keydown", (keyboardEvent) => {
			if (keyboardEvent.code === "KeyF") {
				engine.setWindowMode(WindowMode.fullscreen);
			}
			// 전체 화면이 되기 전에 창으로 되돌린다. (빠르게 두 번 누른 것과 같다)
			if (keyboardEvent.code === "KeyG") {
				engine.setWindowMode(WindowMode.fullscreen);
				engine.setWindowMode(WindowMode.windowed);
			}
			if (keyboardEvent.code === "KeyE") {
				window.vanillaExclusiveResult = engine.setExclusiveFullscreen({ width: 1920, height: 1080, refreshRate: 60 });
			}
			if (keyboardEvent.code === "KeyX") {
				engine.setWindowMode(WindowMode.exclusiveFullscreen);
			}
		});
		return output;
	});

	const readState = async (eventCount) => await page.evaluate(async (eventCount) => {
		const engine = window.vanillaEngine;
		await window.waitUntil(() => window.vanillaWindowModeEvents.length >= eventCount);
		await new Promise((resolve) => setTimeout(resolve, 100));
		return { isFullscreen: document.fullscreenElement === document.documentElement, mode: engine.getWindowMode(), eventList: window.vanillaWindowModeEvents.slice() };
	}, eventCount);
	// 1. F 키로 들어가고, 2. 페이지가 엔진 밖에서 나오고(사용자의 Esc 와 같은 fullscreenchange), 3. 다시 F 키로 들어가고, 4. setWindowMode(windowed) 로 나온다.
	await page.keyboard.press("KeyF");
	stepList.push(await readState(result.eventCountBeforeKeys + 1));
	await page.evaluate(async () => {
		if (document.fullscreenElement) {
			await document.exitFullscreen();
		}
	});
	stepList.push(await readState(result.eventCountBeforeKeys + 2));
	await page.keyboard.press("KeyF");
	stepList.push(await readState(result.eventCountBeforeKeys + 3));
	await page.evaluate(() => {
		window.vanillaEngine.setWindowMode(window.vanillaWindowMode.windowed);
	});
	stepList.push(await readState(result.eventCountBeforeKeys + 4));
	// 5. 전체 화면이 되기 전에 창으로 바꾸면 마지막에 부른 창으로 끝난다.
	await page.keyboard.press("KeyG");
	stepList.push(await readState(result.eventCountBeforeKeys + 6));
	// 6. 배타 전체 화면을 부르면 웹은 경계 없는 전체 화면이 되고 거짓을 돌려준다. 7. 창으로 돌아온다. 8. setWindowMode(exclusiveFullscreen) 도 같다.
	await page.keyboard.press("KeyE");
	stepList.push(await readState(result.eventCountBeforeKeys + 7));
	exclusiveResult = await page.evaluate(() => window.vanillaExclusiveResult);
	await page.evaluate(() => {
		window.vanillaEngine.setWindowMode(window.vanillaWindowMode.windowed);
	});
	stepList.push(await readState(result.eventCountBeforeKeys + 8));
	await page.keyboard.press("KeyX");
	stepList.push(await readState(result.eventCountBeforeKeys + 9));
}
finally {
	await browser.close();
	server.close();
}

checkEqual(result.defaultMin, 0, "minCanvasAspectRatio 기본은 0 (끔)");
checkEqual(result.minLayout, "360px,360px,0px,140px", "세로로 긴 창에서 하한 1 이면 세로를 줄여 가운데에 둔다");
checkEqual(result.bothLayout, "360px,360px,0px,140px", "상한과 하한을 같이 걸면 둘 다 건다");
checkEqual(result.maxOnlyLayout, "360px,540px,0px,50px", "상한만이면 지금까지와 같다");
checkEqual(result.noneLayout, "360px,640px,,", "둘 다 끄면 창을 채우고 여백을 지운다");
checkEqual(result.initialMode, "windowed", "처음에는 창");
checkEqual(result.modeByEnteredEvent, "fullscreen", "fullscreenEntered 이벤트로 전체 화면 상태");
checkEqual(result.modeByExitedEvent, "windowed", "fullscreenExited 이벤트로 창 상태");
checkEqual(result.dispatchedList.join(","), "fullscreenEntered,fullscreenExited", "전체 화면 이벤트를 리스너에 넘긴다");
check(result.evaluateConsistent, "전체 화면 요청 뒤 getWindowMode 는 실제 상태");
checkEqual(result.windowedAfterEvaluate, "windowed", "setWindowMode(windowed) 뒤 창");
checkEqual(result.windowSizeAccepted, false, "웹의 setWindowSize 는 false");
checkEqual(result.monitorModeCount, 0, "웹의 readMonitorModeList 는 비어 있다");
checkEqual(exclusiveResult, false, "웹의 setExclusiveFullscreen 은 false");
checkEqual(result.monitorSize, result.expectedMonitorSize, "readMonitorSize 는 screen 크기에 배율을 곱해 반올림");
const isFullscreenAccepted = stepList[0].isFullscreen;
for (let index = 0; index < stepList.length; index += 1) {
	checkEqual(stepList[index].mode, stepList[index].isFullscreen ? "fullscreen" : "windowed", `단계 ${index + 1} 뒤 getWindowMode 는 실제 상태`);
}
if (isFullscreenAccepted) {
	const base = result.eventCountBeforeKeys;
	const readNewEvents = (step) => step.eventList.slice(base).join(",");
	checkEqual(readNewEvents(stepList[0]), "fullscreenEntered", "키 처리기 안에서 건 전체 화면이 받아들여져 fullscreenEntered 를 알림");
	checkEqual(readNewEvents(stepList[1]), "fullscreenEntered,fullscreenExited", "엔진 밖에서 나온 것도 fullscreenExited 로 알림");
	checkEqual(readNewEvents(stepList[2]), "fullscreenEntered,fullscreenExited,fullscreenEntered", "다시 들어감");
	checkEqual(readNewEvents(stepList[3]), "fullscreenEntered,fullscreenExited,fullscreenEntered,fullscreenExited", "setWindowMode(windowed) 는 fullscreenExited 를 알림");
	checkEqual(stepList[5].eventList.slice(base + 6).join(","), "fullscreenEntered", "setExclusiveFullscreen 은 경계 없는 전체 화면이 됨");
	checkEqual(stepList[7].eventList.slice(base + 8).join(","), "fullscreenEntered", "setWindowMode(exclusiveFullscreen) 도 경계 없는 전체 화면이 됨");
	checkEqual(stepList[4].eventList.slice(base + 4, base + 6).join(","), "fullscreenEntered,fullscreenExited", "전체 화면이 되기 전에 창으로 바꾸면 들어갔다가 바로 나옴");
}
else {
	console.log("헤드리스 크롬이 전체 화면을 받지 않아 들어간 뒤 알림은 건너뜀");
}
checkEqual(stepList[3].isFullscreen, false, "setWindowMode(windowed) 뒤 문서의 전체 화면도 없음");
checkEqual(stepList[4].isFullscreen, false, "전체 화면이 되기 전에 부른 창이 이김");
finish("창 방식, 창 크기, 모니터 크기, 캔버스 비 하한 (크롬)");
