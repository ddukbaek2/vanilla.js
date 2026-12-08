//==============================================================================
// 짓기를 맡긴 셰이더 프로그램 지우기 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/shaderprogramdeletechrome.test.mjs)
// - 크롬은 KHR_parallel_shader_compile 을 켠 컨텍스트에서 링크마다 GPU 프로세스에 링크가 끝났는지 묻는 쿼리를 건다.
//   그 사이 프로그램을 지우면 GPU 프로세스가 지운 프로그램의 링크 결과를 읽어 GL_INVALID_VALUE(1281)를 남기고, 상관없는 다음 getError 가 그것을 돌려준다.
//   ShaderProgram 은 링크 결과를 브라우저가 받았는지(COMPLETION_STATUS_KHR) 묻고, 아직이면 GL 의 지우기를 받은 뒤로 미룬다. (ShaderProgram.deleteProgramAfterLink)
// - 헤드리스 크롬(창을 띄우지 않는다)의 한 컨텍스트에서 확장을 켜고 갈래마다 여러 번(소스를 매번 바꿔 브라우저 프로그램 캐시에 걸리지 않게):
//   짓기를 맡긴 ShaderProgram 을 바로 지우기, 짓기를 맡기고 몇 프레임 뒤 아직 안 끝났으면 지우기, 링크에 실패할 짓기를 맡기고 바로 finishBuild,
//   그 자리에서 짓다가 링크에 실패하기(생성자).
//   지운 직후, 다른 프로그램으로 그린 뒤, 다음 프레임, 미룬 지우기가 끝날 때까지 getError 가 0 인지, 지운 프로그램이 결국 GL 에서 지워지는지(isProgram) 본다.
// - 갈래마다 되풀이 수는 SHADER_PROGRAM_DELETE_REPEAT_COUNT(기본 8), 다른 저장소를 시험하려면 SHADER_PROGRAM_DELETE_REPOSITORY_PATH.
//   크롬 경로는 CHROME_PATH 로 바꿀 수 있다. puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
// - 깃허브 액션의 리눅스와 윈도우 크롬(SwiftShader)에는 KHR_parallel_shader_compile 이 없다. 기계의 사정이라 확장이 없으면 확장 있음 확인만 건너뛰고 줄을 찍는다.
//   확장이 없는 기계는 VANILLA_TEST_HIDE_PARALLEL_COMPILE=1 로 흉내 낸다. (getExtension 이 그 이름에 null)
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
const repositoryPath = path.resolve(process.env.SHADER_PROGRAM_DELETE_REPOSITORY_PATH ?? path.join(path.dirname(url.fileURLToPath(import.meta.url)), "../.."));
const repeatCount = Number(process.env.SHADER_PROGRAM_DELETE_REPEAT_COUNT ?? 8);
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

//==============================================================================
// 저장소를 내주는 서버. (모듈은 file:// 로 못 불러온다)
//==============================================================================
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>shader program delete</title><body><canvas id=\"canvas\" width=\"64\" height=\"64\"></canvas></body>");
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
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
const consoleTextList = [];
let result = null;
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		consoleTextList.push(message.text());
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async (repeatCount, isParallelHidden) => {
		const { ShaderProgram } = await import("/import.js");
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
		if (isParallelHidden) {
				const getExtension = webGL2RenderingContext.getExtension.bind(webGL2RenderingContext);
				webGL2RenderingContext.getExtension = (name) => name === "KHR_parallel_shader_compile" ? null : getExtension(name);
			}
			const isParallelCompileSupported = ShaderProgram.isParallelCompileSupported(webGL2RenderingContext);
		const waitFrame = () => {
			return new Promise((resolve) => {
				requestAnimationFrame(() => {
					resolve();
				});
			});
		};
		// 지운 쪽과 상관없는 그리기. (미리 다 지은 프로그램과 삼각형 하나)
		const drawVertexSource = "#version 300 es\nin vec2 vertexPosition;\nvoid main() {\n\tgl_Position = vec4(vertexPosition, 0.0, 1.0);\n}\n";
		const drawFragmentSource = "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(0.2, 0.6, 0.9, 1.0);\n}\n";
		const drawProgram = new ShaderProgram(webGL2RenderingContext, drawVertexSource, drawFragmentSource, { vertexPosition: 0 });
		const vertexBuffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, vertexBuffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, 0, 1]), webGL2RenderingContext.STATIC_DRAW);
		const vertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(vertexArray);
		webGL2RenderingContext.enableVertexAttribArray(0);
		webGL2RenderingContext.vertexAttribPointer(0, 2, webGL2RenderingContext.FLOAT, false, 0, 0);
		webGL2RenderingContext.bindVertexArray(null);
		const drawOther = () => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, 64, 64);
			webGL2RenderingContext.clearColor(0, 0, 0, 1);
			webGL2RenderingContext.clear(webGL2RenderingContext.COLOR_BUFFER_BIT);
			drawProgram.useProgram();
			webGL2RenderingContext.bindVertexArray(vertexArray);
			webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, 0, 3);
			webGL2RenderingContext.bindVertexArray(null);
		};
		// 갈래와 차례마다 다른 소스. (isLinkBroken 이면 정점의 out 과 조각의 in 꼴이 달라 링크에 실패한다)
		const makeSourcePair = (caseIndex, repeatIndex, isLinkBroken) => {
			const scale = (1 + caseIndex * 0.01 + repeatIndex * 0.0001).toFixed(5);
			const vertexSource = "#version 300 es\nin vec4 vertexPosition;\nout " + (isLinkBroken ? "vec3" : "vec2") + " shade;\nvoid main() {\n\tshade = " + (isLinkBroken ? "vertexPosition.xyz" : "vertexPosition.xy") + ";\n\tgl_Position = vertexPosition * " + scale + ";\n}\n";
			const fragmentSource = "#version 300 es\nprecision highp float;\nin vec2 shade;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(shade, " + (repeatIndex / repeatCount).toFixed(4) + ", 1.0);\n}\n";
			return { vertexSource, fragmentSource };
		};
		// 지운 프로그램을 적어 두려고 createProgram 을 감싼다. (지운 뒤 isProgram 이 거짓이 되는지 본다)
		const originalCreateProgram = webGL2RenderingContext.createProgram;
		let lastCreatedProgram = null;
		webGL2RenderingContext.createProgram = function () {
			lastCreatedProgram = originalCreateProgram.call(this);
			return lastCreatedProgram;
		};
		const caseList = [];
		let errorBeforeThrow = 0;
		const runCase = async (name, caseIndex, scenario) => {
			const failureList = [];
			let leftProgramCount = 0;
			let maximumWaitFrameCount = 0;
			for (let repeatIndex = 0; repeatIndex < repeatCount; repeatIndex++) {
				drawOther();
				await waitFrame();
				webGL2RenderingContext.getError();
				lastCreatedProgram = null;
				let exceptionMessage = "";
				// 갈래는 지우기 앞의 GL 오류를 돌려준다. (던지는 갈래는 던지기 앞에 errorBeforeThrow 에 적는다)
				errorBeforeThrow = 0;
				const errorBeforeDelete = await scenario(caseIndex, repeatIndex).catch((error) => {
					exceptionMessage = String(error.message);
					return errorBeforeThrow;
				});
				const deletedProgram = lastCreatedProgram;
				const errorAfterDelete = webGL2RenderingContext.getError();
				drawOther();
				const errorAfterOtherDraw = webGL2RenderingContext.getError();
				await waitFrame();
				drawOther();
				const errorAfterNextFrame = webGL2RenderingContext.getError();
				// 미룬 지우기가 끝날 때까지 프레임마다 그리며 본다. (120 프레임까지)
				let waitError = 0;
				let waitFrameCount = 0;
				while (deletedProgram !== null && webGL2RenderingContext.isProgram(deletedProgram) && waitFrameCount < 120) {
					await waitFrame();
					drawOther();
					waitFrameCount++;
					const error = webGL2RenderingContext.getError();
					if (error !== 0 && waitError === 0) {
						waitError = error;
					}
				}
				maximumWaitFrameCount = Math.max(maximumWaitFrameCount, waitFrameCount);
				// 미룬 지우기를 끝낸 뒤 한 프레임 더. (지운 직후에 난 오류도 잡는다)
				await waitFrame();
				drawOther();
				const errorAfterSettled = webGL2RenderingContext.getError();
				if (deletedProgram === null || webGL2RenderingContext.isProgram(deletedProgram)) {
					leftProgramCount++;
				}
				const errorList = [errorBeforeDelete, errorAfterDelete, errorAfterOtherDraw, errorAfterNextFrame, waitError, errorAfterSettled];
				const isExpectedException = name.includes("LinkFailure") ? exceptionMessage.startsWith("ShaderProgram link failed") : exceptionMessage === "";
				if (!isExpectedException || errorList.some((error) => error !== 0)) {
					failureList.push({ repeatIndex, exceptionMessage, errorList });
				}
			}
			caseList.push({ name, failureList, leftProgramCount, maximumWaitFrameCount });
		};
		// 짓기를 맡긴 ShaderProgram 을 바로 지운다.
		await runCase("deferredDestroy", 0, async (caseIndex, repeatIndex) => {
			const { vertexSource, fragmentSource } = makeSourcePair(caseIndex, repeatIndex, false);
			const shaderProgram = new ShaderProgram(webGL2RenderingContext, vertexSource, fragmentSource, null, true);
			webGL2RenderingContext.flush();
			const error = webGL2RenderingContext.getError();
			shaderProgram.destroy();
			return error;
		});
		// 짓기를 맡기고 다른 그리기와 한 프레임을 보낸 뒤, 아직 안 끝났으면 지운다. (끝났으면 끝낸 뒤 지운다)
		await runCase("deferredDestroyAfterFrame", 1, async (caseIndex, repeatIndex) => {
			const { vertexSource, fragmentSource } = makeSourcePair(caseIndex, repeatIndex, false);
			const shaderProgram = new ShaderProgram(webGL2RenderingContext, vertexSource, fragmentSource, null, true);
			drawOther();
			await waitFrame();
			const error = webGL2RenderingContext.getError();
			if (shaderProgram.isBuildComplete()) {
				shaderProgram.finishBuild();
			}
			shaderProgram.destroy();
			return error;
		});
		// 링크에 실패할 짓기를 맡기고 바로 끝낸다. (finishBuild 가 프로그램을 지우고 던진다)
		await runCase("deferredLinkFailure", 2, async (caseIndex, repeatIndex) => {
			const { vertexSource, fragmentSource } = makeSourcePair(caseIndex, repeatIndex, true);
			const shaderProgram = new ShaderProgram(webGL2RenderingContext, vertexSource, fragmentSource, null, true);
			webGL2RenderingContext.flush();
			errorBeforeThrow = webGL2RenderingContext.getError();
			shaderProgram.finishBuild();
			return errorBeforeThrow;
		});
		// 그 자리에서 짓다가 링크에 실패한다. (생성자가 프로그램을 지우고 던진다)
		await runCase("immediateLinkFailure", 3, async (caseIndex, repeatIndex) => {
			const { vertexSource, fragmentSource } = makeSourcePair(caseIndex, repeatIndex, true);
			errorBeforeThrow = webGL2RenderingContext.getError();
			new ShaderProgram(webGL2RenderingContext, vertexSource, fragmentSource);
			return errorBeforeThrow;
		});
		webGL2RenderingContext.createProgram = originalCreateProgram;
		drawProgram.destroy();
		webGL2RenderingContext.deleteVertexArray(vertexArray);
		webGL2RenderingContext.deleteBuffer(vertexBuffer);
		return { isParallelCompileSupported, caseList };
	}, repeatCount, process.env.VANILLA_TEST_HIDE_PARALLEL_COMPILE === "1");
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

if (result.isParallelCompileSupported) {
	check(true, "병렬 컴파일 확장(KHR_parallel_shader_compile)이 있다");
}
else {
	console.log("[건너뜀] 병렬 컴파일 확장이 없어 이 길은 보지 않음");
}
// 갈래마다 다 찍은 뒤에 견준다. (어느 갈래가 몇 번 났는지 한 번에 보게)
for (const caseResult of result.caseList) {
	for (const failure of caseResult.failureList) {
		console.log("  " + caseResult.name + " " + failure.repeatIndex + ": 던짐 '" + failure.exceptionMessage.slice(0, 80) + "', GL 오류 [지우기 앞, 지운 뒤, 다른 그리기, 다음 프레임, 미룬 지우기 기다림, 끝난 뒤] " + JSON.stringify(failure.errorList));
	}
	console.log("  " + caseResult.name + ": " + repeatCount + " 번 중 실패 " + caseResult.failureList.length + " 번, 남은 프로그램 " + caseResult.leftProgramCount + ", 미룬 지우기 기다린 프레임 최대 " + caseResult.maximumWaitFrameCount);
}
const glErrorTextList = consoleTextList.filter((text) => text.includes("GL_INVALID") || text.includes("WebGL:"));
for (const text of [...new Set(glErrorTextList)]) {
	console.log("  콘솔: " + text + " x" + glErrorTextList.filter((other) => other === text).length);
}
for (const caseResult of result.caseList) {
	checkEqual(caseResult.failureList.length, 0, caseResult.name + ": " + repeatCount + " 번 중 GL 오류나 뜻밖의 던짐");
	checkEqual(caseResult.leftProgramCount, 0, caseResult.name + ": 지운 프로그램이 GL 에서 지워짐 (남은 것)");
}
checkEqual(glErrorTextList.length, 0, "콘솔에 GL 오류 글 없음");
finish("shaderprogramdeletechrome");
