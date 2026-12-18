//==============================================================================
// 프레임 프로파일러(Engine.readFrameProfile, Graphic.beginGpuScope) 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/frameprofilerchrome.test.mjs)
// - 꺼져 있으면 readFrameProfile 이 null 이고 window.vanillaFrameProfile 이 없는지, ?profile=0 이 켜지 않는지 본다.
// - toonpost 예제를 ?profile 로 열어 CPU 시간 창(frame, cpu, update, draw)의 꼴과, 타이머 질의가 되면 엔진 범위(frame, toonDrawQueue, postProcess, statistics)의 GPU 시간,
//   2D 와 툰 렌더러를 더한 그리기 수를 본다.
// - 게임이 연 범위(water 안에 inner)가 이름대로 모이고 안 범위의 total 이 바깥 범위의 total 을 넘지 않는지, 끄면 null 로 돌아가는지 본다.
// - 타이머 질의 확장을 숨긴 페이지(질의가 없는 기기)는 GPU 값 없이 CPU 시간과 그리기 수만 내는지 본다.
// - 찍기 모드와 함께 켜면 찍을 때 콘솔에 "[Engine] 프레임 프로파일" 줄을 남기는지 본다.
// - 크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html", ".png": "image/png", ".jpg": "image/jpeg", ".ttf": "font/ttf", ".woff2": "font/woff2", ".glb": "model/gltf-binary" };
const SCOPE_PAGE_SOURCE = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}canvas{position:absolute;left:0;top:0;width:100%;height:100%}</style><canvas id="mainCanvas"></canvas>
<script type="module">
const { Engine, EngineConfiguration, Scene, Rect, Vector2 } = await import("/import.js");
class ScopeScene extends Scene {
	draw(graphic) {
		super.draw(graphic);
		graphic.beginGpuScope("water");
		graphic.setFillColor("#3080c0");
		graphic.drawRect(Rect.create(0, 0, 640, 360));
		graphic.flushBatch();
		graphic.beginGpuScope("inner");
		graphic.setFillColor("#c08030");
		graphic.drawRect(Rect.create(100, 100, 200, 100));
		graphic.flushBatch();
		graphic.endGpuScope();
		graphic.endGpuScope();
	}
}
const engineConfiguration = new EngineConfiguration();
engineConfiguration.canvasId = "mainCanvas";
engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
engineConfiguration.useFrameProfiler = window.location.search.includes("useFrameProfiler");
const engine = new Engine(engineConfiguration);
engine.run(new ScopeScene());
</script>`;

const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
	if (requestPath === "/scope.html") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end(SCOPE_PAGE_SOURCE);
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--mute-audio"] });

//==============================================================================
// 페이지를 열고 엔진 프레임이 frameCount 를 넘을 때까지 기다리기.
//==============================================================================
async function openPage(pagePath, frameCount, isTimerQueryHidden) {
	const page = await browser.newPage();
	await page.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
	const errorList = [];
	const consoleList = [];
	page.on("pageerror", (error) => errorList.push(error.message));
	page.on("console", (message) => consoleList.push(message.text()));
	if (isTimerQueryHidden) {
		await page.evaluateOnNewDocument(() => {
			const originalGetExtension = WebGL2RenderingContext.prototype.getExtension;
			WebGL2RenderingContext.prototype.getExtension = function (name) {
				if (name === "EXT_disjoint_timer_query_webgl2") {
					return null;
				}
				return originalGetExtension.call(this, name);
			};
		});
	}
	await gotoPage(page, "http://127.0.0.1:" + port + pagePath);
	await page.waitForFunction((minimumFrameNumber) => globalThis.vanillaEngine !== undefined && globalThis.vanillaEngine.getFrameNumber() > minimumFrameNumber, { timeout: 60000 }, frameCount);
	return { page, errorList, consoleList };
}

//==============================================================================
// 시간 통계 꼴 보기.
//==============================================================================
function checkStatistics(statistics, label) {
	check(statistics !== null && typeof statistics === "object", label + " 통계가 있다");
	check(statistics.sampleCount > 0, label + " 값이 들었다 (" + statistics.sampleCount + ")");
	check(statistics.median >= 0 && statistics.median <= statistics.percentile90 && statistics.percentile90 <= statistics.maximum, label + " 가운데 <= 90% <= 최대 (" + statistics.median + ", " + statistics.percentile90 + ", " + statistics.maximum + ")");
}

try {
	// 꺼짐: 설정도 쿼리도 없으면 null, window 값 없음. ?profile=0 도 켜지 않는다.
	for (const pagePath of ["/scope.html", "/scope.html?profile=0"]) {
		const { page, errorList } = await openPage(pagePath, 5, false);
		const offState = await page.evaluate(() => {
			const engine = globalThis.vanillaEngine;
			return { profile: engine.readFrameProfile(), isEnabled: engine.isFrameProfilerEnabled(), hasWindowValue: "vanillaFrameProfile" in window };
		});
		checkEqual(offState.profile, null, pagePath + " 꺼져 있으면 readFrameProfile 이 null");
		checkEqual(offState.isEnabled, false, pagePath + " 꺼져 있다");
		checkEqual(offState.hasWindowValue, false, pagePath + " window.vanillaFrameProfile 이 없다");
		checkEqual(errorList.length, 0, pagePath + " 페이지 오류 없음 " + errorList.join(" | "));
		await page.close();
	}

	// 툰 예제: CPU 시간 창, 엔진 GPU 범위, 그리기 수.
	const toonPage = await openPage("/examples/toonpost/index.html?profile", 90, false);
	const toonProfile = await toonPage.page.evaluate(() => window.vanillaFrameProfile);
	checkStatistics(toonProfile.frameTime, "toonpost frame");
	checkStatistics(toonProfile.cpuTime, "toonpost cpu");
	checkStatistics(toonProfile.updateTime, "toonpost update");
	checkStatistics(toonProfile.drawTime, "toonpost draw");
	check(toonProfile.updateTime.maximum <= toonProfile.cpuTime.maximum + 0.001 && toonProfile.drawTime.maximum <= toonProfile.cpuTime.maximum + 0.001, "갈래 시간이 CPU 시간을 넘지 않는다");
	check(toonProfile.drawCallCount > 0 && toonProfile.triangleCount > 100, "그리기 수에 툰 렌더러가 든다 (드로우 콜 " + toonProfile.drawCallCount + ", 삼각형 " + toonProfile.triangleCount + ")");
	console.log("toonpost 타이머 질의 " + toonProfile.isGpuTimerSupported);
	if (toonProfile.isGpuTimerSupported) {
		checkStatistics(toonProfile.gpuTime, "toonpost gpu");
		const scopeNameList = toonProfile.gpuScopeList.map((gpuScope) => gpuScope.name);
		checkEqual(scopeNameList[0], "frame", "첫 범위는 frame");
		for (const scopeName of ["toonDrawQueue", "postProcess", "statistics"]) {
			check(scopeNameList.includes(scopeName), "엔진 범위 " + scopeName + " (" + scopeNameList.join(", ") + ")");
		}
		for (const gpuScope of toonProfile.gpuScopeList) {
			check(gpuScope.selfTime.median <= gpuScope.totalTime.median + 0.000001, gpuScope.name + " self <= total");
			console.log("toonpost gpu." + gpuScope.name + " " + gpuScope.totalTime.median.toFixed(3) + " / " + gpuScope.totalTime.percentile90.toFixed(3) + " / " + gpuScope.totalTime.maximum.toFixed(3) + " ms");
		}
		console.log("toonpost cpu " + toonProfile.cpuTime.median.toFixed(3) + " ms, frame " + toonProfile.frameTime.median.toFixed(3) + " ms");
	}
	else {
		checkEqual(toonProfile.gpuTime, null, "질의가 없으면 gpuTime 은 null");
	}
	checkEqual(toonPage.errorList.length, 0, "toonpost 페이지 오류 없음 " + toonPage.errorList.join(" | "));
	await toonPage.page.close();

	// 게임이 연 범위. (설정으로 켬)
	const scopePage = await openPage("/scope.html?useFrameProfiler", 60, false);
	const scopeProfile = await scopePage.page.evaluate(() => globalThis.vanillaEngine.readFrameProfile());
	if (scopeProfile.isGpuTimerSupported) {
		const waterScope = scopeProfile.gpuScopeList.find((gpuScope) => gpuScope.name === "water");
		const innerScope = scopeProfile.gpuScopeList.find((gpuScope) => gpuScope.name === "inner");
		check(waterScope !== undefined && innerScope !== undefined, "게임 범위 water 와 inner 가 모인다");
		check(innerScope.totalTime.median <= waterScope.totalTime.median + 0.000001, "안 범위 total 이 바깥 범위 total 을 넘지 않는다 (" + innerScope.totalTime.median + " <= " + waterScope.totalTime.median + ")");
		check(waterScope.totalTime.median <= scopeProfile.gpuTime.maximum + 0.000001, "게임 범위가 frame 안에 든다");
	}
	const disabledProfile = await scopePage.page.evaluate(async () => {
		const engine = globalThis.vanillaEngine;
		engine.setFrameProfilerEnabled(false);
		await engine.waitForNextEngineFrame();
		await engine.waitForNextEngineFrame();
		return { profile: engine.readFrameProfile(), windowValue: window.vanillaFrameProfile };
	});
	checkEqual(disabledProfile.profile, null, "끄면 readFrameProfile 이 null");
	checkEqual(disabledProfile.windowValue, null, "끄면 window.vanillaFrameProfile 이 null");
	checkEqual(scopePage.errorList.length, 0, "범위 페이지 오류 없음 " + scopePage.errorList.join(" | "));
	await scopePage.page.close();

	// 질의가 없는 기기.
	const hiddenPage = await openPage("/examples/toonpost/index.html?profile", 40, true);
	const hiddenProfile = await hiddenPage.page.evaluate(() => window.vanillaFrameProfile);
	checkEqual(hiddenProfile.isGpuTimerSupported, false, "질의가 없으면 isGpuTimerSupported 가 false");
	checkEqual(hiddenProfile.gpuTime, null, "질의가 없으면 gpuTime 이 null");
	checkEqual(hiddenProfile.gpuScopeList.length, 0, "질의가 없으면 범위 목록이 비었다");
	checkStatistics(hiddenProfile.cpuTime, "질의 없음 cpu");
	check(hiddenProfile.drawCallCount > 0 && hiddenProfile.triangleCount > 100, "질의가 없어도 그리기 수를 낸다");
	checkEqual(hiddenPage.errorList.length, 0, "질의 없음 페이지 오류 없음 " + hiddenPage.errorList.join(" | "));
	await hiddenPage.page.close();

	// 찍기 모드와 함께. (찍은 화면은 a 요소의 click 을 가로채 버린다)
	const capturePage = await browser.newPage();
	await capturePage.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
	const captureConsoleList = [];
	capturePage.on("console", (message) => captureConsoleList.push(message.text()));
	await capturePage.evaluateOnNewDocument(() => {
		window.captureCount = 0;
		HTMLAnchorElement.prototype.click = function () {
			window.captureCount += 1;
		};
	});
	await gotoPage(capturePage, "http://127.0.0.1:" + port + "/scope.html?profile&capture=30&captureName={frame}");
	await capturePage.waitForFunction(() => window.captureCount >= 1, { timeout: 60000 });
	const profileLine = captureConsoleList.find((text) => text.startsWith("[Engine] 프레임 프로파일 "));
	check(profileLine !== undefined && profileLine.includes("cpu: ") && profileLine.includes("drawCalls: "), "찍기 모드는 프로파일 한 줄을 남긴다 (" + profileLine + ")");
	await capturePage.close();
}
finally {
	await browser.close();
	server.close();
}
finish("frameprofilerchrome");
