//==============================================================================
// 엔진 화면 판(실행 중 화면 MSAA)의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/screenmsaachrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 엔진을 screenMsaaPath engine 과 canvas(기본) 로 돌려 같은 장면을 찍고 견준다.
//   0. 길을 고르지 않은 엔진은 canvas 길이고 캔버스 컨텍스트 속성 antialias 가 참이라 지금까지와 같다. (canvas 길로 지은 것과 PNG 바이트까지 같다)
//   1. 보통 단계(화면 MSAA 4)의 engine 길과 canvas 길(캔버스 antialias)이 PNG 바이트까지 같다.
//   2. antialias false 인 엔진은 두 길 모두 MSAA 없이 같은 그림이다.
//   3. engine 길에서 실행 중 화면 MSAA 를 4 → 0 → 2 → 4 로 바꾸면 다음 프레임부터 걸린다. (getScreenSampleCount, 그림이 바뀌고 4 로 돌아오면 처음과 같다)
//   4. engine 길에서 캔버스 컨텍스트 속성 antialias 는 false, 그리는 중의 FRAMEBUFFER_BINDING 은 null(캔버스)로 보이고,
//      그리는 중에 readPixels 로 화면을 읽을 수 있다. (멀티샘플 판을 풀어 읽는다) bindFramebuffer(null) 로 그린 것이 화면에 남는다.
//   5. canvas 길에서 화면 MSAA 를 끄면 isScreenMsaaRestartPending 이 참이 되고 지금 그림은 그대로다.
// - puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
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
		response.end("<!doctype html><title>screenmsaa</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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

//==============================================================================
// 한 경우를 페이지 하나에서 돌리기. (찍은 그림과 읽은 값을 돌려준다)
//==============================================================================
async function runCase(caseOptions) {
	const page = await browser.newPage();
	await page.setViewport({ width: 320, height: 180, deviceScaleFactor: 1 });
	const errorList = [];
	page.on("pageerror", (error) => errorList.push(error.message));
	page.on("console", (message) => {
		if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
			errorList.push(message.text());
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	const result = await page.evaluate(async (caseOptions) => {
		const { Engine, EngineConfiguration, Scene, Rect, Vector2, QualityItem } = await import("/import.js");
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(320, 180);
		if (caseOptions.screenMsaaPath !== undefined) {
			engineConfiguration.screenMsaaPath = caseOptions.screenMsaaPath;
		}
		if (caseOptions.antialias === false) {
			engineConfiguration.antialias = false;
		}
		const engine = new Engine(engineConfiguration);
		const graphic = engine.getGraphic();
		const webGL2RenderingContext = graphic.getWebGL2RenderingContext();
		const supportedSampleCountList = Array.from(webGL2RenderingContext.getInternalformatParameter(webGL2RenderingContext.RENDERBUFFER, webGL2RenderingContext.RGB8, webGL2RenderingContext.SAMPLES));
		const output = { sampleCountList: [], isTwoSamplesSupported: supportedSampleCountList.includes(2), captureList: [], drawBinding: undefined, middlePixel: null, contextAntialias: webGL2RenderingContext.getContextAttributes().antialias, screenMsaaPath: graphic.getScreenMsaaPath(), glErrorList: [] };
		let isProbeRequested = false;
		// 가장자리가 계단지는 바깥 삼각형. (엔진 2D 도형은 셰이더로 가장자리를 부드럽게 그려 MSAA 로 바뀌지 않는다)
		let triangleProgram = null;
		let triangleVertexArray = null;
		const drawTriangles = (webGL2RenderingContext) => {
			if (triangleProgram === null) {
				const compile = (type, source) => {
					const shader = webGL2RenderingContext.createShader(type);
					webGL2RenderingContext.shaderSource(shader, source);
					webGL2RenderingContext.compileShader(shader);
					return shader;
				};
				triangleProgram = webGL2RenderingContext.createProgram();
				webGL2RenderingContext.attachShader(triangleProgram, compile(webGL2RenderingContext.VERTEX_SHADER, "#version 300 es\nin vec2 position;\nvoid main() { gl_Position = vec4(position, 0.0, 1.0); }"));
				webGL2RenderingContext.attachShader(triangleProgram, compile(webGL2RenderingContext.FRAGMENT_SHADER, "#version 300 es\nprecision mediump float;\nout vec4 outputColor;\nvoid main() { outputColor = vec4(0.25, 0.75, 0.375, 1.0); }"));
				webGL2RenderingContext.linkProgram(triangleProgram);
				triangleVertexArray = webGL2RenderingContext.createVertexArray();
				webGL2RenderingContext.bindVertexArray(triangleVertexArray);
				const buffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, new Float32Array([-0.9, -0.8, -0.2, 0.9, 0.1, -0.7, 0.3, 0.6, 0.95, 0.2, 0.5, -0.9]), webGL2RenderingContext.STATIC_DRAW);
				const positionLocation = webGL2RenderingContext.getAttribLocation(triangleProgram, "position");
				webGL2RenderingContext.enableVertexAttribArray(positionLocation);
				webGL2RenderingContext.vertexAttribPointer(positionLocation, 2, webGL2RenderingContext.FLOAT, false, 0, 0);
			}
			webGL2RenderingContext.useProgram(triangleProgram);
			webGL2RenderingContext.bindVertexArray(triangleVertexArray);
			webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 6);
		};
		let drawCount = 0;
		let resolveDrawn = null;
		const drawnPromise = new Promise((resolve) => {
			resolveDrawn = resolve;
		});
		class MainScene extends Scene {
			draw(graphic) {
				super.draw(graphic);
				drawCount += 1;
				if (drawCount === 3) {
					resolveDrawn();
				}
				graphic.setFillColor("#203040");
				graphic.drawRect(Rect.create(0, 0, 320, 180));
				graphic.pushState();
				graphic.translate(160, 90);
				graphic.rotate(0.37);
				graphic.setFillColor("#f0c040");
				graphic.drawRect(Rect.create(-60, -30, 120, 60));
				graphic.popState();
				graphic.setFillColor("#40c0f0");
				graphic.drawCircle({ x: 70, y: 60 }, 31.3);
				graphic.runExternalPass(drawTriangles, { clearDepth: false });
				if (caseOptions.isProbeEnabled && isProbeRequested) {
					isProbeRequested = false;
					graphic.flushBatch();
					output.drawBinding = webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING);
					const pixel = new Uint8Array(4);
					webGL2RenderingContext.readPixels(160, 90, 1, 1, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, pixel);
					output.middlePixel = Array.from(pixel);
					// 캔버스를 묶고 바로 그린 사각형. (화면 판으로 가야 화면에 남는다)
					webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
					webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
					webGL2RenderingContext.scissor(280, 10, 20, 20);
					webGL2RenderingContext.clearColor(1, 0, 0, 1);
					webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
					webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
				}
			}
		}
		engine.run(new MainScene());
		await drawnPromise;
		const qualitySettings = engine.getQualitySettings();
		const sampleCountStepList = caseOptions.sampleCountStepList;
		for (let stepIndex = 0; stepIndex < sampleCountStepList.length; ++stepIndex) {
			const sampleCount = sampleCountStepList[stepIndex];
			if (sampleCount !== null) {
				qualitySettings.setValue(QualityItem.screenMsaaSampleCount, sampleCount);
			}
			const dataUrl = await engine.requestFrameCapture(engine.getFrameNumber() + 2);
			output.captureList.push(dataUrl);
			output.sampleCountList.push(graphic.getScreenSampleCount());
			output.glErrorList.push(webGL2RenderingContext.getError());
		}
		isProbeRequested = true;
		const probeDataUrl = await engine.requestFrameCapture(engine.getFrameNumber());
		output.probeCapture = probeDataUrl;
		// 찍은 그림의 같은 자리 화소. (readPixels 는 아래가 0, 그림은 위가 0)
		const probeImage = new Image();
		probeImage.src = probeDataUrl;
		await probeImage.decode();
		const probeCanvas = document.createElement("canvas");
		probeCanvas.width = probeImage.width;
		probeCanvas.height = probeImage.height;
		const probeContext = probeCanvas.getContext("2d");
		probeContext.drawImage(probeImage, 0, 0);
		output.capturedMiddlePixel = Array.from(probeContext.getImageData(160, probeImage.height - 1 - 90, 1, 1).data);
		output.captureSize = [probeImage.width, probeImage.height];
		output.resolvePath = graphic.getScreenMsaaResolvePath();
		output.isRestartPending = graphic.isScreenMsaaRestartPending();
		output.drawBindingIsNull = output.drawBinding === null;
		delete output.drawBinding;
		return output;
	}, caseOptions);
	await page.close();
	result.errorList = errorList;
	return result;
}

try {
	const engineResult = await runCase({ screenMsaaPath: "engine", sampleCountStepList: [null, 0, 2, 4], isProbeEnabled: false });
	const canvasResult = await runCase({ screenMsaaPath: "canvas", sampleCountStepList: [null, 0], isProbeEnabled: false });
	const engineOffResult = await runCase({ screenMsaaPath: "engine", antialias: false, sampleCountStepList: [null], isProbeEnabled: false });
	const canvasOffResult = await runCase({ screenMsaaPath: "canvas", antialias: false, sampleCountStepList: [null], isProbeEnabled: false });
	const probeResult = await runCase({ screenMsaaPath: "engine", sampleCountStepList: [null], isProbeEnabled: true });
	const defaultResult = await runCase({ sampleCountStepList: [null, 0], isProbeEnabled: false });
	for (const result of [engineResult, canvasResult, engineOffResult, canvasOffResult, probeResult, defaultResult]) {
		check(result.errorList.length === 0, "페이지 오류 없음 " + result.errorList.join(" | "));
		check(result.glErrorList.every((error) => error === 0), "GL 오류 없음 " + result.glErrorList.join(","));
	}

	// 0. 길을 고르지 않으면 canvas 길이고 지금까지와 같다.
	check(defaultResult.screenMsaaPath === "canvas", "길을 고르지 않으면 canvas 길 (" + defaultResult.screenMsaaPath + ")");
	check(defaultResult.contextAntialias === true, "길을 고르지 않은 엔진의 캔버스 antialias 는 지금까지처럼 참");
	check(defaultResult.captureList[0] === canvasResult.captureList[0], "길을 고르지 않은 엔진은 canvas 길로 지은 것과 PNG 바이트까지 같다");
	check(defaultResult.sampleCountList[1] === 4 && defaultResult.isRestartPending === true, "길을 고르지 않은 엔진에서 화면 MSAA 를 끄면 다음 실행부터 걸린다");

	// 1. 보통 단계의 두 길이 같다.
	check(engineResult.contextAntialias === false, "engine 길은 캔버스를 antialias 없이 짓는다");
	check(canvasResult.contextAntialias === true, "canvas 길은 보통 단계에서 캔버스 antialias 를 켠다");
	check(engineResult.sampleCountList[0] === 4, "engine 길 보통 단계 화면 표본 수 4 (" + engineResult.sampleCountList[0] + ")");
	check(canvasResult.sampleCountList[0] === 4, "canvas 길 보통 단계 화면 표본 수 4 (" + canvasResult.sampleCountList[0] + ")");
	check(engineResult.resolvePath === "direct", "알파 없는 캔버스는 블릿 한 번으로 푼다 (" + engineResult.resolvePath + ")");
	check(engineResult.captureList[0] === canvasResult.captureList[0], "보통 단계 engine 길과 canvas 길이 PNG 바이트까지 같다");

	// 2. antialias false 는 두 길 모두 MSAA 없이 같다.
	check(engineOffResult.sampleCountList[0] === 0 && canvasOffResult.sampleCountList[0] === 0, "antialias false 면 화면 표본 수 0");
	check(engineOffResult.captureList[0] === canvasOffResult.captureList[0], "antialias false 의 두 길이 같다");
	check(engineOffResult.captureList[0] !== engineResult.captureList[0], "MSAA 없는 그림은 MSAA 4 그림과 다르다");

	// 3. 실행 중 바꾸기.
	// 표본 2 를 받지 않는 기기(소프트웨어 렌더러는 4 만 받는다)에서는 GL 이 그 위의 수 4 로 짓는다.
	const twoSampleCount = engineResult.isTwoSamplesSupported ? 2 : 4;
	check(engineResult.sampleCountList.join(",") === "4,0," + twoSampleCount + ",4", "실행 중 표본 수 4 → 0 → 2 → 4 (" + engineResult.sampleCountList.join(",") + ")");
	check(engineResult.captureList[1] === engineOffResult.captureList[0], "실행 중 0 으로 바꾸면 antialias false 로 지은 엔진과 같다");
	check(engineResult.captureList[2] !== engineResult.captureList[1] && (engineResult.captureList[2] !== engineResult.captureList[0]) === engineResult.isTwoSamplesSupported, "표본 2 는 0, 4 와 다르다 (2 를 받지 않는 기기에서는 4 와 같다)");
	check(engineResult.captureList[3] === engineResult.captureList[0], "다시 4 로 바꾸면 처음과 같다");

	// 4. 화면 판을 캔버스처럼 보이기.
	check(probeResult.drawBindingIsNull, "그리는 중의 FRAMEBUFFER_BINDING 은 null(캔버스)로 보인다");
	check(probeResult.captureSize.join("x") === "320x180", "캔버스 320x180 (" + probeResult.captureSize.join("x") + ")");
	check(probeResult.middlePixel !== null && probeResult.middlePixel.join(",") === probeResult.capturedMiddlePixel.join(",") && probeResult.middlePixel[0] > probeResult.middlePixel[2], "그리는 중에 readPixels 로 읽은 화면 가운데가 찍은 그림과 같다 (" + probeResult.middlePixel + " / " + probeResult.capturedMiddlePixel + ")");
	check(probeResult.probeCapture !== probeResult.captureList[0], "bindFramebuffer(null) 로 비운 빨간 칸이 화면에 남는다");

	// 5. canvas 길의 다음 실행.
	check(canvasResult.sampleCountList[1] === 4 && canvasResult.isRestartPending === true, "canvas 길에서 끄면 지금은 그대로 4 이고 다음 실행부터 걸린다");
	check(canvasResult.captureList[1] === canvasResult.captureList[0], "canvas 길에서 끈 뒤에도 지금 그림은 그대로다");
	check(engineResult.isRestartPending === false, "engine 길은 다음 실행을 기다리지 않는다");
}
finally {
	await browser.close();
	server.close();
}
console.log("엔진 화면 판 크롬 시험 통과 (" + checkCount + " 검사)");
