//==============================================================================
// 마우스 상대 이동량과 포인터 잠금의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/pointerlockchrome.test.mjs)
// - 러스트 판 짝: src/core/inputmanager.rs 의 add_mouse_delta, get_mouse_delta_x, get_mouse_delta_y, has_mouse_delta, clear_mouse_delta,
//   src/core/engine.rs 의 set_pointer_locked, is_pointer_locked, PageEvent::PointerLocked, PageEvent::PointerUnlocked.
// - 헤드리스 크롬(창을 띄우지 않는다)에서 돌린다. 헤드리스가 잠금을 받는지는 크롬 판마다 달라, 잠금 뒤 상태는 실제 상태와 맞는지만 본다.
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
		response.end("<!doctype html><title>pointerlock</title><link rel=\"icon\" href=\"data:,\"><style>body{margin:0}</style>");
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
let lockResult = null;
let unlockResult = null;
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 640, height: 360 });
	page.on("pageerror", (error) => {
		console.log("페이지 오류: " + error.message);
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const Vanilla = await import("/import.js");
		const { Engine, EngineConfiguration, Scene, PageEvent, Vector2 } = Vanilla;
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
		const engine = new Engine(engineConfiguration);
		engine.run(new Scene());
		await waitFrames(3);
		const inputManager = engine.getInputManager();

		// 쌓기와 비우기.
		inputManager.addMouseDelta(3, -2);
		inputManager.addMouseDelta(1.5, 0);
		output.accumulated = [inputManager.getMouseDeltaX(), inputManager.getMouseDeltaY(), inputManager.hasMouseDelta()];
		inputManager.clearMouseDelta();
		output.cleared = [inputManager.getMouseDeltaX(), inputManager.getMouseDeltaY(), inputManager.hasMouseDelta()];
		inputManager.addMouseDelta(2, 2);
		inputManager.clear();
		output.clearedByClear = inputManager.hasMouseDelta();

		// 창의 mousemove 의 movementX/Y 가 쌓이고, 프레임 끝에 비워진다.
		window.dispatchEvent(new MouseEvent("mousemove", { movementX: 5, movementY: -3, clientX: 10, clientY: 10 }));
		window.dispatchEvent(new MouseEvent("mousemove", { movementX: 2, movementY: 1, clientX: 12, clientY: 11 }));
		output.fromEvent = [inputManager.getMouseDeltaX(), inputManager.getMouseDeltaY()];
		await waitFrames(2);
		output.afterFrame = inputManager.hasMouseDelta();

		// 잠금 상태 알림. (페이지 이벤트로 받고, isPointerLocked 가 따라간다)
		const receivedList = [];
		window.vanillaPointerLockEvents = receivedList;
		window.vanillaEngine = engine;
		engine.addPageEventListener((pageEvent) => {
			if (pageEvent === PageEvent.pointerLocked || pageEvent === PageEvent.pointerUnlocked) {
				receivedList.push(pageEvent);
			}
		});
		output.initialLocked = engine.isPointerLocked();
		engine.dispatchPageEvent(PageEvent.pointerLocked);
		output.lockedByEvent = engine.isPointerLocked();
		engine.dispatchPageEvent(PageEvent.pointerUnlocked);
		output.unlockedByEvent = engine.isPointerLocked();
		output.dispatchedList = receivedList.splice(0);

		// 사용자 입력 없이 건 잠금은 실제 상태와 맞아야 한다. (크롬은 사용자 입력 없이는 거절한다)
		engine.setPointerLocked(true);
		await waitFrames(3);
		output.noGestureConsistent = engine.isPointerLocked() === (document.pointerLockElement === engine.getCanvas());
		return output;
	});

	// 사용자 누름 안에서 다시 건다. (헤드리스가 잠금을 받으면 pointerLocked 가 온다)
	await page.mouse.click(320, 180);
	lockResult = await page.evaluate(async () => {
		await new Promise((resolve) => setTimeout(resolve, 200));
		const engine = window.vanillaEngine;
		const isLocked = document.pointerLockElement === engine.getCanvas();
		return { isLocked, isPointerLocked: engine.isPointerLocked(), eventList: window.vanillaPointerLockEvents.slice() };
	});
	unlockResult = await page.evaluate(async () => {
		const engine = window.vanillaEngine;
		engine.setPointerLocked(false);
		await new Promise((resolve) => setTimeout(resolve, 200));
		return { isLocked: document.pointerLockElement !== null, isPointerLocked: engine.isPointerLocked(), eventList: window.vanillaPointerLockEvents.slice() };
	});
}
finally {
	await browser.close();
	server.close();
}

checkEqual(result.accumulated.join(","), "4.5,-2,true", "addMouseDelta 는 한 프레임 동안 쌓인다");
checkEqual(result.cleared.join(","), "0,0,false", "clearMouseDelta 는 비운다");
checkEqual(result.clearedByClear, false, "clear 도 마우스 이동량을 비운다");
checkEqual(result.fromEvent.join(","), "7,-2", "창 mousemove 의 movementX/Y 가 쌓인다");
checkEqual(result.afterFrame, false, "프레임 끝에 마우스 이동량을 비운다");
checkEqual(result.initialLocked, false, "처음에는 잠기지 않음");
checkEqual(result.lockedByEvent, true, "pointerLocked 이벤트로 잠김 상태");
checkEqual(result.unlockedByEvent, false, "pointerUnlocked 이벤트로 풀림 상태");
checkEqual(result.dispatchedList.join(","), "pointerLocked,pointerUnlocked", "잠금 이벤트를 리스너에 넘긴다");
check(result.noGestureConsistent, "사용자 입력 없는 잠금 요청 뒤 isPointerLocked 는 실제 상태");
checkEqual(lockResult.isPointerLocked, lockResult.isLocked, "누른 뒤 isPointerLocked 는 실제 상태");
if (lockResult.isLocked) {
	checkEqual(lockResult.eventList.join(","), "pointerLocked", "누름 안에서 다시 건 잠금이 받아들여져 pointerLocked 를 알림");
	checkEqual(unlockResult.eventList.join(","), "pointerLocked,pointerUnlocked", "setPointerLocked(false) 는 pointerUnlocked 를 알림");
}
else {
	console.log("헤드리스 크롬이 포인터 잠금을 받지 않아 잠긴 뒤 알림은 건너뜀");
}
checkEqual(unlockResult.isPointerLocked, false, "setPointerLocked(false) 뒤 풀림");
checkEqual(unlockResult.isLocked, false, "setPointerLocked(false) 뒤 문서의 잠금도 없음");
finish("마우스 상대 이동량과 포인터 잠금 (크롬)");
