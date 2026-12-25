//==============================================================================
// 툰 후처리 패스를 지운 뒤 다음 프레임의 GL 오류 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/toonpassdestroychrome.test.mjs)
// - GL 은 쓰는 중인 프로그램을 지워도 풀 때까지 쓰는 프로그램(CURRENT_PROGRAM)으로 남겨 두고, 지운 프로그램을 다시 쓰게 하면 INVALID_OPERATION 이다.
//   상태를 적어 두었다 되돌리는 그리기(ToonRenderer, ToonScreenOutline, ToonVfx)가 다음 프레임에 그것을 다시 걸면 오류가 난다.
// - 뼈 행렬 블록 버퍼(JointBlockBuffer)는 JOINT_BLOCK_BINDING 자리에 늘 버퍼가 묶여 있어야 한다. 묶인 버퍼를 지우면 GL 이 자리를 비워
//   JointBlock 을 쓰는 다른 렌더러의 그리기가 INVALID_OPERATION 이다. (화면 바깥선, 모서리 어둠의 미리 그리기를 지운 뒤)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 패스마다 한 프레임 그리고 지운 뒤, 툰 렌더러로 한 프레임 더 그려 GL 오류가 없는지 본다.
//   패스: 합성(FXAA 없음), FXAA, 후처리 뒤 그리기의 옮기기, FXAA 와 후처리 뒤 그리기, 블룸(BloomEffect), 다단 블룸(MultiLevelBloomEffect),
//   모서리 어둠(GTAO 세 패스와 미리 그리기), 화면 바깥선(ToonScreenOutline), 셰이더 프로그램 하나(ShaderProgram.destroy).
// - 컨텍스트 둘에서 한다: 툰 렌더러가 생성 때 상태 캐시(WebGLStateCache)를 거는 것과, 렌더러보다 먼저 캐시를 건 것. (엔진의 Graphic 처럼)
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
const repositoryPath = process.env.TOON_PASS_DESTROY_REPOSITORY_PATH ?? path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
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
		response.end("<!doctype html><title>pass destroy</title><body><canvas id=\"plainCanvas\" width=\"160\" height=\"100\"></canvas><canvas id=\"cachedCanvas\" width=\"160\" height=\"100\"></canvas></body>");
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
let results = null;
try {
	const page = await browser.newPage();
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	results = await page.evaluate(async () => {
		const { ToonRenderer, ToonPostProcess, ToonScreenOutline, BloomEffect, MultiLevelBloomEffect, FullscreenPass, ShaderProgram, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } = await import("/import.js");
		const { WebGLStateCache } = await import("/src/core/graphic/webglstatecache.js");
		const width = 160;
		const height = 100;
		const runContext = (canvasId, isCached) => {
			const canvas = document.getElementById(canvasId);
			const webGL2RenderingContext = canvas.getContext("webgl2", { antialias: false });
			if (isCached) {
				WebGLStateCache.attach(webGL2RenderingContext);
			}
			const renderer = new ToonRenderer(webGL2RenderingContext);
			const builder = new MeshBuilder();
			builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#e0a050", { hasOutline: false });
			const mesh = renderer.createMesh(builder.readArrays());
			const camera = new Camera3D();
			camera.setPerspective(0.7, 0.1, 50);
			camera.setAspectRatio(width / height);
			camera.lookAt(Vector3.create(1.6, 1.1, 2.6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
			// 툰 렌더러로 화면에 바로 한 프레임. (그리기 앞에 상태를 적고 뒤에 되돌린다)
			const drawPlainFrame = () => {
				webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, null);
				webGL2RenderingContext.viewport(0, 0, width, height);
				renderer.setHdrOutput(false);
				renderer.beginFrameWithCamera(camera);
				renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
				renderer.endFrame();
			};
			// 후처리로 한 프레임. (setup 이 패스를 켜고, afterPass 를 주면 후처리 뒤 그리기를 넣는다)
			const drawPostProcessFrame = (postProcess, isAfterPassAdded) => {
				renderer.setHdrOutput(postProcess.getUseFloatColor());
				postProcess.begin([0.15, 0.18, 0.24]);
				renderer.beginFrameWithCamera(camera);
				renderer.drawMesh(mesh, Matrix4.createRotationY(0.37));
				renderer.endFrame();
				if (isAfterPassAdded) {
					postProcess.addAfterPostProcessPass(() => {});
				}
				postProcess.end(null, [0, 0, width, height]);
			};
			// 한 갈래: 그리고 지운 뒤(이때까지 오류 없음), 다음 프레임을 그려 오류를 읽는다.
			const caseList = [];
			const runCase = (name, drawAndDestroy) => {
				webGL2RenderingContext.getError();
				let exceptionMessage = null;
				try {
					drawAndDestroy();
				}
				catch (error) {
					exceptionMessage = String(error.message);
				}
				const errorBeforeNextFrame = webGL2RenderingContext.getError();
				drawPlainFrame();
				const errorAfterNextFrame = webGL2RenderingContext.getError();
				const currentProgram = webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM);
				caseList.push({ name, exceptionMessage, errorBeforeNextFrame, errorAfterNextFrame, isCurrentProgramValid: currentProgram === null || webGL2RenderingContext.isProgram(currentProgram) });
			};
			runCase("composite", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
				drawPostProcessFrame(postProcess, false);
				postProcess.destroy();
			});
			runCase("fxaa", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
				postProcess.setFxaa(true, 0.3);
				drawPostProcessFrame(postProcess, false);
				postProcess.destroy();
			});
			runCase("afterPostProcessCopy", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
				drawPostProcessFrame(postProcess, true);
				postProcess.destroy();
			});
			runCase("afterPostProcessFxaa", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, { sampleCount: 4 });
				postProcess.setFxaa(true);
				drawPostProcessFrame(postProcess, true);
				postProcess.destroy();
			});
			runCase("ambientOcclusion", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, { useDepthTexture: true });
				postProcess.setAmbientOcclusion(true, 0.8, 0.5);
				const prepass = postProcess.getAmbientOcclusionPrepass();
				prepass.beginLineIds(camera.getViewMatrix(), camera.getProjectionMatrix());
				prepass.drawMesh(mesh, Matrix4.createRotationY(0.37), 1);
				prepass.endLineIds();
				postProcess.drawAmbientOcclusion(prepass.getLineTarget(), camera.getViewMatrix(), camera.getProjectionMatrix());
				drawPostProcessFrame(postProcess, false);
				postProcess.destroy();
			});
			runCase("depthRim", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, { depthBits: 24 });
				postProcess.setDepthRim({ isEnabled: true });
				postProcess.setDepthRimLineStrength(1, 0.5);
				const prepass = postProcess.getAmbientOcclusionPrepass();
				prepass.beginLineIds(camera.getViewMatrix(), camera.getProjectionMatrix());
				prepass.drawMesh(mesh, Matrix4.createRotationY(0.37), 1);
				prepass.endLineIds();
				postProcess.begin([0.1, 0.1, 0.1]);
				postProcess.drawDepthRim(prepass.getLineTarget(), camera.getViewMatrix(), camera.getProjectionMatrix());
				postProcess.end(null, [0, 0, width, height]);
				postProcess.destroy();
			});
			runCase("screenReflection", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height, { depthBits: 24 });
				postProcess.setScreenReflection({ isEnabled: true });
				postProcess.setScreenReflectionLineStrength(1, 0.5, 0.4);
				const prepass = postProcess.getAmbientOcclusionPrepass();
				prepass.beginLineIds(camera.getViewMatrix(), camera.getProjectionMatrix());
				prepass.drawMesh(mesh, Matrix4.createRotationY(0.37), 1);
				prepass.endLineIds();
				postProcess.begin([0.1, 0.1, 0.1]);
				postProcess.drawScreenReflection(prepass.getLineTarget(), camera.getViewMatrix(), camera.getProjectionMatrix());
				postProcess.end(null, [0, 0, width, height]);
				postProcess.destroy();
			});
			runCase("bloomEffect", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
				drawPostProcessFrame(postProcess, false);
				const sceneTexture = postProcess.getSceneRenderTarget().getColorTexture(0);
				const bloomEffect = new BloomEffect(webGL2RenderingContext);
				bloomEffect.resize(width, height);
				bloomEffect.render(sceneTexture);
				bloomEffect.destroy();
				postProcess.destroy();
			});
			runCase("multiLevelBloomEffect", () => {
				const postProcess = new ToonPostProcess(webGL2RenderingContext, width, height);
				drawPostProcessFrame(postProcess, false);
				const sceneTexture = postProcess.getSceneRenderTarget().getColorTexture(0);
				const multiLevelBloomEffect = new MultiLevelBloomEffect(webGL2RenderingContext);
				multiLevelBloomEffect.resize(width, height);
				multiLevelBloomEffect.render(sceneTexture);
				multiLevelBloomEffect.destroy();
				postProcess.destroy();
			});
			runCase("screenOutline", () => {
				const outline = new ToonScreenOutline(webGL2RenderingContext);
				outline.beginLineIds(camera.getViewMatrix(), camera.getProjectionMatrix());
				outline.drawMesh(mesh, Matrix4.createRotationY(0.37), 1);
				outline.endLineIds();
				// 선 판 프로그램을 쓰는 채로 지운다. (그리기 사이에 지우는 게임 코드와 같은 꼴)
				const fullscreenPass = new FullscreenPass(webGL2RenderingContext, "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(1.0);\n}\n");
				fullscreenPass.useProgram();
				fullscreenPass.destroy();
				outline.destroy();
			});
			runCase("shaderProgram", () => {
				const shaderProgram = new ShaderProgram(webGL2RenderingContext, "#version 300 es\nvoid main() {\n\tgl_Position = vec4(0.0, 0.0, 0.0, 1.0);\n}\n", "#version 300 es\nprecision highp float;\nout vec4 fragmentColor;\nvoid main() {\n\tfragmentColor = vec4(1.0);\n}\n");
				shaderProgram.useProgram();
				shaderProgram.destroy();
			});
			return caseList;
		};
		return { plain: runContext("plainCanvas", false), cached: runContext("cachedCanvas", true) };
	});
	await page.close();
}
finally {
	await browser.close();
	server.close();
}

for (const contextName of ["plain", "cached"]) {
	for (const result of results[contextName]) {
		const label = contextName + " " + result.name;
		check(result.exceptionMessage === null, label + ": 던지지 않음 (" + result.exceptionMessage + ")");
		check(result.errorBeforeNextFrame === 0, label + ": 그리고 지울 때 GL 오류 없음 (" + result.errorBeforeNextFrame + ")");
		check(result.errorAfterNextFrame === 0, label + ": 지운 뒤 다음 프레임에 GL 오류 없음 (" + result.errorAfterNextFrame + ")");
		check(result.isCurrentProgramValid, label + ": 다음 프레임 뒤 쓰는 프로그램이 지운 것이 아님");
	}
	console.log("  " + contextName + ": " + results[contextName].length + " 갈래");
}
console.log("툰 패스 지우기 크롬 시험 통과 (" + checkCount + " 검사)");
