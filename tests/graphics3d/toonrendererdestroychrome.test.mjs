//==============================================================================
// 한 컨텍스트의 툰 렌더러 여럿 중 하나를 지운 뒤의 GL 오류 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonrendererdestroychrome.test.mjs)
// - 크롬은 KHR_parallel_shader_compile 을 켠 컨텍스트에서 링크마다 GPU 프로세스에 링크가 끝났는지 묻는 쿼리를 걸고, 끝날 때까지 다시 묻는다.
//   크롬 158 은 그 사이 프로그램을 지우면 지운 프로그램의 링크 결과와 정보를 읽어 GL_INVALID_VALUE(glGetProgramiv: Program object expected)를 남기고,
//   다음 getError 가 그것을 돌려준다. (gles2_cmd_decoder_passthrough.cc ProcessQueries 의 GL_PROGRAM_COMPLETION_QUERY_CHROMIUM 갈래)
//   그래서 병렬 컴파일을 맡긴 채(처음 보는 몸 변형, 미리 짓기) 렌더러를 지우면 남은 렌더러의 다음 프레임에 1281 이 가끔 났다.
// - 헤드리스 크롬(창을 띄우지 않는다)에서 남는 렌더러 A 와 지울 렌더러 B 를 한 컨텍스트에 두고 갈래마다 여러 번:
//   B 를 그리고 바로 지우기(처음 보는 변형을 맡긴 채), B 로 미리 짓기를 맡기고 바로 지우기, A 와 B 를 번갈아 몇 프레임 그리다 지우기,
//   A 다음에 B 를 그리고 빛을 바꿔 다시 그린 뒤 지우기, 짓기를 맡긴 셰이더 프로그램 하나를 바로 지우기(ShaderProgram.destroy).
//   지운 직후, A 의 다음 그리기, 다음 프레임, 미룬 지우기가 끝날 때까지 GL 오류가 없는지, 콘솔에 GL 오류 글이 없는지,
//   B 가 지은 프로그램이 모두 결국 지워지는지(새지 않는지) 본다.
// - 갈래마다 되풀이 수는 TOON_RENDERER_DESTROY_REPEAT_COUNT 로 바꾼다. (기본 12)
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
const repositoryPath = process.env.TOON_RENDERER_DESTROY_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const repeatCount = System.Number(process.env.TOON_RENDERER_DESTROY_REPEAT_COUNT ?? 12);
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
		response.end("<!doctype html><title>renderer destroy</title><body><canvas id=\"canvas\" width=\"160\" height=\"100\"></canvas></body>");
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
const consoleTextList = [];
let results = null;
try {
	const page = await browser.newPage();
	page.on("console", (message) => {
		consoleTextList.push(message.text());
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	results = await page.evaluate(async (repeatCount) => {
		const { ToonRenderer, ToonDrawQueue, ShaderProgram, MeshBuilder, createBoxGeometry, createSphereGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const width = 160;
		const height = 100;
		const canvas = document.getElementById("canvas");
		const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
		const isParallelCompileSupported = ShaderProgram.isParallelCompileSupported(webGL2RenderingContext);
		const waitFrame = () => {
			return new Promise((resolve) => {
				requestAnimationFrame(() => {
					resolve();
				});
			});
		};
		const camera = new Camera3D();
		camera.setPerspective(0.7, 0.1, 50);
		camera.setAspectRatio(width / height);
		camera.lookAt(Vector3.create(1.6, 1.1, 2.6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
		const createMesh = (renderer, index) => {
			const builder = new MeshBuilder();
			const geometry = index % 2 === 0 ? createBoxGeometry(1, 1, 1) : createSphereGeometry(0.6, 12, 8);
			builder.addPart(geometry, Matrix4.createIdentity(), "#e0a050");
			return renderer.createMesh(builder.readArrays());
		};
		const drawFrame = (renderer, mesh) => {
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
			webGL2RenderingContext.viewport(0, 0, width, height);
			renderer.beginFrameWithCamera(camera);
			renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
			renderer.endFrame();
		};
		// 지울 렌더러가 처음 보는 몸 변형을 맡기게 빛을 갈래마다 바꾼다.
		const lightSetupList = [
			(renderer) => {
				renderer.setRimLight([0.5, 0.55, 0.7], 3, 0.2, 1);
			},
			(renderer) => {
				renderer.setShadeRimLight([0.3, 0.2, 0.4], 2);
			},
			(renderer) => {
				renderer.setSpecular(0.5, 32);
			},
			(renderer) => {
				renderer.setShadeRamp([0.2, 0.6], [[0.4, 0.4, 0.5], [1, 1, 1]], [0.05, 0.05], true);
			},
		];

		const rendererA = new ToonRenderer(webGL2RenderingContext);
		const meshA = createMesh(rendererA, 0);
		drawFrame(rendererA, meshA);
		await waitFrame();
		drawFrame(rendererA, meshA);
		await waitFrame();

		// B 가 지은 프로그램과 지운 프로그램을 센다. (렌더러 A 가 상태 캐시를 건 뒤에 감싼다)
		const createdProgramList = [];
		const deletedProgramSet = new Set();
		let isRecording = false;
		const originalCreateProgram = webGL2RenderingContext.createProgram;
		const originalDeleteProgram = webGL2RenderingContext.deleteProgram;
		webGL2RenderingContext.createProgram = (...argumentList) => {
			const program = originalCreateProgram.apply(webGL2RenderingContext, argumentList);
			if (isRecording) {
				createdProgramList.push(program);
			}
			return program;
		};
		webGL2RenderingContext.deleteProgram = (program) => {
			deletedProgramSet.add(program);
			return originalDeleteProgram.call(webGL2RenderingContext, program);
		};
		const countLeftPrograms = () => {
			return createdProgramList.filter((program) => !deletedProgramSet.has(program)).length;
		};

		const scenarioTable = {
			// 처음 보는 몸 변형을 병렬 컴파일에 맡긴 채 지운다.
			drawThenDestroy: async (rendererB, meshB) => {
				drawFrame(rendererB, meshB);
			},
			// 미리 짓기로 맡긴 채 지운다.
			prewarmThenDestroy: async (rendererB, meshB) => {
				const queue = new ToonDrawQueue();
				queue.addMesh(meshB, Matrix4.createIdentity(), { castsShadow: false });
				rendererB.prewarmDrawQueue(queue, { lightFeatureList: [["rim"], ["rim", "shadeRim"], ["intensityLimit"], ["shadeStops", "rim"]] });
			},
			// 두 렌더러를 번갈아 몇 프레임 그리다 지운다.
			alternateThenDestroy: async (rendererB, meshB, repeatIndex) => {
				for (let frame = 0; frame < 1 + (repeatIndex % 3); frame++) {
					drawFrame(rendererA, meshA);
					drawFrame(rendererB, meshB);
					await waitFrame();
				}
				drawFrame(rendererA, meshA);
				drawFrame(rendererB, meshB);
			},
			// A 다음에 B 를 그리고, B 의 빛을 바꿔 다시 그린 뒤 지운다.
			drawAThenBThenDestroy: async (rendererB, meshB) => {
				drawFrame(rendererA, meshA);
				drawFrame(rendererB, meshB);
				lightSetupList[1](rendererB);
				drawFrame(rendererB, meshB);
			},
		};
		const caseList = [];
		const runCase = async (name, createAndDestroy) => {
			const failureList = [];
			let leftProgramCount = 0;
			let waitFrameCount = 0;
			for (let repeatIndex = 0; repeatIndex < repeatCount; repeatIndex++) {
				webGL2RenderingContext.getError();
				createdProgramList.length = 0;
				isRecording = true;
				let exceptionMessage = null;
				let errorBeforeDestroy = 0;
				try {
					errorBeforeDestroy = await createAndDestroy(repeatIndex);
				}
				catch (error) {
					exceptionMessage = String(error.message);
				}
				isRecording = false;
				const errorAfterDestroy = webGL2RenderingContext.getError();
				drawFrame(rendererA, meshA);
				const errorAfterNextDraw = webGL2RenderingContext.getError();
				await waitFrame();
				drawFrame(rendererA, meshA);
				const errorAfterNextFrame = webGL2RenderingContext.getError();
				// 미룬 지우기가 끝날 때까지. (A 는 프레임마다 그린다, 3 초 넘게 남으면 샌 것으로 본다)
				let errorWhileWaiting = 0;
				const startTime = performance.now();
				while (countLeftPrograms() > 0 && performance.now() - startTime < 3000) {
					await waitFrame();
					drawFrame(rendererA, meshA);
					waitFrameCount += 1;
					const error = webGL2RenderingContext.getError();
					if (error !== 0) {
						errorWhileWaiting = error;
					}
				}
				leftProgramCount += countLeftPrograms();
				const errorList = [errorBeforeDestroy, errorAfterDestroy, errorAfterNextDraw, errorAfterNextFrame, errorWhileWaiting];
				if (exceptionMessage !== null || errorList.some((error) => error !== 0)) {
					failureList.push({ repeatIndex, exceptionMessage, errorList });
				}
			}
			caseList.push({ name, failureList, leftProgramCount, waitFrameCount });
		};
		for (const [scenarioName, scenario] of Object.entries(scenarioTable)) {
			await runCase(scenarioName, async (repeatIndex) => {
				const rendererB = new ToonRenderer(webGL2RenderingContext);
				lightSetupList[repeatIndex % lightSetupList.length](rendererB);
				const meshB = createMesh(rendererB, repeatIndex);
				await scenario(rendererB, meshB, repeatIndex);
				const errorBeforeDestroy = webGL2RenderingContext.getError();
				rendererB.deleteMesh(meshB);
				rendererB.destroy();
				return errorBeforeDestroy;
			});
		}
		// 짓기를 맡긴 셰이더 프로그램 하나를 바로 지운다. (갈래마다 다른 소스라 브라우저의 프로그램 캐시에 걸리지 않는다)
		await runCase("deferredShaderProgram", async (repeatIndex) => {
			const vertexShaderSource = "#version 300 es\nin vec4 vertexPosition;\nvoid main() {\n\tgl_Position = vertexPosition * " + (1 + repeatIndex * 0.001).toFixed(4) + ";\n}\n";
			const fragmentShaderSource = "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(" + (repeatIndex / repeatCount).toFixed(4) + ", 0.5, 0.25, 1.0);\n}\n";
			const shaderProgram = new ShaderProgram(webGL2RenderingContext, vertexShaderSource, fragmentShaderSource, null, true);
			webGL2RenderingContext.flush();
			const errorBeforeDestroy = webGL2RenderingContext.getError();
			shaderProgram.destroy();
			return errorBeforeDestroy;
		});
		webGL2RenderingContext.createProgram = originalCreateProgram;
		webGL2RenderingContext.deleteProgram = originalDeleteProgram;
		rendererA.deleteMesh(meshA);
		rendererA.destroy();
		return { isParallelCompileSupported, caseList };
	}, repeatCount);
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

console.log("  병렬 컴파일 확장: " + (results.isParallelCompileSupported ? "있음" : "없음 (지우기를 미루지 않는다)"));
// 갈래마다 다 찍은 뒤에 견준다. (어느 갈래가 몇 번 났는지 한 번에 보게)
for (const result of results.caseList) {
	for (const failure of result.failureList) {
		console.log("  " + result.name + " " + failure.repeatIndex + ": 던짐 " + failure.exceptionMessage + ", GL 오류 [지우기 앞, 지운 뒤, A 다음 그리기, 다음 프레임, 미룬 지우기 기다림] " + JSON.stringify(failure.errorList));
	}
	console.log("  " + result.name + ": " + repeatCount + " 번 중 오류 " + result.failureList.length + " 번, 남은 프로그램 " + result.leftProgramCount + ", 미룬 지우기 기다린 프레임 " + result.waitFrameCount);
}
const glErrorTextList = consoleTextList.filter((text) => text.includes("GL_INVALID") || text.includes("WebGL:"));
for (const text of [...new System.Set(glErrorTextList)]) {
	console.log("  콘솔: " + text + " x" + glErrorTextList.filter((other) => other === text).length);
}
for (const result of results.caseList) {
	check(result.failureList.length === 0, result.name + ": " + repeatCount + " 번 중 GL 오류나 던짐 " + result.failureList.length + " 번");
	check(result.leftProgramCount === 0, result.name + ": 지운 렌더러의 프로그램이 모두 지워짐 (남은 것 " + result.leftProgramCount + ")");
}
check(glErrorTextList.length === 0, "콘솔에 GL 오류 글 없음 (" + glErrorTextList.length + " 줄)");
console.log("툰 렌더러 지우기 크롬 시험 통과 (" + checkCount + " 검사)");
